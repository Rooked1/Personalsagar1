# Personalsagar1

"My home": a phone app with a home page, a calendar of events, a to-do list, goals broken into steps,
and a Someday list for ideas such as restaurants to try and books to read.
Plain HTML, CSS and JavaScript, with no build step. Works offline once opened.

## Put it on a phone

1. In this repository: **Settings → Pages → Deploy from a branch**, pick the branch and `/ (root)`, then Save.
2. After a minute, open `https://rooked1.github.io/Personalsagar1/` on the phone.
3. iPhone (Safari): **Share → Add to Home Screen**. Android (Chrome): **⋮ → Add to Home screen**.

## Your data

What you enter is stored in the app on that device, never in this repository.
If sharing is turned on, items you mark as shared are also kept in your own Firebase project so both phones show them.
See [SHARING.md](SHARING.md).
Use **Home → Back up or restore** to keep a copy or move to another phone.

## Adding a section

Add a function to `views` in `app.js` and a matching link in the `#tabs` nav in `index.html`.
Then raise the `?v=` number in `index.html` and `sw.js`, and the cache name in `sw.js`.
