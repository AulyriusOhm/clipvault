import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";

// Loading config must not generate a missing .session-secret during maintenance.
process.env.SESSION_SECRET ||= randomUUID();
const { config } = await import("./config.ts");

interface ClipFiles {
  file_path: string;
  thumb_path: string | null;
  source_path: string | null;
  deleted_at: string | null;
}

function clips(db: Database.Database): ClipFiles[] {
  const rows = db.prepare<[], ClipFiles>("SELECT file_path, thumb_path, source_path, deleted_at FROM clips").all();
  for (const clip of rows) {
    checkName(clip.file_path);
    if (clip.thumb_path !== null) checkName(clip.thumb_path);
  }
  return rows;
}

function checkName(name: string): void {
  if (typeof name !== "string" || !name || name === "." || name === ".." || /[/\\\0]/.test(name)) {
    throw new Error(`Invalid media filename: ${JSON.stringify(name)}`);
  }
}

function renditions(file: string): string[] {
  return [`${file}.480p.mp4`, `${file}.720p.mp4`];
}

function copyFile(source: string, target: string, imported = false): void {
  const stat = imported ? fs.statSync(source) : fs.lstatSync(source);
  if (!stat.isFile()) throw new Error(`Not a regular file: ${source}`);
  fs.copyFileSync(source, target, fs.constants.COPYFILE_EXCL);
}

async function backup(db: Database.Database, destination: string): Promise<void> {
  const output = path.join(destination, "media");
  const database = path.join(destination, "clipvault.db");
  const copied = new Set<string>();

  function copyMedia(name: string, imported = false): void {
    if (copied.has(name)) return;
    copyFile(path.join(config.mediaDir, name), path.join(output, name), imported);
    copied.add(name);
  }

  fs.mkdirSync(destination, { mode: 0o700 });
  try {
    fs.mkdirSync(output, { mode: 0o700 });
    await db.backup(database);
    const snapshot = new Database(database, { fileMustExist: true });
    let rows: ClipFiles[];
    try {
      snapshot.pragma("journal_mode = DELETE");
      rows = clips(snapshot);
    } finally {
      snapshot.close();
    }

    const secret = path.join(config.dataDir, ".session-secret");
    if (fs.lstatSync(secret, { throwIfNoEntry: false })) {
      const target = path.join(destination, ".session-secret");
      copyFile(secret, target);
      fs.chmodSync(target, 0o600);
    }
    for (const clip of rows) {
      if (clip.deleted_at !== null) continue;
      copyMedia(clip.file_path, clip.source_path !== null);
      if (clip.thumb_path) copyMedia(clip.thumb_path);
      for (const name of renditions(clip.file_path)) {
        if (fs.lstatSync(path.join(config.mediaDir, name), { throwIfNoEntry: false })) copyMedia(name);
      }
    }
    fs.writeFileSync(path.join(destination, "COMPLETE"), "", { flag: "wx" });
  } catch (error) {
    fs.rmSync(destination, { recursive: true, force: true });
    throw error;
  }
  console.log(`Backup complete: ${destination} (${copied.size} media files)`);
}

const uuid = "[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";
const video = "(?:mp4|mkv|mov|webm)";
const owned = [
  new RegExp(`^clip-${uuid}\\.(?:jpg|${video}(?:\\.(?:480|720)p\\.mp4)?)$`),
  new RegExp(`^\\.incoming-${uuid}\\.(?:jpg|${video})$`),
  new RegExp(`^\\.cut-${uuid}\\.mp4$`),
];

function cleanup(db: Database.Database, apply: boolean): void {
  const cutoff = Date.now() - 24 * 60 * 60 * 1000;
  const keep = new Set<string>();
  for (const clip of clips(db)) {
    keep.add(clip.file_path);
    if (clip.thumb_path) keep.add(clip.thumb_path);
    for (const name of renditions(clip.file_path)) keep.add(name);
    if (clip.source_path) keep.add(path.basename(clip.source_path));
  }

  const entries = fs.readdirSync(config.mediaDir, { withFileTypes: true });
  // Even a leftover import link can point at an otherwise eligible local file.
  for (const entry of entries) {
    if (!entry.isSymbolicLink()) continue;
    try {
      keep.add(path.basename(fs.realpathSync(path.join(config.mediaDir, entry.name))));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }

  let count = 0;
  for (const entry of entries) {
    const name = entry.name;
    if (!entry.isFile() || keep.has(name) || !owned.some((pattern) => pattern.test(name))) continue;
    const file = path.join(config.mediaDir, name);
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.nlink !== 1 || stat.mtimeMs >= cutoff) continue;
    if (apply) fs.unlinkSync(file);
    console.log(`${apply ? "Deleted" : "Would delete"}: ${name}`);
    count++;
  }
  console.log(`${apply ? "Cleanup" : "Dry run"}: ${count} orphan file(s)${apply ? "" : " (use --apply to delete)"}`);
}

async function main(): Promise<void> {
  const [command, arg, ...extra] = process.argv.slice(2);
  const destination = command === "backup" && arg && !arg.startsWith("-") ? path.resolve(arg) : null;
  const validCleanup = command === "cleanup" && (arg === undefined || arg === "--apply");
  if (extra.length || (!destination && !validCleanup)) {
    throw new Error("Usage: npm run backup -- <new-destination> | npm run cleanup [-- --apply]");
  }
  const apply = arg === "--apply";
  const db = new Database(config.dbFile, { readonly: !apply, fileMustExist: true });
  try {
    if (destination) await backup(db, destination);
    else if (apply) db.transaction(() => cleanup(db, true)).immediate();
    else cleanup(db, false);
  } finally {
    db.close();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
