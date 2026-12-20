# Follow a job

A job’s progress as it happens, as server-sent events.

Instead of asking for the job again and again, keep one connection open: the server sends the job each time it changes, and closes the connection when the job finishes. Every 15 quiet seconds it sends a `ping` so proxies don’t close it.

<Endpoint id="jobs/events" />

## Response

A `text/event-stream`. Each `job` event’s data is the [job](./job) as JSON.

```json
event: job
data: {"@id":"http://127.0.0.1:3200/job/2","id":2,"kind":"analysis","status":"running","progress":{"stage":"searching","done":312,"total":679}, …}

event: job
data: {"@id":"http://127.0.0.1:3200/job/2","id":2,"kind":"analysis","status":"done","result":{"games_analysed":10, …}, …}
```

## In a browser

```js
const events = new EventSource('http://127.0.0.1:3200/job/2/events')
events.addEventListener('job', (e) => {
  const job = JSON.parse(e.data)
  console.log(job.status, job.progress)
  if (['done', 'failed', 'cancelled'].includes(job.status)) events.close()
})
```

`EventSource` can't send an API key. If the server needs one, read the stream with `fetch` instead, as the [example client](/guide/client) does.
