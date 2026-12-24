import { config } from "./config.ts";
import { getSettings } from "./db.ts";

export function uploadLimitBytes(): number {
  const gb = Number(getSettings().max_upload_gb);
  return gb > 0 && gb <= 64 ? Math.floor(gb * 1024 ** 3) : config.maxUploadBytes;
}
