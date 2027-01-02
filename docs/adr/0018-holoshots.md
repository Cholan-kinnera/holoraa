# ADR 0018: Holoshots, photos that open once

- **Status:** Proposed (owner acceptance pending)
- **Date:** 2027-01-02
- **Deciders:** the owner

---

## Context and Problem Statement

People want to send a photo that is seen once and then gone. Photos are encrypted in the browser and go straight to R2 with one-minute links (ADR 0015). Anyone in the chat can ask for such a link again and again, so "once" has to be enforced by the server.

## Decision Drivers

- The privacy promise comes before convenience.
- Two devices, or two taps, must never both open it.
- No new storage, cost or dependency. The web app that is live today keeps working.

## Considered Options

1. A flag on the message, and one atomic call that opens it.
2. Count ordinary read links and refuse the second. A retry or a preview would use up the photo by accident, and the sender could read it too.
3. Let the app hide the photo after viewing. Nothing would be enforced.

## Decision Outcome

Chosen option: **option 1**, because it is the only one that makes "once" true on the server, and it adds two columns and one call.

- **Sending.** `viewOnce` on a message with a file. One-to-one chats only, accepted and unblocked, as for every file. Groups are refused.
- **Opening.** Only the recipient. One database transaction marks the message opened, replaces its content with the marker `e2e1.gone`, unlinks the file, removes queued copies of the content, queues `message.opened` for both people, and signs one link for one minute. The database lets only one of two simultaneous opens succeed. Every refusal is 404 and does not say why.
- **The ordinary read link** refuses Holoshots for everyone, the sender included.
- **Deleting the file.** The existing sweep deletes it, at the earliest ten minutes after opening. The read link lasts one minute, so a slow start of the download is not cut off.
- **If the download fails after opening, the photo is lost.** It cannot be opened again. A retry would need the server to believe the app's word that nothing was seen, and that would be a way to open it twice. The link itself works more than once within its minute, so the app may retry the download inside that minute. The sender can send it again.
- **Unopened after 7 days:** the content and the file go, and it can no longer be opened. A week covers a holiday or a lost phone. The 30 days of ordinary photos would keep a private photo on a server for a month without a reason, and a day or two would lose it for anyone who is away for a weekend. It also frees the sender's space sooner.
- **Our Holorie** refuses Holoshots, opened or not.
- **Everything else** is as for other messages: the sender can delete it, a temp chat removes it, a block stops opening (and an unblock allows it again within the 7 days), and deleting an account removes it. A suspended person cannot sign in, so cannot open one; one they sent before can still be opened.
- **Limits** are those of ADR 0015. Opening counts as one read link.
- **Afterwards**, history, catch-up and the chat list show that a Holoshot was sent and when it was opened, and no content. One that expired has the marker and no opening time.

### Positive Consequences

- "Once" does not depend on the app behaving well, except for what it does with the photo while it is open.
- Ordinary messages are unchanged, on the wire too. The live web app shows a Holoshot as a photo it cannot load, and an opened one as a message it cannot decrypt.

### Negative Consequences / Trade-offs

- **Screenshots and another camera cannot be prevented.** The recipient can also save the photo with a modified app. The app must not promise otherwise.
- The recipient's devices hold the encrypted message, with the file's key and any caption, before it is opened. A modified app can read a caption early and without the sender knowing. The photo itself needs the link, so it does not have this gap.
- **The server learns** that a message is view-once and when it was opened. It did not know either about other photos.
- The server cannot see what a file is, so it cannot refuse a voice note sent this way. The app offers it for photos only.
- The encrypted file exists for a few minutes after opening, and longer while the API sleeps. Nobody is given a link to it. Database backups may hold the encrypted content until they expire.
- A server version from before this change would treat an unopened Holoshot as an ordinary photo. Roll forward, not back; the down migration unlinks their files first.

## Links

- [ADR 0011](0011-end-to-end-encryption.md), [ADR 0015](0015-photos-and-voice-notes.md)
