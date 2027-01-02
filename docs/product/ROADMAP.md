# Roadmap — Holoraa

- **Status:** Order approved by the owner on 2026-12-26. Each milestone gets its own short plan and approval before code.
- **Implemented vs planned:** "Shipped" is in `main`. Everything under "Next" is planned, not built.

## Shipped

- Email one-time-code sign-in, sessions, profiles, search, follow and block.
- One-to-one chat over WebSocket: message requests, delivery and read receipts, offline catch-up.
- End-to-end encrypted messages ([ADR 0011](../adr/0011-end-to-end-encryption.md)).
- Delete a message for both people; delete your account.
- Navigation, message requests screen, in-app notifications and tappable profiles.
- Profile pictures and the navy refresh ([ADR 0012](../adr/0012-profile-pictures.md)).

Not done from authentication: Google sign-in (M9 slice 3).

## Next, in order

| Milestone | What you get | Depends on / notes |
|---|---|---|
| M12a Full-screen layout | No empty space, Instagram-style header and people circles, fuller profile | Web, plus follower counts |
| M12b Chat feel | Typing, online and last seen, reply, encrypted reactions, privacy settings | Last seen is on by default and can be hidden, both ways |
| M12c Notes | 60-character note above your circle, gone after 24 hours, seen by accepted chats only | Not end-to-end encrypted, and the screen says so |
| M12d Chat delight | Typing character, swipe to reply, hold to react, sounds, unread count in the tab | Web only |
| M13 Temp chat | Messages deleted for both once seen and either person leaves; unseen ones after 24 hours | Cannot stop screenshots, and the screen says so |
| M14 App-like and reliable | Install on phone, push notifications with no message text, instant reopen, clear offline state | `TODO(owner)`: paid always-on hosting (the free tier sleeps) |
| M15 Photos and voice notes | Encrypted in the browser before upload; built in M19e | Cloudflare R2 (ADR 0015); needs the bucket and its key |
| M16 Voice calls | 1:1 calls: ring, accept, mute, end, missed call | Needs M14 to ring a closed app. `TODO(owner)`: TURN relay provider |
| M17 Video calls | Camera on and off, switch camera | Builds on M16 |
| M17b Screen share | Share a screen or window inside a call, clear "you are sharing" bar, one-tap stop | Starts from desktop browsers only; phones can watch |
| M18 Groups | Small encrypted groups with admins | Needs its own encryption design and a size cap |
| Character builder | Make your own character: face, colour, hair, accessories | Used everywhere, including the typing pop-up. Position in the order: `TODO(owner)` |
| M19 Safety and account | Report, mute, data export, age rule, history on a new device | Must land before M20 |
| M20 People nearby | Opt-in suggestions from a rough area | Safety rules below |
| M21 Spaces | Servers, text and voice channels, invites, roles | Builds on groups and calls |
| Later | Group calls and group screen share, personal rooms | Group calls need a media server (LiveKit) |

Changed by the owner on 2026-12-27. The order is now: reports (M20a), call check code and constant voice size (M20b), groups (M21), drop-in hangouts in groups (M22), avatars: people and Holo beings (M23), a page suggesting new people, on by default with a switch (M24), people nearby as a list (M25). Later, each with its own plan: view-once Holoshots and 24-hour Holos (for everyone who added you), a map of friends, spaces, the landing page. This replaces the order and numbers from M18 on in the table above. Changed again on 2027-01-02: the landing, sign-in and account page redesign comes now, ahead of Holo beings. Still no public posts, feeds, likes or public counts.

## Rules for risky features

- **Calls:** browser WebRTC signalled over the existing WebSocket. Each side signs its call fingerprint with its device identity key. Only accepted chats can call. Calls use the relay by default so IP addresses are not exposed.
- **Temp chat:** the server hard-deletes seen messages when someone leaves; a closed tab is caught on disconnect. Unseen messages are removed by a 24 hour sweep.
- **People nearby:** off by default; visible only while the screen is open and only to others opted in; location rounded to about 5 km in the browser before sending; no distance or history; blocked people invisible; contact still goes through requests; 18+ with a legal check (India DPDP) before it is switched on; behind a server flag.

## How each milestone ships

One branch and one pull request from fresh `main`, no stacking. `make check-all`, the two-browser tests and, for UI, screenshots pass first.
