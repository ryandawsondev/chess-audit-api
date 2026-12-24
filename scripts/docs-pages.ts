/**
 * Writes docs/reference/<group>/<endpoint>.md from the catalogue and the notes below.
 *
 *   node scripts/docs-pages.ts
 *
 * Run it after adding an endpoint. The page title and summary come from src/api/endpoints.ts.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { endpoints, type EndpointId } from '../src/api/endpoints.ts'

type Rows = [field: string, type: string, description: string][]
interface Page {
  /** Text under the summary, before the request panel. */
  intro?: string
  response?: { lead?: string; rows?: Rows; example?: string }
  /** Extra sections, as Markdown. */
  more?: string
}

const table = (rows: Rows) =>
  `| Field | Type | Description |\n| --- | --- | --- |\n${rows.map((r) => `| ${r.map((c, i) => (i === 0 ? `\`${c}\`` : c)).join(' | ')} |`).join('\n')}`

const JOB = 'A [job](/guide/jobs), with status `202 Accepted` and its address in the `Location` header. If the same work is already queued or running, you get that job instead of a new one.'
const PART = `## Part of each game

With \`from_ply\` and \`to_ply\`, only those positions are evaluated. Both count half-moves played, both ends included: \`to_ply=20\` is the first 10 moves of each side, and \`from_ply=20&to_ply=20\` is the one position after them. Unless the range covers the whole game, the game isn't marked analysed. Read what is known with \`partial=true\` on the [game analysis](/reference/analysis/game). A later analysis of the whole game only searches the rest.

## One engine throughout

Positions Lichess has evaluated aren’t searched, so a game’s scores can come from two places. With \`source=stockfish\` every position is searched here, analysed games included. Then ask for \`source=stockfish\` when reading the [analysis](/reference/analysis/game) or the [score loss](/reference/analysis/score-loss).`
const jobExample = (kind: string, params: string) => `{
  "@id": "http://127.0.0.1:3200/job/1",
  "id": 1,
  "kind": "${kind}",
  "status": "queued",
  "params": ${params},
  "created_at": 1797797522
}`

const pages: Record<EndpointId, Page> = {
  'players/sync': {
    intro: 'Downloads the player’s profile, stats and games. Run it again to pick up new games: only what is new is fetched. The same username on Chess.com and Lichess are different players, kept apart. `since` and `until` limit it to some months, and `profile_only=true` refreshes the ratings without looking for games.',
    response: { lead: JOB, example: jobExample('sync', '{ "site": "chesscom", "username": "erik" }') },
    more: `## How each site is downloaded

| | Chess.com | Lichess |
| --- | --- | --- |
| How | One request per monthly archive, one at a time | One stream of every game, oldest first |
| Next time | Months that ended more than a day before their last download are skipped. Recent ones are checked with an \`ETag\` | Carries on after the newest game stored |
| \`full=true\` | Checks every month again | Downloads every game again |
| Speed | About a month a second | About 20 games a second, more with \`LICHESS_TOKEN\` |
| Left out | | Aborted games |

Lichess's results are turned into Chess.com's codes, so a game reads the same from either site. See [Lichess games](/guide/lichess-data#games).

## When it's done

The job's \`result\` has \`games_stored\`, and for Chess.com \`months_fetched\` and \`months_unchanged\`. The [player](./profile) then has a \`synced_at\` time.

## Contact details

Chess.com asks every program that uses its API for contact details, and may block requests without them. Set \`CHESSCOM_CONTACT\` in \`.env\` before downloading. They are sent only to Chess.com. Lichess is sent a generic name, and \`LICHESS_TOKEN\` if set.`
  },
  'players/list': {
    response: { lead: 'A `players` array of [players](./profile), sorted by username.' }
  },
  'players/delete': {
    intro: 'Removes the player, the games no other downloaded player took part in, and the player’s finished jobs. Evaluations stay, since they belong to positions and other games can share them. Refused with a `409` while one of the player’s jobs is queued or running: cancel it first.',
    response: { lead: 'What was removed.', example: `{ "site": "chesscom", "username": "erik", "games_deleted": 33 }` }
  },
  'players/events': {
    intro: 'Read from Chess.com when asked, for any player, downloaded or not. Each club, tournament and match comes with its address in this API, to [download its members](./group-sync) or [download the event](../events/sync), and whether that has been done. Daily tournaments and daily team matches are left out, since daily games aren’t supported, except tournaments in progress: Chess.com doesn’t say what kind those are. Chess.com only: Lichess doesn’t publish these for other players. `include` leaves out lists you don’t need, which also saves asking Chess.com for them.',
    response: {
      lead: 'The player’s `clubs`, `tournaments` and live team `matches`, each in progress first, then registered, then finished. Answers are kept for 10 minutes.',
      example: `{
  "username": "erik",
  "clubs": [
    { "@id": "http://127.0.0.1:3200/group/club/chess-com-developer-community", "id": "chess-com-developer-community", "name": "Chess.com Developer Community", "url": "https://www.chess.com/club/chess-com-developer-community", "joined": 1482418221, "last_activity": 1797711212, "downloaded": false }
  ],
  "tournaments": [
    { "@id": "http://127.0.0.1:3200/event/tournament/-33rd-chesscom-quick-knockouts-1401-1600", "id": "-33rd-chesscom-quick-knockouts-1401-1600", "url": "https://www.chess.com/tournament/-33rd-chesscom-quick-knockouts-1401-1600", "state": "finished", "status": "eliminated", "wins": 2, "losses": 1, "draws": 0, "placement": 4, "total_players": 16, "downloaded": false }
  ],
  "matches": [
    { "@id": "http://127.0.0.1:3200/event/live-match/5833", "type": "live-match", "id": "5833", "name": "Friendly Blitz Match", "url": "https://www.chess.com/club/matches/live/5833", "state": "finished", "club": "team-a", "board": 3, "played_as_white": "win", "played_as_black": "agreed", "downloaded": true }
  ],
  "fetched_at": 1797797524
}`
    }
  },
  'players/group-sync': {
    intro: 'Reads the member list of a Chess.com club, or the players who give a country on their profile, then queues a [download](./sync) for each of the first `limit`, most active first. Each player gets their own job, as if you had asked for them one by one: players already being downloaded are left to their job, and players downloaded before only fetch what is new. `limit=0` reads the list and downloads nobody. To go through a big club in parts, raise `offset`, or use `downloaded=false` to take the next ones not downloaded yet.',
    response: { lead: JOB, example: jobExample('sync', '{ "group_id": "chess-com-developer-community", "group_type": "club", "limit": 100, "members": "all" }') },
    more: `## Finding the ID

| Type | ID |
| --- | --- |
| \`club\` | The last part of the club’s address: \`chess-com-developer-community\` for \`chess.com/club/chess-com-developer-community\` |
| \`country\` | The two-letter code, such as \`GB\`. Chess.com also uses a few of its own, such as \`XE\` for England |

## When it's done

The job's \`result\` has \`members\` (the whole list), \`players_queued\` and \`players_already_queued\`. Follow the players’ own jobs in the [list of jobs](../jobs/list). Large countries have many thousands of players, and Chess.com may shorten the list.`
  },
  'players/groups': {
    response: { lead: 'A `groups` array of clubs and countries, without their members. See [club or country](./group) for the fields.' }
  },
  'players/group': {
    intro: 'The member list is as it was when [read](./group-sync). Members are shown whether or not they have been downloaded, so you can see who is left.',
    response: {
      example: `{
  "@id": "http://127.0.0.1:3200/group/club/chess-com-developer-community",
  "type": "club",
  "id": "chess-com-developer-community",
  "name": "Chess.com Developer Community",
  "url": "https://www.chess.com/club/chess-com-developer-community",
  "members_count": 2,
  "downloaded": 1,
  "synced_at": 1797797524,
  "club_id": 57796,
  "country": "US",
  "created": 1482418221,
  "last_activity": 1797711212,
  "visibility": "public",
  "members": [
    { "username": "erik", "activity": "weekly", "joined": 1482418221, "player": "http://127.0.0.1:3200/player/chesscom/erik", "games": 33 },
    { "username": "bob", "activity": "all_time", "joined": 1501234567 }
  ]
}`
    }
  },
  'players/group-delete': {
    intro: 'Only the member list is removed. The players and their games stay: delete them one by one if you want them gone.',
    response: { example: `{ "type": "club", "id": "chess-com-developer-community" }` }
  },
  'players/profile': {
    intro: 'Only for players you have [downloaded](./sync).',
    response: {
      rows: [
        ['@id', 'URL', 'This player in the API'],
        ['site', 'string', '`chesscom` or `lichess`'],
        ['url', 'URL', 'Profile page on the site'],
        ['username', 'string', 'Username, lower case'],
        ['player_id', 'integer, optional', 'Chess.com only. The account ID, which stays the same if the username changes'],
        ['title', 'string, optional', 'Title, such as `GM`'],
        ['name', 'string, optional', 'Real name, if the player gave one'],
        ['avatar', 'URL, optional', 'Chess.com only. Profile picture'],
        ['joined', 'timestamp, optional', 'When the account was created'],
        ['last_online', 'timestamp, optional', 'Last seen, as of the last download'],
        ['synced_at', 'timestamp, optional', 'When the last download finished. Missing while the first is running'],
        ['games.total', 'integer', 'Games stored'],
        ['games.analysed', 'integer', 'Of those, games with every position evaluated'],
        ['games.by_time_class', 'object', 'Games stored per time class']
      ],
      example: `{
  "@id": "http://127.0.0.1:3200/player/chesscom/erik",
  "site": "chesscom",
  "url": "https://www.chess.com/member/erik",
  "username": "erik",
  "player_id": 41,
  "name": "Erik",
  "joined": 1178556600,
  "last_online": 1797793763,
  "synced_at": 1797797524,
  "games": { "total": 33, "analysed": 10, "by_time_class": { "blitz": 30, "bullet": 2, "rapid": 1 } }
}`
    }
  },
  'players/stats': {
    response: { lead: 'What the site gave at the last download, without daily ratings. For Chess.com, its [player stats](https://www.chess.com/news/view/published-data-api#pubapi-endpoint-games-stats): current, best and record for each kind of game, but not `chess_daily` or `chess960_daily`. For Lichess, the profile’s `perfs` (rating, deviation and games for each speed, but not correspondence) and `count` (games by result).' }
  },
  'games/list': {
    intro: 'Pages of up to 200 games, newest first. Follow the `next` link for the next page. Leave it out of your own code: its `cursor` keeps the place even when several games ended in the same second. With `fen`, only games that reached that position, by any move order, each with the half-move it was first reached at. To pick up only what is new since you last looked, keep the time you asked and give it as `updated_after` (games stored, changed or analysed since) or `analysed_after` next time. `include` adds more to each game, so the opening moves of many games can be read in one request: `include=moves&to_ply=20`.',
    response: {
      lead: 'A `games` array of game summaries, and `next` unless this is the last page. A summary is a [game](./game) without `final_fen`, and with `moves` only if `include` asks for them.',
      example: `{
  "games": [
    {
      "@id": "http://127.0.0.1:3200/game/8fd45e96-d74f-11f1-aff3-2bec8d01000b",
      "id": "8fd45e96-d74f-11f1-aff3-2bec8d01000b",
      "site": "chesscom",
      "url": "https://www.chess.com/game/live/156023720",
      "white": { "username": "crkanoff", "rating": 1493, "result": "agreed" },
      "black": { "username": "erik", "rating": 1500, "result": "agreed" },
      "accuracies": { "white": 82.01, "black": 81.89 },
      "end_time": 1797778080,
      "time_control": "180+2",
      "clock": { "initial": 180, "increment": 2 },
      "time_class": "blitz",
      "rules": "chess",
      "rated": true,
      "opening": { "eco": "B07", "name": "Pirc Defense Modern Defense Geller System 2...Nf6 3.Nc3 g6" },
      "termination": "Game drawn by agreement",
      "plies": 90,
      "analysed": false
    }
  ],
  "next": "http://127.0.0.1:3200/player/chesscom/erik/games?limit=1&cursor=1797778080~8fd45e96-d74f-11f1-aff3-2bec8d01000b"
}`
    }
  },
  'games/openings': {
    intro: 'Each standard game is named from the [Lichess openings list](/guide/lichess-data#openings), analysed or not, and counted under that name with its result for the player. `opening_rule` decides what a game is called when it leaves the list and a different named position comes up later: `book` keeps the last name before it first left, `last` takes the last name it reached. `at_ply` adds the player’s average [win chance](/guide/evaluations#win-chance) after that many half-moves, over the games that have been evaluated there. To evaluate that position in every game, [analyse the games](../analysis/start-player) with `from_ply` and `to_ply` both set to it.',
    response: {
      rows: [
        ['games, wins, draws, losses', 'integer', 'Every standard game the filters leave'],
        ['unnamed', 'integer', 'Of those, games that reached no named line'],
        ['openings', 'array', 'Each opening’s `name` and results, most games first. `eco` with `by=name`. `fen` is where its shortest named line ends'],
        ['evaluated, mean_win_chance', 'number, optional', 'With `at_ply`: the games evaluated there, and the player’s average win chance, 0 to 100']
      ],
      example: `{
  "by": "family",
  "games": 30, "wins": 14, "draws": 4, "losses": 12,
  "unnamed": 0,
  "openings": [
    { "name": "Sicilian Defense", "fen": "rnbqkbnr/pp1ppppp/8/2p5/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 1", "games": 8, "wins": 3, "draws": 1, "losses": 4, "evaluated": 7, "mean_win_chance": 48.31 }
  ]
}`
    }
  },
  'games/results': {
    intro: 'The player’s wins, draws and losses, counted in the groups `by` asks for. Aborted games are left out.',
    response: {
      example: `{
  "by": ["ending"],
  "games": 30, "wins": 14, "draws": 4, "losses": 12,
  "groups": [
    { "key": "resigned", "keys": { "ending": "resigned" }, "games": 15, "wins": 9, "draws": 0, "losses": 6 },
    { "key": "timeout", "keys": { "ending": "timeout" }, "games": 7, "wins": 3, "draws": 0, "losses": 4 }
  ]
}`
    },
    more: `## Groups

| \`by\` | \`key\` |
| --- | --- |
| \`ending\` | How the game ended: the result code of the side that didn't win, such as \`resigned\`. In a win that is the opponent's, in a loss the player's |
| \`previous\` | What came just before in the same session: \`first\` if nothing did, else a run of results such as \`win_1\` or \`loss_3\`, for exactly three losses in a row. Every game the player has counts as coming before, whatever the filters |
| \`colour\` | \`white\` or \`black\` |
| \`time_class\`, \`time_control\` | As in the [game](./game) |
| \`hour\` | \`0\` to \`23\`, when the game ended, in \`time_zone\` |
| \`weekday\` | \`Mon\` to \`Sun\` |
| \`date\`, \`month\`, \`year\` | Such as \`2026-12-23\`, \`2026-12\` and \`2026\` |
| \`rules\`, \`rated\` | \`chess\` or a variant; \`rated\` or \`casual\` |
| \`opponent_rating\` | The bottom of the band the opponent was in: \`1200\` is 1200 to 1299 with \`band=100\` |

Several at once make a group for each combination: with \`by=colour,time_class\`, one \`key\` is \`white,blitz\`, and \`keys\` has the two apart. \`at_ply\` adds the player’s average [win chance](/guide/evaluations#win-chance) after that many half-moves, as for [openings](./openings).

Ratings are the ones after the game, as the sites give them. So don’t compare the two players’ ratings to find even games: a player who beat an equal is already shown as the higher rated of the two.

A session is games ending within \`session_gap\` seconds of the one before. Only end times are known, so leave room for a long game as well as the break.`
  },
  'games/archives': {
    intro: 'Months are counted from when the games ended, in UTC. With filters, only the games they leave are counted.',
    response: { lead: 'An `archives` array, oldest first. Each has `year`, `month` and `games` stored. For Chess.com, `fetched_at` says when that month’s archive was last downloaded.' }
  },
  'games/export': {
    intro: 'Every game that matches, in one file, oldest first unless `order=newest`. Takes the same filters as the [list of games](./list). PGN is each game as the site sent it, clock comments included. CSV has one row per game, with the `columns` you name. NDJSON has one game per line, just as in the [list of games](./list), and takes the same `include`, so it can carry moves, phases and openings for every game in one request.',
    response: {
      lead: 'A file, as `application/x-chess-pgn`, `text/csv` or `application/x-ndjson`, with a `Content-Disposition` header naming it.',
      rows: [
        ['id, site, url', 'string', 'The game'],
        ['end_time', 'timestamp', 'When it ended'],
        ['time_class, time_control, rules, rated', 'string', 'As in the [game](./game). `rated` is `true`, `false` or empty'],
        ['white, white_rating, white_result', 'string', 'White’s username, rating after the game and result code'],
        ['black, black_rating, black_result', 'string', 'The same for black'],
        ['eco, opening', 'string', 'The site’s opening code and name'],
        ['termination', 'string', 'How it ended'],
        ['plies', 'integer', 'Half-moves'],
        ['analysed', 'boolean', 'Every position has an evaluation']
      ]
    }
  },
  'games/moves': {
    intro: 'Every move this player (or, with `by=opponent`, their opponents) played from a position, by any move order, with how those games ended for the player. Nothing says which moves are good: for that, compare with the [opening explorer](../lichess/explorer) or the [evaluations](../analysis/position). Only standard games count. `last` is the player’s latest games, whether or not they reached the position. `at_ply` adds the player’s average [win chance](/guide/evaluations#win-chance) after that many half-moves of the game, over the games evaluated there.',
    response: {
      rows: [
        ['fen, side_to_move', 'string', 'The position'],
        ['by', 'string', '`player` or `opponent`: whose moves these are'],
        ['games, wins, draws, losses', 'integer', 'Games that reached the position with that side to move, and how they ended for the player'],
        ['ended_here', 'integer', 'Of those, games that ended in the position'],
        ['moves', 'array', 'Each move as `uci` and `san`, with its `games`, `wins`, `draws`, `losses`, `last_played` and `mean_ms`, the average time taken over it. Most played first'],
        ['evaluated, mean_win_chance', 'number, optional', 'With `at_ply`, overall and for each move']
      ],
      example: `{
  "fen": "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1",
  "side_to_move": "black",
  "by": "player",
  "games": 41, "wins": 19, "draws": 6, "losses": 16,
  "ended_here": 0,
  "moves": [
    { "uci": "c7c5", "san": "c5", "games": 30, "wins": 15, "draws": 4, "losses": 11, "last_played": 1797778080, "mean_ms": 1400 },
    { "uci": "e7e5", "san": "e5", "games": 11, "wins": 4, "draws": 2, "losses": 5, "last_played": 1796000000 }
  ]
}`
    },
    more: `A game that passes through the position twice counts once, with the move played the first time.`
  },
  'games/tree': {
    intro: 'Like [moves from a position](./moves), several moves deep: every move played from the position in the player’s games, the moves played after each, and so on to `depth` half-moves. Both sides’ moves are in the tree, and every count is the player’s result. A game that passes through the position twice counts from the first time. Use `colour` to see the player’s white and black games apart. `last` is the player’s latest games, whether or not they reached the position. `top` keeps only the most played moves in each position, and `win_chance=true` adds White’s [win chance](/guide/evaluations#win-chance) after each move, where the position has been evaluated.',
    response: {
      example: `{
  "fen": "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
  "depth": 2,
  "games": 30, "wins": 14, "draws": 4, "losses": 12,
  "moves": [
    {
      "uci": "e2e4", "san": "e4", "games": 18, "wins": 9, "draws": 2, "losses": 7,
      "moves": [
        { "uci": "c7c5", "san": "c5", "games": 8, "wins": 3, "draws": 1, "losses": 4, "moves": [] },
        { "uci": "e7e5", "san": "e5", "games": 6, "wins": 4, "draws": 1, "losses": 1, "moves": [] }
      ]
    }
  ]
}`
    }
  },
  'games/clock': {
    intro: 'Every move of the player’s live games that has a clock time, for the player and, apart, for their opponents in the same games. Time spent is worked out from consecutive clock readings, as in the [game](./game). `include` chooses the breakdowns: by phase, by time left, and by ply, which gives the time taken on each move number. The move filters choose which moves count at all, such as `phases=endgame&max_clock=30`.',
    response: {
      lead: 'For each of `player` and `opponent`: a spread of the time spent (`moves`, `mean_ms`, `median_ms`, `p10_ms`, `p90_ms`), the same by phase (divided as in the [game analysis](../analysis/game)), and by the share of the starting time left before the move, in the bands `edges` gives. The last band includes clocks above the starting time, from increments.',
      example: `{
  "games": 120,
  "player": {
    "moves": 4200, "mean_ms": 4100, "median_ms": 2300, "p10_ms": 400, "p90_ms": 9800,
    "by_phase": { "opening": { "moves": 1400, "mean_ms": 2100, "median_ms": 1200, "p10_ms": 300, "p90_ms": 5100 }, "middlegame": { "moves": 2000 }, "endgame": { "moves": 800 } },
    "by_time_left": [{ "from_percent": 0, "to_percent": 10, "moves": 300, "mean_ms": 900, "median_ms": 700, "p10_ms": 200, "p90_ms": 1800 }]
  },
  "opponent": { "moves": 4180 }
}`
    }
  },
  'games/opponents': {
    intro: 'Everyone the player has played in the stored games, with the player’s results against them. `player` links to the opponent if they are downloaded too. `order` puts the most played, the most recent or the highest rated first.',
    response: { example: `{ "opponents": [{ "username": "alice", "player": "http://127.0.0.1:3200/player/chesscom/alice", "games": 12, "wins": 5, "draws": 2, "losses": 5, "rating": 1520, "mean_rating": 1488, "last_played": 1797797524 }] }` }
  },
  'games/head-to-head': {
    intro: 'The player’s stored games against one opponent, counted overall, by colour and by time class, with the most recent games. The opponent needn’t be downloaded. `limit=0` gives the counts alone.',
    response: { lead: 'Results are the first player’s. `recent` are [game summaries](./list), newest first.' }
  },
  'games/game': {
    intro: 'The ID is the `id` from the [list of games](./list). To read part of a long game, give `from_ply` and `to_ply`: `from_ply=20&to_ply=40` is moves 11 to 20 of each side.',
    response: {
      rows: [
        ['id', 'string', 'Game ID'],
        ['site', 'string', '`chesscom` or `lichess`'],
        ['url', 'URL', 'Game page on the site'],
        ['white, black', 'object', '`username`, `rating` after the game, and `result`, Chess.com’s result code such as `win`, `resigned` or `timeout`. Lichess results get the [same codes](/guide/lichess-data#games)'],
        ['accuracies', 'object, optional', 'Chess.com’s own accuracy figures, where it had worked them out. This API adds none of its own'],
        ['end_time', 'timestamp', 'When the game ended'],
        ['time_control', 'string', 'As the site writes it, such as `180+2` or `600`'],
        ['clock', 'object, optional', '`initial` and `increment`, in seconds'],
        ['time_class', 'string', '`classical`, `rapid`, `blitz` or `bullet`. Lichess’s ultraBullet counts as bullet. Daily and correspondence games aren’t supported'],
        ['rules', 'string', '`chess`, or a variant such as `chess960`. Only `chess` games can be analysed'],
        ['rated', 'boolean, optional', 'Whether the game was rated'],
        ['opening', 'object, optional', 'The site’s ECO code and name, and for Chess.com its page. The [analysis](../analysis/game) names the opening from the Lichess list instead'],
        ['termination', 'string, optional', 'How the game ended, in words'],
        ['plies', 'integer', 'Half-moves played'],
        ['analysed', 'boolean', 'Every position has an evaluation'],
        ['initial_fen', 'string, optional', 'Only for games that didn’t start from the normal position'],
        ['final_fen', 'string', 'The last position'],
        ['tournament, match', 'URL, optional', 'The event the game belongs to'],
        ['moves', 'array', 'Each move: `ply` (1 for the first), `colour`, `san`, and in live games `clock_ms` (time left after the move) and `spent_ms`. With `include=fens`, `fen` is the position after the move'],
        ['lichess_opening, phases, pgn', 'optional', 'With `include`: the [Lichess opening](/guide/lichess-data#openings) and the `ply` that reached it, the ply where each phase starts, and the PGN']
      ]
    }
  },
  'games/pgn': {
    intro: 'As the site gave it, clock times included. With `clocks=false` or `evals=true` it is written again: the headers and moves stay, other comments go, and scores are added as `[%eval]` comments, which Lichess and most chess programs read. Scores are in pawns from White’s view, and only where the position [has been evaluated](../analysis/start-game).',
    response: { lead: 'The game exactly as the site sent it, with clock comments, as `application/x-chess-pgn`.' }
  },
  'events/sync': {
    intro: 'Downloads a Chess.com live or arena tournament, or a live team match: its details, its standings or teams, and every finished game in it. The players themselves are not downloaded, only their games in this event. A game also in a downloaded player’s archive is stored once. Run it again while the event is on to pick up new games. A finished event is not downloaded again unless `full=true`. Daily tournaments and daily team matches aren’t supported: a daily tournament fails to download, and a daily team match has no type here.',
    response: { lead: JOB, example: jobExample('sync', '{ "event_id": "-33rd-chesscom-quick-knockouts-1401-1600", "event_type": "tournament" }') },
    more: `## Finding the ID

| Type | Chess.com page | ID |
| --- | --- | --- |
| \`tournament\` | \`chess.com/tournament/live/titled-tuesday-blitz-3727958\` | \`titled-tuesday-blitz-3727958\`, the last part of the address |
| \`live-match\` | \`chess.com/club/matches/live/5833\` | \`5833\` |

## How it is downloaded

One request for the event, then one for each round and each group (tournaments) or each board (team matches), one at a time. Games still being played are left out until they finish.

## When it's done

The job's \`result\` has \`pages_fetched\` and \`games_stored\`. The [event](./event) then has a \`synced_at\` time.`
  },
  'events/list': {
    response: { lead: 'An `events` array of events without their standings and teams, most recently started first. See the [event](./event) for the fields.' }
  },
  'events/event': {
    intro: 'Only for events you have [downloaded](./sync). Standings and teams are as Chess.com gave them at the last download. The lists can be long: `include` chooses which to send.',
    response: {
      rows: [
        ['@id', 'URL', 'This event in the API'],
        ['type', 'string', '`tournament` or `live-match`'],
        ['id', 'string', 'Chess.com’s ID'],
        ['name', 'string', 'Name'],
        ['url', 'URL', 'Event page on Chess.com'],
        ['status', 'string', 'As Chess.com gives it, such as `registration`, `in_progress` or `finished`'],
        ['time_class, time_control, rules', 'string, optional', 'The event’s settings'],
        ['rated', 'boolean, optional', 'Tournaments only'],
        ['start_time, end_time', 'timestamp, optional', 'When it started and finished'],
        ['synced_at', 'timestamp, optional', 'When the last download finished'],
        ['games, analysed', 'integer', 'Finished games stored, and how many of them are analysed'],
        ['players', 'array, optional', 'Tournaments: every registered player and their `status`, such as `winner` or `eliminated`'],
        ['rounds', 'array, optional', 'Tournaments: each round’s groups, with each player’s `points`, `tie_break` and whether they are `advancing`'],
        ['boards', 'integer, optional', 'Team matches: how many boards'],
        ['teams', 'array, optional', 'Team matches: both teams with `score` and `result`, and each player’s `rating` and results as white and as black (Chess.com’s result codes)']
      ],
      example: `{
  "@id": "http://127.0.0.1:3200/event/live-match/5833",
  "type": "live-match",
  "id": "5833",
  "name": "Friendly Blitz Match",
  "url": "https://www.chess.com/club/matches/live/5833",
  "status": "finished",
  "time_class": "blitz",
  "time_control": "300+2",
  "rules": "chess",
  "start_time": 1356127200,
  "end_time": 1356131400,
  "synced_at": 1797797524,
  "games": 24,
  "analysed": 0,
  "boards": 12,
  "teams": [
    { "name": "Team A", "url": "https://www.chess.com/club/team-a", "score": 13.5, "result": "win", "players": [{ "username": "erik", "played_as_white": "win", "played_as_black": "agreed" }] },
    { "name": "Team B", "url": "https://www.chess.com/club/team-b", "score": 10.5, "result": "lose", "players": [{ "username": "bob", "played_as_white": "agreed", "played_as_black": "checkmated" }] }
  ]
}`
    }
  },
  'events/games': {
    intro: 'Pages of up to 200 games, oldest first. Follow the `next` link for the next page. `round`, `group` and `board` narrow it down, and `include` adds to each game as in the [list of games](../games/list).',
    response: { lead: 'A `games` array of [game summaries](../games/list), each with `round` and `group` (tournaments) or `board` (team matches), and `next` unless this is the last page.' }
  },
  'events/delete': {
    intro: 'Removes the event, the games no downloaded player or other event has, and the event’s finished jobs. Refused with a `409` while one of its jobs is queued or running.',
    response: { lead: 'What was removed.', example: `{ "type": "live-match", "id": "5833", "games_deleted": 24 }` }
  },
  'analysis/start-event': {
    intro: 'Like [analysing a player’s games](./start-player), for the standard games of a [downloaded event](../events/sync): its most recent games, newest first, skipping the ones already analysed. `round`, `group`, `board` and `username` choose which of its games.',
    response: { lead: JOB, example: jobExample('analysis', '{ "event_id": "5833", "event_type": "live-match", "limit": 100 }') },
    more: PART
  },
  'analysis/start-player': {
    intro: 'Takes the player’s most recent standard games, of those the filters leave, and evaluates the ones not analysed yet, newest first. Positions Lichess already evaluated are skipped. Each other position gets one Stockfish search. With `nodes` above the usual 50,000, the recent games are searched again at that budget, analysed or not, except positions already known that deep. See [evaluations](/guide/evaluations#deeper-searches).',
    response: { lead: JOB, example: jobExample('analysis', '{ "limit": 100, "site": "chesscom", "username": "erik" }') },
    more: `## How long it takes

On a 16-thread laptop, 10 recent games took about a minute: 679 positions searched, the rest covered by Lichess. Analysed games are skipped, so asking again only does new games.

${PART}

## When it's done

The job's \`result\` has \`games_analysed\`, \`games_failed\` (games still missing an evaluation, usually because the job was stopped), \`positions_searched\` and \`tablebase_failed\` (endgame positions Lichess didn't answer; the analysis stands without them). With a range of plies it also has \`games_partly_analysed\`.`
  },
  'analysis/start-games': {
    intro: 'For games you have chosen yourself, from one player or several. Send their IDs in the body as plain text, one per line, up to 1,000. They are analysed in that order, and ones already analysed are skipped unless `nodes` asks for deeper searches. If any isn’t stored, or isn’t a standard game, nothing is started.',
    response: { lead: JOB, example: jobExample('analysis', '{ "checksum": "9f2c4e1ab07d3355", "games": 2 }') },
    more: `## Sending the body

\`\`\`bash
curl -X POST -H "Content-Type: text/plain" --data-binary @games.txt "http://127.0.0.1:3200/games/analysis?to_ply=20"
\`\`\`

${PART}`
  },
  'analysis/start-game': {
    intro: 'Only standard chess games with at least one move. A game that is already analysed finishes at once, unless `nodes` asks for [deeper searches](/guide/evaluations#deeper-searches) than it has: then each position not yet known that deep is searched again. Use it to check positions before showing them.',
    response: { lead: JOB, example: jobExample('analysis', '{ "game_id": "8fd45e96-d74f-11f1-aff3-2bec8d01000b" }') },
    more: PART
  },
  'analysis/game': {
    intro: 'Every position of the game with every evaluation known for it. Nothing here judges the moves: there are no labels or accuracy scores, and win chances only if asked for with `win_chance=true` (see [win chance](/guide/evaluations#win-chance)). What to make of the numbers is left to you. Ask for only what you need: `from_ply` and `to_ply` choose the positions, and `include` what comes with them. A game that hasn’t been analysed as a whole gives a `404` unless `partial=true`, which shows whatever is known.',
    response: {
      rows: [
        ['game', 'URL', 'The [game](../games/game)'],
        ['analysed_at', 'timestamp, optional', 'When the analysis finished. Missing if only part of the game has been analysed'],
        ['complete', 'boolean', 'False if a move couldn’t be read, so the positions stop early. Rare'],
        ['opening', 'object, optional', 'The [Lichess opening](/guide/lichess-data#openings) by `opening_rule`, as `eco`, `name` and the `ply` that reached it'],
        ['phases', 'object', 'The ply where the `middlegame` and the `endgame` start, divided as Lichess divides games. Either is missing if the game never got there. See below'],
        ['win_chances', 'array, optional', 'With `include=win_chances`: White’s [win chance](/guide/evaluations#win-chance) at each of `positions`, or `null` where nothing is known'],
        ['positions', 'array', 'One per position from `from_ply` to `to_ply`. See below']
      ]
    },
    more: `### Each position

| Field | Type | Description |
| --- | --- | --- |
| \`ply\` | integer | Half-moves played before it. 0 is the start |
| \`phase\` | string | \`opening\`, \`middlegame\` or \`endgame\` |
| \`fen\` | string | The position |
| \`side_to_move\` | string | \`white\` or \`black\` |
| \`legal_moves\` | integer | 1 means the move was forced |
| \`material\` | object | \`white\` and \`black\`, each with \`pawns\` (a count) and \`pieces\` (knights and bishops 3, rooks 5, queens 9: 31 at the start). Kings aren't counted |
| \`move\` | object, optional | The move played from here, as \`san\` and \`uci\`, with its \`score\` when known. With \`include=clock\`, also \`clock_ms\` and \`spent_ms\`. Missing in the last position |
| \`terminal\` | string, optional | \`checkmate\`, \`stalemate\` or \`draw\` (not enough material). Such positions have no evaluations |
| \`in_book\` | boolean | Every position so far is on a named Lichess opening line |
| \`evaluations\` | array | [Evaluations](/guide/evaluations), preferred first. Empty if \`include\` leaves them out |
| \`tablebase\` | object, optional | With 7 or fewer pieces: \`category\`, \`result\`, \`dtz\`, \`dtm\` and every legal move's \`result\` in \`moves\`, as from the [tablebase](../lichess/tablebase) |

\`\`\`json
{
  "ply": 12,
  "phase": "opening",
  "fen": "rnbq1rk1/1pp1ppbp/p2p1np1/8/2B1P3/2NP1N2/PPP2PPP/R1BQ1RK1 w - - 0 7",
  "side_to_move": "white",
  "legal_moves": 38,
  "material": { "white": { "pawns": 8, "pieces": 31 }, "black": { "pawns": 8, "pieces": 31 } },
  "move": { "san": "Re1", "uci": "f1e1", "score": { "cp": -12, "from": "next_position", "source": "lichess", "depth": 34 } },
  "in_book": false,
  "evaluations": [
    {
      "source": "lichess",
      "engine": "Stockfish, run by Lichess users",
      "depth": 32,
      "nodes": 96194000,
      "lines": [{ "cp": 0, "pv": ["a2a4", "c7c5", "c3d5", "f6d5", "c4d5", "b8c6", "c2c3", "c8g4"], "san": ["a4", "c5", "Nd5", "Nxd5", "Bxd5", "Nc6", "c3", "Bg4"] }]
    },
    {
      "source": "lichess",
      "engine": "Stockfish, run by Lichess users",
      "depth": 29,
      "nodes": 122778000,
      "lines": [{ "cp": 0, "pv": ["d3d4"], "san": ["d4"] }, { "cp": 0, "pv": ["a2a4"], "san": ["a4"] }]
    }
  ]
}
\`\`\`

### A move's score

\`move.score\` is the move's score for the side that played it, so it can be set beside the best line's. It is worked out the same way as in [Evaluate a move](./move#how-the-score-is-found). It is only two numbers next to each other: whether a gap matters is left to you.`
  },
  'analysis/player-analyses': {
    intro: 'Every analysed game of the player, as [game analyses](./game) with the game’s `id`, one JSON document per line ([NDJSON](https://github.com/ndjson/ndjson-spec)), sent as they are read, in the order the games were analysed. To copy a player’s analyses and later only the new ones, keep the last `analysed_at` you read and ask again with `analysed_after` set to it. Games analysed in that same second come again, so skip the IDs you have. The usual game filters apply, and `from_ply`, `to_ply` and `include` trim each game as in the [game analysis](./game). With `partial=true`, games not analysed as a whole follow the ones that are.',
    response: { lead: 'One `GameAnalysisLine` per line: a [game analysis](./game) with `id`. The body is `application/x-ndjson`, so read it line by line rather than as one JSON document.' },
    more: `## Reading it

\`\`\`js
const res = await fetch('http://127.0.0.1:3200/player/chesscom/erik/analyses?analysed_after=1797797524')
let rest = ''
for await (const chunk of res.body.pipeThrough(new TextDecoderStream())) {
  const lines = (rest + chunk).split('\\n')
  rest = lines.pop()
  for (const line of lines) if (line) save(JSON.parse(line))
}
\`\`\``
  },
  'analysis/score-loss': {
    intro: 'For each move of the player’s most recent analysed games, the centipawns it lost against the best line of the position’s preferred evaluation: the best line’s score minus the move’s [score](/guide/evaluations#a-move-s-score), both for the side moving, never below 0. Scores past ±1000, and forced mates, count as ±1000, so one huge loss can’t outweigh the rest. A move that mates counts as +1000 and one that draws as 0. Forced moves are left out. Moves are counted in buckets for the player and their opponents apart, overall and by phase or time class. No labels: choose your own thresholds from the buckets, or set them with `edges`. With `unit=win_chance`, losses are in [win chance](/guide/evaluations#win-chance) from 0 to 100 instead. The other options choose which moves count: by ply, by the mover’s win chance or clock before the move, and whether still in book. `cap` changes the ±1000.',
    response: {
      example: `{
  "unit": "cp",
  "edges": [0, 1, 10, 25, 50, 100, 200, 300, 500],
  "by": "phase",
  "games": 300,
  "unscored": 12,
  "player": {
    "moves": 10500, "mean_cp": 38.2, "counts": [4100, 1500, 1600, 1200, 900, 600, 250, 150, 200],
    "groups": { "opening": { "moves": 3000, "mean_cp": 14.1, "counts": [1800, 500, 350, 200, 100, 30, 10, 5, 5] } }
  },
  "opponent": { "moves": 10480, "mean_cp": 40.6, "counts": [], "groups": {} }
}`
    },
    more: `\`counts[i]\` is the moves that lost from \`edges[i]\` up to, not including, \`edges[i + 1]\`. The last bucket has everything from the last edge up. With the default edges, the first bucket is exactly 0, the moves the evaluation ranked best or as good.

For example, \`unit=win_chance&edges=0,5,10,15&min_win_chance=25&max_win_chance=75&max_clock=60\` counts, in positions still in the balance and with under a minute left, the moves that lost under 5, 5 to 10, 10 to 15, and 15 or more.`
  },
  'analysis/position': {
    intro: 'Any legal position, from a game or not. If no stored search ranked two moves, Stockfish searches it now, which takes under a second, and keeps the result. With `nodes`, the search must be at least that deep: see [deeper searches](/guide/evaluations#deeper-searches). With `source=stockfish`, our own search at that budget runs even when Lichess has a deeper one. With `search=false`, you get what is already known, at once, which may be nothing.',
    response: {
      rows: [
        ['fen', 'string', 'The position, with move counters'],
        ['side_to_move', 'string', '`white` or `black`'],
        ['terminal', 'string, optional', 'The game is over here, so there are no evaluations'],
        ['evaluations', 'array', '[Evaluations](/guide/evaluations), preferred first']
      ]
    },
    more: `## Choosing a source

- \`any\`: everything known, searching first if needed.
- \`lichess\`: only what Lichess has. Never searches, and may be empty.
- \`stockfish\`: only this API's own search, running it if needed.`
  },
  'analysis/move': {
    intro: 'Any legal move in any legal position. It searches what isn’t known yet: at most the position and the one after the move. With `search=false` nothing is searched, and a move with no known score is a `404`.',
    response: {
      rows: [
        ['fen', 'string', 'The position before the move'],
        ['move', 'object', 'The move, as `san` and `uci`'],
        ['score', 'object', 'The move’s score. See below'],
        ['evaluations', 'array', 'The position’s own [evaluations](/guide/evaluations), preferred first, so the move can be set beside the best one']
      ],
      example: `{
  "fen": "r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3",
  "move": { "san": "Nf6", "uci": "g8f6" },
  "score": { "cp": -7, "from": "ranked_line", "rank": 1, "source": "lichess", "depth": 55 },
  "evaluations": [ … ]
}`
    },
    more: `## How the score is found

Scores are for the side that played the move: +100 is about a pawn better for them.

1. If the position's preferred search ranked the move, that line's score is used, with \`from: "ranked_line"\` and its \`rank\` (1 for the best). The move and the best move are then scored by the same search, so they compare fairly.
2. Otherwise the preferred search of the position after the move is used, turned round to the mover's side, with \`from: "next_position"\`. It can come from another source and depth than the best line's.
3. A move that ends the game has \`terminal\` instead: \`checkmate\`, \`stalemate\` or \`draw\`.

| Field | Type | Description |
| --- | --- | --- |
| \`cp\` | integer, optional | Centipawns for the mover |
| \`mate\` | integer, optional | Moves to mate. Negative if the mover gets mated |
| \`wdl\` | array, optional | Our own searches: Stockfish's win, draw and loss estimate per 1000, for the mover |
| \`terminal\` | string, optional | The move ends the game |
| \`from\` | string | \`ranked_line\` or \`next_position\` |
| \`rank\` | integer, optional | Where the search ranked it |
| \`source\`, \`depth\` | | Which search the score came from |`
  },
  'analysis/top-moves': {
    intro: 'Any legal position where the game isn’t over. Stockfish searches it each time, ranking `limit` moves, which takes about a tenth of a second at the usual 50,000 nodes. More moves share the same nodes, so ask for more `nodes` with a high `limit`. To compare moves of your own choosing, name them in `moves`: only those are searched.',
    response: {
      rows: [
        ['fen', 'string', 'The position'],
        ['side_to_move', 'string', '`white` or `black`'],
        ['source', 'string', '`lichess` or `stockfish`: where all of the scores come from'],
        ['moves', 'array', 'Up to `limit` moves, best first, each with `san`, `uci`, `cp` or `mate` for the side to move, and `depth`']
      ]
    },
    more: `## How the moves are scored

Our search ranks the moves first. If Lichess has an evaluation of the position after every one of them, and after any that its own evaluations of the position ranked, then its much deeper scores are used instead, and every other move it has searched to depth 30 or more is ranked too, so a good move our short search missed is still listed. If even one is missing, all the scores are from our own search, so two kinds of score are never compared.`
  },
  'analysis/start-batch': {
    intro: `Positions that aren’t from a game, such as a set of studies or another program’s output. Send them in the body as plain text, one FEN per line, up to 1,000. Blank lines are skipped. Each line is checked first, and a bad one is reported by its number. Positions Lichess already ranked two moves for, repeats and finished positions aren’t searched.`,
    response: { lead: `${JOB} Read the evaluations from [Batch results](./batch) as it runs or when it is done.`, example: jobExample('evaluate', '{ "checksum": "9f2c4e1ab07d3355", "positions": 2 }') },
    more: `## Sending the body

\`\`\`bash
curl -X POST -H "Content-Type: text/plain" --data-binary @positions.txt http://127.0.0.1:3200/positions/evaluation
\`\`\`

Each position is searched on its own, without the moves that led to it, so the engine can't see repetitions. The same list sent again returns the same job while it runs.`
  },
  'analysis/batch': {
    intro: 'Can be read while the job runs: positions not searched yet have an empty `evaluations` list. `source` chooses whose evaluations to show.',
    response: { lead: 'The `job` address, and `positions` in the order they were sent, each like [Evaluate a position](./position)’s reply.' }
  },
  'analysis/game-human-moves': {
    intro: 'Asks [Maia-2](/guide/maia) about every position of a standard game, at the rating of the player to move against their opponent’s, and gives the probability of the move played and where it ranked. A rare move is not a bad one: this says how expected it was, not how good. The ratings are the game’s, which are the site’s ratings after the game: Chess.com and Lichess ratings are on different scales, and Maia-2 learned from Lichess games, so give `white_rating` and `black_rating` to ask about others. Answers are kept, so asking again is quick. Each position takes the model a moment, so ask only for the ones you need with `from_ply`, `to_ply` and `colour`.',
    response: {
      example: `{
  "game": "http://127.0.0.1:3200/game/8fd45e96-d74f-11f1-aff3-2bec8d01000b",
  "model": "Maia-2 rapid",
  "ratings": { "white": 1493, "black": 1500 },
  "positions": [
    {
      "ply": 0,
      "side_to_move": "white",
      "rating": 1493,
      "opponent_rating": 1500,
      "move": { "san": "e4", "uci": "e2e4", "probability": 0.5161, "rank": 1 },
      "expected_score": 0.5312,
      "moves": [{ "uci": "e2e4", "san": "e4", "probability": 0.5161 }, { "uci": "d2d4", "san": "d4", "probability": 0.3107 }, { "uci": "c2c4", "san": "c4", "probability": 0.0533 }]
    }
  ]
}`
    }
  },
  'analysis/human-moves': {
    intro: 'Probabilities from [Maia-2](https://github.com/CSSLab/maia2), a model trained on Lichess games to predict what people play, not what is best. It needs a little setting up: see [Maia-2](/guide/maia). The first request after a while waits a few seconds for the model to load.',
    response: {
      rows: [
        ['fen, side_to_move', 'string', 'The position'],
        ['model', 'string', '`Maia-2 rapid` or `Maia-2 blitz`'],
        ['rating, opponent_rating', 'integer', 'The ratings used. Maia-2 groups ratings into bands from under 1100 to over 2000, so ratings beyond those give the same answer'],
        ['expected_score', 'number', 'Maia-2’s estimate of the side to move’s score, from 0 (loss) to 1 (win)'],
        ['moves', 'array', 'Every legal move as `uci` and `san` with its `probability`, most likely first']
      ],
      example: `{
  "fen": "r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3",
  "side_to_move": "black",
  "model": "Maia-2 rapid",
  "rating": 1500,
  "opponent_rating": 1500,
  "expected_score": 0.4731,
  "moves": [
    { "uci": "g8f6", "san": "Nf6", "probability": 0.4519 },
    { "uci": "f8c5", "san": "Bc5", "probability": 0.3907 }
  ]
}`
    }
  },
  'chesscom/titled': {
    intro: 'Read from Chess.com, which updates the lists once a day. Useful for choosing players to [download](../players/sync).',
    response: { lead: 'The `title` and its `players`, each with `player`, their address here, if downloaded. Answers are kept for an hour.', example: `{ "title": "GM", "players": [{ "username": "erik", "player": "http://127.0.0.1:3200/player/chesscom/erik" }, { "username": "bob" }], "fetched_at": 1797798010 }` }
  },
  'chesscom/leaderboards': {
    intro: 'The top 50 on each board, as Chess.com ranks them. With `country`, the ones from there among those 50.',
    response: {
      lead: 'A `leaderboards` object keyed by board. Each entry has `rank`, `username`, `score` (the rating, or the board’s own score), and `player` if downloaded here; and where Chess.com gives them `name`, `title`, `country`, `wins`, `losses` and `draws`. Answers are kept for an hour.',
      example: `{
  "leaderboards": {
    "live_blitz": [
      { "username": "erik", "player": "http://127.0.0.1:3200/player/chesscom/erik", "rank": 1, "score": 3300, "title": "GM", "country": "US", "wins": 100, "losses": 10, "draws": 20 }
    ]
  },
  "fetched_at": 1797798010
}`
    }
  },
  'chesscom/streamers': {
    response: { lead: 'A `streamers` array. Each has `username`, `url`, `avatar`, `is_live` (live on any platform), the `platforms` they stream on, and `player` if downloaded here. Answers are kept for 5 minutes.' }
  },
  'chesscom/puzzle-daily': {
    intro: 'The solution comes in UCI and SAN, worked out from Chess.com’s PGN. Unlike a [Lichess puzzle](../lichess/puzzle), the solver makes the first move.',
    response: {
      rows: [
        ['title', 'string', 'Chess.com’s title for it'],
        ['url', 'URL', 'Puzzle page on Chess.com'],
        ['publish_time', 'timestamp', 'When it was published'],
        ['fen', 'string', 'The position the solver faces'],
        ['side_to_move', 'string', '`white` or `black`'],
        ['moves', 'string[]', 'The solution in UCI notation, the solver’s move first'],
        ['san', 'string[]', 'The same in SAN'],
        ['image', 'URL', 'A picture of the position']
      ],
      example: `{
  "title": "A quiet move",
  "url": "https://www.chess.com/daily-chess-puzzle/2026-12-21",
  "publish_time": 1797811200,
  "fen": "6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1",
  "side_to_move": "white",
  "moves": ["d1d8"],
  "san": ["Rd8#"],
  "image": "https://www.chess.com/dynboard?fen=6k1/5ppp/8/8/8/8/5PPP/3R2K1%20w%20-%20-%200%201&size=2"
}`
    }
  },
  'chesscom/puzzle-random': {
    intro: 'A different one each time, as Chess.com picks it. Chess.com may give the same puzzle to requests close together.',
    response: { lead: 'As the [daily puzzle](./puzzle-daily).' }
  },
  'lichess/game-explorer': {
    intro: 'For each position of a standard game, from the start, the [Lichess explorer](./explorer)’s counts for players in the rating band of the player to move, at the game’s speed: how many games reached the position, which moves were played, and how often the move in this game was. It stops when the band has no games from a position, or when the move played left what the band played. One explorer request per position, kept for a week, so the first time can take a while. Needs `LICHESS_TOKEN`. With `database=masters`, the counts are from the masters’ games instead, and no rating is needed.',
    response: {
      lead: 'The positions, and `complete`. If Lichess stops answering part-way, you get the positions so far with `complete: false` and the `error`.'
    },
    more: `## Rating bands

The band is the one the player’s rating falls in: \`1600\` is 1600 to 1799, and so on up to \`2500\` and over. A Chess.com rating is on a different scale from a Lichess one (Chess.com blitz ratings are usually lower), so give \`ratings\` to choose the bands yourself. They apply to both sides.`
  },
  'lichess/player-puzzles': {
    intro: 'Lichess puzzles that start from a position the player’s games went through, by any move order: the position the solver faces, after the opponent’s first move. `solver` says, for each game, whether the player or their opponent was the one to move there, so `solver=player` gives tactics the player had the chance to find. Needs the Lichess puzzles and the [puzzle index](/guide/lichess-data#puzzles).',
    response: { lead: 'A `puzzles` array of [puzzles](./puzzle), each with the `games` it came up in, most games first.' }
  },
  'lichess/opening': {
    response: {
      rows: [
        ['fen', 'string', 'The position'],
        ['in_book', 'boolean', 'The position is on a named line, at its end or along the way, reached in any move order'],
        ['opening', 'object, optional', '`eco` and `name`, when a named line ends exactly here']
      ],
      example: `{
  "fen": "r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 0 1",
  "in_book": true,
  "opening": { "eco": "C50", "name": "Italian Game" }
}`
    }
  },
  'lichess/openings': {
    intro: 'Every word in `name` has to appear, in any order and case. `moves=e2e4,c7c5` gives the lines that start with those moves.',
    response: { lead: 'An `openings` array, sorted by ECO code. Each line has `eco`, `name`, `pgn`, its moves as `uci`, and `fen`, the position it ends in, without move counters.' }
  },
  'lichess/explorer': {
    intro: 'From the [Lichess opening explorer](https://lichess.org/analysis#explorer): the masters’ database of over-the-board games, or Lichess’s own games by speed, rating and date. It needs a Lichess token: see [Lichess data](/guide/lichess-data#opening-explorer). Answers are kept for a week (masters: a month), so asking again is free.',
    response: {
      rows: [
        ['fen, database', 'string', 'What was asked'],
        ['white, draws, black', 'integer', 'Games from the position, by result'],
        ['moves', 'array', 'Each move as `uci` and `san`, with `white`, `draws`, `black` and `average_rating`. Most played first'],
        ['top_games', 'array', 'Notable games from the position: `id`, `url`, the players, `winner` (missing for a draw), `year` and `month`'],
        ['opening', 'object, optional', 'Lichess’s name for the position'],
        ['fetched_at', 'timestamp', 'When Lichess was asked']
      ]
    },
    more: `Ratings are groups named by their lowest rating: \`1600\` is 1600 to 1799, and \`2500\` is 2500 and up. Speeds and ratings left out mean all of them. Castling is always given as the king's move, such as \`e1g1\`.`
  },
  'lichess/tablebase': {
    intro: 'Exact results for positions with 7 or fewer pieces, from the [Lichess tablebase](https://tablebase.lichess.org). Each position is asked for once and stored for good. Lichess allows one request at a time and a pause after too many, so a request may be turned away with a `503` for a minute.',
    response: {
      rows: [
        ['category', 'string', 'Lichess’s answer for the side to move: `win`, `cursed-win` (a win the 50-move rule turns into a draw), `draw`, `blessed-loss`, `loss`, or a `maybe-` or `syzygy-` form when it isn’t certain'],
        ['result', 'string, optional', '`win`, `draw` or `loss` under the 50-move rule. Missing when Lichess isn’t certain'],
        ['dtz', 'integer, optional', 'Half-moves to a capture or pawn move, with best play'],
        ['dtm', 'integer, optional', 'Half-moves to mate, where known'],
        ['moves', 'array', 'Every legal move, as `san` and `uci`, with the `result` for the side making it']
      ]
    }
  },
  'lichess/puzzle': {
    response: {
      rows: [
        ['url', 'URL', 'The puzzle on Lichess'],
        ['fen', 'string', 'The position before the opponent’s move'],
        ['moves', 'array', 'UCI moves. The first is the opponent’s, which sets the puzzle. The solver plays every second move after it'],
        ['rating', 'integer', 'Puzzle rating. Not comparable with game ratings'],
        ['popularity', 'integer', 'From −100 to 100'],
        ['plays', 'integer', 'Times it has been played'],
        ['themes', 'array', 'Theme keys. [Puzzle themes](./puzzle-themes) lists them'],
        ['opening_tags', 'array', 'Openings, for puzzles from the opening'],
        ['game_url', 'URL, optional', 'The game it came from']
      ]
    }
  },
  'lichess/puzzles': {
    intro: 'Puzzles from games in an opening (by Lichess’s opening tag), or puzzles that start from a position: the one the solver faces, after the opponent’s first move. Give one or both. This needs the puzzle index: run `npm run lichess -- puzzle-index` once after importing puzzles.',
    response: { lead: 'A `puzzles` array of [puzzles](./puzzle), lowest rated first, and `next` unless this is the last page. To stay quick, a page reads at most 20,000 index entries, so with a rare theme a page can be short even though `next` is there.' }
  },
  'lichess/puzzle-openings': {
    response: { lead: 'An `openings` array, most puzzles first. Each has its `key` (use it in `opening=`), a readable `name`, and how many `puzzles` have it. Tags go from families, such as `Sicilian_Defense`, to variations, such as `Sicilian_Defense_Najdorf_Variation`, and a puzzle has both.' }
  },
  'lichess/puzzle-random': {
    intro: 'Only puzzles played at least 100 times with popularity of at least 50, unless you change `min_plays` and `min_popularity`. Give the IDs already seen in `exclude` to get a new one. Only part of the range is looked through, so a combination very few puzzles have can give a `404` though one exists. The pick is quick rather than perfectly even. `opening` needs the puzzle index: run `npm run lichess -- puzzle-index` once after importing puzzles.',
    response: { lead: 'A [puzzle](./puzzle), or `404` if none matches.' }
  },
  'lichess/puzzle-themes': {
    response: { lead: 'A `themes` array, most puzzles first. Each has its `key` (use it in `themes=`), a readable `name`, and how many `puzzles` have it.' }
  },
  'jobs/list': {
    response: { lead: 'A `jobs` array of [jobs](./job), newest first.' }
  },
  'jobs/job': {
    intro: 'Ask every second or two while a job runs, or [follow it](./events) instead. See [jobs](/guide/jobs).',
    response: {
      rows: [
        ['id', 'integer', 'Job ID'],
        ['kind', 'string', '`sync` (a download), `analysis` or `evaluate` (a batch)'],
        ['status', 'string', '`queued`, `running`, `cancelling`, `done`, `failed` or `cancelled`'],
        ['params', 'object', 'What was asked for'],
        ['progress', 'object, optional', 'While running: `stage` (`downloading`, `preparing`, `searching` or `finishing`), `done` and `total`. The total is per stage'],
        ['result', 'object, optional', 'When done. Its counts are on the [download](../players/sync#when-it-s-done) and [analysis](../analysis/start-player#when-it-s-done) pages. A batch has `positions` and `positions_searched`'],
        ['error', 'string, optional', 'When failed, why'],
        ['created_at, started_at, finished_at', 'timestamp', 'The last two are missing until they happen']
      ],
      example: `{
  "@id": "http://127.0.0.1:3200/job/2",
  "id": 2,
  "kind": "analysis",
  "status": "running",
  "params": { "limit": 10, "site": "chesscom", "username": "erik" },
  "progress": { "stage": "searching", "done": 312, "total": 679 },
  "created_at": 1797797546,
  "started_at": 1797797546
}`
    }
  },
  'jobs/events': {
    intro: 'Instead of asking for the job again and again, keep one connection open: the server sends the job each time it changes, and closes the connection when the job finishes. Every 15 quiet seconds it sends a `ping` so proxies don’t close it.',
    response: {
      lead: 'A `text/event-stream`. Each `job` event’s data is the [job](./job) as JSON.',
      example: `event: job
data: {"@id":"http://127.0.0.1:3200/job/2","id":2,"kind":"analysis","status":"running","progress":{"stage":"searching","done":312,"total":679}, …}

event: job
data: {"@id":"http://127.0.0.1:3200/job/2","id":2,"kind":"analysis","status":"done","result":{"games_analysed":10, …}, …}`
    },
    more: `## In a browser

\`\`\`js
const events = new EventSource('http://127.0.0.1:3200/job/2/events')
events.addEventListener('job', (e) => {
  const job = JSON.parse(e.data)
  console.log(job.status, job.progress)
  if (['done', 'failed', 'cancelled'].includes(job.status)) events.close()
})
\`\`\`

\`EventSource\` can't send an API key. If the server needs one, read the stream with \`fetch\` instead, as the [example client](/guide/client) does.`
  },
  'jobs/cancel': {
    intro: 'A queued job is cancelled at once. A running one becomes `cancelling` and stops within a few seconds. Work already saved is kept, so the same request later carries on from there. Finished jobs are left as they are.',
    response: { lead: 'The [job](./job) as it is now.' }
  },
  'jobs/status': {
    intro: 'Useful as a first request: it shows what the server can do.',
    response: {
      example: `{
  "version": "0.7.1",
  "stockfish": true,
  "maia": true,
  "chesscom_contact": true,
  "lichess_token": true,
  "keys_required": false,
  "lichess": {
    "openings": { "lines": 3865, "imported_at": 1797547647 },
    "puzzles": { "puzzles": 6217718, "imported_at": 1797548720 },
    "evaluations": { "positions": 418731891, "imported_at": 1797586917 },
    "puzzle_index": { "puzzles": 6217718, "built_at": 1797800000, "outdated": false }
  },
  "players": 1,
  "games": 33,
  "games_analysed": 10
}`
    }
  },
  'jobs/openapi': {
    intro: 'Generated from the same endpoint list the server routes from, and the response types file, so it matches what the server does. Load it into tools that read OpenAPI, such as Postman, Insomnia or a client generator. The `servers` entry is the address you asked it at.',
    response: { lead: 'An OpenAPI 3.1 document. The same file is in the docs as [openapi.json](/openapi.json).' }
  }
}

for (const e of endpoints) {
  const page = pages[e.id]
  const parts = [`# ${e.title}`, `${e.summary}.`]
  if (page.intro) parts.push(page.intro)
  parts.push(`<Endpoint id="${e.id}" />`)
  if (page.response) {
    parts.push('## Response')
    if (page.response.lead) parts.push(page.response.lead)
    if (page.response.rows) parts.push(table(page.response.rows))
    if (page.response.example) parts.push('```json\n' + page.response.example + '\n```')
  }
  if (page.more) parts.push(page.more)
  const file = join('docs/reference', `${e.id}.md`)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, parts.join('\n\n') + '\n')
}
console.log(`${endpoints.length} pages`)
