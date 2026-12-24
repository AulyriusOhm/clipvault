import { randomUUID } from "node:crypto";
import { rm, stat, statfs } from "node:fs/promises";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { canManage } from "../access.ts";
import { requireUser } from "../auth.ts";
import { config } from "../config.ts";
import { getClip, recordJob, type Clip } from "../db.ts";
import { uploadLimitBytes } from "../limits.ts";
import { cutVideo } from "../video.ts";
import { publishClip } from "./upload.ts";

async function createExcerpt(app: FastifyInstance, job: string, clip: Clip, owner: number, title: string, start: number, end: number): Promise<void> {
  const output = path.join(config.mediaDir, `.cut-${job}.mp4`);
  const filename = `${title}.mp4`;
  try {
    recordJob(job, filename, "running", 10, "Creating excerpt…", owner);
    await cutVideo(path.join(config.mediaDir, clip.file_path), output, start, end);
    const source = getClip(clip.slug);
    if (!source || source.deleted_at) throw new Error("Source removed");
    if ((await stat(output)).size > uploadLimitBytes()) {
      recordJob(job, filename, "failed", 0, "Excerpt is too large. Try a shorter selection.", owner);
      return;
    }
    await publishClip(job, filename, output, {
      title, game: clip.game_name ?? "", tags: clip.tags.split(" ").join(","), description: "", visibility: "members",
    }, owner, app);
  } catch (error) {
    app.log.error({ err: error, job }, "excerpt failed");
    recordJob(job, filename, "failed", 0, "Could not create excerpt. Check the source or try again later.", owner);
  } finally {
    await rm(output, { force: true });
  }
}

export async function trimRoutes(app: FastifyInstance): Promise<void> {
  app.post("/clips/:slug/trim", { preHandler: requireUser, config: { rateLimit: { max: 6, timeWindow: "1 minute" } } }, async (request, reply) => {
    const { slug } = request.params as { slug: string };
    const clip = getClip(slug);
    if (!clip || clip.deleted_at) return reply.code(404).send({ error: "clip not found" });
    if (!canManage(clip, request.user)) return reply.code(403).send({ error: "author or admin only" });
    const body = request.body as Record<string, unknown> | undefined;
    const title = typeof body?.title === "string" ? body.title.trim() : "";
    const start = typeof body?.start === "string" && body.start.trim() ? Number(body.start) : NaN;
    const end = typeof body?.end === "string" ? Number(body.end) : NaN;
    const durationMs = Math.round((end - start) * 1000);
    const fail = (message: string) => reply.redirect(`/watch/${slug}?cutError=${encodeURIComponent(message)}#trim`);
    if (!title || title.length > 80 || !(start >= 0 && end <= clip.duration_s && durationMs >= 100 && durationMs <= 300000)) {
      return fail("Choose a title and a selection between 0.1 and 300 seconds inside the clip.");
    }
    const disk = await statfs(config.mediaDir);
    if (disk.bavail * disk.bsize < uploadLimitBytes()) return fail("Not enough space to save an excerpt.");
    const job = randomUUID();
    void createExcerpt(app, job, clip, request.user!.id, title, start, end)
      .catch((err) => app.log.error({ err, job }, "excerpt cleanup failed"));
    return reply.redirect(`/upload?job=${job}`);
  });
}
