---
name: verify
description: How to check a change to CubbyLog end to end. Use after any code change and before reporting work as done.
---

# Verify CubbyLog

Three surfaces share one API: the TypeScript backend (`backend/`), the static mobile web app (`web/`) and the iPhone app (`ios/`). A change to a request or response must be checked on both clients.

## 1. Fast checks

```bash
npm --prefix backend ci
npm --prefix backend test
npm --prefix backend run build
```


## 2. Run it

```bash
# backend/.env from backend/.env.example, pointing at a local Postgres
npm --prefix backend run dev        # migrates, then serves the API on http://localhost:3002
cd web && python3 -m http.server 5173
```
Open `http://127.0.0.1:5173/` and use **Dev Sign In** (shown only on localhost).

Native: build and run the `StuffTracker` scheme of `ios/StuffTracker.xcodeproj` in the iOS simulator, or run its tests with `xcodebuild test -project ios/StuffTracker.xcodeproj -scheme StuffTracker -destination 'platform=iOS Simulator,name=iPhone 17'`.


## 3. Exercise the change

- Create a home, a room, a container and an item; move the item; attach a document; search for the document's name and confirm the item and its location path appear.
- Documents filter: All, With documents, Without documents, combined with search.
- Open an item link (`/items/:homeId/:itemId`) signed in as a member, then as a user who is not a member of that home. The second must not see the item.
- Do the same action on web and on iPhone when the change is visible on both.
- Read the browser console and the backend log for errors.


## 4. Before you report done

- Backend tests and build pass.
- You inspected the affected screen on web, and on the simulator for native changes.
- Authorization still holds: a second account cannot read or change the first account's home.
- Keep build, deployment, TestFlight upload and physical-device evidence distinct in your report.

If the session has no Xcode or simulator (a Linux cloud session), run every check above that does not need one and say plainly in your report that the native check was not run.
