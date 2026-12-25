# COAE Study Tracker

This site deploys the COAE tracker from [cnmoseman/htb-study-trackers](https://github.com/cnmoseman/htb-study-trackers), copyright 2026 Matt and Carter, under the MIT license in [LICENSE](LICENSE). It is an independent study aid, not affiliated with Hack The Box.

The original COAE files are in `coae/`. The deployment workflow publishes `coae/tracker/index.html` at the site root. Its original theme and behavior are retained. The optional passed-card script uses the original project's publicly hosted asset instead of a relative path, because the shared assets folder was not included in the supplied files. Some links and sharing features intentionally point to the upstream site.

The prior independent tracker is available at `/tracker/legacy/` on the deployed site. Its data is kept separately from the original COAE tracker; exports between the two are not compatible. Both store progress locally in the browser, so export backups before clearing browser data or switching devices.

For local testing, serve the repository directory with a static web server and open `coae/tracker/`. GitHub Actions prepares the root and legacy routes for Pages.# Study Tracker

An independent, browser-only study companion inspired by COAE preparation. This is not an official Hack The Box product or curriculum, and the checklist is a general study guide rather than a replacement for the official learning path.

Progress is stored locally in the browser, not in an account. Export a JSON backup regularly. Importing replaces your current tracker data; resetting removes it. No data is sent to a server by the tracker.

The schedule redistributes the same checklist across the selected number of calendar days. Empty days are intended for rest or catch-up. Date calculations follow the local calendar. The plan end is a calendar estimate, not a prediction of when the exam will be passed.

Run the static files with any local web server. Run the core logic tests with `npm test`. GitHub Actions deploys the repository root to GitHub Pages.