# ADR 0011: End-to-end encrypted direct messages

- **Status:** Accepted by the owner in chat on 2026-12-25 (choices below). Not externally audited.
- **Supersedes:** the "Messages are not end-to-end encrypted" statement on the privacy page.

## Decision

Direct messages are encrypted in the sender's browser and decrypted only in the
recipients' browsers. The server stores and relays ciphertext it cannot read.

Owner choices (2026-12-25):

1. **New devices start empty.** A device can read only messages sent after it
   registered. There is no key backup. Clearing browser data counts as a new device.
2. **Browser crypto, standards only.** WebCrypto (X25519, Ed25519, AES-GCM,
   HMAC-SHA256) with HPKE (RFC 9180). No new dependency, no custom primitive.
3. **Old plaintext messages are kept** and shown as "Sent before encryption".
   Their senders can delete them.

## Design

### Keys (per device, per browser profile)

- **Identity key:** Ed25519. It signs the device's current encryption key.
- **Encryption key:** X25519, rotated every 7 days. Old private keys are deleted
  after 30 days, so messages captured from the server cannot be decrypted later
  by a stolen device after that window (forward secrecy, bounded by rotation).
- Private keys are generated as **non-extractable** `CryptoKey`s and stored in
  IndexedDB. Page scripts can use them but cannot read their bytes, so an injected
  script cannot copy them off the device.
- The server stores only public keys: `devices(id, user_id, identity_key,
  enc_key, enc_key_id, enc_key_sig)`. It checks the Ed25519 signature on upload.
- A user can have at most 10 devices; registering an 11th removes the one seen
  least recently.

### Messages

1. The sender pads the UTF-8 text to a multiple of 256 bytes, which hides the exact
   length, and encrypts it once with a random 256-bit key under AES-256-GCM. The
   additional data binds the conversation ID and the sender's device.
2. For every device of both people (the sender's other devices included), the
   content key is sealed with **HPKE mode_auth**: DHKEM(X25519, HKDF-SHA256),
   HKDF-SHA256, AES-128-GCM. Auth mode binds the sender's device key, so the
   server cannot forge a message from someone else.
3. The wire form is `e2e1.<header>.<ciphertext>` (base64url). The header lists
   the sender device and one sealed key per recipient device.
4. The HTTP and WebSocket send paths refuse any content that is not `e2e1.`.

The HPKE implementation is checked against the RFC 9180 test vector A.1.3.

### Verifying people (safety numbers)

Each device's identity key is signed into its key bundle. The **safety number**
for a chat is a SHA-256 digest of both people's sorted identity keys, shown as 60
digits. Two people compare it in person or over another channel. The browser pins
the device keys it has seen for each person, and a chat shows a notice when they
change.

## What this does not protect

- **The server ships the code.** A web app runs whatever JavaScript the server
  sends. A compromised server could send code that leaks messages. CSP with nonces,
  no third-party scripts, and same-origin isolation limit injection, but they do not
  remove this trust. Native apps or reproducible builds would remove it.
- **Metadata.** The server sees who talks to whom, when, roughly how long each
  message is (in 256-byte steps), and which devices exist.
- **Per-message forward secrecy.** Keys rotate weekly, not per message (no double
  ratchet). A device key stolen today can decrypt messages from the last 30 days
  that were captured from the server.
- **History on new devices.** By choice 1, there is none.
- **Quantum computers.** X25519 is not post-quantum. Ciphertext recorded today
  could be decrypted by a future large quantum computer ("harvest now, decrypt
  later"). Upgrade path: a hybrid X25519 + ML-KEM key encapsulation once browsers
  ship ML-KEM in WebCrypto. `TODO(owner):` revisit when that is available.

## Consequences

- No server-side search or moderation of message content.
- Conversation previews are decrypted in the browser.
- Messages to a person who has never opened Holoraa since encryption shipped
  cannot be sent until that person signs in once.
- `TODO(owner):` external review of `web/src/lib/e2e/` before marketing the
  feature beyond "early access".
