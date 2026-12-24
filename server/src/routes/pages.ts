import type { FastifyInstance } from "fastify";
import { requireUser } from "../auth.ts";
import { baseContext } from "../context.ts";
import { canManage, canWatch, linkExpired } from "../access.ts";
import { getClip, incrementViews, listClips, listJobs, suggestedClips, viewStats } from "../db.ts";
import { playbackOptions } from "../video.ts";
import { uploadLimitBytes } from "../limits.ts";

const PER_PAGE = 12;

export async function pageRoutes(app: FastifyInstance): Promise<void> {
  app.get("/", async (_request, reply) => reply.redirect("/library"));

  app.get("/library", async (request, reply) => {
    const q = request.query as Record<string, string | undefined>;
    const page = Math.max(1, Number(q.page ?? 1) || 1);
    const options = {
      search: (q.q ?? "").trim(),
      game: q.game ?? "",
      tag: q.tag ?? "",
      date: q.date ?? "",
      duration: q.duration ?? "",
      sort: q.sort ?? "recent",
      page,
      perPage: PER_PAGE,
      viewerId: request.user?.id,
    };
    const { clips, total } = listClips(options);
    const pages = Math.max(1, Math.ceil(total / PER_PAGE));

    return reply.view("library.ejs", {
      ...baseContext(request),
      title: "Library — ClipVault",
      clips,
      total,
      pages,
      page,
      perPage: PER_PAGE,
      query: options,
      hasFilters: Boolean(options.search || options.game || options.tag || options.date || options.duration),
    });
  });

  app.get("/watch/:slug", async (request, reply) => {
    const { slug } = request.params as { slug: string };
    const clip = getClip(slug);
    if (!clip || clip.deleted_at) {
      reply.code(404);
      return reply.view("error.ejs", {
        ...baseContext(request),
        title: "Clip not found — ClipVault",
        heading: "This clip is gone",
        sub: `/watch/${slug} — 404`,
        body: clip ? "This clip was deleted. The file and its derivatives were erased from disk." : "No clip carries this identifier on the instance.",
        actions: [
          { href: "/", label: "View the library" },
          { href: "/upload", label: "Upload a clip" },
        ],
      });
    }
    if (!canWatch(clip, request.user)) {
      if (linkExpired(clip)) return reply.redirect(`/c/${slug}`);
      return reply.redirect(`/login?next=${encodeURIComponent(`/watch/${slug}`)}`);
    }
    if (request.method === "GET") {
      incrementViews(clip.id, "watch");
      clip.views++;
    }
    const manage = canManage(clip, request.user);
    return reply.view("watch.ejs", {
      ...baseContext(request),
      ...playbackOptions(clip),
      manage,
      expired: linkExpired(clip),
      analytics: manage ? viewStats(clip.id) : null,
      cutError: (request.query as Record<string, string>).cutError,
      title: `${clip.title} — ClipVault`,
      clip,
      suggested: suggestedClips(clip.game_id, clip.id, request.user?.id, 4),
    });
  });

  app.get("/c/:slug", async (request, reply) => {
    const { slug } = request.params as { slug: string };
    const clip = getClip(slug);
    if (!clip || clip.deleted_at) {
      reply.code(404);
      return reply.view("error.ejs", {
        ...baseContext(request),
        title: "Invalid link — ClipVault",
        heading: "This link leads nowhere",
        sub: `/c/${slug} — 404`,
        body: "The clip was deleted or the link was revoked by its author.",
        actions: [{ href: "/login", label: "Sign in" }],
      });
    }
    if (clip.visibility === "members" && !request.user) {
      return reply.redirect(`/login?next=${encodeURIComponent(`/c/${slug}`)}`);
    }
    if (linkExpired(clip) || !canWatch(clip, request.user)) {
      reply.code(410);
      return reply.view("error.ejs", {
        ...baseContext(request),
        title: "Expired link — ClipVault",
        heading: "This share link has expired",
        sub: `/c/${slug} — 410`,
        body: "The share duration set by the author has passed. Ask them for a new link.",
        actions: [{ href: "/library", label: "View the library" }],
      });
    }
    if (request.method === "GET") {
      incrementViews(clip.id, "share");
      clip.views++;
    }
    return reply.view("share.ejs", {
      ...baseContext(request),
      ...playbackOptions(clip),
      title: `${clip.title} — ClipVault`,
      clip,
      suggested: suggestedClips(clip.game_id, clip.id, request.user?.id, 4),
    });
  });

  app.get("/upload", { preHandler: requireUser }, async (request, reply) => {
    return reply.view("upload.ejs", {
      ...baseContext(request),
      title: "Upload — ClipVault",
      jobs: listJobs(request.user!),
      uploadLimitBytes: uploadLimitBytes(),
      error: (request.query as Record<string, string | undefined>).error,
    });
  });
}
