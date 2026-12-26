# ADR 0012: Profile pictures

- **Status:** Accepted by the owner in chat on 2026-12-26 (M10).

## Decision

A profile picture is either a built-in character (a static SVG shipped with the
web app) or an uploaded photo stored in PostgreSQL.

- The browser centre-crops to 256x256 and encodes a JPEG.
- The API accepts only JPEG, at most 256 KiB and 256x256, and re-encodes it with
  the Go standard library, which removes EXIF data.
- One picture per user (`avatars`), deleted with the account. Each upload gets a
  new id, so responses are cached as immutable.
- `GET /v1/avatars/{id}` needs a session. Links to other sites stay refused.

## Why the database

The hosting plan's disk is wiped on restart, and an object store would add a
provider, a secret and a second deletion path.

## Limits

- Pictures are **not** end-to-end encrypted.
- Any signed-in user who has a picture's id can fetch it, including someone
  blocked after seeing it. Uploading again changes the id.
- ponytail: database storage; move to object storage if pictures dominate it
  (about 20 KiB each today).

## Rollback

Migration 00009 down clears uploaded-picture links and drops the table.
