---
layout: home
title: chess-audit-api
titleTemplate: false
hero:
  name: chess-audit-api
  text: Games, engine analysis and Lichess data
  tagline: An API that downloads Chess.com and Lichess games, evaluates every position with Stockfish and Lichess's evaluations, and serves openings, the opening explorer, puzzles and endgame results.
  actions:
    - theme: brand
      text: Quickstart
      link: /guide/quickstart
    - theme: alt
      text: API reference
      link: /reference/
features:
  - title: New here?
    details: What it covers, what it needs, and what it leaves out on purpose.
    link: /guide/
    linkText: Introduction
  - title: Make your first request
    details: Start the server, download a player and analyse their games.
    link: /guide/quickstart
    linkText: Quickstart
  - title: Long-running work
    details: Downloads and analyses run as jobs you can follow and cancel.
    link: /guide/jobs
    linkText: Jobs
  - title: What an evaluation is
    details: Where the numbers come from, how a move is scored, and how to read them.
    link: /guide/evaluations
    linkText: Evaluations
  - title: Opening it up
    details: API keys, read-only keys and rate limits, for use beyond your own computer.
    link: /guide/keys
    linkText: Keys and limits
---

## All endpoints

Every path starts with the server's address, `http://127.0.0.1:3200` by default. The [API reference](/reference/) explains what they share.

<EndpointTable />
