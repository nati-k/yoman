# Security hardening plan

Steps that need console access (Google Cloud, Firebase, GitHub). Code changes are listed separately at the end.

Project references:
- Firebase / GCP project: `field-activity-c17e6` (sender ID `932856201818`)
- OAuth client (same project since commit 9414fcc): `932856201818-iib66ik4b7eb7c8ajn3f97tfgb6e0q24.apps.googleusercontent.com`
- Old OAuth client (project `265026579540`), no longer used: `265026579540-ahc7t8fnaqnjj0q4pcpbg9f3fh6i8q98.apps.googleusercontent.com`
- Site: `https://fieldactivitylog.com`

## 1. Revoke the leaked GitHub token (urgent)

The local file `rrfffsd` (gitignored, never committed) contains a GitHub token.

1. Go to https://github.com/settings/tokens and revoke that token.
2. Delete the file `rrfffsd` from the local checkout.

## 2. Restrict the Firebase API key

The key in `js/config.js` is public by design, but it should only work from our domains.

1. Google Cloud Console → project `field-activity-c17e6` → **APIs & Services → Credentials**.
2. Open the key `AIzaSyCKVZ…` (the "Browser key (auto created by Firebase)").
3. **Application restrictions → Websites**, add:
   - `https://fieldactivitylog.com/*`
   - `https://field-activity-c17e6.firebaseapp.com/*`
   - `http://localhost:4173/*` (local testing only; optional)
4. **API restrictions → Restrict key**, allow only:
   - Identity Toolkit API
   - Token Service API
   - Cloud Firestore API
   - Firebase Installations API
5. Save. Wait a few minutes, then open the site and confirm sign-in still works.

## 3. Make sure Firebase sign-in works (prerequisite for the admin portal)

Currently no documents appear in Firestore. Check:

1. Firebase Console → **Authentication → Settings → Authorized domains** includes `fieldactivitylog.com`.
2. **Authentication → Sign-in method → Google** is enabled. The OAuth client is now in the same project, so no external client allowlist is needed.
3. Google Cloud Console → **APIs & Services → Credentials** → the OAuth client `932856201818-iib66…`:
   - **Authorized JavaScript origins**: `https://fieldactivitylog.com`, `http://localhost:4174`, and `http://127.0.0.1:4173` for local testing.
   - **Authorized redirect URIs** (used by the iPhone home-screen app, and when a browser blocks the popup):
     `https://fieldactivitylog.com/`, `https://fieldactivitylog.com/admin.html`, `http://localhost:4174/`, and `http://127.0.0.1:4173/`.
4. **APIs & Services → Library**: enable **Google Sheets API** and **Google Drive API** in project `field-activity-c17e6`. The new client calls them from this project.
5. **OAuth consent screen** of `field-activity-c17e6`: keep **Publishing status → Testing** while validating. Testing mode only permits listed test users; switch to **In production** after the Picker setup and user flow are verified. The app's current scopes are non-sensitive, but Google brand verification applies to a published External app that displays its app name or logo.
6. Open the site, sign in, and check the browser console for `Management backend unavailable`. Report any error.
7. Confirm a user appears in **Authentication → Users** and a document appears in **Firestore → users**.

## 4. Set the first admin

1. Firestore → collection `users` → open the document whose ID is your UID (from Authentication → Users).
2. Add the field `role` (string) = `admin`.
3. Open `https://fieldactivitylog.com/admin.html` and sign in.

## 5. Enable Firebase App Check

This blocks scripted access to Firestore from outside the app, such as flooding the usage log.

1. Firebase Console → **App Check → Apps** → register the web app with **reCAPTCHA v3**.
   - Create the reCAPTCHA v3 site key at https://www.google.com/recaptcha/admin for the domain `fieldactivitylog.com`.
2. Send the **site key** (public) so the code can initialize App Check (see code task C2).
3. After the code is deployed, watch **App Check → APIs → Cloud Firestore → metrics** for a few days.
   Turn on **Enforce** only when nearly all requests are verified.

## 6. Budget alert

1. Google Cloud Console → **Billing → Budgets & alerts** → create a small monthly budget (for example $5) with email alerts.
   This catches abuse or runaway usage early.

## 7. Review OAuth consent screen and scopes

1. Google Cloud Console (project `field-activity-c17e6`) → **OAuth consent screen**.
2. In **Data Access**, declare exactly the scopes the app requests:
   - `drive.file`
   - `userinfo.email`
   - `userinfo.profile`
   The app uses the Google Picker to let users select existing journal and Gantt spreadsheets. Do not add the broader `spreadsheets` or `drive.metadata.readonly` scopes.
3. Enable **Google Picker API** in the same project. Create a separate browser API key restricted to:
   - Websites: `https://fieldactivitylog.com/*`, `https://docs.google.com/*`, and `http://127.0.0.1:4173/*` only when local testing is needed.
   - APIs: **Google Picker API** and **Google Drive API**.
   Set that key in `PICKER_API_KEY` in `js/config.js`; the Picker App ID is the project number `932856201818`.
4. Make sure the app name, support email and authorized domain `fieldactivitylog.com` are set. The privacy policy page is implemented at `https://fieldactivitylog.com/privacy.html`; verify it is publicly reachable after the Pages deployment, then enter that exact URL in Branding.

5. Verify branding in **Verification Center** and publish the branding. With only the non-sensitive scopes above, sensitive/restricted-scope verification is not expected. Switch the audience to **In production** after the Picker setup is complete and tested. Keep the old OAuth client until existing users have migrated.

## 8. GitHub repository settings

1. Repository → **Settings → Pages**: confirm **Enforce HTTPS** is on.
2. **Settings → Code security**: enable **Secret scanning** and **Push protection**.
3. **Settings → Branches**: optionally protect `main` (block force-push and deletion).

---

## Code tasks (done in the repo, not in a console)

- **C1. Rules: a blocked admin loses admin rights.** In `firestore.rules`, make `isAdmin()` also require `blocked != true`.
  Deploy the rules with `firebase deploy --only firestore:rules`, or paste them into Firestore → Rules.
- **C2. App Check initialization.** Load the App Check SDK lazily and initialize it with the reCAPTCHA v3 site key from step 5.
  - Add `https://www.google.com/recaptcha/` and `https://content-firebaseappcheck.googleapis.com` to the CSP.
  - App Check stays off while the key is empty.
- **C3. Narrow Google scopes with Picker.** The app and Data Access now use only `drive.file`, `userinfo.email`, and `userinfo.profile`. Google Picker API and a separate restricted key are configured. A live local sign-in/profile/journal and Picker open/cancel smoke test passed. The Playwright suite could not run because Playwright is not installed, and legacy Gantt-file migration still needs validation.
- **C4. Admin portal deploy.** Commit and push `admin.html`, `js/admin.js`, `css/admin.css` and the save-button fix.

## Order

1 → 2 → 3 → 4 → C1, C4 → C3 and Picker key → 5 + C2 → OAuth verification → production. Steps 6–8 can be done independently.
