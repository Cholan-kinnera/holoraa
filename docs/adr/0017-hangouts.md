# ADR 0017: Drop-in hangouts in groups

- **Status:** Proposed (owner acceptance pending). The feature and its size were approved on 2026-12-27.
- **Builds on:** ADR 0014 (calls) and ADR 0016 (groups). No new cryptographic primitive and no new service.

## Design

- Each group has one room for up to 4 people. It never rings.
- Every pair connects directly through the relay, as a call does. A media server would be needed for more people, and would be a separate decision with its own cost check.
- Whoever joined later sends the offer. Each side signs its session description with its device identity key, together with the group, both user IDs and both join IDs, so it cannot be replayed into another room or another visit.
- **The phone decides whom to connect to:** only people on the signed member list of ADR 0016. So a tampered server cannot add a listener.
- The server keeps rooms in memory only. It lets in active members, never connects two people with a block between them (and hides each from the other, as with messages), and passes the signed descriptions on without reading them.
- Someone who leaves the group or is suspended is put out within 5 seconds; a block applies at once. A lost connection keeps its place for 30 seconds. A stay lasts at most 60 minutes, as long as the relay credential, and they can join again.
- A person is in one hangout or one call at a time.

## In the browser

- A phone connects only to, and accepts descriptions signed only by, people it would encrypt a group message to: on the signed list, active, with an accepted key.
- A person joins muted or not, with or without a camera. One screen share at a time.
- When a connection a phone offered does not come up in 30 seconds, or drops, it joins again with a new join ID, at most twice until a connection has lasted a minute. It does not do so for a pair that never worked while others do.
- The list is checked again on every group change, and whoever is no longer on it is cut off, whatever the server says.
- A phone that was offline for 45 seconds, or slept, leaves instead of joining again by itself.

## Cost

The relay bills what each phone receives, once, with 1,000 GB a month free and shared with calls, which can use about 375 GB at their cap. Each stream may take at most 2.6, 1.6 or 1.1 Mbit/s with 2, 3 or 4 people inside, and the server counts every room as if it always did. Relay credentials are given only once a second person is inside, and someone left alone holding them is counted as if one other were still there. At 400 GB in a month (`HOLORAA_HANGOUT_GB_PER_MONTH`) joins are refused and rooms end; one person can use a tenth of that. That is about 74 hours of full rooms.

## What this does not protect

- The server knows who is in which hangout while it runs. It keeps only how much traffic each person used per month.
- The bitrate cap is applied by the sender's browser. A modified client could ignore it and push more through the relay until its credential is revoked.
- A restart or deploy loses who was inside; phones join again.
- There is no check code on the hangout screen. Compare safety numbers in the group's details to check a member's key.
- The limits of ADR 0014 and ADR 0016 apply here too.
