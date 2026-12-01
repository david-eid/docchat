// Opt-in live DB check: retains two synthetic accounts and one synthetic document.
// Google is stubbed; no private document is sent. Part 4 now saves the two message rows.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { neonConfig } from '@neondatabase/serverless';
import { app, prisma, ai } from '../index.js';

let httpsQueries = 0;
neonConfig.fetchFunction = async (url, options) => {
  const endpoint = new URL(url);
  assert.equal(endpoint.protocol, 'https:');
  assert.equal(endpoint.port || '443', '443');
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(20000) });
  if (response.ok) httpsQueries++;
  return response;
};
const answer = ai.answer;
let aiCalls = 0;
const material = 'DocChat verification: the test plant is called Cedar.';
ai.answer = async (content, question) => {
  aiCalls++;
  assert.equal(content, material);
  assert.equal(question, 'What is the plant called?');
  return 'Cedar.';
};
const server = app.listen(0, '127.0.0.1');
await new Promise((resolve) => server.once('listening', resolve));
const base = `http://127.0.0.1:${server.address().port}/api`;
async function post(path, body, cookie) {
  const multipart = body instanceof FormData;
  const response = await fetch(`${base}/${path}`, {
    method: 'POST',
    headers: { ...(multipart ? {} : { 'Content-Type': 'application/json' }), ...(cookie ? { Cookie: cookie } : {}) },
    body: multipart ? body : JSON.stringify(body), signal: AbortSignal.timeout(30000),
  });
  return { status: response.status, data: await response.json(), cookie: response.headers.get('set-cookie')?.split(';')[0] };
}

try {
  const documentCount = await prisma.document.count();
  const messageCount = await prisma.message.count();
  const migrations = await prisma.$queryRaw`SELECT migration_name, finished_at FROM "_prisma_migrations" ORDER BY migration_name`;
  const accounts = [];
  for (const role of ['owner', 'other']) {
    const email = `docchat-v3-${role}-${randomUUID()}@example.com`;
    const registered = await post('register', { name: 'Part 3 verification', email, password: randomUUID() });
    assert.equal(registered.status, 201);
    accounts.push(registered);
    console.log(`Test account retained: ${email}`);
  }
  const form = new FormData();
  form.append('file', new Blob([material], { type: 'text/plain' }), 'part3-verification.txt');
  const uploaded = await post('upload', form, accounts[0].cookie);
  assert.equal(uploaded.status, 200);
  const stored = await prisma.document.findUnique({ where: { id: uploaded.data.id } });
  assert.equal(stored.content, material);
  assert.equal(stored.userId, accounts[0].data.user.id);
  console.log(`Test document retained: id=${stored.id}, title=${stored.title}`);
  const question = { documentId: stored.id, message: 'What is the plant called?' };
  const reply = await post('chat', question, accounts[0].cookie);
  assert.equal(reply.status, 200);
  assert.equal(reply.data.reply, 'Cedar.');
  assert.equal((await post('chat', question, accounts[1].cookie)).status, 404);
  assert.equal((await post('chat', question)).status, 401);
  assert.equal((await post('upload', form)).status, 401);
  assert.equal(aiCalls, 1);
  for (const account of accounts) assert.equal((await post('logout', {}, account.cookie)).status, 200);
  assert.equal(await prisma.document.count(), documentCount + 1);
  assert.equal(await prisma.message.count(), messageCount + 2);
  assert.deepEqual(await prisma.$queryRaw`SELECT migration_name, finished_at FROM "_prisma_migrations" ORDER BY migration_name`, migrations);
  assert.ok(httpsQueries > 0);
  console.log(`PASS: upload persistence, ownership isolation and chat document lookup over ${httpsQueries} Neon HTTPS requests.`);
  console.log('PASS: Two messages saved and migration history unchanged; no records deleted. Gemini was mocked.');
} catch {
  console.error('FAIL: Part 3 Neon verification. Details suppressed to protect credentials.');
  process.exitCode = 1;
} finally {
  ai.answer = answer;
  await new Promise((resolve) => server.close(resolve));
  await prisma.$disconnect();
  neonConfig.fetchFunction = undefined;
}
