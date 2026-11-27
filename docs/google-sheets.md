# Google Sheets (beta): setting up the OAuth client

Smart Dock talks to Google Sheets with the user's own Google account. It needs one OAuth client
per build. Creating one is free.

1. In Google Cloud Console, create a project (no billing account needed) and enable the
   **Google Sheets API**.
2. **OAuth consent screen**: user type *External*, app name *Smart Dock*, scope
   `https://www.googleapis.com/auth/spreadsheets` (a "sensitive" scope).
   - While the app is in *Testing*, add beta users as test users (up to 100). They see an
     "unverified app" notice.
   - For the public launch, submit the app for verification. Google charges nothing for this.
     Sensitive scopes need a privacy policy link (the website's /privacy page) and a short demo
     video, but no paid security assessment (that applies only to *restricted* scopes).
3. **Credentials → Create OAuth client ID → Desktop app.** Note the client ID and secret. For
   installed apps Google treats the secret as non-confidential; it ships inside the app.
4. Build with them:
   - local: `$env:SMARTDOCK_GOOGLE_CLIENT_ID="…"; $env:SMARTDOCK_GOOGLE_CLIENT_SECRET="…"; pnpm --filter @smartdock/desktop release`
   - CI: repository variable `SMARTDOCK_GOOGLE_CLIENT_ID`, secret `SMARTDOCK_GOOGLE_CLIENT_SECRET`
     (already wired in `.github/workflows/release.yml`).

Builds without a client show "isn't set up in this build" in Settings → Google Sheets.

## How it works

- Sign-in: OAuth 2.0 for installed apps with PKCE and a loopback redirect (`127.0.0.1:<random port>`),
  in `apps/desktop/src-tauri/src/google.rs`. The refresh token goes to Windows Credential Manager
  under a reserved name that the webview can't read, set or send. Access tokens stay in memory.
- API calls: `google_sheets_fetch` proxies only `https://sheets.googleapis.com/v4/spreadsheets/…`
  and adds the token on the Rust side.
- `packages/agent/src/sheets.ts` turns Smart Dock ops into Sheets API requests behind the same
  `bridge.call` interface Excel uses. The planner gets only the supported ops (`SHEETS_OPS`).
  Undo restores a snapshot of the cells' values and formats.

## Not verified

The proxy and bridge are unit-tested against an in-memory fake of the API. The live sign-in and API
calls haven't been run, because that needs the OAuth client above and a Google account.
