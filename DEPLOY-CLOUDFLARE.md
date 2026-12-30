# Deploy Zainic-Music v2.1 to Cloudflare

Use Workers with Static Assets and D1, **not a static-only Pages deployment**. Cloudflare recommends Workers for new full-stack apps. The Worker serves the API and relays Google Drive audio; your browser caches the current and next tracks. No R2 bucket, VPS, Docker deployment, paid plan, or permanent audio storage is required for this setup.

The free tier is subject to usage limits; no provider guarantees free hosting forever. Use the Free plan and don't enable paid features if you require a zero-dollar bill. Check the official [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) and [D1 limits](https://developers.cloudflare.com/d1/platform/limits/) for current quotas.

## Browser-only GitHub deployment (recommended if you don't want a terminal)

For an existing v2.0 deployment:

1. Open the existing D1 database in Cloudflare Dashboard → Storage & Databases → D1 SQL Database.
2. Open its Console and execute the statements in `migrations/0002_drive_lyrics.sql` (one statement at a time if needed). This migration is idempotent and preserves the existing data. For a new database, execute `0001_initial.sql` first, then `0002_drive_lyrics.sql`.
3. Update your GitHub repository with the v2.1 source. **Keep the existing database UUID, runtime settings and Worker name in `wrangler.jsonc`**. Do not replace your configured values with placeholders from the ZIP.
4. If your repository is already connected to Workers Builds, commit to the production branch. Check its deployment log.
5. If not connected yet, go to Workers & Pages → Create application → Connect to GitHub. Select the repo and main branch, name the Worker `zainic-music`, leave the build command empty, use `npx wrangler deploy` as the deploy command, and use the repository root. For an existing Worker, connect GitHub through its Builds settings instead of creating a duplicate.
6. In the Worker's runtime Settings → Variables and Secrets, ensure that `APP_PASSWORD` and `GOOGLE_SERVICE_ACCOUNT_JSON` are set as secrets. Reuse your current secrets if already configured.
7. To use real music, set `DEMO_MODE` to `"false"` in GitHub and commit, then use the app's Settings to enter your folder link and refresh music & lyrics.

For a new deployment, create the D1 database first and insert its UUID into `wrangler.jsonc` before connecting GitHub. The ZIP is a source package, not a deployed website. The following CLI steps are optional alternatives.

## 1. Update your local project

1. Download and extract the v2.1 ZIP.
2. Copy the contents of the extracted **Zainic-Music** folder into your existing GitHub repository working directory (the one containing `package.json`). Overwrite the previous project files.
3. Preserve your repository's `.git` directory, your personal `.env` and any existing database backups. Do not copy private credentials into the repository. The ZIP contains no Git history, secret files, installed dependencies, or local D1 database.
4. Install [Node.js](https://nodejs.org/) 24 LTS (minimum 22.19.0). Node is used only to run Wrangler; no Node process runs on Cloudflare.

Open a terminal in the repository directory:

```sh
node --version
npm ci
npm test
```

Expect 23 tests to pass. If the install or Wrangler reports an unsupported Node version, upgrade Node.

## 2. Optional local Cloudflare test

```sh
npm run db:local
```

PowerShell:

```powershell
Copy-Item .dev.vars.example .dev.vars
```

macOS/Linux:

```sh
cp .dev.vars.example .dev.vars
```

Edit `.dev.vars` to choose a local test `APP_PASSWORD`. The file is ignored by Git. Run:

```sh
npm run dev
```

Open the printed local URL (normally http://localhost:8787). Log in with username `zainic` and your test password. Open Library and click Play all. Check that the next song shows Buffered, then click Next and verify it starts. Open Settings → Stop playback and clear local cache to confirm the local cache returns to zero.

The all-zero database ID in the initial configuration is a placeholder; local D1 works with it. After changing to a real ID, run the local migration again if you want to test that local database.

## 3. Authenticate Cloudflare Wrangler

Create a free [Cloudflare account](https://dash.cloudflare.com/), then run:

```sh
npx wrangler login
npx wrangler whoami
```

Authorize Wrangler in the browser, then verify the correct account. Do not upgrade to a paid plan unless you actually want it. Cloudflare may prompt you to set up a free `workers.dev` subdomain when deploying for the first time.

## 4. Create your D1 database

In your terminal:

```sh
npx wrangler d1 create zainic-music-db
```

Copy the database UUID that Wrangler prints. Open `wrangler.jsonc` and replace the placeholder `00000000-0000-0000-0000-000000000000` with the real UUID. If Wrangler offered to update the file, inspect it and ensure it has exactly one binding named `DB`.

```jsonc
"d1_databases": [{
  "binding": "DB",
  "database_name": "zainic-music-db",
  "database_id": "YOUR_ACTUAL_DATABASE_UUID",
  "migrations_dir": "migrations"
}]
```

Keep the rest of the configuration unchanged, including `main`, `assets` and the initial `DEMO_MODE` of `"true"`. A database ID is not a credential.

Apply the schema to the **remote** D1 database:

```sh
npm run db:remote
```

Confirm the migration when prompted. Check that both `0001_initial.sql` and `0002_drive_lyrics.sql` are marked successful. This creates all database tables and four demo metadata entries. No audio files are stored.

Optional: if you were using v1.1 and have real saved SQLite data, stop the old instance, back up its storage folder, then see the migration note in section 9 **before** adding data to D1.

## 5. First production deployment (demo)

```sh
npm run deploy
```

Wrangler will display your HTTPS URL, commonly similar to:

```text
https://zainic-music.YOUR_SUBDOMAIN.workers.dev
```

The app intentionally refuses access with a 503 until the owner password is configured. Set the actual website login password as a Worker secret:

```sh
npx wrangler secret put APP_PASSWORD
```

Enter a strong private password when prompted (not a Google account password). This command updates the deployed Worker. Open the exact URL from Wrangler and log in with username `zainic` and your new password. The demo should work without accessing Drive.

If the app doesn't prompt for credentials, open a fresh private browser window. The root page and each API endpoint require the password; JS/CSS assets can be served without a Worker invocation because they contain no user data.

## 6. Configure Google Drive

If you already have a v1.1 service account key and have shared your intended folders, reuse it. No need to create a duplicate service account.

Otherwise:
1. Open the [Google Cloud Console](https://console.cloud.google.com/) and select or create a project.
2. In **APIs & Services → Library**, enable **Google Drive API**.
3. In **IAM & Admin → Service Accounts**, create a service account, e.g. `zainic-music`.
4. Open that account's **Keys → Add key → Create new key → JSON**, if allowed by your organization's policy. Save the downloaded key in a private location. No broad Google Cloud project Owner role or public Drive sharing is required.
5. Open the key file locally and identify the service account's `client_email`.
6. Share your intended music folder(s) with this email as **Viewer**. If you use a Shared Drive, your organization's sharing policies must allow access.

Place each audio track and its same-name JSON, TXT or LRC in the same Drive folder. Both MP3 and M4A are supported. See the filename and timestamp examples in [README.md](README.md).

Name the private key file `service-account.json` or keep it elsewhere. Never commit it to Git, paste it into client JavaScript, send it to another person, or expose it through Website/Build variables. Use runtime **Secrets** only.

Upload the JSON key as a Worker secret. In PowerShell, from the directory containing the key:

```powershell
(Get-Content .\service-account.json -Raw | ConvertFrom-Json | ConvertTo-Json -Compress -Depth 20) | npx wrangler secret put GOOGLE_SERVICE_ACCOUNT_JSON
```

On macOS/Linux:

```sh
npx wrangler secret put GOOGLE_SERVICE_ACCOUNT_JSON < service-account.json
```

Or in Cloudflare Dashboard → Workers & Pages → zainic-music → Settings → Variables and Secrets, create a **Secret** named `GOOGLE_SERVICE_ACCOUNT_JSON` and paste the full JSON. Save/deploy it.

Keep the key file private even after storing the secret. The Worker uses Web Crypto to sign a read-only Google Drive access request; no credentials reach the browser.

If key creation is not permitted, do not bypass your organization's restrictions. The Worker also supports a previously authorized OAuth refresh token via the runtime secrets `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `GOOGLE_REFRESH_TOKEN` with the `https://www.googleapis.com/auth/drive.readonly` scope. Interactive OAuth setup is not included.

## 7. Switch from demo mode to real music

Your Drive folder ID is the part after `/folders/` in its URL. You can enter multiple IDs separated by commas or use Settings later.

In `wrangler.jsonc`, update the `vars` section:

```json
"vars": {
  "DEMO_MODE": "false",
  "APP_USER": "zainic",
  "DRIVE_FOLDER_IDS": "YOUR_FOLDER_ID"
}
```

The username and folder IDs are configuration, not passwords. If you prefer not to commit folder IDs, leave `DRIVE_FOLDER_IDS` empty and enter them through Settings (D1 stores them after a successful scan).

Deploy:

```sh
npm run deploy
```

Open your website, then **Settings → Google Drive sources**. Enter folder IDs (one per line; full folder URLs work too) and click **Refresh music & lyrics**. The scan progresses page by page, including subfolders, until complete. Keep the page open during indexing. If the scan fails or you close it, refresh again; the previously completed library remains intact. Click **Library** to play a song.

The database remembers the last successfully scanned folders. After your first successful scan, future changes to them should be made through Settings rather than relying on changes to the environment variable alone.

## 8. Connect the GitHub repo (optional automatic deployment)

You said you will handle Git yourself. The package leaves your repository untouched. Once the manual deployment succeeds, commit/push your updated files as usual. Include the lockfile, `wrangler.jsonc`, `worker/`, `migrations/`, `public/`, and shared source; don't commit `.dev.vars`, `.env`, keys, `node_modules`, `.wrangler`, or private export files.

In the Cloudflare dashboard:
1. **Workers & Pages → zainic-music → Settings → Builds**.
2. Connect your GitHub account/repository to this **existing Worker**. Choose your production branch.
3. Root directory: repository root (leave default). Worker name must equal `zainic-music` in `wrangler.jsonc`.
4. Build command: leave blank (the static frontend requires no build). Dependencies are installed by Workers Builds.
5. Deploy command: `npx wrangler deploy`.
6. Keep preview builds disabled unless you set up a separate D1 test database and separate runtime secrets.
7. Save. Future pushes to your selected branch will deploy. Run database migrations manually when adding migrations: `npm run db:remote`.

The already configured runtime secrets are separate from build variables. Don't add actual credentials to the GitHub repository or build-time logs.

## 9. Optional: bring over your v1.1 data

Only if you have actual local SQLite data you want to keep. If you only uploaded the old source code to GitHub, skip this section.

After creating/migrating a **fresh** D1 database, stop your old server and make a backup of its database (including WAL if necessary; clean shutdown is preferred). Use the bundled exporter to convert metadata, lyrics, playlists, liked songs, and saved folder IDs:

```sh
node scripts/export-v1-data.mjs path/to/storage/zainic.sqlite zainic-import.sql
npx wrangler d1 execute DB --remote --file=zainic-import.sql
```

Confirm the destination is your new empty D1 database before running the import. Do not import over a D1 database containing playlists/lyrics you already want to retain: the script upserts matching IDs. The SQL output may contain private metadata and lyrics; keep it outside Git or use the ignored default name. It never exports audio or Drive tokens. Refresh the library in Drive mode after importing.

## 10. Troubleshooting

| Symptom | What to check |
|---|---|
| 503: Set APP_PASSWORD | Configure the deployed Worker runtime secret (not a build variable) |
| 401: Authentication required | Username matches APP_USER and password matches APP_PASSWORD. Retry in a private window |
| D1 does not exist / no such table | Verify real database UUID, binding DB, then apply remote migrations |
| 500, generic Worker error | Inspect dashboard logs or `npx wrangler tail`; check the migration and free-tier limits |
| Google authentication 400/401 | Check the private service-account JSON secret and Google Drive API. If newly created, wait briefly |
| Drive 403/404 | Confirm Viewer sharing to the key's client_email, correct folder ID, and shared-drive policy |
| Empty library | Set DEMO_MODE=false, deploy, then refresh the configured Drive folders in Settings |
| Scan interrupted | Start Refresh again; previous completed index stays available |
| Missing lyrics | Ensure the music and lyric share their filename stem and immediate Drive folder, then refresh the library. |
| Invalid lyric file | Check valid timestamp-to-string JSON or timed TXT/LRC lines, then click Reload lyrics. |
| Audio doesn't play | Check allowed Drive permissions, browser support for the file codec, cache limit, and whether the next track finished downloading |
| Wrangler CLI fails to start | Check Node >=22.19 and current OS permissions; test npm ci |
| CPU or request limit exceeded | Use smaller folders or smaller Drive lyric files; check Worker Free analytics. Do not artificially bypass quotas |

Use [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/), [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/), [D1 setup](https://developers.cloudflare.com/d1/get-started/), [Worker secrets](https://developers.cloudflare.com/workers/configuration/secrets/), and [Git integration](https://developers.cloudflare.com/workers/ci-cd/builds/) for authoritative service details.

The Free plan currently provides 100,000 Worker requests per day with a 10 ms CPU budget per HTTP invocation. Network waits aren't CPU time. D1 free allowances are currently 5 million rows read and 100,000 rows written per day, with 500 MB maximum per database (5 GB across the account). Static JS/CSS asset requests skip the Worker; the protected index and API count toward Worker requests. The app limits a sync to 10,000 discovered audio entries, 20,000 lyric files, 2,000 folders and 3,000 pages, playlists to 2,000 tracks, and individual lyrics files to 256 KiB. The browser cache remains 256 MiB per tab. These design limits help keep use appropriate for a personal library; they do not guarantee every workload fits in free CPU/database quotas.

Remote Google Drive and production Cloudflare limits were not tested here because account access was not supplied. Local D1 migration and Wrangler dry-run bundle verification succeeded; the live local preview was blocked by the environment. The code was tested with a D1-compatible SQLite adapter and mocked Drive responses.

Do not enable Cloudflare caching rules for `/api/*`. Audio responses are streamed, private, and marked no-store; no media files are uploaded to Pages/Workers Static Assets or written to D1. Browser-side audio bytes are discarded when playback stops or the tab closes. Use only music you have permission to stream.
