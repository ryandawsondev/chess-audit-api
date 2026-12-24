# Jobs

Downloading a player, analysing games and evaluating a batch of positions can take minutes, so they run as jobs. Starting one returns at once with status `202` and the [job](/reference/jobs/job). Its address is in the `Location` header.

## Following a job

Ask for the job every second or two, or keep one connection open to [its events](/reference/jobs/events) and be told each time it changes. `progress` shows the stage and how far it is:

| Stage | What is happening |
| --- | --- |
| `downloading` | Fetching games: Chess.com's monthly archives one at a time, or Lichess's stream of games |
| `preparing` | Replaying games and finding positions nobody has evaluated. The first games are searched meanwhile |
| `searching` | Stockfish is searching those positions |
| `finishing` | The searching is done; the last games are being finished. `done` and `total` count games |

An analysis finishes games newest first while Stockfish is still searching: once a game's positions are evaluated, its endgames with 7 or fewer pieces are looked up in the Lichess tablebase and it is marked analysed. So its first games can be read within moments, long before the job ends.

## Statuses

| Status | Meaning |
| --- | --- |
| `queued` | Waiting its turn |
| `running` | Being worked on |
| `cancelling` | Asked to stop, and stopping |
| `done` | Finished. `result` says what it did |
| `failed` | Stopped by an error. `error` says why |
| `cancelled` | Stopped on request |

## The same work is done once

Starting a job that matches one already queued or running returns that job, so it's safe to send the same request twice.

## One of each at a time

One download and one analysis or batch can run at the same time. Others wait. A download makes one request at a time, as Chess.com and Lichess ask. An analysis runs several copies of Stockfish, by default three for every four logical processors (`ENGINES` in `.env`: fewer leave more of the computer for other programs).

## Nothing is lost

Results are saved as they come. If a job is cancelled, or the server stops, the work done is kept:

- Stopping the server with Ctrl+C puts running jobs back in the queue. They carry on next time.
- If the server is killed, its jobs are queued again a minute after it next starts. A job that has been cut short 3 times this way is marked failed.
- Cancelling and asking again carries on where it stopped.

## Callbacks

Instead of following a job, give any `POST` that starts one a `callback` address. When the job ends, however it ends, the worker sends the [job](/reference/jobs/job) there as JSON in a `POST`, with `X-Chess-Audit-Event` set to `job.done`, `job.failed` or `job.cancelled`. Any `2xx` answer counts as received. Otherwise it is sent again after 5 s, 10 s, 20 s and 40 s, then given up. The job's `callbacks` show how each went.

```bash
curl -X POST "http://127.0.0.1:3200/player/chesscom/erik/analysis?callback=http://127.0.0.1:8080/done"
```

Asking for work already under way adds the callback to that job, so each address is told once.

- **Where callbacks can go.** Only to the hosts in `CALLBACK_HOSTS`, by default this computer (`localhost,127.0.0.1,[::1]`). That stops the API being used to reach other machines on its network. Redirects are not followed.
- **Checking where it came from.** With `CALLBACK_SECRET` set, each callback has `X-Chess-Audit-Signature: sha256=<hex>`, the HMAC-SHA256 of the body with that secret. Work it out from the raw body and compare.
