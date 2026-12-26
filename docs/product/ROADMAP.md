# Roadmap — Holoraa

- **Status:** Order approved by the owner on 2026-12-26. Each milestone gets its own short plan and approval before code.
- **Implemented vs planned:** "Shipped" is in `main`. Everything under "Next" is planned, not built.

## Shipped

- Email one-time-code sign-in, sessions, profiles, search, follow and block.
- One-to-one chat over WebSocket: message requests, delivery and read receipts, offline catch-up.
- End-to-end encrypted messages ([ADR 0011](../adr/0011-end-to-end-encryption.md)).
- Delete a message for both people; delete your account.
- Profile pictures and the navy refresh ([ADR 0012](../adr/0012-profile-pictures.md)).

Not done from authentication: Google sign-in (M9 slice 3).

## Next, in order

| Milestone | What you get | Depends on / notes |
|---|---|---|
| M11 Navigation and profiles | Chats, Requests, Notifications, Profile bar; tap any person to see their profile; navy landing page | Reuses the existing profile popup and accept/decline actions |
| M12 Chat feel | Typing, online and last seen, reply, reactions, unread and privacy settings | The API already tracks typing and presence; the web does not show them yet. Replies and reactions are encrypted |
| M13 Temp chat | Messages deleted for both when either person leaves, read or not | Cannot stop screenshots, and the screen says so |
| M14 App-like and reliable | Install on phone, push notifications with no message text, instant reopen, clear offline state | `TODO(owner)`: paid always-on hosting (the free tier sleeps) |
| M15 Photos and voice notes | Encrypted in the browser before upload | `TODO(owner)`: file storage provider |
| M16 Voice calls | 1:1 calls: ring, accept, mute, end, missed call | Needs M14 to ring a closed app. `TODO(owner)`: TURN relay provider |
| M17 Video calls | Camera on and off, switch camera, screen share | Builds on M16 |
| M18 Groups | Small encrypted groups with admins | Needs its own encryption design and a size cap |
| M19 Safety and account | Report, mute, data export, age rule, history on a new device | Must land before M20 |
| M20 People nearby | Opt-in suggestions from a rough area | Safety rules below |
| Later | Group calls, spaces, rooms, notes, stories | Group calls need a media server (LiveKit) |

## Rules for risky features

- **Calls:** browser WebRTC signalled over the existing WebSocket. Each side signs its call fingerprint with its device identity key. Only accepted chats can call. Calls use the relay by default so IP addresses are not exposed.
- **Temp chat:** the server hard-deletes; a closed tab is caught on disconnect, with a 24 hour sweep as backstop.
- **People nearby:** off by default; visible only while the screen is open and only to others opted in; location rounded to about 5 km in the browser before sending; no distance or history; blocked people invisible; contact still goes through requests; 18+ with a legal check (India DPDP) before it is switched on; behind a server flag.

## How each milestone ships

One branch and one pull request from fresh `main`, no stacking. `make check-all`, the two-browser tests and, for UI, screenshots pass first.
