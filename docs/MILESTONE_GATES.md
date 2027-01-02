# Milestone gates (DRAFT for owner review)

- **Status:** Approved with conditions (decision D1, 2026-10-23). The conditions are in "D1 approval conditions" below. D2 to D10 remain open. Approval is binding only as recorded here (ADR 0007, "Milestone gates"; `AGENTS.md`, "Scope boundaries"). Decision marker: `TODO(owner D1)`, resolved.
- **Scope of this file:** gates for M0 to M8 only. It does not start any milestone.
- **ADR 0007 acceptance is separate.** Approval of this document (D1) is not acceptance of ADR 0007. Acceptance is decision D10, which is required before M8 and is not a precondition for M0.

## D1 approval conditions

1. **D9 covers both validators.** The M4 decision D9 covers the OpenAPI 3.1.1 validator and the JSON Schema validator. Both must have compatibility verified, exact versions pinned, and their choices recorded in an ADR before M4 passes. This is recorded in the D9 row and in M4.
2. **Clean-clone prerequisites are milestone-specific.** Each milestone lists its own prerequisites. A gate must be reproducible from a clean clone plus those documented prerequisites, with no undocumented local state. The blanket prohibition on `.env` and ignored files is removed. Where a milestone legitimately needs local configuration or generated state, it names that input and how it is produced. This is recorded in the Conventions and in each milestone's "Prerequisites" line.

D1 approval unblocks the start of M0 only after both conditions are recorded in this document. Both are recorded in this revision. M0 has not started, and it requires a separate owner go-ahead.

## Conventions (apply to every milestone)

- A gate passes only when its command exits 0 (or its stated condition holds) in a **clean clone** of the milestone branch, reproducible from that clone plus the milestone's documented prerequisites, with no undocumented local state.
- Each milestone's "Prerequisites" line names any local configuration or generated state it needs and how it is produced. Ignored files and local `.env` files are not forbidden in general; they are allowed only where a milestone names them.
- Record the real command output. A gate is never marked passed by assertion.
- Versions named as "candidate" are not pinned. Each is verified, approved, and recorded at its milestone before it appears in any configuration.
- Every open owner decision is listed in the "Open owner decisions" table (D1 to D10) and carries an inline marker of the form `TODO(owner D#)`.
- Each decision has a "Must resolve before" milestone. A decision may stay open until that milestone. Only D1 must be resolved before M0 starts. No other decision blocks M0.

## M0: Repository skeleton

**Scope (only):** Go module under `backend/`, version entry point, its tests, a Makefile with `check`, `build`, and `clean` targets, and a freshly written `.gitignore`. No router, database, web app, contracts, or documentation changes.

**Toolchain:** Go 1.27.3. Official SHA-256 confirmed from two official sources. Locally extracted under `~/toolchains/go1.27.3` (outside the repository). The `backend/go.mod` pin is made only after this approval.

**Prerequisites:** the Go 1.27.3 toolchain available as above. No `.env` and no other local state are inputs; all gates run from a clean clone of `feat/v2-m0`.

| Gate | Command or condition | Pass condition |
|---|---|---|
| G0.1 | `gofmt -l .` in `backend/` | No output |
| G0.2 | `go vet ./...` in `backend/` | Exit 0 |
| G0.3 | `go test -race -count=1 ./...` in `backend/` | Exit 0 |
| G0.4 | `make build` | `bin/api` produced |
| G0.5 | `./bin/api -version` | Exit 0; prints a non-empty version |
| G0.6 | `make check` in a clean clone | Exit 0 |
| G0.7 | Inspect tracked files | No legacy paths (`apps/`, `packages/`, `infra/docker`, `infra/compose`, `pnpm-*`, `turbo.json`, `.husky`), no `.env`, no archives, no `bin/` |

## M1: Configuration and logging

- Configuration is read from the environment and validated at startup. Missing or invalid required values exit non-zero and list every error. Tested.
- Structured JSON logging via `log/slog`. A test confirms secret values and request bodies are never logged.
- Gates: the M0 commands (G0.1 to G0.3, G0.6), plus the new tests passing.
- Prerequisites: M0 complete. Tests supply configuration through environment fixtures created by the tests; no local `.env` is required.
- `TODO(owner D2):` coverage threshold for `internal/config`. A 90% threshold has been proposed; it is not approved.
- `TODO(owner D3):` backend linter choice (for example golangci-lint) and its verified version. This decision covers the Go backend only. The web linter is a separate choice, decided at M5 under D5(c).

## M2: Health, readiness, PostgreSQL, goose baseline

- `GET /v1/health`: liveness. Returns 200 without any database dependency.
- `GET /v1/ready`: returns 200 when PostgreSQL is reachable and 503 when it is not. The 503 path is tested with an unreachable DSN in a test, not by stopping containers.
- Errors use RFC 9457 Problem Details (tested).
- goose: `up` from an empty database succeeds; `down` then `up` succeeds; `status` is clean. Migrations live in `backend/db/migrations/`.
- Integration tests run against a real PostgreSQL instance.
- Prerequisites: a PostgreSQL 17 instance (see D4) reachable through a DSN supplied in the environment. Tests create and drop their own databases or schemas and do not depend on pre-existing data. If a local `.env` is used, a committed `.env.example` documents its keys, and no real values are committed.
- `TODO(owner D4):` confirm the PostgreSQL 17 image and version. Provisional until verified against official support status (ADR 0004 amendment).
- goose version is a candidate and must be verified and pinned at this milestone.

## M3: sqlc

- `sqlc generate` followed by `git diff --exit-code` shows no change.
- One representative query, under `backend/db/queries/`, is tested against a real database.
- sqlc version is a candidate and must be verified and pinned at this milestone.
- Prerequisites: the M2 database. Generated sqlc output is committed and drift-checked as described in M4.

## M4: Contracts (generator spike)

- Spike: a minimal health contract written in OpenAPI 3.1.1, plus the JSON Schema for ping and pong.
- Generated-code drift gates. The generated paths are declared in the Makefile `contracts` target and are called `<generated paths>` below. In a clean clone, first remove those paths from the working tree, then regenerate, then check all four:
  - **Tracked outputs:** `git diff --exit-code -- <generated paths>` exits 0. Any changed tracked file fails the gate.
  - **Unexpected untracked files:** `git status --porcelain --untracked-files=all -- <generated paths>` prints nothing. This catches generated files that were never committed.
  - **Ignored outputs:** `git status --porcelain --ignored -- <generated paths>` prints nothing. Generated paths must not be covered by `.gitignore`.
  - **File set:** `git ls-files -- <generated paths>` equals the list of files the generator wrote. Any missing or extra file fails the gate.
- The generator writes only inside `<generated paths>`: `git status --porcelain --untracked-files=all` on the whole tree, after generation, shows no entry outside those paths.
- Prerequisites: pinned generators (see Candidates below) and the Makefile `contracts` target that declares `<generated paths>`.
- Validator decisions: `TODO(owner D9):` D9 covers both the OpenAPI 3.1.1 validator and the JSON Schema validator. Before this milestone passes, each must have compatibility verified against OpenAPI 3.1.1 and the pinned generators, an exact version pinned, and its choice recorded in an ADR.
- Other gates:
  - Generated Go code compiles.
  - Generated TypeScript passes type checking.
  - The OpenAPI document validates with the pinned OpenAPI validator (D9).
  - The JSON Schema validates with the pinned JSON Schema validator (D9).
- Candidates, unverified for 3.1.1: oapi-codegen v2.8.0 (release notes state initial 3.1 support; Go 1.25 required) and openapi-typescript 7.13.0 (3.1 support not confirmed). Both must be verified and pinned here.
- **Fallback rule:** if the spike fails, the contract version stays 3.1.1 until a 3.0.3 fallback is recorded by ADR amendment. Never change the contract version silently.

## M5: Web (Next.js and TypeScript)

- `TODO(owner D5):` three separate web choices, each decided on its own and recorded in its own ADR after reviewing options:
  - (a) web package manager (pnpm or npm);
  - (b) web runtime validation library;
  - (c) web linter and its verified version.
  - Choosing one does not decide the others. The backend linter (D3) does not govern the web linter.
- Next.js version: candidate, pinned here after verification.
- Prerequisites: a Node.js version verified and pinned at this milestone; a committed lockfile. No local `node_modules` or build output is an input; install and build run from the clean clone.
- Gates:
  - Install from the lockfile with a frozen lockfile.
  - Type checking passes.
  - Linting passes, using the web linter chosen under D5(c).
  - Production build passes.
  - The page shows live `/v1/health` data through the generated client. Evidence captured as command or browser output.

## M6: Realtime (ping and pong only; flag off by default)

- **Dependency pinning is blocked.** `github.com/coder/websocket` must not be pinned in any file until all of the following are verified and recorded in this document:
  1. The module's latest non-retracted version, with its publication date, taken from the module's version list. Not yet verified. The newest version seen so far is v1.8.15, dated Jun 15, 2026, on the pkg.go.dev versions page; whether it is the latest non-retracted version is not confirmed.
  2. The `go` directive at that exact tag. Seen so far: `go 1.23` at tag v1.8.15, from the module's `go.mod` at that tag. Not yet confirmed for any later version.
  3. The reason pkg.go.dev reports the page as "not in the latest version of its module". Unresolved.
  4. The origin-pattern, read-limit, and ping APIs as documented for that exact tag.
  5. Owner approval of the pin.
- No authentication is implemented in this milestone. Protected operations fail closed.
- Prerequisites: the realtime library pin is blocked until the items below are recorded. Tests are self-contained and need no local state.
- Required tests (each must pass under `go test -race -count=1 ./...`):
  - Connection from a disallowed origin is rejected before upgrade.
  - The no-Origin-header case has an explicit, recorded decision and a test.
  - A frame over the size limit is rejected and the connection closed.
  - Idle connections are closed at the read deadline.
  - Writes have a deadline and a stalled writer does not block others.
  - Heartbeat: a missing pong closes the connection.
  - A full outbound queue disconnects the slow client; the broadcaster never blocks.
  - Shutdown cancels all connections within a bound.
  - No goroutine leaks after close (`goleak`).
  - With the flag off, the route is absent.
  - Inbound events are validated against the JSON Schema before dispatch.
  - An unknown event returns a typed error with no internal detail.
- `TODO(owner D6):` numeric limits (frame size, queue capacity, deadlines). Not yet set.

## M7: Infrastructure and CI

- Compose: a separate project name, separate named volumes, and a configurable host port defaulting to 55432. `docker compose config --quiet` exits 0.
- Legacy volumes and containers are not used or touched.
- CI runs on a clean checkout with jobs for backend, contracts (drift check), web, and compose.
- GitHub Actions are pinned to commit SHAs.
- Prerequisites: Docker available for the compose gate. Compose gates run from committed files. If a `.env` is needed, the gate uses a committed `.env.example`; a real `.env` is never a gate input.
- `TODO(owner D7):` confirm the CI runner image and any service containers for PostgreSQL.

## M8: Documentation and setup

- A fresh clone, following only the README, reproduces M0 to M7 gates.
- Prerequisites: a fresh clone of the milestone branch and the README. Nothing else.
- `TODO(owner D10):` accept ADR 0007 (change its status from "Proposed" to "Accepted"). This is a separate approval. The governance-set approval given on 2026-10-23 did not accept ADR 0007. This draft does not edit ADR 0007.
- Superseded ADRs remain marked.
- `TODO(owner D8):` location and name of the v2 decision log, established by owner approval. Until it exists, decisions are recorded in ADRs or as `TODO(owner)` markers (see `AGENTS.md`, "Working rules").

## M9: Authentication and profiles

Design: [ADR 0009](adr/0009-authentication-and-sessions.md) and [AUTH_AND_PROFILES.md](architecture/AUTH_AND_PROFILES.md). Slices, in order: slice 1 is email one-time codes, sessions, and profiles on the backend. Slice 2 is the frontend flows. Slice 3 is Google sign-in. Each slice needs its own review before the next starts.

- **Prerequisites:** M1, M2, M4, and M5 complete. A PostgreSQL 17 database (M2). `HOLORAA_AUTH_SECRET` generated by `make dev-env`. No real email credentials: development uses the fake provider.
- **Slice 1 gates:**
  - Migration up, down, and up again from an empty database.
  - Database-backed tests for codes, sessions, CSRF and Origin, profiles, and logging (see the test plan in AUTH_AND_PROFILES.md section 9).
  - Contract conformance: each new response is checked against `contracts/openapi.yaml`.
  - Generated client has no drift (`make contract-check`).
  - `make check-all` passes, and `make e2e` passes with the status page unchanged.
- **Slice 2 gates** (not started): sign-in, code entry, profile setup, and session-aware navigation in the browser, with loading, error, and expired-session states.
- **Slice 3 gates** (not started): Google sign-in with verified ID tokens, state and nonce checks, and the account-linking rules in ADR 0009.
- D11 is split. The rate-limit defaults are approved (20 sends and 30 failed verifications per client address, plus the per-email controls). Retention periods and the trusted-proxy policy remain `TODO(owner D11)` and are listed in ADR 0009 and AUTH_AND_PROFILES.md section 11.

## P0.3: Realtime reliability (PROPOSED, not approved)

> **Proposal for owner review.** Nothing in this section is binding until the owner approves it. It does not change any gate above.

Scope: make one-to-one messaging reliable across reconnects, devices, and sessions. Slices, in order, each reviewed before the next: 0 CI; A two-browser baseline tests; B session-bound tickets and connection termination; C missed-message recovery on reconnect; D delivered-up-to-sequence; E cross-device read sync; F ticket `Retry-After` handling and a per-user connection cap; G acknowledgement-before-send-response race (only if A reproduces it); H structured observability.

- **Prerequisites:** P0.1 and P0.2 merged to `main`. PostgreSQL 17 via `make db-up`. Development `.env` from `make dev-env`. The two-browser tests also need a pinned `@playwright/test` and its browser, installed from the committed lockfile.
- **Gates:**
  - G-P0.3.1: CI runs `make check`, `make test-db`, `make web-check` and `make contract-check` on every pull request, with actions pinned to commit SHAs. All pass.
  - G-P0.3.2: Generated code has no drift (sqlc output and the web API client), enforced by CI.
  - G-P0.3.3: The two-browser acceptance suite passes against the local stack: sent, delivered and read between two live clients; offline catch-up; multi-tab read sync; sign-out closing the live connection; API restart recovery; ticket rate-limit recovery; read sync with receipts off.
  - G-P0.3.4: Tickets are bound to a session. Signing out, or session expiry, closes only that session's connections (close code 4401). Other sessions of the same user stay connected. Covered by database-backed tests.
  - G-P0.3.5: After a reconnect, missed messages in open conversations appear once, with no duplicates.
  - G-P0.3.6: Delivered-up-to-sequence marks only the caller's incoming messages, never their own, and is monotonic and idempotent. Messages loaded over HTTP while offline receive delivery acknowledgements.
  - G-P0.3.7: Read state syncs to the reader's own other devices even with read receipts off. The peer receives no read event when receipts are off.
  - G-P0.3.8: The ticket limit stays at 10 per minute. The client waits for `Retry-After` before retrying.
  - G-P0.3.9: Origin validation, single-use tickets and authorization checks are unchanged and still tested.
  - G-P0.3.10: Every migration runs up, down and up again from an empty database, and has a written rollback plan.
  - G-P0.3.11: New logs and counters contain no personal data, message content, tokens or cookies.
- **Out of scope:** typing indicators, presence, reactions, attachments, calls.
- `TODO(owner):` approve or amend this section.

## M10: Chat polish and profile pictures

Approved by the owner in chat on 2026-12-26 and merged in PR #22. It allows profile pictures only; other media stays out of scope.

- **Scope:** navy colour refresh; end-to-end encryption notice at the start of a chat; profile pictures as built-in characters or an uploaded photo ([ADR 0012](adr/0012-profile-pictures.md)).
- **Prerequisites:** ADR 0011 (encryption) merged. PostgreSQL 17 via `make db-up`.
- **Gates:** `make check-all` passes; migration 00009 runs up, down and up; uploads are checked for CSRF, size and type by database-backed tests; before and after screenshots of the chat.
- **Out of scope:** typing indicators, replies, reactions, per-chat themes, disappearing messages, attachments.

## M11 to M20

The owner approved the order on 2026-12-26; it is in [ROADMAP.md](product/ROADMAP.md). Gates for each are written here, and approved, before its code starts. Every one needs `make check-all`, the two-browser tests, database tests for new routes (access, blocks, limits) and, for UI, desktop and phone screenshots.

## M11: Navigation and profiles

Approved by the owner in chat on 2026-12-26.

- **Scope:** Chats, Requests, Notifications and Profile navigation; profiles open from chats, requests and notifications; in-app notifications (followers, requests, accepted requests); navy landing page.
- **Gates:** `make check-all` and the two-browser tests pass; database tests cover notification access, CSRF and blocking; desktop and phone screenshots.
- **Out of scope:** typing, presence, replies, reactions (M12); push notifications (M14).

## M12a: Full-screen layout

Approved by the owner in chat on 2026-12-26.

- **Scope:** full-height layout without the top bar; chat header and people circles; empty states; profile header with follower counts; one divider for unencrypted messages.
- **Gates:** `make check-all` and the two-browser tests pass; database test covers follower counts; desktop (1280) and phone (390) screenshots.
- **Out of scope:** presence (M12b), notes (M12c), posts or feeds.

## M12b: Chat feel

Approved by the owner in chat on 2026-12-26.

- **Scope:** typing, online and last seen (shared only between accepted, unblocked chats, and only while both share it), reply, encrypted reactions, read receipt and last seen switches.
- **Gates:** `make check-all` and the two-browser tests pass; database tests cover reaction access, blocking and the setting; desktop and phone screenshots.
- **Out of scope:** notes (M12c), temp chat (M13).

## M12c: Notes

Approved by the owner in chat on 2026-12-26.

- **Scope:** one 60-character note per person for 24 hours, seen only by accepted, unblocked chats; tapping it starts a reply in chat. Notes are not end-to-end encrypted and the editor says so.
- **Gates:** `make check-all` and the two-browser tests pass; database tests cover audience, block and expiry; desktop and phone screenshots.

## M12d: Chat delight

Approved by the owner in chat on 2026-12-26.

- **Scope:** typing character, swipe to reply, hold and double-tap to react, message sounds with a per-device switch, unread count in the tab, security code behind a button. Web only.
- **Gates:** `make check-all` and the two-browser tests pass, with touch gestures covered on a phone-sized browser.

## M13: Temp chat

Approved by the owner in chat on 2026-12-26.

- **Scope:** either person switches temp chat on in an accepted chat; messages sent while it is on are deleted for both when either leaves, at once on leaving the screen, after 1 minute when the app is hidden or the connection drops. Messages are not marked read while the tab is hidden.
- **Gates:** `make check-all` and the two-browser tests pass; database tests cover leave, return within the minute, strangers and restart.
- **Changed 2026-12-26 (owner approved):** like Instagram, a message is deleted only once the recipient has seen it (private read marker, so it works with read receipts off) and either person leaves or switches temp chat off. Unseen messages wait, and are deleted after 24 hours. A restart deletes seen ones only.

## M14: Installable and notifications

Approved by the owner in chat on 2026-12-26 ("complete all phases step by step").

- **Scope:** web app manifest and icons, service worker with an offline screen (no caching of pages or messages), Web Push notifications with no content, sent only to people not in front of Holoraa, ending with the session. Free hosting tier: the API can be slow to wake.
- **Gates:** `make check-all` and the two-browser tests pass; database tests cover ownership, the host allowlist and sign-out; review before commit.

## M15: Sign-in, settings, chat essentials and Holories

Approved by the owner in chat on 2026-12-26 (plan: icon, password sign-in, settings and themes, chat essentials with pull-up temp chat, Holories, kept moments). One pull request each.

- **Gates:** `make check-all` and the two-browser tests pass; phone and desktop screenshots inspected; review before commit for sign-in, migrations and contract changes.

## M19a: Chat that feels alive

Approved by the owner in chat on 2026-12-27.

- **Scope:** logo loading screen, new text and heading fonts (the logo is unchanged), theme and wallpaper notices in the chat, themes that colour the whole chat, any emoji as a reaction, and a long chat that stays smooth. Notices are not end-to-end encrypted and the privacy page says so.
- **Gates:** `make check-all` and the two-browser tests pass; database tests cover strangers, repeated changes and trimming; a 500-message chat loads without the view jumping; phone and desktop screenshots; review before commit.

## M19b: Nicknames and one details panel

Approved by the owner in chat on 2026-12-27.

- **Scope:** a nickname for the other person in a chat, seen by both, and one panel for nickname, theme, wallpaper, temp chat, Our Holorie, pin, mute and block. Nicknames are not end-to-end encrypted and the privacy page says so. Security messages keep using the person's own name.
- **Gates:** `make check-all` and the two-browser tests pass; database tests cover strangers, blocks, length and control characters; phone and desktop screenshots; review before commit.

## M19c: Calls people trust

Approved by the owner in chat on 2026-12-27.

- **Scope:** a line in the chat for each call with Call back, a call bar that shrinks, a weak-connection warning measured in the browser, and clearer screen-share status. The server still can't tell whether video was used.
- **Gates:** `make check-all` and the two-browser call test pass; database tests cover each outcome and deletion after 60 days, as the privacy page promises; review before commit.

## M19d: Fuller profile, Holories and Orbit

Approved by the owner in chat on 2026-12-27.

- **Scope:** one set of words (Circle, Added you, You added); a profile with your note, Circle and links to kept moments; notes and online state in Holories and on profile cards. No new server data: each screen shows only what that person could already see.
- **Gates:** `make web-check` and the browser suite pass; phone and desktop screenshots checked.

## M19e: Photos and voice notes

Approved by the owner in chat on 2026-12-27.

- **Scope:** photos and voice notes in accepted chats, encrypted in the browser, stored in Cloudflare R2, deleted with the message or after 30 days unless kept (ADR 0015). Hidden until the bucket is configured.
- **Gates:** `make check`, `make test-db`, `make contract-check` and `make web-check` pass; the browser suite passes with a stand-in bucket, covering a failed upload, an outsider, deletion and location data removal; one independent review; phone and desktop screenshots checked. After the owner adds the key: send a photo and a voice note on the live site.

## M19f: Chat edges and a video call button

Asked for by the owner in chat on 2026-12-27.

- **Scope:** messages and the composer use the full chat width again; a video call button beside the voice one. It turns on the caller's camera once connected, never the other person's. Call limits are unchanged (ADR 0014).
- **Gates:** `make web-check` and the browser suite pass; phone and desktop screenshots checked.

## M19g: Calls connect faster

A fix for calls stuck on "Connecting", reported by the owner on 2026-12-27.

- **Scope:** the signed call description is sent shortly after the first relay route instead of waiting up to 5 seconds for all of them. The server logs how far a call got and why it ended, never who was in it. Encryption, signing and relay-only are unchanged.
- **Gates:** `make check`, `make test-db`, `make web-check` and the browser suite pass; the owner completes a real call through the relay.

## M19h: Call screen, sounds and quality

Asked for by the owner on 2026-12-27.

- **Scope:** a whole-page call screen with the caller's own camera while a video call rings (nothing is sent until connected); louder rings and a pop on pick-up and end; 720p camera at 1.5 Mbit/s with voice given priority; the callee prepares its connection as soon as the server took the answer, and a relay route over UDP is preferred. Signing, relay-only, credentials after acceptance and the minute caps are unchanged (ADR 0014). The composer's stray rounded corner is gone.
- **Gates:** `make web-check` and the browser suite pass; phone and desktop screenshots checked; the owner completes a real call.

## M19i: Floating message box and smooth replies

Asked for by the owner on 2026-12-27, with WhatsApp Web as the reference.

- **Scope:** the message box floats on the wallpaper as one card; the message being answered opens and closes inside it with a short motion; quotes show whose message it is by name and colour; time and ticks sit inside each bubble; a shrunk call is one slim row and the chat moves down for it. Motion is off when the device asks for less. No server or encryption change.
- **Gates:** `make web-check` and the browser suite pass; phone, desktop, dark and light screenshots checked.

## M20a: Reports

Approved by the owner on 2026-12-27, before Discover, groups and people nearby.

- **Scope:** report a person from their profile, a chat or a message; a reason, an optional note and up to five of their messages that the reporter ticks; an offer to block; a page only the owner's account can open; an email that names nobody; deletion after 90 days. ADR 0011 says what leaves the encryption.
- **Not in it:** suspending an account. The owner reads reports, but has no button to act on an account yet.
- **Gates:** `make check-all`, `make test-db` and the browser suite pass; a second person cannot open the page; the owner sets `HOLORAA_OWNER_USER_ID` in Render.

## M20b: Call check code

Approved by the owner on 2026-12-27.

- **Scope:** six pictures on the call screen that both people can compare; voice packets of one size, without the unencrypted loudness header. No server or contract change. ADR 0014 has the details and limits.
- **Gates:** `make web-check` and the browser suite pass; in a real two-browser call both screens show the same code and every voice packet has the same size.

## M21a: Groups, server and encryption

Approved by the owner on 2026-12-27. ADR 0016 has the design and its limits.

- **Scope:** groups of up to 12 people on the server, the contract, and the phone's rules for signed member lists, recipients and the encrypted name and picture. Nothing in the app uses them yet: the screens are M21b.
- **Gates:** `make check-all` and `make test-db` pass; the browser suite still passes for direct chats; tests show that a non-admin, an outsider or the server cannot add anyone, that someone invited or removed reads nothing, and that a full group's longest message fits.

## M21b: Groups, screens

Approved by the owner on 2026-12-28.

- **Scope:** create a group, name and picture, invitations, members and admins, leave and mute, sender names, "seen by", reporting a member, and the privacy page. ADR 0016 has the design.
- **Gates:** `make web-check` passes; the browser suite passes; three browsers create, use and leave a group, re-add someone, and carry on after the creator's keys change; an invited person reads the name only after joining.
- **Known limits:** only people the creator already chats with can be picked. A phone moves past member lists it cannot check only to one signed by an accepted key of an admin it already knew; otherwise it stays on the older list. No list is signed except when an admin makes a change, so after an admin's keys change, someone who had not yet opened the group may wait for the next change to get in.

## M20c: Suspend account

Approved by the owner on 2026-12-28.

- **Scope:** the owner suspends or unsuspends the account a report is about. Suspending ends its sessions, live sockets and notifications and refuses sign-in, told only to someone who proved they own the account. Profile and messages stay.
- **Gates:** `make check`, `make test-db`, `make contract-check` and `make web-check` pass. Only the owner can do it, not to themselves; both sign-in ways are refused and work again after.
- **Known limit:** a suspended person can't sign in to delete their account, so they have to ask the owner.

## M22a: Hangouts, server

Approved by the owner on 2026-12-27 (M22). ADR 0017 has the design and its limits.

- **Scope:** one drop-in room per group for up to 4 people, its signalling, relay credentials and monthly traffic cap. Nothing in the app uses it yet: the screens are M22b.
- **Gates:** `make check-all` and `make test-db` pass; tests show that only active members can join or hear of a hangout, that a fifth person is refused, that people with a block between them are never connected, and that the cap refuses joins.

## M22b: Hangouts, screens

Approved by the owner on 2026-12-27 (M22).

- **Scope:** the button and the "hanging out" bar in a group, the join screen with camera preview and "Join muted", the room with voice, video and one screen share, the slim bar while chatting, and the privacy page.
- **Gates:** `make web-check` and the browser suite pass; three browsers join one hangout with voice and video between every pair, shrink, send a message and leave.

## Landing redesign

- **Approved by the owner:** 2027-01-02, ahead of M23b. Web only: landing, sign-in, create-account and reset pages.
- **Scope:** four pull requests: (1) hero and "follow one message" story with a truthful feature list; (2) live system status from a new web route, no visitor data stored; (3) photos and app videos; (4) sign-in and account screens, with no change to authentication behaviour.
- **Gates:** `make web-check`; landing markup tests; password and session browser tests for (4); screenshots at desktop and phone width, reduced motion, no content-security-policy errors. No new npm dependency.

## M26: Holoshots, server

Status: proposed. ADR 0018 has the design and its limits. The screens are a separate step.

- **Scope:** send a photo as view-once in a one-to-one chat, open it once, tell both people, remove its content and file, and let an unopened one go after 7 days. Nothing in the app uses it yet.
- **Gates:** `make check`, `make test-db` and `make contract-check` pass; tests show that a race gives exactly one link, that the sender, outsiders and blocked people are refused, that the ordinary read link refuses it for everyone, that the content is gone for both afterwards, that the sweep waits for the read link, and that groups and Our Holorie refuse it.
- **Known limits:** screenshots, another camera and a changed app can still save the photo. A download that fails after opening is not repeated.

## Out of scope for every gate

- Publication of v2 to GitHub `main`, including any clean-history replacement. This is a separate owner decision.
- Authentication, messaging, groups, communities, media, notifications, moderation, Redis, FastAPI, LiveKit, and any product feature.

## Open owner decisions

Each row maps to the inline `TODO(owner D#)` markers above. "Must resolve before" is the first milestone whose gates cannot pass without the decision. Only D1 applies before M0.

| ID | Decision | Must resolve before | Can stay open until | Inline marker |
|---|---|---|---|---|
| D1 | Approve or amend this gates document | M0 starts | Approved with conditions (see "D1 approval conditions") | Status line (`TODO(owner D1)`, resolved) |
| D2 | Coverage threshold for `internal/config` | M1 gates pass | M1 | M1 |
| D3 | Backend (Go) linter choice and its verified version | M1 gates pass | M1 | M1 |
| D4 | PostgreSQL 17 image and version | M2 gates pass | M2 | M2 |
| D5 | Web tooling, three separate choices: (a) package manager, (b) runtime validation library, (c) web linter | M5 gates pass | M5 | M5 |
| D6 | Realtime numeric limits (frame size, queue capacity, deadlines) | M6 gates pass | M6 | M6 |
| D7 | CI runner image and service containers | M7 gates pass | M7 | M7 |
| D8 | Location and name of the v2 decision log | M8 gates pass | M8 | M8 |
| D9 | M4 validators, covering both the OpenAPI 3.1.1 validator and the JSON Schema validator: compatibility verified, exact versions pinned, choices recorded in an ADR | M4 gates pass | M4 | M4 |
| D10 | Acceptance of ADR 0007 (status "Proposed" to "Accepted"); separate from D1 | M8 gates pass | M8 | M8 |
| D11 | Retention periods and the trusted-proxy policy for authentication (the rate-limit defaults are approved) | Retention: before M9 slice 1 is merged. Trusted proxy: before any production deployment behind a proxy. | M9 | M9 |

Notes:
- D3 (backend linter) and D5(c) (web linter) are independent. Choosing one does not choose the other.
- The M6 `coder/websocket` pin is not a decision row. It is a verification block under M6.
