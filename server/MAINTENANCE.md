# ClipVault 0.3.0 — local maintenance

Run from `server/` as the service user, with the server's environment and mounts.
`DATA_DIR` defaults to `server/data`; `MEDIA_DIR` defaults to `DATA_DIR/media`
but can be a separate volume. **Verify the pair before cleanup**: a different
valid database cannot identify which files belong to this library.

## Back up

```sh
npm run backup -- /backups/clipvault-2026-04-01
```

Use a new directory under an existing, trusted parent outside both live trees.
Existing destinations are refused. Allow space for the full library, including
external imports. Pause uploads, edits, deletes, imports and video workers first:
SQLite's online backup includes committed WAL data, but the filesystem is not
part of that snapshot. Stop the service if you cannot keep media stable.

The private directory contains `clipvault.db`, `.session-secret` if present on
disk, and `media/` with each non-deleted clip's original, referenced thumbnail
and existing `<file_path>.480p.mp4` and `<file_path>.720p.mp4`. Imported original
symlinks are followed and stored as regular files. Trust and check their targets
first. Missing required files, broken links and unexpected symlinks fail the
backup. Soft-deleted rows remain in SQLite; their media, untracked files, `.env`
and environment-only secrets are not backed up. Save configuration separately.

Use only a successful backup with the `COMPLETE` marker written last. Discard
interrupted copies without it; retry to a new path. The marker is not a checksum.
Keep a protected off-host copy: local backups are unencrypted and include private
clips, account data and possibly the session key.

## Restore

1. Stop the server and workers. Retain the old data and media directories intact
   for rollback. Never overlay a running database or reuse old `-wal`/`-shm` files.
2. Check `COMPLETE`. Copy `clipvault.db` and, if present, `.session-secret` into
   a **fresh** `DATA_DIR`. Copy the **contents** of `media/` into a fresh
   `MEDIA_DIR`. Restore service ownership, restrict directories to `0700` and
   the secret to `0600`. Restore environment secrets and configuration separately.
3. Point the same server version at the new paths. Original import paths remain
   metadata; playback uses the restored copies, not the external source tree.
   With `DATA_DIR` set to the restore path, run
   `sqlite3 -readonly "$DATA_DIR/clipvault.db" 'PRAGMA integrity_check;'` (expect
   `ok`) before starting. Verify sign-in, thumbnails, originals, imports and renditions
   before reopening writes. Rehearse this on an isolated instance periodically.

## Clean up orphans

```sh
npm run cleanup             # preview only
npm run cleanup -- --apply  # rescan and permanently unlink eligible files
```

Back up first, stop all writers and review the preview. Apply holds a SQLite
write lock while scanning, not a filesystem lock. A failure cannot undo files
already removed. Only single-link regular files at the top of `MEDIA_DIR` with
mtime **older than 24 hours** and these exact names qualify:

- `clip-<uuid>.<ext>`, `clip-<uuid>.jpg` and `clip-<uuid>.<ext>.{480,720}p.mp4`
- `.incoming-<uuid>.<ext>`, `.incoming-<uuid>.jpg` and `.cut-<uuid>.mp4`

`<uuid>` is a lowercase UUIDv4; `<ext>` is `mp4`, `mkv`, `mov` or `webm`.
Every clip row (even soft-deleted) protects its original, thumbnail, rendition
names and import source basename. Top-level symlinks and their resolved targets
are protected. No recursion, database row deletion or automatic cleanup of
legacy names, imports or unknown files. Names are the ownership signal: never
store unrelated files using these reserved patterns in the media directory.
