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
    intro: 'Downloads the player’s profile, stats and games. Run it again to pick up new games: only what is new is fetched. The same username on Chess.com and Lichess are different players, kept apart.',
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
  "games": { "total": 33, "analysed": 10, "by_time_class": { "bullet": 2, "daily": 30, "rapid": 1 } }
}`
    }
  },
  'players/stats': {
    response: { lead: 'Exactly what the site gave at the last download. For Chess.com, its [player stats](https://www.chess.com/news/view/published-data-api#pubapi-endpoint-games-stats): current, best and record for each kind of game. For Lichess, the profile’s `perfs` (rating, deviation and games for each speed) and `count` (games by result).' }
  },
  'games/list': {
    intro: 'Pages of up to 200 games, newest first. Follow the `next` link for the next page. Leave it out of your own code: its `cursor` keeps the place even when several games ended in the same second. With `fen`, only games that reached that position, by any move order, each with the half-move it was first reached at.',
    response: {
      lead: 'A `games` array of game summaries, and `next` unless this is the last page. A summary is a [game](./game) without `moves`, `initial_fen`, `final_fen`, `tournament` and `match`.',
      example: `{
  "games": [
    {
      "@id": "http://127.0.0.1:3200/game/8fd45e96-d74f-11f1-aff3-2bec8d01000b",
      "id": "8fd45e96-d74f-11f1-aff3-2bec8d01000b",
      "site": "chesscom",
      "url": "https://www.chess.com/game/daily/1056023720",
      "white": { "username": "crkanoff", "rating": 1493, "result": "agreed" },
      "black": { "username": "erik", "rating": 1500, "result": "agreed" },
      "accuracies": { "white": 82.01, "black": 81.89 },
      "start_time": 1793687214,
      "end_time": 1797778080,
      "time_control": "1/604800",
      "time_class": "daily",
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
  'games/archives': {
    intro: 'Months are counted from when the games ended, in UTC.',
    response: { lead: 'An `archives` array, oldest first. Each has `year`, `month` and `games` stored. For Chess.com, `fetched_at` says when that month’s archive was last downloaded.' }
  },
  'games/export': {
    intro: 'Every game that matches, oldest first, in one file. Takes the same filters as the [list of games](./list). PGN is each game as the site sent it, clock comments included. CSV has one row per game.',
    response: {
      lead: 'A file, as `application/x-chess-pgn` or `text/csv`, with a `Content-Disposition` header naming it.',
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
    intro: 'Every move this player (or, with `by=opponent`, their opponents) played from a position, by any move order, with how those games ended for the player. Nothing says which moves are good: for that, compare with the [opening explorer](../lichess/explorer) or the [evaluations](../analysis/position). Only standard games count.',
    response: {
      rows: [
        ['fen, side_to_move', 'string', 'The position'],
        ['by', 'string', '`player` or `opponent`: whose moves these are'],
        ['games, wins, draws, losses', 'integer', 'Games that reached the position with that side to move, and how they ended for the player'],
        ['ended_here', 'integer', 'Of those, games that ended in the position'],
        ['moves', 'array', 'Each move as `uci` and `san`, with its `games`, `wins`, `draws`, `losses` and `last_played`. Most played first']
      ],
      example: `{
  "fen": "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1",
  "side_to_move": "black",
  "by": "player",
  "games": 41, "wins": 19, "draws": 6, "losses": 16,
  "ended_here": 0,
  "moves": [
    { "uci": "c7c5", "san": "c5", "games": 30, "wins": 15, "draws": 4, "losses": 11, "last_played": 1797778080 },
    { "uci": "e7e5", "san": "e5", "games": 11, "wins": 4, "draws": 2, "losses": 5, "last_played": 1796000000 }
  ]
}`
    },
    more: `A game that passes through the position twice counts once, with the move played the first time.`
  },
  'games/game': {
    intro: 'The ID is the `id` from the [list of games](./list).',
    response: {
      rows: [
        ['id', 'string', 'Game ID'],
        ['site', 'string', '`chesscom` or `lichess`'],
        ['url', 'URL', 'Game page on the site'],
        ['white, black', 'object', '`username`, `rating` after the game, and `result`, Chess.com’s result code such as `win`, `resigned` or `timeout`. Lichess results get the [same codes](/guide/lichess-data#games)'],
        ['accuracies', 'object, optional', 'Chess.com’s own accuracy figures, where it had worked them out. This API adds none of its own'],
        ['start_time', 'timestamp, optional', 'Daily and correspondence games only'],
        ['end_time', 'timestamp', 'When the game ended'],
        ['time_control', 'string', 'Such as `180+2`, or `1/86400` for daily'],
        ['time_class', 'string', '`daily`, `classical`, `rapid`, `blitz` or `bullet`. Lichess’s ultraBullet counts as bullet, and its correspondence as daily'],
        ['rules', 'string', '`chess`, or a variant such as `chess960`. Only `chess` games can be analysed'],
        ['rated', 'boolean, optional', 'Whether the game was rated'],
        ['opening', 'object, optional', 'The site’s ECO code and name, and for Chess.com its page. The [analysis](../analysis/game) names the opening from the Lichess list instead'],
        ['termination', 'string, optional', 'How the game ended, in words'],
        ['plies', 'integer', 'Half-moves played'],
        ['analysed', 'boolean', 'Every position has an evaluation'],
        ['initial_fen', 'string, optional', 'Only for games that didn’t start from the normal position'],
        ['final_fen', 'string', 'The last position'],
        ['tournament, match', 'URL, optional', 'The event the game belongs to'],
        ['moves', 'array', 'Each move: `ply` (1 for the first), `colour`, `san`, and in live games `clock_ms` (time left after the move) and `spent_ms`']
      ]
    }
  },
  'games/pgn': {
    response: { lead: 'The game exactly as the site sent it, with clock comments, as `application/x-chess-pgn`.' }
  },
  'analysis/start-player': {
    intro: 'Takes the player’s most recent standard games (optionally of one time class) and evaluates the ones not analysed yet, newest first. Positions Lichess already evaluated are skipped. Each other position gets one Stockfish search. See [evaluations](/guide/evaluations).',
    response: { lead: JOB, example: jobExample('analysis', '{ "limit": 100, "site": "chesscom", "username": "erik" }') },
    more: `## How long it takes

On a 16-thread laptop, 10 recent games took about a minute: 679 positions searched, the rest covered by Lichess. Analysed games are skipped, so asking again only does new games.

## When it's done

The job's \`result\` has \`games_analysed\`, \`games_failed\` (games still missing an evaluation, usually because the job was stopped), \`positions_searched\` and \`tablebase_failed\` (endgame positions Lichess didn't answer; the analysis stands without them).`
  },
  'analysis/start-game': {
    intro: 'Only standard chess games with at least one move. A game that is already analysed finishes at once.',
    response: { lead: JOB, example: jobExample('analysis', '{ "game_id": "8fd45e96-d74f-11f1-aff3-2bec8d01000b" }') }
  },
  'analysis/game': {
    intro: 'Every position of the game with every evaluation known for it. Nothing here judges the moves: there are no labels, accuracy scores or win chances. What to make of the numbers is left to you.',
    response: {
      rows: [
        ['game', 'URL', 'The [game](../games/game)'],
        ['analysed_at', 'timestamp', 'When the analysis finished'],
        ['complete', 'boolean', 'False if a move couldn’t be read, so the positions stop early. Rare'],
        ['opening', 'object, optional', 'The last named [Lichess opening](/guide/lichess-data#openings) the game passed through, as `eco` and `name`'],
        ['positions', 'array', 'One per position, the start first. See below']
      ]
    },
    more: `### Each position

| Field | Type | Description |
| --- | --- | --- |
| \`ply\` | integer | Half-moves played before it. 0 is the start |
| \`fen\` | string | The position |
| \`side_to_move\` | string | \`white\` or \`black\` |
| \`legal_moves\` | integer | 1 means the move was forced |
| \`material\` | object | \`white\` and \`black\`, each with \`pawns\` (a count) and \`pieces\` (knights and bishops 3, rooks 5, queens 9: 31 at the start). Kings aren't counted |
| \`move\` | object, optional | The move played from here, as \`san\` and \`uci\`, with its \`score\` when known. Missing in the last position |
| \`terminal\` | string, optional | \`checkmate\`, \`stalemate\` or \`draw\` (not enough material). Such positions have no evaluations |
| \`in_book\` | boolean | Every position so far is on a named Lichess opening line |
| \`evaluations\` | array | [Evaluations](/guide/evaluations), preferred first |
| \`tablebase\` | object, optional | With 7 or fewer pieces: \`category\`, \`result\`, \`dtz\` and \`dtm\`, as from the [tablebase](../lichess/tablebase) |

\`\`\`json
{
  "ply": 12,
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
  'analysis/position': {
    intro: 'Any legal position, from a game or not. If no stored search ranked two moves, Stockfish searches it now, which takes under a second, and keeps the result.',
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
    intro: 'Any legal move in any legal position. It searches what isn’t known yet: at most the position and the one after the move.',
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
    intro: 'Can be read while the job runs: positions not searched yet have an empty `evaluations` list.',
    response: { lead: 'The `job` address, and `positions` in the order they were sent, each like [Evaluate a position](./position)’s reply.' }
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
    intro: 'Every word in `name` has to appear, in any order and case.',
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
    intro: 'Only puzzles played at least 100 times with popularity of at least 50. The pick is quick rather than perfectly even. `opening` needs the puzzle index: run `npm run lichess -- puzzle-index` once after importing puzzles.',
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
        ['progress', 'object, optional', 'While running: `stage` (`downloading`, `preparing`, `searching` or `tablebase`), `done` and `total`. The total is per stage'],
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
  "version": "0.3.0",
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
