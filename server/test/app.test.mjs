import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const data = mkdtempSync(path.join(tmpdir(), 'cv-app-'));
const media = path.join(data, 'media');
const origin = 'http://localhost:8099';
Object.assign(process.env, {
  NODE_ENV: 'test', DATA_DIR: data, MEDIA_DIR: media, AUTH_MODE: 'dev', BASE_URL: origin,
  COOKIE_SECURE: 'false', LOG_LEVEL: 'silent', TRANSCODE: 'cpu', MAX_UPLOAD_GB: '0.01',
  SESSION_SECRET: 'isolated-test-session-secret-0000', TRUST_PROXY: 'false',
});
const { app } = await import('../src/index.ts');
const { db, getClip, listJobs, viewStats } = await import('../src/db.ts');
const { qualities } = await import('../src/video.ts');
const address = await app.listen({ host: '127.0.0.1', port: 0 });
after(async () => {
  await app.close();
  db.close();
  rmSync(data, { recursive: true, force: true });
});

const get = (url, headers = {}) => fetch(address + url, { redirect: 'manual', headers });
const post = (url, body, headers = {}) => fetch(address + url, {
  method: 'POST', redirect: 'manual', headers: { origin, ...headers },
  body: body instanceof FormData ? body : new URLSearchParams(body),
});
const signIn = await post('/auth/dev-login', { next: '/library' });
const session = signIn.headers.get('set-cookie');
const member = { cookie: session.split(';')[0] };
const user = db.prepare('SELECT * FROM users').get();

function upload(file, title = 'Final round') {
  const form = new FormData();
  form.set('file', new Blob([file]), 'demo.webm');
  form.set('title', title);
  form.set('visibility', 'link');
  return post('/upload', form, { ...member, accept: 'application/json' });
}

async function finish(t, id) {
  const job = () => listJobs(user, 8, id).find(row => row.id === id);
  await t.waitFor(() => assert.ok(['failed', 'done'].includes(job()?.state)), { timeout: 20000 });
  return job();
}

test('forms allow same-origin submissions, reject foreign and opaque origins, and issue a 30-day cookie', async () => {
  assert.equal((await get('/login')).headers.get('referrer-policy'), 'same-origin');
  assert.equal(signIn.status, 302);
  assert.equal(signIn.headers.get('location'), '/library');
  const expiry = Date.parse(/Expires=([^;]+)/i.exec(session)[1]);
  assert.ok(Math.abs(expiry - Date.now() - 30 * 86400000) < 60000);
  for (const invalid of ['null', 'https://localhost:8099', 'https://other.example']) {
    assert.equal((await post('/admin/settings', {}, { ...member, origin: invalid })).status, 403);
  }
  assert.equal((await get('/admin', member)).status, 200);
});

test('runtime size limit, invalid fields and failed probe leave no files behind', async t => {
  assert.equal((await post('/admin/settings', { max_upload_gb: '0.001' }, member)).status, 302);
  assert.equal((await upload(Buffer.alloc(1200000))).status, 413);
  assert.equal((await upload('bad video', '   ')).status, 400);
  const result = await upload('bad video');
  assert.equal(result.status, 202);
  assert.equal((await finish(t, (await result.json()).jobId)).state, 'failed');
  assert.deepEqual(readdirSync(media), []);
});

test('upload, playback, analytics, expiry, trim, download and deletion', async t => {
  assert.equal((await post('/admin/settings', { max_upload_gb: '0.01', link_expiry_days: '7' }, member)).status, 302);
  const source = path.join(data, 'demo.webm');
  execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=15',
    '-t', '2', '-threads', '2', '-c:v', 'libvpx-vp9', '-speed', '6', source]);
  const bytes = readFileSync(source);
  const result = await upload(bytes);
  assert.equal(result.status, 202);
  const { jobId } = await result.json();
  const job = await finish(t, jobId);
  assert.equal(job.state, 'done', job.detail);
  const clip = getClip(job.slug);
  assert.ok(clip.share_expires);
  const video = `/media/${clip.slug}/video`;
  const action = `/clips/${clip.slug}`;
  const watch = `/watch/${clip.slug}`;
  const share = `/c/${clip.slug}`;
  await t.waitFor(() => assert.deepEqual(qualities(clip), [720, 480]), { timeout: 30000 });
  const options = `/media/${clip.slug}/qualities`;
  assert.deepEqual((await (await get(options)).json()).qualities, [720, 480]);
  const jobs = await (await get(`/api/jobs?job=${jobId}`, member)).json();
  assert.equal(jobs[0].slug, clip.slug);
  assert.equal((await get('/api/jobs')).status, 302);
  const partial = await get(video, { range: 'bytes=-10' });
  assert.equal(partial.status, 206);
  assert.equal(partial.headers.get('content-type'), 'video/webm');
  assert.deepEqual(Buffer.from(await partial.arrayBuffer()), bytes.subarray(-10));
  assert.equal((await get(video, { range: 'bytes=-0' })).status, 416);
  assert.equal((await get(video + '?quality=999')).status, 400);
  assert.equal((await get(video + '?quality=480', { range: 'bytes=0-9' })).headers.get('content-type'), 'video/mp4');
  assert.equal((await get(video + '?download=1')).status, 403);
  assert.deepEqual(Buffer.from(await (await get(video + '?download=1', member)).arrayBuffer()), bytes);
  const shared = await (await get(share)).text();
  assert.match(shared, /720p/);
  assert.doesNotMatch(shared, /data-trim|data-block="analytics"|watch-layout|data-theater/);
  const page = await (await get(watch, member)).text();
  assert.match(page, /watch-layout--solo/);
  assert.equal(page.match(/data-copy=/g)?.length, 1);
  assert.match(page, /aria-controls="trim"/);
  assert.match(page, /data-trim/);
  assert.match(page, /data-block="analytics"/);
  assert.equal(viewStats(clip.id).watch, 1);
  assert.equal(viewStats(clip.id).share, 1);
  assert.equal(viewStats(clip.id).week.at(-1).count, 2);
  const edit = { title: 'Renamed', visibility: 'link', expiry_days: '' };
  await post(action, edit, member);
  assert.equal(getClip(clip.slug).share_expires, clip.share_expires);
  db.prepare("UPDATE clips SET share_expires=datetime('now', '-1 day') WHERE id=?").run(clip.id);
  assert.equal((await get(share)).status, 410);
  const expiredPage = await get(watch, member);
  assert.equal(expiredPage.status, 200);
  const expiredHtml = await expiredPage.text();
  assert.match(expiredHtml, /Change expiry/);
  assert.doesNotMatch(expiredHtml, /data-copy=/);
  assert.match(await (await get(action + '/edit', member)).text(), /Expired/);
  await post(action, edit, member);
  assert.equal((await get(share)).status, 410);
  assert.equal((await get(video + '?quality=480')).status, 403);
  assert.equal((await get(options)).status, 404);
  assert.equal((await get(`/media/${clip.slug}/thumb`)).status, 403);
  assert.equal((await get('/library', member)).status, 200);
  assert.equal((await get(video)).status, 403);
  await post(action, { ...edit, expiry_days: '1' }, member);
  assert.equal((await get(share)).status, 200);
  const cut = { title: 'Last second', start: '0.5', end: '1.5' };
  assert.equal((await post(action + '/trim', cut)).status, 302);
  db.prepare("UPDATE users SET role='member' WHERE id=?").run(user.id);
  const other = db.prepare("INSERT INTO users (subject, username, display_name) VALUES ('other','other','Other')").run();
  db.prepare('UPDATE clips SET uploader_id=? WHERE id=?').run(other.lastInsertRowid, clip.id);
  assert.equal((await post(action + '/trim', cut, member)).status, 403);
  assert.doesNotMatch(await (await get(watch, member)).text(), /data-trim|data-block="analytics"|data-delete|aria-controls="trim"/);
  db.prepare('UPDATE clips SET uploader_id=? WHERE id=?').run(user.id, clip.id);
  assert.match((await post(action + '/trim', { ...cut, end: '99' }, member)).headers.get('location'), /cutError/);
  const response = await post(action + '/trim', cut, member);
  const id = new URL(response.headers.get('location'), origin).searchParams.get('job');
  const excerpt = await finish(t, id);
  assert.equal(excerpt.state, 'done', excerpt.detail);
  const trimmed = getClip(excerpt.slug);
  assert.equal(trimmed.visibility, 'members');
  const related = await (await get(watch, member)).text();
  assert.match(related, /data-theater/);
  assert.ok(related.includes(`href="/watch/${trimmed.slug}"`));
  assert.ok(!(await (await get(watch)).text()).includes(trimmed.slug));
  assert.ok(Math.abs(trimmed.duration_s - 1) < 0.15);
  assert.equal((await get(`/media/${trimmed.slug}/video`)).status, 403);
  assert.deepEqual(readFileSync(path.join(media, clip.file_path)), bytes);
  await t.waitFor(() => assert.deepEqual(qualities(trimmed), [720, 480]), { timeout: 30000 });
  for (const slug of [trimmed.slug, clip.slug]) {
    assert.equal((await post(`/clips/${slug}/delete`, {}, member)).status, 302);
  }
  assert.deepEqual(readdirSync(media), []);
  assert.equal((await get(share)).status, 404);
});
