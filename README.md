# ClipVault

Self-hosted hosting and sharing for game clips. A replacement for
[Fireshare](https://github.com/ShaneIsrael/fireshare) aimed at a small group of
players (5 to 50 accounts): drop a clip, watch it in the browser, share it with
a link.

- **SSO** through OIDC (Authentik, Keycloak, …), with an `admin` role taken from
  a group; a `dev` mode lets you try it without an identity provider.
- **Per-clip visibility**: `public`, `members` (signed-in accounts), `link`
  (unlisted, readable by anyone with the URL).
- **Direct playback** of the original file (`Range`, 206), with optional
  **720p and 480p** H.264 copies (CPU, NVENC or VA-API).
- **Excerpt editor** with preview and start/end markers. Save a separate
  members-only clip without changing the original.
- **Live uploads** with progress, cancellation, playback and one-click sharing.
  Authors and admins can see per-clip daily and 30-day page views.
- **Technical metadata** extracted on the fly by `ffprobe` (resolution, fps,
  codec, size, duration) and thumbnails by `ffmpeg`.
- **Five themes**, chosen per instance from `/admin`: Ember, Tide, Moss, Aurora,
  Paper.
- **Grid and list views** with quick link copying. Press `/` to search titles,
  descriptions, games, players and tags, or filter by game, tag, age and duration.
- **Single-use invites**, view counter and public link expiry.
- **SQLite** with [backup, restore and orphan cleanup](server/MAINTENANCE.md),
  including media stored on a separate volume.

## Screenshots

Afterglow in the default Ember theme. The demo clips were generated with
`ffmpeg` from the built-in pixel art. No personal videos are shown.

![Library](docs/screenshots/library.png)

![Player](docs/screenshots/watch.png)

| Upload | Instance settings |
| --- | --- |
| ![Upload](docs/screenshots/upload.png) | ![Settings](docs/screenshots/admin.png) |

| Library (mobile) | Player (mobile) |
| --- | --- |
| ![Library on mobile](docs/screenshots/mobile-library.png) | ![Player on mobile](docs/screenshots/mobile-watch.png) |

## Stack

Node 22 · TypeScript · Fastify 5 · server-rendered EJS · SQLite
(`better-sqlite3`) · `ffmpeg`/`ffprobe` · hand-written CSS, no front-end
framework and no build step.

## Getting started

```bash
cd server
npm install
npm run db:seed        # optional demo database: 5 accounts, 14 clips
npm run media          # optional: generate playable demo videos (requires ffmpeg)
npm start              # http://localhost:8099
```

For development: `npm run dev` (hot reload); `npm run build` runs a full
`tsc --noEmit`. Run `npm test` with Node 22.18+ and `ffmpeg`/`ffprobe` installed.

**Upgrading to 0.3.0?** See the [release notes and upgrade checklist](CHANGELOG.md).

Configuration is environment-based — see [`server/.env.example`](server/.env.example)
and [`server/README.md`](server/README.md) for the details (TLS-terminating
proxy, `TRUST_PROXY`, OIDC, quotas, importing existing videos, post-deploy
checks).

## Design

The Afterglow interface lives in [`server/templates/`](server/templates/) and
[`server/public/`](server/public/). The artwork and fonts are served locally.
DM Sans and Space Grotesk are distributed under the SIL Open Font License;
see the license files alongside the fonts. [`design/`](design/) and
[`mockups/`](mockups/) preserve the earlier design studies.

## Security

The model is documented in [`server/README.md`](server/README.md): `SameSite`
plus an `Origin` check instead of per-form CSRF tokens, `TRUST_PROXY` as a
number of trusted proxies (never `true`), `COOKIE_SECURE` behind a
TLS-terminating proxy, hardened container (read-only root, capabilities
dropped, `ffmpeg` time-boxed). To report a vulnerability, see
[`SECURITY.md`](SECURITY.md).

## License

[MIT](LICENSE).
