# COAE Study Tracker

This site deploys the COAE tracker from [cnmoseman/htb-study-trackers](https://github.com/cnmoseman/htb-study-trackers), copyright 2026 Matt and Carter, under the MIT license in [LICENSE](LICENSE). It is an independent study aid, not affiliated with Hack The Box.

The original COAE files are in `coae/`. The deployment workflow publishes an authenticated workspace at the site root, embedding the tracker after account data loads. Its original theme and behavior are retained. The optional passed-card script uses the original project's publicly hosted asset because the shared assets folder was not included in the supplied files. Some links and sharing features intentionally point to the upstream site.

The prior independent tracker is available at `/tracker/legacy/` on the deployed site. Its data is separate from the COAE tracker; exports between the two are not compatible. The account workspace can explicitly copy pre-existing COAE data from this browser into an account; it never silently uploads it. Local drafts remain on the device and are not encrypted. Export backups before clearing browser data.

## Supabase setup

1. Run [supabase/setup.sql](supabase/setup.sql) in the SQL editor of the project where the existing `public.user_data` table and user-isolation RLS policy were created. Existing duplicate `(user_id, title)` rows must be resolved first; the migration does not remove data. Ensure no other permissive policies grant access to another user's rows or backup objects.
2. Set `SUPABASE_URL` and `SUPABASE_ANON_KEY` in [auth/config.js](auth/config.js) to the project URL and **public** anon/publishable key from Supabase's Connect/API settings. These values are public in a static site. Never use a `service_role` or `sb_secret_` key in the browser or repository.
3. In Authentication → URL Configuration, allow `https://fr35aaa.github.io/tracker/` as a redirect URL for signup confirmation and password recovery. Ensure Email is enabled. Configure SMTP for production delivery if necessary. After setup, publish with the existing Pages workflow.
4. Sign in, optionally copy old browser-local COAE data, and verify changes sync on a second device. An explicit conflict prompt prevents this client silently replacing a newer cloud version. Retry errors before closing; the latest unsynced draft is retained locally when possible.

Progress, notes, practice and display preferences are saved to one `public.user_data` row per user. The optional cloud backup uses the private `tracker-backups` Storage bucket. RLS and Storage policies protect data; authentication does not make static source files private. Browser access and JavaScript execution remain subject to normal XSS and shared-device risks. The legacy tracker does not sync. Client-side revision checks detect concurrent updates made through this app; they do not enforce concurrency against other clients that bypass them.

Account creation is not exposed by the app. To block signup at the Auth API as well, disable **Allow new users to sign up** in Supabase Authentication → Sign In / Providers, leaving the Email provider enabled. Existing accounts can still sign in. The public browser key cannot change this server-side setting.

For local testing, serve a Pages-like build with the wrapper at the site root, `auth/` and `coae/` beside it. GitHub Actions prepares those paths and the legacy route for Pages.