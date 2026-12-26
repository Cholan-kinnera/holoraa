# ADR 0013: Password sign-in

- **Status:** Accepted (2026-12-26, owner approval in chat). Amends ADR 0009.

## Decision

- Email codes are for creating an account and for setting a new password. Everyday sign-in is a username or email and a password.
- Passwords: 10 to 128 characters, not the username or email. PBKDF2-HMAC-SHA256, 600,000 iterations, 16-byte random salt, from the Go standard library (no new dependency). The stored string carries the parameters, so they can be raised later.
- Guessing: 5 failures per typed identifier and 30 per client address in 15 minutes (changing a password counts per account). Two hashes run at a time. Unknown accounts and wrong passwords cost the same work and give the same answer.
- Setting a password needs the current one, or a session started with a code in the last 15 minutes. It revokes every other session.
- Sessions: 30 days idle, 90 days absolute (were 14 and 30).

## Consequences

- Someone who knows a username can lock its password sign-in for 15 minutes; a reset code still works.
- The code endpoint still signs in; the web app then sends the person to the new-password page, but does not force them to stay there. Whoever controls the mailbox controls the account, as before.
- Email verification is the only bot barrier. A CAPTCHA can be added if abuse appears.
