<h1 align="center">
  <a href="https://clipvault.lanro.eu/"><img src="docs/screenshots/clipvault.png" alt="ClipVault — Self-hosted game clips" width="100%"></a>
</h1>

<p align="center">
  <a href="https://clipvault.lanro.eu/">Website (FR)</a> ·
  <a href="#try-it-locally">Quick start</a> ·
  <a href="server/README.md#deployment-production">Deployment</a> ·
  <a href="https://github.com/AulyriusOhm/clipvault/releases/latest">Latest release</a>
</p>

**Keep the whole match on your server. Share just the winning goal.**
ClipVault is a video library for small gaming groups. Upload a recording, mark the start and end of a play in the browser, then send your friends a link. The original stays untouched.

![ClipVault player with a Rocket League clip, sharing controls and the next clips in the queue](docs/screenshots/watch.webp)

## Try it locally

You’ll need Git, **Node.js 22.18+**, and **FFmpeg** with `ffprobe`. In a fresh checkout:

```sh
git clone https://github.com/AulyriusOhm/clipvault.git
cd clipvault/server
npm ci
npm run db:seed
npm run media
HOST=127.0.0.1 npm start
```

Open [localhost:8099](http://127.0.0.1:8099). The two demo commands create five accounts and 14 synthetic clips. Skip both to start with an empty library.

> **Keep the demo local.** Anyone who can reach the server in development mode can sign in as an administrator. Configure OIDC and HTTPS using the [production checklist](server/README.md#before-exposing-it-to-the-internet) before inviting your group.

## From recording to shared clip

- **Find a play.** Press `/` to search by player, game, title or tag. Switch between a thumbnail grid and a compact list, or narrow the results by date and duration.
- **Watch the original.** Play browser-compatible files directly, or generate 720p and 480p H.264 copies with the CPU, NVENC or VA-API. Theater mode moves recommendations below the video.
- **Cut an excerpt.** Authors and admins can preview and save up to five minutes as a new, members-only clip. Change its visibility separately from the original.
- **Choose who can watch.** Keep a clip for signed-in members, list it publicly or share an unlisted link. Anyone with that link can watch until it expires. Authors and admins can see page views for the last 30 days.

| Clip library | Excerpt editor |
| :---: | :---: |
| ![Library filtered by game, age and tag](docs/screenshots/library.webp) | ![Start and end markers below the player](docs/screenshots/trim.webp) |

<details>
<summary>More screenshots — mobile, uploads and instance settings</summary>

| Mobile library | Mobile player |
| :---: | :---: |
| ![Library on a phone](docs/screenshots/library-mobile.webp) | ![Player and sharing controls on a phone](docs/screenshots/watch-mobile.webp) |

| Upload | Administration |
| :---: | :---: |
| ![Upload form and visibility options](docs/screenshots/upload.png) | ![Instance settings and invitations](docs/screenshots/admin.png) |

The screenshots use the Ember theme and sample artwork. The [website gallery](https://clipvault.lanro.eu/#apercu) also shows Tide, Moss, Aurora and Paper.

</details>

## Run your own instance

| Task | Guide |
| --- | --- |
| Set up the server | [Environment variables](server/.env.example) · [Compose file](server/docker-compose.yml) · [Reverse proxy](server/README.md#deployment-production) |
| Manage access | [OIDC sign-in](server/README.md#authentik-sso) · [Single-use invites](server/README.md#invites) · [Visibility](server/README.md#visibility) |
| Bring your recordings | [Import videos](server/README.md#importing-existing-videos) · [Encoding and uploads](server/README.md#video-and-uploads) |
| Maintain the library | [Back up and restore SQLite and media](server/MAINTENANCE.md) · [Release notes and upgrades](CHANGELOG.md) |

## Development

ClipVault uses TypeScript, Fastify 5, SQLite and server-rendered EJS. The [templates](server/templates/) and [static assets](server/public/) need no frontend build step. DM Sans and Space Grotesk are served locally under the SIL Open Font License.

From `server/`, run `npm run dev` for hot reload, `npm run build` for type checking and `npm test` for the isolated integration tests. Tests require FFmpeg with libvpx-vp9, libx264 and AAC.

[Security model](server/README.md#security) · [Report a vulnerability](SECURITY.md) · [MIT license](LICENSE)
