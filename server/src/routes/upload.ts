import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { MIMEType } from "node:util";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { requireUser } from "../auth.ts";
import { config } from "../config.ts";
import { db, getClip, getSettings, listJobs, nextCode, recordJob, setTags, upsertGame } from "../db.ts";
import { bytes } from "../format.ts";
import { uploadLimitBytes } from "../limits.ts";
import { extractThumbnail, probe } from "../media.ts";
import { queueRenditions } from "../video.ts";

const ALLOWED = new Set(["mp4", "mkv", "mov", "webm"]);
const VISIBILITY = new Set(["link", "members", "public"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const MAX_LENGTH = { title: 80, game: 100, tags: 1000, description: 4000, visibility: 10 };
type Fields = Record<keyof typeof MAX_LENGTH, string>;

class UploadError extends Error {
  readonly status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

// @fastify/multipart treats an unexpected EOF between parts as a normal end.
// Keep only the closing delimiter so a missing visibility field cannot go unnoticed.
function watchMultipartEnd(request: FastifyRequest): () => boolean {
  const boundary = new MIMEType(request.headers["content-type"] ?? "").params.get("boundary");
  if (!boundary || boundary.length > 70) throw new UploadError("Invalid upload format.");
  const marker = `\r\n--${boundary}--`;
  const length = marker.length + 2;
  let tail = "";
  request.raw.on("data", (chunk: Buffer) => {
    const end = chunk.subarray(-length).toString("latin1");
    tail = chunk.length >= length ? end : (tail + end).slice(-length);
  });
  return () => tail.trimEnd().endsWith(marker);
}

function extension(filename: string): string {
  const ext = path.extname(filename).slice(1).toLowerCase();
  if (!ALLOWED.has(ext)) throw new UploadError("Choose an MP4, MKV, MOV or WebM file.");
  return ext;
}

function validateClip(fields: Fields): void {
  if (!fields.title.trim() || fields.title.length > MAX_LENGTH.title) throw new UploadError("Enter a clip title of up to 80 characters.");
  if (!VISIBILITY.has(fields.visibility)) throw new UploadError("Choose a valid visibility.");
}

function slugify(title: string, code: number): string {
  const base = title
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 48);
  return `${code}-${base || "clip"}`;
}

async function removeFile(file: string, app: FastifyInstance): Promise<void> {
  try {
    await fs.promises.rm(file, { force: true });
  } catch (error) {
    app.log.error({ err: error, file }, "Could not remove upload file");
  }
}

export async function publishClip(
  jobId: string,
  filename: string,
  tmpPath: string,
  fields: Fields,
  uploaderId: number,
  app: FastifyInstance,
): Promise<void> {
  let original: string | null = null;
  let thumbnail: string | null = null;
  let slug: string;
  try {
    recordJob(jobId, filename, "running", 65, "Checking the video…", uploaderId);
    if (!UUID.test(jobId)) throw new UploadError("Invalid job ID.");
    validateClip(fields);
    const storedName = `clip-${jobId}.${extension(filename)}`;
    const storedPath = path.join(config.mediaDir, storedName);
    const thumbName = `clip-${jobId}.jpg`;
    const thumbPath = path.join(config.mediaDir, thumbName);
    // A same-directory link, unlike rename, never replaces an existing original.
    await fs.promises.link(tmpPath, storedPath);
    original = storedPath;
    await fs.promises.unlink(tmpPath);

    const meta = await probe(storedPath);
    if (!meta.width || !meta.height || !Number.isFinite(meta.duration_s) || meta.duration_s <= 0) {
      throw new UploadError("No playable video found. Check the file and try again.");
    }
    const { size } = await fs.promises.stat(storedPath);
    recordJob(jobId, filename, "running", 85, "Generating a thumbnail…", uploaderId);
    try {
      await extractThumbnail(storedPath, thumbPath, Math.min(1, meta.duration_s / 2));
      thumbnail = thumbPath;
    } catch (error) {
      app.log.warn({ err: error, jobId }, "Thumbnail failed; publishing without a preview");
    }

    // Reserve the writer before choosing the code, not while waiting for ffmpeg.
    slug = db.transaction(() => {
      let code = nextCode();
      let slug = slugify(fields.title, code);
      const taken = db.prepare("SELECT 1 FROM clips WHERE slug = ?");
      while (taken.get(slug)) slug = slugify(fields.title, ++code);
      const game = fields.game.trim();
      const gameId = game ? upsertGame(game.toLowerCase().replace(/\s+/g, "-"), game) : null;
      const days = Number(getSettings().link_expiry_days);
      const expiry = fields.visibility === "link" && days > 0
        ? new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 19).replace("T", " ")
        : null;
      const info = db.prepare(
        `INSERT INTO clips (slug, code, title, description, game_id, uploader_id, file_path, thumb_path,
                            duration_s, width, height, fps, codec, bitrate_kbps, size_bytes, visibility, share_expires)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        slug, code, fields.title, fields.description, gameId, uploaderId, storedName, thumbnail ? thumbName : null,
        meta.duration_s, meta.width, meta.height, meta.fps, meta.codec, meta.bitrate_kbps, size, fields.visibility, expiry,
      );
      const clipId = Number(info.lastInsertRowid);
      setTags(clipId, fields.tags.split(","));
      recordJob(jobId, filename, "done", 100, "Clip published", uploaderId, clipId);
      return slug;
    }).immediate();
  } catch (error) {
    app.log.error({ err: error, jobId }, "Clip processing failed");
    await removeFile(tmpPath, app);
    if (original) await removeFile(original, app);
    if (thumbnail) await removeFile(thumbnail, app);
    const detail = error instanceof UploadError ? error.message : "Could not process this video. Check the file or contact an administrator.";
    recordJob(jobId, filename, "failed", 0, detail, uploaderId);
    return;
  }

  // Renditions are optional; their failure must never roll back a published original.
  try {
    const clip = getClip(slug);
    if (clip) queueRenditions(clip, app.log);
  } catch (error) {
    app.log.error({ err: error, jobId }, "Could not queue renditions");
  }
}

export async function uploadRoutes(app: FastifyInstance): Promise<void> {
  db.prepare(`UPDATE jobs SET state = 'failed', pct = 0, detail = 'Interrupted by a server restart. Please try again.'
               WHERE state IN ('queued', 'running') AND clip_id IS NULL`).run();

  app.post("/upload", { preHandler: requireUser, config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (request, reply) => {
    const json = request.headers.accept?.includes("application/json") || request.headers["x-requested-with"] === "XMLHttpRequest";
    const jobId = randomUUID();
    const uploaderId = request.user!.id;
    const limit = uploadLimitBytes();
    const fields: Fields = { title: "", game: "", tags: "", description: "", visibility: getSettings().default_visibility };
    const seen = new Set<string>();
    let filename = "Upload";
    let tmpPath = "";
    try {
      const complete = watchMultipartEnd(request);
      const limits = { fileSize: limit, files: 1, fields: 5, fieldSize: 16_000 };
      for await (const part of request.parts({ limits })) {
        if (part.type === "field") {
          const key = part.fieldname as keyof Fields;
          if (!Object.hasOwn(MAX_LENGTH, key) || seen.has(key) || typeof part.value !== "string" || part.value.includes("\0")) {
            throw new UploadError("Invalid or duplicate form field.");
          }
          if (part.valueTruncated || part.value.length > MAX_LENGTH[key]) {
            throw new UploadError(`The ${key} field exceeds ${MAX_LENGTH[key]} characters.`);
          }
          seen.add(key);
          fields[key] = part.value.trim();
          continue;
        }

        if (part.file.destroyed) throw new UploadError("Incomplete upload. Please try again.");
        if (part.fieldname !== "file" || !part.filename || part.filename.length > 255 || tmpPath) {
          throw new UploadError("Choose one video file with a valid filename.");
        }
        filename = part.filename;
        const ext = extension(filename);
        const stats = fs.statfsSync(config.mediaDir);
        if (stats.bavail * stats.bsize < limit) throw new UploadError("Not enough storage. Contact an administrator.", 507);
        recordJob(jobId, filename, "running", 0, "Receiving the file…", uploaderId);
        const incoming = path.join(config.mediaDir, `.incoming-${jobId}.${ext}`);
        const fd = fs.openSync(incoming, "wx");
        tmpPath = incoming;
        const output = fs.createWriteStream(incoming, { fd });
        await pipeline(part.file, output);
        if (part.file.truncated) throw new UploadError(`File too large. The limit is ${bytes(limit)}.`, 413);
        if (!output.bytesWritten) throw new UploadError("The selected file is empty.");
      }
      if (request.raw.aborted || !complete()) throw new UploadError("Upload interrupted. Please try again.");
      if (!tmpPath) throw new UploadError("Choose a video to upload.");
      validateClip(fields);
    } catch (error) {
      request.raw.unpipe();
      request.raw.resume();
      if (tmpPath) await removeFile(tmpPath, app);
      let failure = new UploadError("Invalid or incomplete upload. Please try again.");
      if (request.raw.aborted) failure = new UploadError("Upload interrupted. Please try again.");
      else if (error instanceof UploadError) failure = error;
      else if ((error as NodeJS.ErrnoException).code === "ENOSPC") failure = new UploadError("Storage is full. Contact an administrator.", 507);
      else request.log.warn({ err: error, jobId }, "Could not receive upload");
      recordJob(jobId, filename, "failed", 0, failure.message, uploaderId);
      if (json) return reply.code(failure.status).send({ error: failure.message, jobId });
      return reply.redirect(`/upload?error=${encodeURIComponent(failure.message)}`, 303);
    }

    void publishClip(jobId, filename, tmpPath, fields, uploaderId, app).catch((error) => {
      app.log.error({ err: error, jobId }, "Could not record upload failure");
    });
    if (json) return reply.code(202).send({ jobId });
    return reply.redirect(`/upload?job=${jobId}`, 303);
  });

  app.get("/api/jobs", { preHandler: requireUser }, async (request, reply) => {
    const { job } = request.query as { job?: string };
    reply.header("cache-control", "private, no-store");
    return reply.send(listJobs(request.user!, 8, typeof job === "string" ? job : undefined));
  });
}
