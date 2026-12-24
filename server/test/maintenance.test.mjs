import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";
import Database from "better-sqlite3";

function fixture(t) {
  const root = fs.mkdtempSync(path.join(tmpdir(), "clipvault-maintenance-"));
  const data = path.join(root, "data");
  const media = path.join(root, "separate-media");
  const dest = path.join(root, "backup");
  fs.mkdirSync(data);
  fs.mkdirSync(media);
  const db = new Database(path.join(data, "clipvault.db"));
  t.after(() => {
    if (db.open) db.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  db.pragma("journal_mode = WAL");
  db.exec("CREATE TABLE clips (file_path TEXT NOT NULL, thumb_path TEXT, source_path TEXT, deleted_at TEXT)");
  const insert = db.prepare("INSERT INTO clips VALUES (?, ?, ?, ?)");

  function run(...args) {
    const result = spawnSync(process.execPath, ["--import", "tsx", "src/maintenance.ts", ...args], {
      cwd: path.resolve(import.meta.dirname, ".."),
      env: {
        ...process.env, TMPDIR: root, NODE_ENV: "test", AUTH_MODE: "dev", SESSION_SECRET: "",
        MAX_UPLOAD_GB: "4", DATA_DIR: data, MEDIA_DIR: media,
      },
      encoding: "utf8",
    });
    assert.ifError(result.error);
    assert.equal(result.signal, null, result.stderr);
    return result;
  }

  function write(name, old = false) {
    const file = path.join(media, name);
    fs.writeFileSync(file, name);
    if (old) fs.utimesSync(file, 1, 1);
    return file;
  }

  return { data, media, dest, db, insert, run, write };
}

test("backup includes WAL commits, active media, renditions, import bytes and file secret", (t) => {
  const { data, media, dest, insert, run, write } = fixture(t);
  const original = `clip-${randomUUID()}.mkv`;
  const source = path.join(data, "external.mov");
  fs.writeFileSync(source, "imported video");
  fs.symlinkSync(source, path.join(media, "import-game.mov"));
  fs.writeFileSync(path.join(data, ".session-secret"), "file secret");
  insert.run(original, "poster.jpg", null, null);
  insert.run("import-game.mov", null, source, null);
  insert.run("deleted.mp4", null, null, "2025-01-01");
  const files = [original, "poster.jpg", `${original}.480p.mp4`, `${original}.720p.mp4`, "import-game.mov.480p.mp4"];
  for (const name of files) write(name);
  write("unknown.mp4");
  write("deleted.mp4");

  const result = run("backup", dest);
  assert.equal(result.status, 0, result.stderr);
  assert.ok(fs.existsSync(path.join(dest, "COMPLETE")));
  const snapshot = new Database(path.join(dest, "clipvault.db"), { readonly: true });
  try {
    assert.equal(snapshot.pragma("integrity_check", { simple: true }), "ok");
    assert.equal(snapshot.prepare("SELECT count(*) FROM clips").pluck().get(), 3);
  } finally {
    snapshot.close();
  }
  const secret = path.join(dest, ".session-secret");
  assert.equal(fs.readFileSync(secret, "utf8"), "file secret");
  assert.equal(fs.statSync(secret).mode & 0o777, 0o600);
  const output = path.join(dest, "media");
  assert.deepEqual(fs.readdirSync(output).sort(), [...files, "import-game.mov"].sort());
  for (const name of files) assert.equal(fs.readFileSync(path.join(output, name), "utf8"), name);
  const imported = path.join(output, "import-game.mov");
  assert.ok(fs.lstatSync(imported).isFile());
  assert.equal(fs.readFileSync(imported, "utf8"), "imported video");
  assert.ok(fs.lstatSync(path.join(media, "import-game.mov")).isSymbolicLink());
  assert.equal(run("backup", dest).status, 1);
  assert.equal(fs.readFileSync(imported, "utf8"), "imported video");
});

test("backup refuses existing directories, missing files, broken imports and unsafe paths", (t) => {
  const { data, media, dest, insert, run, write } = fixture(t);
  fs.mkdirSync(dest);
  assert.equal(run("backup", dest).status, 1);
  fs.rmdirSync(dest);
  insert.run("legacy.mp4", "legacy.jpg", null, null);
  write("legacy.mp4");
  assert.equal(run("backup", dest).status, 1);
  assert.ok(!fs.existsSync(dest));
  fs.symlinkSync("legacy.mp4", path.join(media, "legacy.jpg"));
  assert.equal(run("backup", dest).status, 1);
  assert.ok(!fs.existsSync(dest));
  fs.unlinkSync(path.join(media, "legacy.jpg"));
  write("legacy.jpg");
  const success = run("backup", dest);
  assert.equal(success.status, 0, success.stderr);
  assert.ok(!fs.existsSync(path.join(data, ".session-secret")));
  assert.ok(!fs.existsSync(path.join(dest, ".session-secret")));

  const missing = path.join(data, "missing.mp4");
  const next = `${dest}-next`;
  fs.symlinkSync(missing, path.join(media, "import-x.mp4"));
  insert.run("import-x.mp4", null, missing, null);
  assert.equal(run("backup", next).status, 1);
  assert.ok(!fs.existsSync(next));
  fs.writeFileSync(missing, "available");
  insert.run("../data/missing.mp4", null, null, null);
  assert.equal(run("backup", next).status, 1);
  assert.ok(!fs.existsSync(next));
});

test("cleanup previews and removes only old, unreferenced app-owned regular files", (t) => {
  const { data, media, insert, run, write } = fixture(t);
  const active = `clip-${randomUUID()}.mp4`;
  const thumb = `clip-${randomUUID()}.jpg`;
  const source = `clip-${randomUUID()}.mkv`;
  const target = `clip-${randomUUID()}.mov`;
  const deleted = `clip-${randomUUID()}.webm`;
  const stale = `clip-${randomUUID()}.webm`;
  const orphans = [
    stale, `${stale}.480p.mp4`, `${stale}.720p.mp4`, `clip-${randomUUID()}.jpg`,
    `.incoming-${randomUUID()}.mov`, `.incoming-${randomUUID()}.jpg`, `.cut-${randomUUID()}.mp4`,
  ];
  insert.run(active, thumb, null, null);
  insert.run("import-x.mkv", null, path.join(media, source), null);
  insert.run(deleted, null, null, "2025-01-01");
  for (const name of [
    active, thumb, `${active}.480p.mp4`, `${active}.720p.mp4`, source, target, deleted,
    "legacy.mp4", "legacy.jpg", "legacy.mp4.720p.mp4", "import-x.mkv", "clip-not-a-uuid.mp4",
    `clip-${randomUUID()}.txt`, `${stale}.1080p.mp4`, `.cut-${randomUUID()}.mov`,
  ]) write(name, true);
  fs.symlinkSync(target, path.join(media, "import-leftover.mov"));
  fs.symlinkSync("legacy.mp4", path.join(media, `clip-${randomUUID()}.mp4`));
  fs.linkSync(write(`clip-${randomUUID()}.mp4`, true), path.join(data, "hardlink"));
  fs.mkdirSync(path.join(media, `clip-${randomUUID()}.mp4`));
  write(`.incoming-${randomUUID()}.mp4`);
  write(`.incoming-${randomUUID()}.jpg`);
  write(`clip-${randomUUID()}.mp4`);
  const kept = fs.readdirSync(media).sort();
  for (const name of orphans) write(name, true);

  const preview = run("cleanup");
  assert.equal(preview.status, 0, preview.stderr);
  assert.ok(preview.stdout.includes(`Dry run: ${orphans.length} orphan file(s)`));
  for (const name of orphans) assert.ok(preview.stdout.includes(name));
  assert.equal(run("cleanup", "--apply", "unexpected").status, 1);
  assert.deepEqual(fs.readdirSync(media).sort(), [...kept, ...orphans].sort());
  const applied = run("cleanup", "--apply");
  assert.equal(applied.status, 0, applied.stderr);
  assert.deepEqual(fs.readdirSync(media).sort(), kept);
  assert.ok(!fs.existsSync(path.join(data, ".session-secret")));
});

test("cleanup fails closed without an existing database", (t) => {
  const { db, data, run, write } = fixture(t);
  const file = write(`clip-${randomUUID()}.mp4`, true);
  db.close();
  fs.unlinkSync(path.join(data, "clipvault.db"));
  assert.equal(run("cleanup", "--apply").status, 1);
  assert.ok(fs.existsSync(file));
  assert.deepEqual(fs.readdirSync(data), []);
});
