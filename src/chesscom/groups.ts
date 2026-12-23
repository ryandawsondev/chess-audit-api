/**
 * Chess.com clubs and countries: their member lists, so many players can be downloaded with one
 * request. The group's job reads the list, then queues an ordinary download for each member.
 */
import type { Db } from '../db.ts'
import { enqueue } from '../jobs/queue.ts'
import { PubApiError, type PubApiClient } from './client.ts'
import type { ClubMembers, ClubProfile, CountryPlayers, CountryProfile } from './types.ts'

export const GROUP_TYPES = ['club', 'country'] as const
export type GroupType = (typeof GROUP_TYPES)[number]
export type Activity = 'weekly' | 'monthly' | 'all_time'

export interface Member {
  username: string
  /** Clubs: last active this week, this month, or before. */
  activity?: Activity
  joined?: number
}

export interface GroupInfo {
  name: string
  url?: string
  /** Clubs only. */
  club_id?: number
  description?: string
  country?: string
  members_count?: number
  created?: number
  last_activity?: number
  visibility?: string
}

export interface GroupSyncOptions {
  /** Clubs: how recently a member must have been active. */
  members?: 'weekly' | 'monthly' | 'all'
  /** Members to download, most active first. 0 only reads the list. */
  limit?: number
  /** Members to pass over first. */
  offset?: number
  /** Only members who are, or are not, downloaded already. */
  downloaded?: boolean
  /** Passed on to each player's download. */
  since?: string
  until?: string
}

export interface GroupSyncSummary {
  members: number
  players_queued: number
  /** Already queued or running when asked. */
  players_already_queued: number
}

const ACTIVITY_ORDER: Activity[] = ['weekly', 'monthly', 'all_time']

const opt = <T>(v: T | null | undefined): T | undefined => (v === null || v === undefined || (v as unknown) === '' ? undefined : v)

async function read<T>(client: PubApiClient, path: string, what: string): Promise<T> {
  try {
    return await client.get<T>(path)
  } catch (error) {
    if (error instanceof PubApiError && error.status === 404) throw new Error(`Chess.com has no ${what}`)
    throw error
  }
}

export async function syncGroup(db: Db, client: PubApiClient, type: GroupType, id: string, options: GroupSyncOptions = {}): Promise<GroupSyncSummary> {
  let info: GroupInfo
  let members: Member[]
  if (type === 'club') {
    const club = await read<ClubProfile>(client, `/club/${encodeURIComponent(id)}`, `club "${id}"`)
    const lists = await client.get<ClubMembers>(`/club/${encodeURIComponent(id)}/members`)
    info = {
      name: club.name, url: opt(club.url) ?? `https://www.chess.com/club/${id}`, club_id: club.club_id, description: opt(club.description),
      country: opt(club.country?.split('/').pop()), members_count: opt(club.members_count),
      created: opt(club.created), last_activity: opt(club.last_activity), visibility: opt(club.visibility)
    }
    members = ACTIVITY_ORDER.flatMap((activity) => (lists[activity] ?? []).map((m) => ({ username: m.username.toLowerCase(), activity, joined: opt(m.joined) })))
  } else {
    const country = await read<CountryProfile>(client, `/country/${encodeURIComponent(id)}`, `country "${id}"`)
    const list = await client.get<CountryPlayers>(`/country/${encodeURIComponent(id)}/players`)
    info = { name: country.name }
    members = list.players.map((username) => ({ username: username.toLowerCase() }))
  }

  const wanted = options.members === 'weekly' ? 1 : options.members === 'monthly' ? 2 : 3
  const known = new Set(options.downloaded === undefined ? [] : db.prepare("SELECT username FROM players WHERE site = 'chesscom' AND synced_at IS NOT NULL").all().map((r) => String(r.username)))
  const offset = options.offset ?? 0
  const chosen = members.filter((m) => !m.activity || ACTIVITY_ORDER.indexOf(m.activity) < wanted)
    .filter((m) => options.downloaded === undefined || known.has(m.username) === options.downloaded).slice(offset, offset + (options.limit ?? 100))
  db.prepare(`
    INSERT INTO player_groups (type, id, name, info_json, members_json, synced_at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT (type, id) DO UPDATE SET name = excluded.name, info_json = excluded.info_json, members_json = excluded.members_json, synced_at = excluded.synced_at`)
    .run(type, id, info.name, JSON.stringify(info), JSON.stringify(members), Date.now())

  const summary: GroupSyncSummary = { members: members.length, players_queued: 0, players_already_queued: 0 }
  for (const m of chosen) {
    const { created } = enqueue(db, 'sync', { site: 'chesscom', username: m.username, since: options.since, until: options.until })
    if (created) summary.players_queued++
    else summary.players_already_queued++
  }
  return summary
}
