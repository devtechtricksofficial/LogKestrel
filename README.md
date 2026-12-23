# Tailboard
![CI](https://github.com/devtechtricksofficial/log-monitoring-dashboard-project/actions/workflows/ci.yml/badge.svg)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-22.18+-5FA04E?logo=nodedotjs&logoColor=white)
![React](https://img.shields.io/badge/React-19-087EA4?logo=react&logoColor=white)
![Fastify](https://img.shields.io/badge/Fastify-5-000000?logo=fastify&logoColor=white)
![MongoDB](https://img.shields.io/badge/MongoDB-8-47A248?logo=mongodb&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-17-4169E1?logo=postgresql&logoColor=white)

| Part       | Built with                                              |
| ---------- | ------------------------------------------------------- |
| Web app    | React, TanStack Query and Virtual, Tailwind CSS, Vite   |
| API        | Node.js, Fastify, Zod, Server-Sent Events               |
| Data       | MongoDB for logs and metrics, PostgreSQL for the rest   |
| AI         | Claude API (optional)                                   |
| Quality    | Vitest, Biome, GitHub Actions, Docker                   |

**Author:** [devtechtricksofficial](https://github.com/devtechtricksofficial)
A log monitoring platform: ship logs and metrics from your services, search them, tail them live, and get an incident when something crosses a limit. It covers the core of what an ELK + Grafana setup does, in one TypeScript codebase.

![Overview](docs/overview.png)
![Log explorer](docs/logs.png)
![Request timeline](docs/trace.png)

## Run it

You need Node 22.18+ and Docker.

```bash
npm install
cp .env.example .env
npm run db:up      # MongoDB and PostgreSQL
npm run seed       # demo accounts, alert rules, two days of history
npm run dev        # web on http://localhost:5173, API on :4000
```

Choose **Use the demo account**, then **Simulate an outage**: errors rise in the live tail, a rule fires, an incident opens, and it resolves itself once the outage ends.

Everything in one container instead: `docker compose --profile app up --build`, then open http://localhost:4000.

| Demo sign-in           | Password         | Can              |
| ---------------------- | ---------------- | ---------------- |
| `admin@tailboard.dev`  | `tailboard-demo` | everything       |
| `viewer@tailboard.dev` | `tailboard-demo` | look, not change |

## What it does

- **Log explorer**: search language, filters with counts, a histogram you drag to zoom, infinite scroll. Every view is a shareable URL.
- **Request timeline**: every service one request touched, in order, with the longest wait marked.
- **Explain this error** (optional): Claude reads the error with its related logs and suggests a cause and next steps.
- **Live tail** over Server-Sent Events, with the same search language.
- **Metrics**: CPU, memory, response time and throughput per service, with a crosshair shared by all charts.
- **Alerts** on log counts, error rate or metrics. The rule form shows the current value, so you can see whether it would fire. Optional Slack-compatible webhook.
- **Error grouping**: messages that differ only in ids and numbers count as one error.
- **[`tailboard-logger`](packages/logger/README.md)**: a dependency-free Node.js client that batches, retries and links requests across services.
- **Ingestion API** with per-service keys, for everything else.

```bash
curl http://localhost:4000/v1/logs \
  -H "Authorization: Bearer tb_…" -H "Content-Type: application/json" \
  -d '{"logs":[{"level":"error","message":"Charge failed","traceId":"abc","attributes":{"status":502}}]}'
```

Search syntax: `level:>=warn service:payments,checkout -host:web-2 @status:502 "timed out"`

### Turning on "Explain this error"

Put an API key from the [Claude Console](https://platform.claude.com) in `.env` as `ANTHROPIC_API_KEY` and restart. Know before you do:

- It sends the error and up to 60 related log lines to Anthropic. Passwords, tokens, email addresses and card numbers are masked first, but pattern matching can't catch everything.
- The model used requires 30-day data retention on Anthropic's side.
- Each new explanation is a paid request. Answers are saved and shared by all occurrences of the same error, and `AI_DAILY_LIMIT` (50) caps the total.

## Architecture

```mermaid
flowchart LR
  S[Your services<br/>tailboard-logger] -- "API key" --> I[Ingestion]
  I --> M[(MongoDB<br/>logs, metrics)]
  I --> B{{Event bus}}
  B -- SSE --> W[React app]
  A[Alert engine] -- "every 10 s" --> M
  A --> P[(PostgreSQL<br/>users, keys, rules, incidents)]
  A --> B
  W -- REST --> Q[Query API]
  Q --> M
  Q --> P
  Q -. "masked logs" .-> C[Claude API]
```

```
packages/logger   The npm client, tailboard-logger
packages/shared   Zod contracts and the search-language parser, used by both sides
apps/api          Fastify. src/modules has one file per feature, src/lib the shared plumbing
apps/web          React, TanStack Query and Virtual, Tailwind. Charts are hand-written SVG
```

### Decisions worth explaining

| Decision                               | Why                                                                                                                                                                                |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Two databases**                      | Logs are high-volume, schemaless and expire: MongoDB, with TTL indexes and a time-series collection for metrics. Users, keys and incidents need constraints and joins: PostgreSQL. |
| **One parser, two back ends**          | A query becomes an AST, then either a MongoDB filter or an in-memory predicate. Tests run the same queries through both, so search and live tail can't disagree.                   |
| **SSE, not WebSockets**                | Data only flows one way. SSE is plain HTTP, reconnects by itself and uses the normal session cookie.                                                                               |
| **Keyset pagination**                  | Page 500 costs the same as page 1, and new logs arriving don't shift the pages.                                                                                                    |
| **Store, then acknowledge**            | `202` is sent after the write, so an accepted log is a stored log.                                                                                                                 |
| **Sender-chosen log ids**              | A client that never saw the `202` sends the batch again. Logs already stored are skipped, so a retry never creates duplicates.                                                     |
| **One active incident per rule**       | Enforced by a partial unique index in PostgreSQL, so it holds even if several instances evaluate at once.                                                                          |
| **Bounded live streams**               | Bursts keep the newest 100 lines per flush and report how many were skipped, protecting server memory and the browser.                                                             |
| **Revocable sessions**                 | Random tokens, hashed in PostgreSQL, in an `HttpOnly` `SameSite=Strict` cookie. Unlike a JWT, signing out really ends the session.                                                 |
| **Logs are untrusted input to the AI** | They can contain text written by anyone. The model has no tools and is told to treat logs as evidence only, and its answer is shown as plain text, never as HTML.                  |
| **No server build step**               | Node strips the types and runs the TypeScript directly.                                                                                                                            |

### Limits, and what I'd do next

- The event bus is in-process. To run several API instances, put Redis pub/sub behind `EventBus`.
- Text search scans the messages in the selected time range. That's fine for millions of logs; beyond that, use a search index such as OpenSearch or Atlas Search.
- Dashboards aggregate raw logs. At high volume, add per-minute rollups.
- Timelines are built from logs, not spans, so they show when services spoke, not every call between them. OpenTelemetry ingestion would add that.
- Accounts are created by the seed script, which also adds the demo data. A user management screen and a clean first-run setup come next.

## Scripts

`npm test` (needs the databases; creates and drops its own) · `npm run lint` · `npm run typecheck` · `npm run build` · `npm run seed -- --reset` (**deletes all data** and seeds again)

## Before putting it online

Set `ADMIN_EMAIL` and `ADMIN_PASSWORD` before seeding (this also skips the public viewer account), use strong database passwords, serve over HTTPS with `COOKIE_SECURE=true`, and set `DEMO_MODE=false`.
