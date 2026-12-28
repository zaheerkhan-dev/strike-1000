---
name: ship-code
description: No testing, just ship the code. Use for every build request on STRIKE 1000 (and Orunk) until the user says it is test day - features, fixes, art, sound, map or UI work.
---

# Ship the code

The user wants finished code, fast. Testing happens later, in one go, on the day they ask for it.

## Do
- Read only the files the change touches, then write the whole change.
- Finish every item the user listed before stopping. Pick sensible defaults instead of asking.
- Re-read your own edits as you write them: names, imports, arguments, clean-up on reset and dispose.
- Build things as data plus a small system, so the next car, outfit or map lane is one more entry in a list.
- Run a build step only when it makes files the game needs (such as `scripts/map/spread.mjs`).
- Commit when done, only the files you changed.

## Do not
- No test suites, type checks, lint runs, browser runs or screenshots.
- No spending usage on reports or long explanations.

## Always say at the end
- What was built, in short plain words.
- That it has not been compiled or tested, and which parts are most likely to need fixing.

## Still ask first
Deploying, pushing to `main`, deleting work, or anything that costs money.
