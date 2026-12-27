# ADR 0015: Photos and voice notes

- Status: Proposed (owner acceptance pending)
- Date: 2026-12-27

## Context

Chats are end-to-end encrypted (ADR 0011), so files must be too. Our host allows 5 GB of outgoing traffic a month and may suspend a free service that moves files, so files cannot pass through the API. Cloudflare R2 charges nothing for downloads and is free up to 10 GB stored, one million writes and ten million reads a month, with no hard stop after that.

## Decision

- The browser encrypts each file with its own random AES-256-GCM key, padded to 16 KB steps. The key, kind, dimensions, length and sound outline travel inside the encrypted message. The file is stored under the message's client ID, which the message encryption authenticates.
- Photos are redrawn as JPEG, at most 2048 pixels a side, before encryption. This drops location and other metadata. Voice notes are at most 5 minutes.
- The browser sends and fetches the encrypted bytes directly from R2, with links the API signs (AWS Signature V4, standard library). A link works for one minute, for one object and one method; an upload link is also signed for the exact size.
- Upload links: accepted, unblocked chats only, so nobody receives a file from a stranger. The API checks the object's size in the bucket before it accepts the message.
- Read links: the two people in the chat, while the message exists.
- Limits, below the free tier: 5 MB a file, 300 MB a person, 8 GB in all, 100 uploads and 2,000 read links a person a day, 20,000 and 100,000 for everyone. Space is counted in the database under a lock; daily counts are in memory and start again after a restart.
- Deleting a message, chat or account, or a temp chat ending, empties the file row's link to its message. A sweep every ten minutes deletes such objects, not before ten minutes after the upload link was issued, so an open link cannot put the file back. Files never sent go after an hour.
- Files go 30 days after their message unless it is kept in Our Holorie. The message stays and says the file is gone.
- Without the four R2 settings the feature is off and its buttons are hidden.
- The content policy allows connections to that one R2 host, and `blob:` images and audio for files this page decrypted.

## Consequences

- The server learns that a message has a file and its rough size. Cloudflare learns the IP address of whoever uploads or opens one. The two people do not learn each other's.
- A link that leaks works for up to a minute, and gives only encrypted bytes.
- A person who opened a file can save it.
- R2 does not document that it enforces a signed length. The size check before sending and the sweep cover it if it does not, except for the bytes stored in between.
- While the API sleeps, nothing is swept; it catches up when it wakes.
- The bucket needs a CORS rule for `PUT` and `GET` from the site's origin. It must stay private: no public address, no custom domain.
