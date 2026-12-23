# cf-worker-template

A minimal Cloudflare Worker template in strict TypeScript: an authenticated HTTP command endpoint (`POST /webhook`) and a health check (`GET /healthz`). The example command, `/word`, returns a Greek word with its Russian translation.

The command handler (`src/command.ts`) is separated from the transport (`src/http.ts`, `src/auth.ts`, `src/body.ts`). The Worker answers synchronously and uses no external messenger, database or LLM.

## Requirements

- [mise](https://mise.jdx.dev/getting-started.html), installed and activated in your shell (`mise activate`). It provides Node 26.15.1 and pnpm 11.29.1 as pinned in `mise.toml`.
- Use pnpm only (not npm or yarn).
- No Cloudflare account or cloud access is needed for local work.

## Quick start

```sh
mise trust            # once: allow this directory's mise.toml
mise install          # Node and pnpm from mise.toml
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test
pnpm build            # wrangler deploy --dry-run, publishes nothing
```

Without `mise activate`, prefix commands with `mise exec --`, for example `mise exec -- pnpm test`.

## Run locally

```sh
cp .dev.vars.example .dev.vars   # then put a MADE-UP secret in it; git ignores this file
pnpm dev                         # http://localhost:8787
```

In another terminal, from the same directory:

```sh
export WEBHOOK_SECRET="$(sed -n 's/^WEBHOOK_SECRET=//p' .dev.vars)"

curl -i http://localhost:8787/healthz     # 200 {"ok":true}

# The header is passed on stdin, so the secret stays out of curl's arguments
printf 'Authorization: Bearer %s\n' "$WEBHOOK_SECRET" | curl -i -H @- \
  -d '{"event_id":"demo-001","command":"/word"}' http://localhost:8787/webhook
# 200 {"event_id":"demo-001","word":"θάλασσα","translation":"море"}

curl -i -d '{"event_id":"demo-001","command":"/word"}' http://localhost:8787/webhook   # 401

pnpm smoke                                # reads WEBHOOK_SECRET from the environment; 3 x PASS
BASE_URL=http://localhost:8788 pnpm smoke # another port
```

Do not put real secrets in `.dev.vars`, and do not print `WEBHOOK_SECRET` to logs.

### Stopping

Press Ctrl+C in the `pnpm dev` terminal. If a process hangs or the port stays busy:

```sh
pgrep -fl 'workerd|wrangler'     # find the processes
lsof -i :8787                    # see what holds the port
kill <PID>                       # stop only your own process (pkill -f would hit every workerd)
```

## HTTP contract

| Request | Response |
|---|---|
| `GET /healthz` | 200 `{"ok":true}`, no information about the environment |
| `POST /webhook` with a valid Bearer token and a valid body | 200 `{"event_id":"…","word":"…","translation":"…"}` |
| Another method on `/healthz` (including `HEAD`) or `/webhook` | 405 `{"error":"method_not_allowed"}` with an `Allow` header |
| Any other path | 404 `{"error":"not_found"}` |

Request body:

```json
{"event_id":"demo-001","command":"/word"}
```

`POST /webhook` runs these checks in order; the first failure decides the response:

| # | Check | Response on failure |
|---|---|---|
| 1 | `WEBHOOK_SECRET` is set and not empty | 503 `{"error":"webhook_disabled"}` |
| 2 | `Authorization: Bearer <secret>`, checked before the body is read | 401 `{"error":"unauthorized"}` with `WWW-Authenticate: Bearer` |
| 3 | Body is at most 4096 bytes, checked before JSON parsing | 413 `{"error":"payload_too_large"}` |
| 4 | Body is a JSON object in valid UTF-8 | 400 `{"error":"invalid_json"}` |
| 5 | `event_id` is a non-empty string of at most 128 characters | 400 `{"error":"invalid_event_id"}` |
| 6 | `command` is `/word` | 400 `{"error":"unknown_command"}` |

- The token is compared in a timing-safe way: both values are hashed with SHA-256 and the digests are compared with `crypto.subtle.timingSafeEqual`.
- The body limit is enforced by counting bytes while streaming. A `Content-Length` over the limit is rejected early, but a missing or understated one does not bypass the limit.
- Error messages are fixed strings; user input and internal errors are never echoed.
- The same event always gets the same reply, with no external effects.
- The Worker code writes no logs itself, but Workers Logs (`observability` in `wrangler.jsonc`) stores one record per request: URL without the query string, headers (Cloudflare redacts `Authorization` and similar), client IP and status, no bodies. If you add logging, keep tokens, authorization headers and request bodies out of it.

## Use this template

Click **Use this template** on GitHub, or make a local copy from the repository root:

```sh
# the copy has no .git, node_modules, dist, .wrangler or any .dev.vars*/.env*
# (secrets are not copied; the example file is copied separately)
mkdir ../my-second-worker
tar --exclude=.git --exclude=node_modules --exclude=dist --exclude=.wrangler \
  --exclude='.dev.vars*' --exclude='.env*' --exclude=mise.local.toml \
  --exclude=worker-configuration.d.ts -cf - . | tar -C ../my-second-worker -xf -
cp .dev.vars.example ../my-second-worker/
cd ../my-second-worker
```

Then, in the new project:

```sh
# first rename "name" in wrangler.jsonc and in package.json
mise trust && mise install
pnpm install --frozen-lockfile    # the lockfile does not depend on the project name
pnpm typecheck && pnpm test && pnpm build
cp .dev.vars.example .dev.vars    # your own made-up secret
pnpm dev --port 8788              # another port if the first instance is running
```

## Before deploying

`wrangler.jsonc` sets `workers_dev: true` and defines no routes or bindings, so a real deploy publishes the Worker on your `workers.dev` subdomain.

- Set the production secret with `wrangler secret put WEBHOOK_SECRET` from a trusted machine. Until it is set, `/webhook` answers 503.
- Never commit `.dev.vars` or `.env` files.

## What the tests do NOT prove

- **Idempotency.** A repeated `event_id` gets the same reply only because the reply is deterministic. There is no state and duplicates are not tracked. Before connecting a real messenger, define how retries are handled, how long IDs are retained and what happens on a failure between sending and recording; if needed, use Cloudflare D1 with a unique event key.
- **Sender authenticity.** A synthetic Bearer token is not the same as verifying a real messaging provider, which has its own mechanism (signature, secret token and so on).
- **Production.** Local `workerd` and `vitest` are not Cloudflare: limits, networking, secrets and bindings can only be checked after a deploy.
- **Release.** A local `pnpm build` is a dry run: it does not prove that a deploy will succeed with real permissions.

## License

[MIT](LICENSE)
