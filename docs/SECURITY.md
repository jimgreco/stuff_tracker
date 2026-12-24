# Threat model: CubbyLog

Draft from `AGENTS.md`, `web/README.md` and `docs/`. Jim owns the "accepted" list; correct it. See also `docs/HARDENING_BACKLOG.md`, `docs/NATIVE_ACCOUNT_ISOLATION.md` and `docs/ATTACHMENT_GC.md`.

## What is worth protecting

1. Each household's inventory: what valuables they own and exactly where in the house they are kept.
2. Attached photos and documents in S3 (receipts, serial numbers, manuals).
3. Account identity (Google and Apple sign-in), app session tokens, and subscription state.
4. Server secrets: JWT signing secret, database URL, S3 credentials, App Store server keys.

## Who can do what

- **Home members** act within homes they belong to, by role (owner, admin, editor, viewer); viewers cannot change anything.
- **Signed-in non-members** see nothing of a home, even with a valid item link.
- **Anonymous visitors** see only the marketing, privacy and support pages and `/auth/config` (public provider IDs).

## Threats we defend against

- One account reading or changing another account's home, item or attachment by guessing or reusing IDs. Every query, asset and mutation checks home membership.
- A share link acting as a bearer secret. It must only reveal an item to a signed-in member.
- Attachment URLs leaking: access goes through short-lived presigned URLs; search covers document names, never contents or URLs.
- Data bleeding between accounts on one device (`docs/NATIVE_ACCOUNT_ISOLATION.md`); changing accounts resets local state and filters.
- Unlocking paid features by forging subscription state; entitlements come from App Store server verification, not the client.
- Abuse of auth and upload routes (rate limits, `helmet`, request validation with `zod`).
- The localhost-only Dev Sign In being reachable in production.

## Accepted, by decision

- Members of a home trust each other with everything in it.
- The repository is public.
- Orphaned uploads are removed by a cleanup job, not at the moment of deletion.

## Rules for changes

- Preserve account and home authorization on every new route; add a test with a second account.
- Keep request and response changes aligned across backend, web and iOS.
- Inspect current scripts before invoking migrations, cleanup or anything that writes to production.
