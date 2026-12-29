# On Tap

A personal drink tracker. Everything stays in the browser. Posting to Discord is optional.

- `public/` is the site. Netlify publishes this folder when `main` changes.
- `npm test` runs the BAC and behavior tests. No install needed.
- `npm run test:browser` checks real Chromium at phone sizes, offline, and after an update. Needs Playwright.
- `npm run build:standalone` makes `dist/ontap-standalone.html`, one file that opens from disk.

## BAC

The estimate reads high on purpose. It uses the low end of the ranges in FBI TOX-216-01: 0.010 per hour
clearance, and 0.58 L/kg (men) or 0.43 L/kg (women) for volume of distribution. Each drink is timed, and
alcohol carries over between sessions. `tests/bac_reference.py` is a separate calculator. The app must
never read below it on 200 random nights.

It is still an estimate. It cannot tell you that you are OK to drive.

## Upgrading

The service worker fetches new files whenever there is a connection. There is no version number to bump.
