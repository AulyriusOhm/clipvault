import fs from "node:fs";
import path from "node:path";
import type { FastifyBaseLogger } from "fastify";
import { config } from "./config.ts";
import { db, type Clip } from "./db.ts";
import { encodeFile, probe } from "./media.ts";

export const HEIGHTS = [720, 480] as const;
export const transcodeMode = process.env.TRANSCODE ?? "off";
if (!["off", "cpu", "nvenc", "vaapi"].includes(transcodeMode)) {
  throw new Error("Invalid TRANSCODE (expected off | cpu | nvenc | vaapi)");
}

const MAX_JOBS = 8;
let pending = 0;
let tail = Promise.resolve();
const queued = new Set<number>();

// One encoder at a time, including foreground cuts. A failure must not stall later jobs.
async function schedule(work: () => Promise<void>): Promise<void> {
  if (pending >= MAX_JOBS) throw new Error("Video queue is full");
  pending++;
  const job = tail.then(work).finally(() => { pending--; });
  tail = job.catch(() => {});
  return job;
}

export function renditionPath(clip: Clip, height: number): string {
  return path.join(config.mediaDir, `${clip.file_path}.${height}p.mp4`);
}

function ready(file: string): boolean {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  return !!stat?.isFile() && stat.size > 0;
}

export function qualities(clip: Clip): number[] {
  return HEIGHTS.filter((height) => ready(renditionPath(clip, height)));
}

export function playbackOptions(clip: Clip) {
  return { qualities: qualities(clip), encoding: queued.has(clip.id) };
}

function encode(
  input: string,
  output: string,
  job: { start: number; end: number } | { height: number; publish: (temp: string, output: string) => void },
): Promise<void> {
  const beforeInput = ["-xerror"];
  const flags = ["-map", "0:a:0?", "-map_metadata", "-1", "-map_chapters", "-1", "-fps_mode", "vfr"];
  const scale = "height" in job ? `scale=-2:${job.height}` : "scale=trunc(iw/2)*2:trunc(ih/2)*2";
  if ("start" in job) {
    beforeInput.push("-ss", job.start.toFixed(6));
    flags.push("-t", (job.end - job.start).toFixed(6));
  }
  switch (transcodeMode) {
    case "vaapi":
      beforeInput.push("-vaapi_device", process.env.VAAPI_DEVICE || "/dev/dri/renderD128");
      flags.push("-vf", `${scale},format=nv12,hwupload`, "-c:v", "h264_vaapi", "-qp", "23");
      break;
    case "nvenc":
      flags.push("-vf", scale, "-pix_fmt", "yuv420p", "-c:v", "h264_nvenc", "-preset", "p4", "-cq", "23", "-b:v", "0");
      break;
    default:
      flags.push("-vf", scale, "-pix_fmt", "yuv420p", "-c:v", "libx264", "-preset", "veryfast", "-crf", "22");
  }
  flags.push("-c:a", "aac", "-ac", "2", "-b:a", "128k", "-movflags", "+faststart", "-f", "mp4");
  return encodeFile(input, output, {
    beforeInput, flags, timeout: 2 * 60 * 60_000,
    publish: "publish" in job ? job.publish : fs.linkSync,
  });
}

export async function cutVideo(input: string, output: string, start: number, end: number): Promise<void> {
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) {
    throw new RangeError("Invalid video cut interval");
  }
  await schedule(() => encode(input, output, { start, end }));
}

const active = db.prepare("SELECT 1 FROM clips WHERE id = ? AND file_path = ? AND deleted_at IS NULL");

async function render(clip: Clip): Promise<void> {
  const input = path.join(config.mediaDir, clip.file_path);
  const isActive = () => active.get(clip.id, clip.file_path);
  if (!isActive() || qualities(clip).length === HEIGHTS.length) return;

  // Older imports may have missing or pre-rotation dimensions.
  const source = await probe(input);
  // Serialize the last check and publication with deletion, even from the CLI.
  const publish = db.transaction((temp: string, output: string) => {
    if (isActive() && !ready(output)) fs.linkSync(temp, output);
  });
  for (const height of HEIGHTS) {
    const output = renditionPath(clip, height);
    if (source.height < height || ready(output)) continue;
    if (!isActive()) return;
    await encode(input, output, { height, publish: publish.immediate });
  }
}

export async function transcodeClip(clip: Clip): Promise<void> {
  if (transcodeMode === "off" || clip.deleted_at || queued.has(clip.id)) return;
  queued.add(clip.id);
  try {
    await schedule(() => render(clip));
  } finally {
    queued.delete(clip.id);
  }
}

export function queueRenditions(clip: Clip, log: FastifyBaseLogger): void {
  void transcodeClip(clip).catch((err) => {
    log.warn({ err, clipId: clip.id }, "rendition failed — the original stays available");
  });
}
