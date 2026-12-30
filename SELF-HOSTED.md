> For Cloudflare Workers deployment use [DEPLOY-CLOUDFLARE.md](DEPLOY-CLOUDFLARE.md). This guide describes the included Node/Docker fallback.

# Zainic-Music — self-hosted fallback

**Your music. Your cloud. Your atmosphere.**

A self-hosted, personal music player with a Google Drive-backed library, disposable browser-local audio cache, queue prefetch, timestamped lyrics and real Web Audio visualizations inspired by classic desktop music players.

## Run the demo (no Google account required)

Requirements: Node.js **22.19 or newer** (Node 24 recommended). No npm packages or build step are required for the self-hosted server. Wrangler is required only for the Cloudflare edition. Node's built-in SQLite module may print an experimental-feature warning on Node 22.

```sh
npm start
```

Open http://127.0.0.1:3000 in your own browser. The demo includes four locally synthesized 40-second audio tracks and sample lyrics. Open **Library**, select a song, and add tracks to the queue with `+`. You can also use **Play all**. The demo uses the same streaming and cache code as Drive mode. Nothing is downloaded from Google in demo mode.

Run automated tests with `npm test`.

## Connect your Google Drive library

1. In your Google Cloud project, enable the Google Drive API and create a service account with a JSON key, if permitted by your organization. Alternatively use a pre-authorized OAuth refresh token (see below).
2. In Drive, share each music folder with the service account's `client_email`, as **Viewer**. For a Shared Drive, ensure the service account can read the intended folders under your organization's sharing rules. Keep your music private; public link sharing is not required.
3. Copy `.env.example` to `.env`. Set `DEMO_MODE=false`, set `GOOGLE_APPLICATION_CREDENTIALS` to the path of the JSON key, and set `DRIVE_FOLDER_IDS` to comma-separated folder IDs. The ID is the part after `/folders/` in a Drive folder URL. You can also add folders in **Settings** after starting the server.
4. Set `APP_PASSWORD` to a strong private password (and `APP_USER` if desired). Credentials must never be committed to Git or sent to the browser.
5. Run `npm start`, open the app, go to **Settings**, and click **Refresh music library** if needed.

The Drive API integration requests `drive.readonly` access. It lists audio files recursively and follows pagination. Google Drive is the only permanent audio source. The app does not upload, modify, or delete your original Drive files. If service account keys are not allowed, use the alternative credentials below instead.

### OAuth alternative

Supply `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `GOOGLE_REFRESH_TOKEN` in `.env`. The refresh token must already have been authorized for the `https://www.googleapis.com/auth/drive.readonly` scope and for the account that can read your folders. Interactive OAuth authorization is not included in this release. Never put tokens in the frontend or URL.

### Docker

```sh
cp .env.example .env
mkdir -p secrets
# For Drive mode: place your key at secrets/drive.json, readable by container UID 1000.
# Set DEMO_MODE=false, DRIVE_FOLDER_IDS, APP_PASSWORD in .env.
docker compose up --build -d
```

The container listens on port 3000, published to the host loopback only. Only SQLite metadata, lyrics, favorites and playlists use the `zainic_data` volume. Music is never written there. The example reverse proxy disables response buffering, proxy caching and proxy temporary files; maintain these settings in production. For remote access, configure HTTPS with your own reverse proxy (see `deploy/nginx.conf.example`) and enable password authentication. Do not expose an unauthenticated instance. This is a single-owner app: users sharing the password share playlists, favorites, library and administrative permissions. Separate browser playback sessions still have independent queues.

## Lyrics

Place each song and a matching JSON, TXT or LRC lyric file in the same Google Drive folder, for example `Artist — Title.m4a` and `Artist — Title.json`. Refresh music & lyrics in Settings. The app matches by normalized filename and immediate parent folder and fetches the lyrics when a song is selected. Example JSON (valid JSON requires commas between entries):

```json
{
  "00:00.000": "First line",
  "00:05.500": "Second line",
  "00:12.250": "Third line"
}
```

Or `song.txt` / `song.lrc`:

```text
[00:00.000] First line
[00:05.500] Second line
[00:12.250] Third line
```

Seconds (e.g. `"5.5"`) and `HH:MM:SS.mmm` are also accepted. The parser sorts timestamps, validates input, and retains blank timed lines; duplicate timestamps use the last line. Only lyric file IDs and formats are indexed in SQLite; their contents are fetched from Drive. Edit in Drive and use Reload lyrics; rescan after renaming, adding or removing files. Legacy uploaded text remains in SQLite but is ignored in Drive mode. The active line follows the actual audio clock; click a line to seek. No external lyrics service is used.

## Audio lifecycle (v1.1)

```text
Google Drive ----> authenticated streaming relay ----> browser-local Blob cache
                      (no audio disk writes)               |          |
                                                      current        next
                                                         |          prefetch
                                              audio + lyrics + Web Audio FFT
                                                         |
                                          end/skip -> local release -> next
```

- In Drive mode, the server validates the requested track against the indexed library, obtains audio using its private read-only credentials and pipes the response to the browser. Node stream backpressure limits in-flight data. No server audio directory, lease manager or persistent audio files are used. The reverse proxy example explicitly disables audio disk buffering and caching.
- A manually chosen uncached track is downloaded into this tab's temporary binary Blob cache before playback starts. A cached next track reuses the existing Blob URL, with local seeking; if the download is unfinished it waits on the same request rather than starting another. Playback triggers prefetch of the next queued track.
- Ending or skipping a track detaches it from the player and revokes its Blob URL unless it is still the current/next track. Queue edits cancel unused downloads. Repeat and pause keep the current track. Stop clears the cache. Closing/reloading the tab discards its temporary cache; the browser controls the exact timing of memory reclamation.
- The browser cache has a 256 MiB logical audio-byte limit per tab (see `public/local-cache.js`). The limit includes partial downloads. Browser memory overhead can be larger, and available memory varies by device. A too-large next track is deferred until it becomes current; a single track exceeding the cap cannot play in this release.
- Blob storage is browser-managed and binary-safe. This is not the small string-based `localStorage` API, and it is not a persistent offline library. Browsers may manage Blob backing storage on the device themselves. No music survives a normal tab reload in the app's cache.
- Failed or cancelled downloads are released locally. The relay aborts its upstream Drive request if the browser disconnects. The relay times out individual transfers after 10 minutes.
- Each tab has its own cache; simultaneous listeners can request the same Drive track independently. A prefetched track does not contact the server again for its audio, but uncached selections, metadata, and lyrics still use the server. Server network bandwidth is still used; audio does not travel directly from Drive to the browser because credentials must remain private.
- Back up the SQLite database using SQLite's backup mechanism or stop the app first. It contains no audio.

### Upgrade from v1.0

Stop the old instance before replacing its code. Keep your existing `.env`, database directory, and Drive credentials. The obsolete `CACHE_MAX_MB` and `SESSION_TTL_SECONDS` environment variables are ignored and may be removed. On startup, v1.1 removes the old application's hashed `.audio` and `.part` files under `DATA_DIR/cache`, but does not touch other files or the original Drive music. The old empty cache directory can be removed manually. Rebuild the Docker image if using Docker.

## Player features

- Responsive dark mint/violet interface; desktop and mobile layouts.
- HTML audio playback from browser-local Blob URLs with seeking; real FFT-based Aurora, Spectrum, Waveform and Retro Tunnel modes; fullscreen visualizer and lyrics.
- Play/pause, seek, volume, mute, previous/next, repeat, shuffle, queue reorder/removal, playlists and liked songs.
- Search, automatic Drive lyric matching, recursive Drive folder sync, browser-local cache monitoring and stop/clear control.
- Library metadata, favorites, playlists and lyric associations persist; queue/history remain per browser page and reset on reload.

## Project layout

```text
public/           HTML, CSS, frontend JavaScript and canvas visualizer
src/server.js     HTTP API, static app, private authentication, streaming relay
src/drive.js      Google Drive REST client and generated demo source
public/local-cache.js  tab-scoped cache, deduplication, cancellation and cleanup
src/db.js         SQLite schema and metadata indexing
src/lyrics.js     JSON/TXT/LRC lyric validation
 test/            Node automated tests
 deploy/          reverse proxy example
```

## Scope and verification

This implementation uses dependency-free Node HTTP, browser JavaScript and built-in SQLite instead of the initially proposed Next.js/Express/Prisma stack, because the package registry was unavailable during development. The dark UI remains the same, with browser-local cache status instead of server cache status. It is intended for private self-hosting, not a public multi-tenant streaming service.

Metadata is inferred from `Artist — Title.ext` filenames (en dash and spaced hyphen also accepted); embedded tags, album artwork extraction, manual metadata editing, gapless playback, transcoding, a graphical timing-offset editor, per-user accounts and persistent queue state are not included. Supported audio formats depend on browser decoding support (MP3 and M4A/AAC are supported by most modern browsers; WAV is also typical; FLAC, AAC, Ogg etc. vary). The cache prefetches full files, not partial progressive audio segments. A live Google Drive connection requires your own credentials and has not been verified in this environment; the Drive client is tested against mock responses. The v1.1 cache and relay are covered by automated tests, including a mocked Drive source and actual HTTP transfers. Browser visual and end-to-end playback verification has not yet been completed. Docker and the reverse proxy configuration are provided but were not run here.

Only use music you have permission to store and stream.
