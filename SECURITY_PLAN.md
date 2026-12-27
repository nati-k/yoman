# Security hardening plan

Steps that need console access (Google Cloud, Firebase, GitHub). Code changes are listed separately at the end.

Project references:
- Firebase / GCP project: `field-activity-c17e6` (sender ID `932856201818`)
- OAuth client (same project since commit 9414fcc): `932856201818-iib66ik4b7eb7c8ajn3f97tfgb6e0q24.apps.googleusercontent.com`
- Google Auth Platform status (checked Dec 27, 2026): publishing status is **In production**; branding is verified and shown to users; data access verification is not required for the configured scopes.
- Legacy Activity log project (`activity-log-508710`, project number `265026579540`): its OAuth client was deleted after confirming the app source uses the Field Activity client. Google Console reported 691 client uses in the prior 30 days. Billing was disabled and the project was shut down on Dec 27, 2026; it now appears under Resources pending deletion and is scheduled for permanent deletion after 30 days. Some resources may be deleted sooner.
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
5. **OAuth consent screen** of `field-activity-c17e6`: publishing status is **In production** and Google reports that branding is verified and shown to users. The app requests only non-sensitive scopes, so data-access verification is not required.
6. Open the site, sign in, and check the browser console for `Management backend unavailable`. Report any error.
7. Confirm a user appears in **Authentication → Users** and a document appears in **Firestore → users**.

## 4. Set the first admin

1. Firestore → collection `users` → open the document whose ID is your UID (from Authentication → Users).
2. Add the field `role` (string) = `admin`.
3. Open `https://fieldactivitylog.com/admin.html` and sign in.

## 5. Enable Firebase App Check

App Check is registered for the web app with **reCAPTCHA Enterprise**. Enforcement remains off.

1. Configure the public Enterprise site key in `APP_CHECK_RECAPTCHA_ENTERPRISE_SITE_KEY` in `js/config.js` when ready to enable the client integration. The code keeps App Check off while this value is empty.
2. After deploying the integration, watch **App Check → APIs → Cloud Firestore → metrics** for a few days.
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
4. Make sure the app name, support email and authorized domain `fieldactivitylog.com` are set. The English sign-in page displays the app name, and the English privacy policy is published at `https://fieldactivitylog.com/privacy.html` and saved in Branding.

5. The audience is **In production**. Keep the old OAuth client until existing users have migrated. Recheck the Verification Center if the app's logo, scopes, or domains change.

## 8. GitHub repository settings

1. Repository → **Settings → Pages**: confirm **Enforce HTTPS** is on.
2. **Settings → Code security**: enable **Secret scanning** and **Push protection**.
3. **Settings → Branches**: optionally protect `main` (block force-push and deletion).

---

## Code tasks (done in the repo, not in a console)

- **C1. Rules: a blocked admin loses admin rights.** `isAdmin()` also requires `blocked != true`. Deployed to Firebase project `field-activity-c17e6`.
- **C2. App Check initialization.** The client conditionally loads the App Check SDK and initializes it with the Enterprise site key from step 5.
  - The site-key setting is currently empty, so App Check is disabled in the app; enforcement is also off in Firebase.
  - The CSP allows the reCAPTCHA and App Check endpoints required by the integration.
- **C3. Narrow Google scopes with Picker.** The app and Data Access now use only `drive.file`, `userinfo.email`, and `userinfo.profile`. Google Picker API and a separate restricted key are configured. A live local sign-in/profile/journal and Picker open/cancel smoke test passed. The Playwright suite passes; legacy Gantt-file migration still needs validation.
- **C4. Admin portal deploy.** Commit and push `admin.html`, `js/admin.js`, `css/admin.css` and the save-button fix.

## Order

1 → 2 → 3 → 4 → C1, C4 → C3 and Picker key → 5 + C2 → OAuth verification → production. Steps 6–8 can be done independently.
