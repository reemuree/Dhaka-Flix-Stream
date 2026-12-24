# Dhaka Flix Hub V4

A lightweight Dhaka Flix catalog for an ISP server that can reach the DhakaFlix local servers. The interface copy is professional English throughout.

## What changed in V4 (bug fixes only, no design changes)

- **Windows Python detection:** auto-refresh now probes `python3` and `python` with `--version` and uses the first real Python 3. The Microsoft Store `python3` stub no longer blocks a working `python` install, which previously made every refresh fail on typical Windows PCs.
- **Gentler crawler:** episode indexing uses 3 parallel requests instead of 12, both crawlers stop early when a DhakaFlix host looks unreachable instead of retrying thousands of folders/shows, and a refresh is stopped after 90 minutes.
- **Partial crawls are rejected:** if a crawl returns far fewer titles than the live catalog (under 90% overall, or a category under 85%), the previous catalog keeps serving and the error is shown in the admin dashboard. For a genuine large removal upstream, restart with `CATALOG_ALLOW_SHRINK=1` and refresh again.
- **Startup crawl throttle:** the bundled catalog is stale, so one crawl runs shortly after the first start. If it fails, restarting no longer re-runs a full crawl every time; auto-retry happens at most once an hour. **Refresh Catalog Now** always runs immediately.
- **Restart stream limit:** stream sessions left open by a stopped server (for example Ctrl+C in VS Code) are closed on startup, so they no longer block a user's stream limit for hours.
- **Password-change gate:** until the default administrator password is changed, the admin gets no token, overall playlists and remote streams stay blocked, and the site returns to the Change Password page even after a reload.
- **Token disable:** disabling a token now stops remote playlists/streams for the administrator account too, not only regular users.
- **Poster fallback:** titles with apostrophes (for example "Ocean's Eleven") now show the title fallback correctly when a poster cannot load; search pagination with apostrophes also works.
- **Port in use:** starting a second copy prints a clear message instead of a stack trace.

## Upgrading from V3

Keep your existing `db` folder: copy it from the V3 folder into this V4 folder before starting, so the administrator password, users, and tokens are preserved. Without it, V4 starts fresh with the default administrator login. Keeping the V3 `data` folder is optional; V4 ships the same bundled catalog and auto-refresh will update it.

## Access model

- **Local guest/account access:** If the visitor's own network can reach DhakaFlix, catalog access and single-title playlists are free. Playlist entries point directly to the local DhakaFlix server, so video does not pass through this app.
- **No local access:** If DhakaFlix cannot be reached from the visitor's device, the site shows: “DhakaFlix is not available on your network.”
- **Remote access:** Account creation alone does not enable remote access. The administrator manually activates a user's subscription, expiry period, and concurrent stream limit.
- **Tokens:** The administrator can disable, enable, or regenerate any user token. Disabling a token immediately blocks remote playlists and stops active proxy streams, including for the administrator account itself. Free local access remains unchanged.
- **Playlists:** Regular users can access single-movie, single-series, season, and single-episode playlists only. Overall all-movie, all-series, and category M3U playlists are administrator-only.
- **Playback:** Playlists open in VLC. There is no browser player and no transcoding, so CPU and RAM use stay low. Remote proxy playback uses the ISP server's outbound bandwidth.

## Database

SQLite is used for users, subscriptions, tokens, sessions, stream sessions, settings, and administrator logs. The database runs in WAL mode and is stored at:

```text
/app/db/app.db
```

Docker Compose mounts `./db` to `/app/db`, so accounts and tokens survive container rebuilds.

## Run with Docker Compose / CasaOS

```bash
cp .env.example .env
# Edit .env if needed.
docker compose up -d --build
```

Open:

```text
http://SERVER-IP:8080
```

Default first-run administrator login, only when `ADMIN_PASSWORD` is blank:

```text
Username: admin
Password: admin12345
```

The administrator must change this password immediately after the first sign-in. A stronger option is to set `ADMIN_PASSWORD` in `.env` before the first start.

For CasaOS, import `docker-compose.yml` as a custom app and keep the `./db:/app/db` and `./data:/app/data` volume mappings.

## Tunnel / public domain

Expose only port `8080` through your reverse proxy or tunnel. Do not expose the CasaOS administration panel publicly.

After the domain works, set:

```env
PUBLIC_BASE_URL=https://flix.example.com
TRUST_PROXY=1
```

Then restart:

```bash
docker compose up -d
```

`PUBLIC_BASE_URL` makes copied playlist and proxy URLs use the public domain. `TRUST_PROXY=1` should be used only behind your own trusted reverse proxy or tunnel.

Important: if the public site is served over HTTPS, browsers may block the HTTP DhakaFlix reachability probe as mixed content. In that case local direct mode may not be detected in the browser even on a supported network. The downloaded local playlist still contains direct links for VLC, and approved remote users can use proxy playlists. For the smoothest local guest experience, also provide the hub over HTTP on the local network.

## Catalog updates (auto-fetch)

New DhakaFlix uploads are fetched automatically. The server re-runs the
crawler (`update-catalog.py`, then `index-episodes.py` for episodes) every
`CATALOG_REFRESH_HOURS` hours (default **6**; set `0` to disable) and reloads
the catalog without a restart, so a new movie or series appears on the home
page within one refresh interval of being uploaded to DhakaFlix.

- On startup, a refresh runs shortly after boot only if the catalog is older
  than the interval. The bundled catalog is older than that, so expect one
  crawl shortly after the first start; the site stays usable while it runs.
  If that crawl fails, auto-retry on startup happens at most once an hour,
  so restarting for testing does not hammer DhakaFlix. Use
  **Refresh Catalog Now** to run it immediately, or set
  `CATALOG_REFRESH_ON_START=1` to force a crawl on every start.
- The crawl writes to a staging folder first. Only a fully successful crawl
  replaces the live JSON; if DhakaFlix is unreachable, the crawl fails, or
  it returns far fewer titles than the live catalog (a partial crawl), the
  previous catalog keeps serving and the error is shown in
  **Admin Panel → Dashboard**. Episode indexing runs with low concurrency
  (3 parallel requests) and both crawlers stop early when a host looks
  unreachable, so a refresh does not hammer the DhakaFlix servers.
- **Admin Panel → Dashboard → Refresh Catalog Now** starts a crawl
  immediately and shows its status; **Reload Catalog** only re-reads the
  JSON files already on disk.
- Docker Compose mounts `./data:/app/data`, so the refreshed catalog
  survives container rebuilds. If that folder is empty on first start, it is
  seeded from the catalog baked into the image. Keep the folder writable by
  the container user.
- The Docker image includes Python 3 for the crawler. Running outside Docker
  (for example `npm start` in VS Code on Windows) needs Python 3 installed
  and available as `python3` or `python` (or set `CATALOG_PYTHON` to its
  path). The server probes both names with `--version`, so the Microsoft
  Store `python3` stub on Windows does not block a working `python`.
  Without Python, auto-refresh logs an error and the bundled catalog
  keeps serving.

Overall playlist URLs always generate from the currently loaded catalog, so they stay current after a catalog reload. A downloaded `.m3u` file is a snapshot; use the copied playlist URL for auto-updating access in VLC or an IPTV player.

## Resource use and limits

- No transcoding or browser-player pipeline.
- Local playback bypasses this server.
- Remote playback is a range-capable proxy; CPU/RAM use is low, outbound bandwidth is the main cost.
- Docker log rotation is capped at 10 MB × 3 files.
- Compose defaults cap the container at 1.5 CPUs and 768 MB RAM; adjust for your server if needed.

## Development

Requires Node.js 22.5 or newer for the built-in SQLite module.

```bash
npm start
npm test
```
