# ADR 0016: End-to-end encrypted groups

- **Status:** Accepted by the owner in chat on 2026-12-27 (choices below). Not externally audited.
- **Builds on:** ADR 0011 (devices, pins, envelopes). No new cryptographic primitive.

## Owner choices (2026-12-27)

1. Up to 12 people. Same encryption as direct messages.
2. The group's name and picture are hidden from the server too.
3. Two people with a block between them can share a group. Neither sees the other's messages there, and nobody is told.
4. New members never see older messages. Only people with an accepted chat are added at once; anyone else gets an invitation.

## Design

### Member list

The list is a JSON text `{v, group, n, prev, by, members: [[userId, role], ...]}`, in exactly that form, signed with the identity
key of an admin's device. `n` goes up by one each time, and `prev` is the SHA-256 of the list before it.

- A phone accepts list `n` only if it follows the one it knows and an admin **in that one** signed it, with a
  key the phone has pinned for that admin. A key that was
  replaced no longer counts, because it may have been a false one. The first list a phone sees is trusted once, like a
  first message.
- A phone signs a list only when its admin makes a change. It never signs one again on its own, because a
  tampered server could use that to get its own members signed with a real key. So after an admin changes phone,
  someone who had not yet opened the group may wait for the next change to get in. A phone that can't follow asks
  its owner to check the safety number, and then moves to the newest list only if an admin it already knows
  signed it with an accepted key.
- The server checks the same rules before it stores a list, and keeps every version so phones can follow the chain.
- A phone encrypts only to people who are **both** on the signed list and active according to the server. So the
  server can leave someone out, which shows, but it can never add a listener. Leaving, refusing an invitation and
  deleting an account therefore need no signature.
- Someone who left stays out when an old list is repeated. They come back only by being taken off the list and
  added again.

### Messages

- The `e2e1` envelope of ADR 0011 with one sealed key per device of every active member. 12 people with 10 devices
  each is 120 keys, so a message may be 65,536 characters long and a reaction 32,768.
- Keys of members are pinned like those of direct contacts. A member's new device gets no group messages from a
  phone that has not accepted it. The others still get theirs, so one new phone does not stop the group.
- A member reads only messages with a number above the one at which they joined. The server applies this, and older
  envelopes hold no key for them.
- The server does not send messages, reactions or read marks between two people with a block between them.

### Name and picture

One encrypted card holds the name and a small picture, signed inside by an admin's device with a counter that only
goes up. Any member's phone can seal the same card again for a device that lacks it, and cannot change it.
Until then a new phone shows the members' names instead. A card names the one it replaces, so an old one cannot bury a
newer one. It goes when the account that sealed it last is deleted, and a phone that remembers it seals it again.

### Limits

100 groups and 50 open invitations per person, counted apart, so strangers' invitations cannot stop anyone from
making groups or being added by a contact. A group that everyone has left is deleted, and its open invitations with it.

## What this does not protect

- **Metadata.** The server knows who is in which group, who is an admin, when messages are sent and how long they roughly are.
- **Withheld news.** The server can delay telling a phone that someone was removed. That phone still encrypts to
  them until it learns better, although the server is what would have to deliver the message to them.
- **First contact.** A phone that knows nobody in a group trusts the first list and keys it is given. Safety numbers check this.
- **A removed member** keeps what they already received.
- **No admin left.** If the only admin deletes their account, people can still talk and leave, but nobody can change
  the list. The only admin cannot simply leave while others remain: they name another first.
- The limits of ADR 0011 (code served by the server, weekly key rotation, no post-quantum protection) apply here too.
