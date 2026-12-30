# Life Hub

A private phone app for everyday life: tasks, notes, workouts and calm, with alerts.

This repository holds only the app's code. Everything a person saves lives in a Supabase database that opens only for its one signed-in owner. Never put personal data, passwords or setup codes in here.

- `site/`: the app. Plain HTML, CSS and JavaScript with no build step. GitHub Pages serves this folder.
  - `app.js` is the screens, `store.js` the database, `sw.js` offline opening and alerts, `routine.js` and `routine.json` the workout plan.
- `supabase/migrations/`: the database, in order.
- `supabase/functions/hub/`: makes the owner's account from a setup code, sends alerts, and serves the calendar feed. Deploy it with JWT checking off, because it does its own.
- `supabase/functions/mail/`: reads the owner's personal Gmail, iCloud and Yahoo inboxes with app passwords kept in the encrypted vault. It never sends, moves or marks mail. Deploy it with JWT checking off too.
- `site/player.js`, `site/steps.js`: the step-by-step workout screen and its timers, EMOMs included. `steps.js` has no page code and is tested.
- `site/custom.js`: your own versions of workouts, their estimated minutes, and shortening them to fit. `site/editor.js` is the editor and `site/tune.js` the plus and minus boxes. Changes are saved in the `routine` collection under `edits`, and EMOMs under `emoms`.
- `supabase/functions/health/`: takes Apple Watch workouts and daily health numbers from the Health Auto Export app on the owner's phone, using a key made in Settings. Deploy it with JWT checking off too.
- `supabase/functions/phone/`: takes reminders and chosen notes from an iPhone shortcut, and tells it which reminders were ticked in the app, at an address that holds the same key as health data. Deploy it with JWT checking off too.
- `tests/`: `npm install`, then `npm test`

## How alerts work
Once a minute the database checks for things that are due (`private.due`). If there are any, it calls the hub function, which sends them to each device that turned alerts on. iPhones and iPads need the app on the Home Screen first.

## Setting up a new database
Run the migrations, deploy the function, then add two rows to `private.config`: `function_url` (the function's address) and `site_url` (the app's address). To let the owner in, or replace a forgotten password, add the SHA-256 of a long random code to `private.setup_codes` with an expiry, and open the app at `#setup=<code>`.
