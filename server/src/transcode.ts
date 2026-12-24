import { db, type Clip } from "./db.ts";
import { transcodeClip, transcodeMode } from "./video.ts";

if (transcodeMode === "off") {
  console.log("Transcoding disabled. Set TRANSCODE=cpu, nvenc or vaapi.");
} else {
  // Don't hold a SQLite cursor open while ffmpeg runs.
  const next = db.prepare<[number], Clip>(
    "SELECT * FROM clips WHERE deleted_at IS NULL AND id > ? ORDER BY id LIMIT 1",
  );
  let id = 0;
  let checked = 0;
  let failed = 0;
  for (let clip = next.get(id); clip; clip = next.get(id)) {
    id = clip.id;
    checked++;
    try {
      await transcodeClip(clip);
    } catch (error) {
      failed++;
      console.error(`${clip.file_path}: ${error instanceof Error ? error.message : error}`);
    }
  }
  console.log(`${checked} clip(s) checked · ${failed} failed`);
  if (failed) process.exitCode = 1;
}
