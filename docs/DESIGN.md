# Design principles: CubbyLog

Draft from `web/styles.css` and the iOS theme (`CubbyTheme`). Correct anything that is wrong.

## Visual system

- Warm paper, not a dashboard. Web tokens: `--background #f3eee7`, `--paper #fffdf9`, `--paper-deep #faf6ef`, `--accent #285b4e` (deep green), `--secondary #5f6a64`, `--danger #b7473c`, `--success #3e755c`. iOS uses the matching `CubbyTheme` colors (green, amber, warm ink).
- Nesting is shown by shape: `--radius-home 26px`, `--radius-location 18px`, `--radius-container 14px`. A deeper level gets a smaller radius.
- Soft shadows (`--shadow-soft`, `--shadow`) and hairline borders (`--border`, `--separator`); no hard outlines.
- Respect `--safe-top` and `--safe-bottom`; the web app is used as a phone app.

## Patterns

- The web shell is modeled on the iPhone app. When they differ, the iPhone app is the reference.
- Menus on a home, floor, room or container carry the actions for that level (for example **Order All N Items by Name**).
- Counts in action labels are true counts, including items hidden by search or filters.

## Rules

- Mobile first. Design at phone width, then widen.
- Use tokens and theme colors; do not add raw hex values.
- Destructive actions use `--danger` and ask first.
