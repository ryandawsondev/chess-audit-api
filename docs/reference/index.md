# API reference

Every path starts with the server's address, `http://127.0.0.1:3200` by default.

## Conventions

| Topic | Summary |
| --- | --- |
| [Who can call it](/guide/requests#who-can-call-it) | Your own computer, with no sign-in, unless [API keys](/guide/keys) are on |
| [Parameters](/guide/requests#parameters) | In the path or after the `?`. Only a batch of positions goes in the body. Unknown ones are an error |
| [Players](/guide/requests#parameters) | Named by site and username: `/player/chesscom/erik`, `/player/lichess/erik` |
| [Limits](/guide/keys#limits) | Per key or address: requests and searches a minute, jobs an hour. `429` with `Retry-After` |
| [Errors](/guide/requests#errors) | JSON with a `code` and a `message` |
| [Jobs](/guide/jobs) | `POST` starts a job and returns `202`. Follow it at its `@id`, or its events |
| [Caching](/guide/requests#caching) | Every `GET` has an `ETag` |
| [Responses](/guide/requests#response-conventions) | `@id` is the API address, `url` the web page. Unix seconds. Optional fields left out |
| [Evaluations](/guide/evaluations) | Side to move's view, preferred first, nothing judged. Move scores are the mover's view |
| [OpenAPI](/reference/jobs/openapi) | `/openapi.json` describes every endpoint and type |

## Endpoints

<EndpointTable />
