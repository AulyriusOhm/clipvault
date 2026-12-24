import type { FastifyRequest } from "fastify";
import { config } from "./config.ts";
import { linkExpired } from "./access.ts";
import { getSettings, listGames, listTags, stats } from "./db.ts";
import { THEMES, resolveTheme } from "./theme.ts";
import { COMMON_TAGS, tagSuggestions } from "./tags.ts";

export function baseContext(request: FastifyRequest): Record<string, unknown> {
  const settings = getSettings();
  const theme = resolveTheme(settings.theme);
  const forwarded = request.headers["x-forwarded-proto"];
  const proto = (Array.isArray(forwarded) ? forwarded[0] : forwarded) ?? request.protocol;
  const baseUrl = (settings.public_url || `${proto}://${request.headers.host}`).replace(/\/+$/, "");
  const tags = listTags();
  return {
    linkExpired,
    user: request.user ?? null,
    settings,
    theme,
    themes: THEMES,
    tagPalette: tagSuggestions(tags, settings.tag_palette),
    baseTagChoices: COMMON_TAGS,
    baseUrl,
    instance: settings.instance_name || config.instanceName,
    games: listGames(request.user?.id),
    tags,
    counting: stats(request.user?.id),
    authMode: config.auth.mode,
    currentUrl: request.url,
  };
}
