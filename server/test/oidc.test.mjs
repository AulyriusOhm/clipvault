import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

test('an invitation survives OIDC session rotation and is consumed once on account creation', async t => {
  const data = mkdtempSync(path.join(tmpdir(), 'cv-oidc-'));
  const issuer = 'https://identity.example';
  Object.assign(process.env, {
    NODE_ENV: 'test', DATA_DIR: data, MEDIA_DIR: path.join(data, 'media'), AUTH_MODE: 'oidc',
    SESSION_SECRET: 'another-isolated-session-secret-0000', COOKIE_SECURE: 'false', LOG_LEVEL: 'silent',
    OIDC_ISSUER: issuer, OIDC_CLIENT_ID: 'test', OIDC_CLIENT_SECRET: 'fixture', OIDC_AUTO_CREATE: 'true',
    TRANSCODE: 'off', TRUST_PROXY: 'false', MAX_UPLOAD_GB: '1',
  });
  const { app } = await import('../src/index.ts');
  const { db, saveSettings, createUser, createInvite, findBySubject, usableInvite } = await import('../src/db.ts');
  t.after(async () => {
    await app.close();
    db.close();
    rmSync(data, { recursive: true, force: true });
  });
  saveSettings({ invite_only: 'true' });
  const owner = createUser('owner', 'owner', 'Owner', 'admin');
  createInvite('one-time', 'test', owner.id, null);
  t.mock.method(globalThis, 'fetch', async url => {
    switch (String(url)) {
      case issuer + '/.well-known/openid-configuration':
        return Response.json({ authorization_endpoint: issuer + '/authorize', token_endpoint: issuer + '/token', userinfo_endpoint: issuer + '/userinfo' });
      case issuer + '/token': return Response.json({ access_token: 'fixture' });
      case issuer + '/userinfo': return Response.json({ sub: 'first-login', name: 'Invited member' });
      default: throw Error('Unexpected request: ' + url);
    }
  });
  let cookie;
  async function visit(url) {
    const response = await app.inject({ url, headers: cookie ? { cookie } : {} });
    const latest = response.cookies.at(-1);
    if (latest) cookie = `${latest.name}=${encodeURIComponent(latest.value)}`;
    return response;
  }
  const denied = await visit('/auth/start');
  const state = new URL(denied.headers.location).searchParams.get('state');
  assert.match((await visit('/auth/callback?code=demo&state=' + state)).headers.location, /invite-only/);
  assert.ok(!findBySubject('first-login'));
  assert.equal((await visit('/join/one-time')).statusCode, 302);
  const start = await visit('/auth/start?next=/upload');
  const auth = new URL(start.headers.location);
  const originalCookie = cookie;
  const callback = await visit('/auth/callback?code=demo&state=' + auth.searchParams.get('state'));
  assert.equal(callback.headers.location, '/upload');
  assert.notEqual(cookie, originalCookie);
  assert.equal(findBySubject('first-login').role, 'member');
  assert.equal(usableInvite('one-time'), undefined);
  assert.equal((await visit('/join/one-time')).statusCode, 410);
  assert.equal((await visit('/upload')).statusCode, 200);
  assert.equal((await visit('/admin')).statusCode, 403);
});
