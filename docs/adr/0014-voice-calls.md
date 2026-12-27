# ADR 0014: One-to-one voice calls

- Status: Proposed (owner acceptance pending)
- Date: 2026-12-26

## Context

M17a adds voice calls between two people with an accepted chat. A direct peer connection shows each person the other's IP address, and a relay costs money once its free tier is used.

## Decision

- Media uses browser WebRTC. Each side signs its whole session description (SDP, with the DTLS fingerprints) with its device identity key, together with the chat, the call, both user IDs and, for an answer, the offer; the server relays it without reading it. A first contact pins the key it trusts, like a first message.
- Signalling is the `call.signal` WebSocket event. Live call state is in the API process's memory. The `calls` table holds only who called, when, and whether it was answered or declined; rows are deleted after 60 days.
- An accepted call with no answer within 45 s ends. Calls ring for 45 s, last at most 60 min, and end when a participant stays disconnected for 30 s (a ringing caller: at once) or when either blocks the other.
- Refusals to stranger, blocked, pending and disabled look the same ("unavailable"). Invites are limited to 10 per user per minute.
- Production is relay-only, so IP addresses stay hidden. Without a configured relay, production has calls off.
- The relay is Cloudflare TURN. Credentials last 1 hour, are issued at most twice per person per accepted call, and are revoked when the call ends.
- The free tier is 1,000 GB a month, then $0.05 per GB, with no hard stop. The server therefore caps answered minutes per calendar month (`HOLORAA_CALL_MINUTES_PER_MONTH`, default 10000), and 1000 per caller so one pair cannot use everyone's. Deleting an account keeps the minutes, without names.

## Consequences

- A restart or deploy ends live calls. The API stays a single instance.
- After a crash, an open call counts at most 60 minutes, and credentials expire on their own.
- Residual risk: a participant could push extra data through the relay with their credential until it is revoked or expires. The minute cap does not measure bytes.

## Video and screen sharing (M17b)

Every call negotiates one empty video slot, so turning a camera or screen share on replaces its track with no new signalling or server change. A data channel on the same encrypted connection says which of the two it holds. The sender caps video at 1.5 Mbit/s, camera (raised from 0.8 on 2026-12-27 for 720p) and screen alike: with both people sending for all of the 10,000-minute cap that is about 225 GB a month, or 450 GB if traffic between the two relays is counted twice, inside the free 1,000 GB. The cap is applied by the sender's browser; a modified client could ignore it.
