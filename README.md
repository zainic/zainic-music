# zainic-music

A private Google Drive-powered music player with browser-local audio caching, smart queue prefetching, synchronized lyrics and retro-inspired audio visualizers.



\## Deploy for free on Cloudflare



Use \*\*Cloudflare Workers + Static Assets + D1\*\*, a full-stack alternative to static-only Cloudflare Pages. This edition requires no continuously running VPS and does not write music to Cloudflare storage. Streaming is limited by Cloudflare's free-tier quotas, Drive quotas, and available browser memory.



\[\*\*Step-by-step Cloudflare deployment guide\*\*](DEPLOY-CLOUDFLARE.md) — includes Windows/PowerShell setup, D1 creation, runtime secrets, Google Drive credentials, connecting GitHub, and troubleshooting.



\### Quick start (local Cloudflare runtime)



Install Node.js 24 LTS (minimum 22.19), then:



```sh

npm ci

npm test

npm run db:local

```



Copy `.dev.vars.example` to `.dev.vars` (use `Copy-Item .dev.vars.example .dev.vars` on Windows PowerShell). Set a test password in that file. Run:



```sh

npm run dev

```



Open the local URL Wrangler prints, usually http://localhost:8787. Sign in as `zainic` using your test password. Demo mode generates the same v1.1 audio \*\*on the listener's device\*\*, not on Cloudflare.



\### Production overview



```text

Google Drive (read-only authorized files)

&#x20;             |

&#x20;     Cloudflare Worker (stream relay, no audio storage)

&#x20;             |

&#x20;     Browser Blob cache (current + next track)

&#x20;             |

&#x20;     HTML audio / visualizer / synced lyrics



Cloudflare Static Assets: UI

D1: track metadata, playlists, favorites, lyrics, folder configuration

```



\## Existing self-hosted option



Node/Docker support remains available. Run `npm start` for the local demo without Wrangler. See \[SELF-HOSTED.md](SELF-HOSTED.md) for Docker, local SQLite and traditional Google Drive credentials.



\## Features



\* Recursive folder sync, paginated metadata indexing, search, playlists, favorites, queue editing.

\* Read-only Google Drive integration via server-side service account or OAuth credentials.

\* Local binary cache limited to 256 MiB per tab; current + next track only, with cancellation and cleanup.

\* Timestamped JSON/TXT/LRC lyrics, automatic highlighting and click-to-seek.

\* Aurora, Spectrum, Waveform and Retro Tunnel reactive visualizers.

\* Basic owner authentication and private, uncached API responses.



\## Project files



```text

worker/               Cloudflare Worker API, Drive REST authentication, staged folder sync

migrations/           D1 schema and existing demo metadata

public/               Shared responsive UI, Blob cache, browser-side demo

wrangler.jsonc        Cloudflare deployment and D1 binding

src/                  Original Node HTTP / SQLite fallback and shared lyrics parser

test/                 Node automated tests (Worker routes with SQLite D1-compatible adapter)

scripts/              Optional metadata import/export utility

Dockerfile/compose.yaml  Self-hosted fallback

```



\## Verification and limitations



18 automated tests passed at delivery: Worker authentication, D1 SQL, paginated and atomic indexing, service-account JWT signing with mocked Google, audio streaming, demo equivalence, browser cache lifecycle, and the previous Node backend. Wrangler applied the local D1 migration and built the deploy bundle successfully. A live Wrangler preview was blocked by the development environment's network-interface restriction; production deployment, actual Google Drive access, browser playback, and the Free plan's CPU budget must be verified on your account. No Cloudflare account or GitHub repository has been changed.



The Cloudflare edition is a single-owner app, not a public service for distributing a protected music catalog. It does not support per-user accounts, permanent offline storage, progressive playback before the current track is downloaded, gapless transitions, file transcoding, or storing full music files on the server. Use only music you have permission to stream.





