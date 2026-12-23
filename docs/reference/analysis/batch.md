# Batch results

The evaluations from a batch job.

Can be read while the job runs: positions not searched yet have an empty `evaluations` list. `source` chooses whose evaluations to show.

<Endpoint id="analysis/batch" />

## Response

The `job` address, and `positions` in the order they were sent, each like [Evaluate a position](./position)’s reply.
