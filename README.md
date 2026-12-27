# Holoraa

> One simple, safe place to talk, share, and hang out with the people who matter.

Holoraa (two a's at the end) is a private messaging app. No ads, no tracking, no algorithmic feed. Live at [holoraa.space](https://holoraa.space).

## What works today

- Sign in with a six-digit email code. No passwords.
- Profiles with a photo or a built-in character, search, follow and block.
- One-to-one chat in real time, with message requests, delivery and read receipts, and catch-up after being offline.
- End-to-end encrypted messages with a safety number to verify each other.
- Delete a message for both people, or delete your whole account.

Encryption limits are written down in [ADR 0011](docs/adr/0011-end-to-end-encryption.md): the server can see who talks to whom and when, a new device cannot read old messages, and it has not had an outside security review.

## What is next

| Milestone | What you get | Depends on / notes |
|---|---|---|
| M11 Navigation and profiles | Chats, Requests, Notifications, Profile bar; tap any person to see their profile; navy landing page | Reuses the existing profile popup and accept/decline actions |
| M12 Chat feel | Typing, online and last seen, reply, reactions, unread and privacy settings | The API already tracks typing and presence; the web does not show them yet. Replies and reactions are encrypted |
| M13 Temp chat | Messages deleted for both when either person leaves, read or not | Cannot stop screenshots, and the screen says so |
| M14 App-like and reliable | Install on phone, push notifications with no message text, instant reopen, clear offline state | `TODO(owner)`: paid always-on hosting (the free tier sleeps) |
| M15 Photos and voice notes | Encrypted in the browser before upload; built in M19e | Cloudflare R2 (ADR 0015); needs the bucket and its key |
| M16 Voice calls | 1:1 calls: ring, accept, mute, end, missed call | Needs M14 to ring a closed app. `TODO(owner)`: TURN relay provider |
| M17 Video calls | Camera on and off, switch camera, screen share | Builds on M16 |
| M18 Groups | Small encrypted groups with admins | Needs its own encryption design and a size cap |
| M19 Safety and account | Report, mute, data export, age rule, history on a new device | Must land before M20 |
| M20 People nearby | Opt-in suggestions from a rough area | Safety rules below |
| Later | Group calls, spaces, rooms, notes, stories | Group calls need a media server (LiveKit) |

Details: [docs/product/ROADMAP.md](docs/product/ROADMAP.md).

## How it is built

| Layer | Choice |
|---|---|
| API | Go modular monolith, chi, `github.com/coder/websocket` |
| Database | PostgreSQL 17, goose migrations, sqlc queries |
| Web | Next.js (App Router) and TypeScript, acting as the backend-for-frontend |
| Contracts | OpenAPI 3.1.1 ([contracts/openapi.yaml](contracts/openapi.yaml)) and JSON Schema for realtime events |
| Hosting | Render (web and API), Neon (PostgreSQL), Resend (email) |

```
backend/     Go module: cmd/, internal/, db/migrations/, db/queries/
web/         Next.js app; e2e/ holds the two-browser tests
contracts/   source of truth for HTTP and realtime
infra/       local PostgreSQL
docs/        product, architecture, decisions (ADRs), runbooks
```

The browser talks to the web server; the web server calls the API. Only the realtime socket is proxied straight through. Run one API instance: the realtime hub lives in its memory.

## Run it locally

Needs Docker, Go 1.27.3 and Node.js.

```bash
make db-up GO=/path/to/go          # PostgreSQL on port 5433, creates .env
make migrate-up GO=/path/to/go
set -a && . ./.env && set +a
(cd backend && /path/to/go run ./cmd/api serve) &
cd web && npm install && npm run dev   # http://localhost:3000
```

In development, sign-in codes are written to `.local/mail/` instead of being emailed.

## Checks

```bash
make check-all GO=/path/to/go      # Go, database tests, web and contract gates
cd web && npm run test:e2e         # two-browser tests (after make build and npm run build)
```

## Contributing

Read [AGENTS.md](AGENTS.md) first. Work on a branch, never on `main`; never rewrite history or force-push; keep tests and docs in step with code.
