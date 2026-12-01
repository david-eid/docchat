import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcrypt';

process.env.APP_ENV = 'production';
process.env.SESSION_SECRET = 'production-test-secret-not-for-real-use';
process.env.DATABASE_URL = 'postgresql://test:test@localhost/docchat_test';
const { app, prisma, IS_PRODUCTION } = await import('../index.js');
const user = { id: 1, name: 'Instructor', password: await bcrypt.hash('test-password', 10) };
prisma.user.findUnique = async ({ select }) => select ? { id: user.id, name: user.name } : user;
prisma.user.create = async () => assert.fail('Production registration must never reach the database');
let server, base;
before(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  await new Promise(resolve => server.close(resolve));
  await prisma.$disconnect();
});
const login = (https) => fetch(`${base}/api/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', ...(https ? { 'X-Forwarded-Proto': 'https' } : {}) },
  body: JSON.stringify({ email: 'instructor@example.com', password: 'test-password' }),
});

test('production disables registration at the API and reports it to anonymous clients', async () => {
  assert.equal(IS_PRODUCTION, true);
  assert.equal(app.get('trust proxy'), 1);
  const me = await fetch(`${base}/api/me`);
  assert.deepEqual(await me.json(), { user: null, registrationOpen: false });
  assert.equal(me.headers.get('set-cookie'), null);
  assert.equal((await fetch(`${base}/api/register`, { method: 'POST' })).status, 403);
});

test('production cookies require HTTPS and retain HttpOnly, SameSite and session rotation', async () => {
  const plain = await login(false);
  assert.equal(plain.status, 200);
  assert.equal(plain.headers.get('set-cookie'), null);
  const secure = await login(true);
  assert.equal(secure.status, 200);
  const setCookie = secure.headers.get('set-cookie');
  for (const attribute of ['HttpOnly', 'SameSite=Lax', 'Secure', 'Path=/']) assert.ok(setCookie.includes(attribute));
  const cookie = setCookie.split(';')[0];
  const me = await fetch(`${base}/api/me`, { headers: { Cookie: cookie, 'X-Forwarded-Proto': 'https' } });
  assert.deepEqual(await me.json(), { user: { id: 1, name: 'Instructor' }, registrationOpen: false });
  const again = await login(true);
  assert.notEqual(again.headers.get('set-cookie').split(';')[0], cookie);
  const logout = await fetch(`${base}/api/logout`, { method: 'POST', headers: { Cookie: cookie, 'X-Forwarded-Proto': 'https' } });
  assert.match(logout.headers.get('set-cookie'), /Secure/);
  assert.match(logout.headers.get('set-cookie'), /Expires=Thu, 01 Jan 1970/);
  assert.equal((await fetch(`${base}/api/documents`, { headers: { Cookie: cookie } })).status, 401);
});

test('Express serves the built React app and assets while API misses remain JSON', async () => {
  for (const path of ['/', '/study/session']) {
    const result = await fetch(`${base}${path}`);
    assert.equal(result.status, 200, 'Run the client production build before this test');
    assert.match(result.headers.get('content-type'), /text\/html/);
    const html = await result.text();
    assert.match(html, /id="root"/);
    const asset = html.match(/src="(\/assets\/[^" ]+\.js)"/)[1];
    const js = await fetch(`${base}${asset}`);
    assert.equal(js.status, 200);
    assert.match(js.headers.get('content-type'), /javascript/);
  }
  for (const path of ['/api/missing', '/assets/missing.js']) {
    const result = await fetch(`${base}${path}`);
    assert.equal(result.status, 404);
    assert.match(result.headers.get('content-type'), /application\/json/);
  }
  assert.equal((await fetch(`${base}/unhandled`, { method: 'POST' })).status, 404);
});
