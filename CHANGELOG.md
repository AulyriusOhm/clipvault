# ClipVault releases

## 0.3.1 — Watch

- Watch puts playback first, with controls that fade during playback and a theater mode that moves recommendations below the video.
- Recommendations reuse the library's clip cards, avatars and pixel art. On smaller screens they follow the clip information and actions.
- Copy the link or download the original beside the author's name. Owners and admins can edit or delete from the overflow menu.
- Switch between the description, file details, viewer statistics and excerpt tools using tabs or the keyboard. Existing access rules and the compact share page are unchanged.

No database migration or configuration changes are required when upgrading from 0.3.0. Restarting the service clears in-memory sessions.

## 0.3.0 — Reliability & video

- Uploads show real transfer progress and support cancellation. Processing updates automatically, with **Watch** and **Copy link** when ready. Failed uploads clean up their files; interrupted jobs are marked failed on startup.
- Optional CPU, NVENC or VA-API encoding creates 720p and 480p MP4 playback copies without upscaling. The original remains available. A backfill command handles existing libraries.
- Authors and admins can preview and save an excerpt of up to five minutes from the watch page. The new clip is visible to instance members, independent of the source.
- Per-clip statistics show seven days of page opens and a 30-day breakdown by watch/share page. Existing lifetime totals are retained.
- Same-origin forms work in Chromium. Session cookies now last 30 days; in-memory sessions still end on restart. Single-use invitations survive the SSO round trip.
- Metadata edits no longer renew expired links. Owners can still manage expired clips. The admin upload limit is applied to new requests. Media responses use the correct content type and handle suffix byte ranges.
- Added isolated integration tests, SQLite and media backups, and conservative orphan cleanup.

### Upgrading from 0.2.0

1. Pause writes. Back up the database, media (including separate mounts), session key and configuration. See [maintenance](server/MAINTENANCE.md).
2. Check that the media filesystem supports hard links, and that `BASE_URL` or the saved public URL matches the exact browser origin. Review the saved maximum file size: it now overrides `MAX_UPLOAD_GB` when present.
3. Keep `TRANSCODE=off` for the previous direct-play behavior, or enable an [encoder](server/README.md#video-and-uploads). Plan for additional disk space before backfilling.
4. From `server/`, run `npm ci`, `npm run build` and `npm test` on a development host. Restart the service with the new files, or rebuild the image with `docker compose up -d --build`. Startup adds the `daily_views` table without rewriting old clips. Do not reset or seed an existing library.
5. Verify sign-in, an upload, a shared link, playback and an excerpt. Run `npm run transcode` with an encoder enabled to process existing clips if desired.
