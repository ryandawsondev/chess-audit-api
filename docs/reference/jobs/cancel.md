# Cancel a job

Stop a job, keeping what it has done.

A queued job is cancelled at once. A running one becomes `cancelling` and stops within a few seconds. Work already saved is kept, so the same request later carries on from there. Finished jobs are left as they are.

<Endpoint id="jobs/cancel" />

## Response

The [job](./job) as it is now.
