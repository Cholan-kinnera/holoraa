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

Every call negotiates one empty video slot, so turning a camera or screen share on replaces its track with no new signalling or server change. A data channel on the same encrypted connection says which of the two it holds. The sender caps video at 2.5 Mbit/s, camera and screen alike (raised from 0.8 on 2026-12-27 for 720p, and from 1.5 on 2026-12-28 for quality; a slow link keeps a shared screen sharp and a camera balanced): with both people sending for all of the 10,000-minute cap that is about 375 GB a month, or 750 GB if traffic between the two relays is counted twice, inside the free 1,000 GB. The cap is applied by the sender's browser; a modified client could ignore it.

## Check code and even voice packets (M20b)

- **Check code:** the call screen shows six pictures, by itself on a voice call and behind the lock (with a hint at the start) while a camera or screen is shown. They are made from the two signed descriptions as sent, so from both identity keys and both connection fingerprints. A first contact pins whatever key the server hands over, and this is how two people find out it was the wrong one: someone in the middle has a different pair with each of them. Six pictures out of 64 are 36 bits, which a fast hash could be searched for while the call connects, so each try costs 1,000,000 rounds of PBKDF2 (about 2^56 hashes in all). That holds only within the 30 seconds a call may take to connect, and only if people compare the code by voice.
- **Even voice packets:** each browser sends Opus at a constant bitrate with no silence gaps, and without the audio-level header, which WebRTC leaves unencrypted. Otherwise the relay could see the rhythm of speech. Each side sets this for what it sends, by editing the description it received after checking its signature. Measured on 2026-12-27 in Chromium and Firefox with sound switching on and off; not yet in Safari.
- **Left over:** the relay still sees that a call happens, its length, and when a camera is on. Video packets still vary in size. The bitrate can change with the connection.
