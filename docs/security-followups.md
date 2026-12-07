# Security follow-ups

Open security items, one paragraph each. The commits on main record each fix
and its evidence; this file holds only what is not yet done.

## Weak algorithms off TLS (deferred)

Refuse `plain` and bare `sha256` on a non-TLS transport, over both transports
and in the transport probe list; keep offering them over TLS. The offer lists
live in `legacyConnection.ts` (the algorithm list in the handshake) and
`api-auth.ts` (the same list plus the algorithm branch). Deferred by choice:
it is a compatibility break for anyone running an old relay over `ws://`, so
it needs a changelog line and an escape hatch — a named setting that allows
the weak algorithms again, or a one-time confirmation naming the risk — not a
silent failure. The client currently obeys the server's algorithm choice by
design, so the decision is about the offer list, not the negotiation. It
It stops casual network exposure and downgrade by a man-in-the-middle. Owner
of the decision: whoever lands the changelog for the next release.