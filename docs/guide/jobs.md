# Jobs

Downloading a player, analysing games and evaluating a batch of positions can take minutes, so they run as jobs. Starting one returns at once with status `202` and the [job](/reference/jobs/job). Its address is in the `Location` header.

## Following a job

Ask for the job every second or two, or keep one connection open to [its events](/reference/jobs/events) and be told each time it changes. `progress` shows the stage and how far it is:

| Stage | What is happening |
| --- | --- |
| `downloading` | Fetching games: Chess.com's monthly archives one at a time, or Lichess's stream of games |
| `preparing` | Replaying games and finding positions nobody has evaluated |
| `searching` | Stockfish is searching those positions |
| `tablebase` | Asking Lichess for exact results in endgames with 7 or fewer pieces |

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

One download and one analysis or batch can run at the same time. Others wait. A download makes one request at a time, as Chess.com and Lichess ask. An analysis runs several copies of Stockfish, by default one for every two logical processors (`ENGINES` in `.env`).

## Nothing is lost

Results are saved as they come. If a job is cancelled, or the server stops, the work done is kept:

- Stopping the server with Ctrl+C puts running jobs back in the queue. They carry on next time.
- If the server is killed, its jobs are queued again a minute after it next starts. A job that has been cut short 3 times this way is marked failed.
- Cancelling and asking again carries on where it stopped.
