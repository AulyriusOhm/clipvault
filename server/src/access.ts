import type { Clip, User } from "./db.ts";

export function canManage(clip: Clip, user?: User): boolean {
  return Boolean(user && (user.role === "admin" || clip.uploader_id === user.id));
}

export function linkExpired(clip: Clip): boolean {
  if (clip.visibility !== "link" || !clip.share_expires) return false;
  const expiry = Date.parse(`${clip.share_expires.replace(" ", "T")}Z`);
  return !Number.isFinite(expiry) || expiry <= Date.now();
}

export function canWatch(clip: Clip, user?: User): boolean {
  if (clip.deleted_at) return false;
  if (clip.visibility === "public") return true;
  if (clip.visibility === "members") return Boolean(user);
  return clip.visibility === "link" && (!linkExpired(clip) || canManage(clip, user));
}
