# Quickstart

Needs Node.js 24 or later.

## 1. Set up

```bash
npm install
cp .env.example .env
npm run install-stockfish
```

In `.env`, set `CHESSCOM_CONTACT` to your Chess.com username, email address or both. Chess.com asks every program that uses its API for contact details. For the [opening explorer](/reference/lichess/explorer), and faster Lichess downloads, also set `LICHESS_TOKEN` to a [Lichess token](https://lichess.org/account/oauth/token) (no permissions needed).

Then import the Lichess data, or point `LICHESS_DB_PATH` at a file that already has it. [Lichess data](./lichess-data) explains the choices. Everything except puzzles and openings works without it, but analysis takes far longer. [Maia-2](./maia) is optional too.

## 2. Start the server

```bash
npm start
```

It prints what is missing, if anything. [Server status](/reference/jobs/status) shows the same:

```bash
curl http://127.0.0.1:3200/status
```

## 3. Download a player

Players are named by site and username: `chesscom` or `lichess`.

```bash
curl -X POST http://127.0.0.1:3200/player/chesscom/erik/sync
```

The reply is a [job](./jobs). Ask for it until its `status` is `done`, or follow it as it runs:

```bash
curl http://127.0.0.1:3200/job/1
curl -N http://127.0.0.1:3200/job/1/events
```

## 4. Analyse their games

```bash
curl -X POST "http://127.0.0.1:3200/player/chesscom/erik/analysis?limit=20"
```

When the job is done, list the analysed games and read one:

```bash
curl "http://127.0.0.1:3200/player/chesscom/erik/games?analysed=true"
curl http://127.0.0.1:3200/game/<id>/analysis
```

## 5. Look at a position

What erik played after 1. e4, and how those games went:

```bash
curl "http://127.0.0.1:3200/player/chesscom/erik/moves?fen=rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR+b+KQkq+-"
```

## 6. Read the docs locally

```bash
npm run docs
```

Every endpoint page has a panel that sends real requests to your server.
