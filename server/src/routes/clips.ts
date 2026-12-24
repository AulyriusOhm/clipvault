import fs from "node:fs";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { config } from "../config.ts";
import { baseContext } from "../context.ts";
import { canManage, canWatch, linkExpired } from "../access.ts";
import { db, getClip, getSettings, setTags, softDelete, updateClip } from "../db.ts";
import { HEIGHTS, playbackOptions, renditionPath } from "../video.ts";
import { trimRoutes } from "./trim.ts";

const MIME: Record<string, string> = {
  ".mp4": "video/mp4", ".webm": "video/webm", ".mkv": "video/x-matroska", ".mov": "video/quicktime",
};

function abs(filePath: string): string {
  return path.join(config.mediaDir, filePath);
}

export async function clipRoutes(app: FastifyInstance): Promise<void> {
  await app.register(trimRoutes);

  app.get("/media/:slug/qualities", async (request, reply) => {
    const { slug } = request.params as { slug: string };
    const clip = getClip(slug);
    if (!clip || !canWatch(clip, request.user)) return reply.code(404).send({ error: "clip unavailable" });
    return reply.header("cache-control", "private, no-store").send(playbackOptions(clip));
  });

  app.get("/media/:slug/video", async (request, reply) => {
    const { slug } = request.params as { slug: string };
    const clip = getClip(slug);
    if (!clip || clip.deleted_at) {
      return reply.code(404).send({ error: "clip not found" });
    }
    if (!canWatch(clip, request.user)) {
      return reply.code(403).send({ error: "access denied" });
    }

    const { quality, download } = request.query as { quality?: string; download?: string };
    const height = HEIGHTS.find((value) => String(value) === quality);
    if (quality !== undefined && !height) return reply.code(400).send({ error: "invalid quality" });
    const file = height ? renditionPath(clip, height) : abs(clip.file_path);
    const stat = await (height ? fs.promises.lstat(file) : fs.promises.stat(file)).catch(() => null);
    if (!stat?.isFile()) {
      return reply.code(404).send({ error: "file missing from disk" });
    }

    const wantsDownload = download === "1";
    if (wantsDownload && !request.user) {
      return reply.code(403).send({ error: "download reserved for signed-in members" });
    }
    if (wantsDownload) {
      const extension = path.extname(file) || ".mp4";
      const base = clip.title
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-zA-Z0-9 ._-]+/g, "-")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 80) || clip.slug;
      reply.header(
        "content-disposition",
        `attachment; filename="${base.replace(/[^\x20-\x7e]/g, "")}${extension}"; filename*=UTF-8''${encodeURIComponent(base + extension)}`,
      );
    }

    const range = request.headers.range;
    reply.header("accept-ranges", "bytes");
    reply.header("cache-control", "private, max-age=0, must-revalidate");

    reply.type(MIME[path.extname(file).toLowerCase()] ?? "application/octet-stream");
    if (!range) {
      reply.header("content-length", stat.size);
      return reply.send(fs.createReadStream(file));
    }

    const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    if (!match || (!match[1] && !match[2])) {
      reply.header("content-range", `bytes */${stat.size}`);
      return reply.code(416).send();
    }
    const start = match[1] ? Number(match[1]) : Math.max(0, stat.size - Number(match[2]));
    const end = match[1] && match[2] ? Math.min(Number(match[2]), stat.size - 1) : stat.size - 1;
    if (start > end || start >= stat.size) {
      reply.header("content-range", `bytes */${stat.size}`);
      return reply.code(416).send();
    }

    reply.code(206);
    reply.header("content-length", end - start + 1);
    reply.header("content-range", `bytes ${start}-${end}/${stat.size}`);
    return reply.send(fs.createReadStream(file, { start, end }));
  });

  app.get("/media/:slug/thumb", async (request, reply) => {
    const { slug } = request.params as { slug: string };
    const clip = getClip(slug);
    if (!clip || clip.deleted_at || !clip.thumb_path) {
      return reply.code(404).send({ error: "thumbnail missing" });
    }
    if (!canWatch(clip, request.user)) {
      return reply.code(403).send({ error: "access denied" });
    }
    const file = abs(clip.thumb_path);
    if (!fs.existsSync(file)) {
      return reply.code(404).send({ error: "thumbnail missing" });
    }
    reply.header("cache-control", "private, max-age=0, must-revalidate");
    reply.type("image/jpeg");
    return reply.send(fs.createReadStream(file));
  });

  app.get("/clips/:slug/edit", async (request, reply) => {
    const { slug } = request.params as { slug: string };
    const clip = getClip(slug);
    if (!clip || clip.deleted_at) {
      return reply.code(404).send({ error: "clip not found" });
    }
    if (!canManage(clip, request.user)) {
      return reply.code(403).send({ error: "edit reserved for the author or an administrator" });
    }
    const query = request.query as Record<string, string | undefined>;
    return reply.view("edit.ejs", {
      ...baseContext(request),
      title: `Edit — ${clip.title}`,
      active: "library",
      clip,
      tagsValue: clip.tags.split(" ").filter(Boolean).join(", "),
      flash: query.ok ? "Changes saved." : null,
      error: query.error,
      expired: linkExpired(clip),
    });
  });

  app.post("/clips/:slug", async (request, reply) => {
    const { slug } = request.params as { slug: string };
    const clip = getClip(slug);
    if (!clip || clip.deleted_at) {
      return reply.code(404).send({ error: "clip not found" });
    }
    if (!canManage(clip, request.user)) {
      return reply.code(403).send({ error: "edit reserved for the author or an administrator" });
    }

    const body = request.body as Record<string, string | undefined>;
    const title = (body.title ?? "").trim().slice(0, 90);
    if (!title) {
      return reply.redirect(`/clips/${slug}/edit?error=${encodeURIComponent("the title cannot be empty")}`);
    }
    const visibility = ["link", "members", "public"].includes(body.visibility ?? "") ? body.visibility! : clip.visibility;
    let expiry = visibility === "link" ? clip.share_expires : null;
    if (visibility === "link" && (body.expiry_days || clip.visibility !== "link")) {
      const days = Number(body.expiry_days || getSettings().link_expiry_days);
      if (!Number.isInteger(days) || days < 0 || days > 365) {
        return reply.redirect(`/clips/${slug}/edit?error=Invalid%20expiry`);
      }
      expiry = days === 0 ? null : new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 19).replace("T", " ");
    }
    db.transaction(() => {
      updateClip(clip.id, {
        title,
        description: (body.description ?? "").slice(0, 2000),
        game: (body.game ?? "").trim(),
        visibility,
        share_expires: expiry,
      });
      setTags(clip.id, (body.tags ?? "").split(","));
    })();
    return reply.redirect(`/clips/${slug}/edit?ok=1`);
  });

  app.post("/clips/:slug/delete", async (request, reply) => {
    const { slug } = request.params as { slug: string };
    const clip = getClip(slug);
    if (!clip) {
      return reply.code(404).send({ error: "clip not found" });
    }
    if (!canManage(clip, request.user)) {
      return reply.code(403).send({ error: "delete reserved for the author or an administrator" });
    }
    softDelete(clip.id);
    const files = [abs(clip.file_path), ...HEIGHTS.map((height) => renditionPath(clip, height))];
    if (clip.thumb_path) files.push(abs(clip.thumb_path));
    await Promise.all(files.map((file) => fs.promises.rm(file, { force: true })));
    return reply.redirect("/library");
  });
}
