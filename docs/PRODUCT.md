# Product principles: CubbyLog

Draft written from `AGENTS.md`, `web/README.md` and `docs/`. Jim owns this file; correct anything that is not how he thinks about the product.

## What it is

A household inventory: homes, floors, rooms, containers and the items in them, with photos and documents (receipts, manuals) attached, shared between the people who live there. iPhone app and mobile web, one account.

## Principles

1. **Answer "where is it?" fast.** Search covers item names and attached document names and always shows the location path.
2. **The house is the structure.** Home, floor, room, container, item. Do not add parallel ways to organize.
3. **Web and iPhone behave the same.** Ordering, filters and share links match on both; a feature that ships on one gets the other.
4. **Sharing is by home.** People are members of a home with a role; an item link reveals an item only to a signed-in member.
5. **A failed action can be retried safely.** Partial writes stay visible and the app refreshes after writes settle.
6. **Filters never change data,** and opening an item link clears them so the item can be shown.
7. **Subscription behavior is stable.** Do not change what is free or paid as a side effect of other work.

## Not goals

- Valuation, insurance claims or resale listings.
- Searching inside document contents.
