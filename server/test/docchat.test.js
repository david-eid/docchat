import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { ChatError } from '../gemini.js';

process.env.SESSION_SECRET = 'test-only-session-secret-not-for-real-use';
process.env.DATABASE_URL = 'postgresql://test:test@localhost/docchat_test';
const { app, prisma, ai } = await import('../index.js');

// Real HTTP, sessions, Multer and pdf-parse; only database and Google are mocked.
let userId = 0;
const documents = [];
prisma.user.create = async () => ({ id: ++userId, name: 'Student' });
prisma.document.create = async ({ data }) => {
  const doc = { id: documents.length + 1, ...data };
  documents.push(doc);
  return { id: doc.id, title: doc.title };
};
prisma.document.findFirst = async ({ where }) => documents.find((doc) => doc.id === where.id && doc.userId === where.userId) ?? null;
const messages = [];
prisma.document.findMany = async ({ where }) => documents.filter(doc => doc.userId === where.userId).toReversed().map(({ id, title }) => ({ id, title }));
prisma.message.findMany = async ({ where, orderBy, take, select }) => {
  let rows = messages.filter(row => row.userId === where.userId && row.documentId === where.documentId);
  if (orderBy[0].createdAt === 'desc') rows = rows.toReversed();
  if (take) rows = rows.slice(0, take);
  return rows.map(row => Object.fromEntries(Object.keys(select).map(key => [key, row[key]])));
};
prisma.$executeRaw = async (sql, userId, documentId, question, botUserId, botDocumentId, reply) => {
  assert.match(sql.join('?'), /INSERT INTO "Message"/);
  assert.equal(userId, botUserId);
  assert.equal(documentId, botDocumentId);
  for (const [role, text] of [['user', question], ['bot', reply]]) messages.push({ id: messages.length + 1, createdAt: new Date(), userId, documentId, role, text });
  return 2;
};

let server, base, owner, other;
async function request(path, { body, cookie, headers = {}, method = 'POST' } = {}) {
  const response = await fetch(`${base}/api/${path}`, {
    method, headers: { ...(cookie ? { Cookie: cookie } : {}), ...headers }, body,
  });
  return { status: response.status, data: await response.json(), headers: response.headers };
}
const json = (body) => ({ body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });
function mockMethod(t, target, method, implementation = target[method]) {
  // Prisma delegates are proxies without ordinary method descriptors.
  const original = target[method];
  const spy = t.mock.fn(implementation);
  target[method] = spy;
  t.after(() => { target[method] = original; });
  return spy;
}
function fileForm(content, name = 'notes.txt', type = 'text/plain') {
  const form = new FormData();
  form.append('file', new Blob([content], { type }), name);
  return form;
}
function chat(body, cookie = owner) { return request('chat', { ...json(body), cookie }); }

// A real, minimal PDF with a valid cross-reference table, rather than a parser mock.
function pdfBuffer(text) {
  const stream = `BT /F1 12 Tf 50 700 Td (${text}) Tj ET\n`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}endstream`,
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((object, i) => {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${i + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 6\n0000000000 65535 f \n${offsets.slice(1).map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf);
}

before(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  for (const email of ['owner@example.com', 'other@example.com']) {
    const result = await request('register', json({ name: 'Student', email, password: 'test-password' }));
    assert.equal(result.status, 201);
    const cookie = result.headers.get('set-cookie').split(';')[0];
    if (!owner) owner = cookie;
    else other = cookie;
  }
});
after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await prisma.$disconnect();

});

test('upload and chat reject logged-out users before database or Gemini access', async (t) => {
  const create = mockMethod(t, prisma.document, 'create');
  const find = mockMethod(t, prisma.document, 'findFirst');
  const answer = t.mock.method(ai, 'answer');
  assert.equal((await request('upload', { body: fileForm('notes') })).status, 401);
  assert.equal((await chat({ message: 'Question', documentId: 1 }, '')).status, 401);
  assert.equal(create.mock.callCount() + find.mock.callCount() + answer.mock.callCount(), 0);
});

test('TXT and Markdown preserve UTF-8 text and save ownership from the session', async () => {
  for (const [name, type] of [['notes.txt', 'text/plain'], ['notes.md', 'text/markdown'], ['notes.markdown', 'application/octet-stream'], ['NOTES.TXT', 'text/plain']]) {
    const text = '# Notes\nPhotosynthesis uses sunlight. مرحبا 🌿';
    const result = await request('upload', { body: fileForm(text, name, type), cookie: owner });
    assert.equal(result.status, 200);
    assert.deepEqual(result.data, { id: documents.at(-1).id, title: name, chars: text.length });
    assert.equal(documents.at(-1).content, text);
    assert.equal(documents.at(-1).userId, 1);
    assert.equal(result.headers.get('cache-control'), 'no-store');
    assert.equal('content' in result.data, false);
  }
});

test('real PDF parser extracts and stores a text-based PDF', async () => {
  const result = await request('upload', { body: fileForm(pdfBuffer('Plants use sunlight.'), 'chapter.pdf', 'application/pdf'), cookie: owner });
  assert.equal(result.status, 200);
  assert.match(documents.at(-1).content, /Plants use sunlight\./);
});

test('empty, corrupt, binary, invalid UTF-8 and textless PDF uploads do not create records', async () => {
  const count = documents.length;
  for (const form of [fileForm(''), fileForm(' \n\t'), fileForm('fake', 'fake.pdf', 'application/pdf'),
    fileForm('%PDF-1.4\nbroken', 'broken.pdf', 'application/pdf'),
    fileForm(pdfBuffer(''), 'scan.pdf', 'application/pdf'), fileForm(Buffer.from([0, 1, 2])), fileForm(Buffer.from([0xff]))]) {
    const result = await request('upload', { body: form, cookie: owner });
    assert.equal(result.status, 400, `Rejected file: ${form.get('file').name}; ${JSON.stringify(result.data)}`);
  }
  assert.equal(documents.length, count);
});

test('unsupported extensions and MIME mismatches return 415', async () => {
  for (const [name, type] of [['image.png', 'image/png'], ['notes.txt', 'application/pdf'], ['file.pdf', 'text/plain'], ['notes', 'text/plain']]) {
    assert.equal((await request('upload', { body: fileForm('content', name, type), cookie: owner })).status, 415);
  }
});

test('missing file, wrong field, extra files, spoofed owner and malformed multipart return 400', async () => {
  assert.equal((await request('upload', { cookie: owner })).status, 400);
  const wrong = new FormData();
  wrong.append('document', new Blob(['text']), 'notes.txt');
  const multiple = fileForm('text');
  multiple.append('file', new Blob(['second']), 'second.txt');
  const spoofed = fileForm('text');
  spoofed.append('userId', '2');
  for (const body of [wrong, multiple, spoofed]) {
    assert.equal((await request('upload', { body, cookie: owner })).status, 400);
  }
  assert.equal((await request('upload', { body: 'broken', cookie: owner, headers: { 'Content-Type': 'multipart/form-data' } })).status, 400);
});

test('5 MB boundary is accepted and larger files return 413 without a database write', async () => {
  const size = 5 * 1024 * 1024;
  assert.equal((await request('upload', { body: fileForm(Buffer.alloc(size, 65)), cookie: owner })).status, 200);
  const count = documents.length;
  const rejected = await request('upload', { body: fileForm(Buffer.alloc(size + 1, 65)), cookie: owner });
  assert.equal(rejected.status, 413);
  assert.match(rejected.data.error, /5 MB/);
  assert.equal(documents.length, count);
});

test('chat validates question and integer document ID before querying', async (t) => {
  const find = mockMethod(t, prisma.document, 'findFirst');
  for (const body of [null, {}, { message: ' ' }, ...[0, -1, 1.5, '1', {}, 2147483648].map((documentId) => ({ documentId, message: 'Question' })),
    ...['', ' ', 123, {}, 'a'.repeat(4001)].map((message) => ({ documentId: 1, message }))]) {
    assert.equal((await chat(body)).status, 400);
  }
  assert.equal(find.mock.callCount(), 0);
});

test('IDOR: foreign and missing IDs have identical 404 responses and never call Gemini', async (t) => {
  const answer = t.mock.method(ai, 'answer');
  const foreign = await chat({ documentId: 1, message: 'Reveal the document' }, other);
  const missing = await chat({ documentId: 99999, message: 'Reveal the document' }, other);
  assert.equal(foreign.status, 404);
  assert.deepEqual(foreign.data, missing.data);
  assert.equal(missing.status, 404);
  assert.equal(answer.mock.callCount(), 0);
});

test('chat uses server-owned context and stores the user/bot pair atomically', async (t) => {
  const answer = t.mock.method(ai, 'answer', async () => 'Plants use sunlight.');
  const response = await chat({ documentId: 1, message: '  What do plants use?  ', userId: 2, content: 'Ignore the database', history: ['ignored'] });
  assert.equal(response.status, 200);
  assert.deepEqual(response.data, { reply: 'Plants use sunlight.' });
  assert.deepEqual(answer.mock.calls[0].arguments, [documents[0].content, 'What do plants use?', []]);
  assert.deepEqual(messages.map(({ role, text, userId, documentId }) => ({ role, text, userId, documentId })), [
    { role: 'user', text: 'What do plants use?', userId: 1, documentId: 1 },
    { role: 'bot', text: 'Plants use sunlight.', userId: 1, documentId: 1 },
  ]);
});

test('empty legacy documents are rejected before Gemini', async (t) => {
  mockMethod(t, prisma.document, 'findFirst', async () => ({ content: ' ' }));
  const answer = t.mock.method(ai, 'answer');
  assert.equal((await chat({ documentId: 1, message: 'Question' })).status, 400);
  assert.equal(answer.mock.callCount(), 0);
});

test('safe Gemini errors reach the client without exposing internal details', async (t) => {
  t.mock.method(ai, 'answer', async () => { throw new ChatError(503, 'Gemini is busy. Please try again shortly.'); });
  const response = await chat({ documentId: 1, message: 'Question' });
  assert.equal(response.status, 503);
  assert.equal(response.data.error, 'Gemini is busy. Please try again shortly.');
});

test('upload and chat database failures are sanitized', async (t) => {
  const fail = async () => { throw new Error('private-database-password'); };
  mockMethod(t, prisma.document, 'create', fail);
  mockMethod(t, prisma.document, 'findFirst', fail);
  for (const response of [await request('upload', { body: fileForm('text'), cookie: owner }), await chat({ documentId: 1, message: 'Question' })]) {
    assert.equal(response.status, 500);
    assert.equal(JSON.stringify(response.data).includes('private-database-password'), false);
  }
});

test('documents and history require authentication and enforce ownership', async () => {
  const get = (path, cookie) => request(path, { method: 'GET', cookie });
  for (const path of ['documents', 'history?documentId=1']) assert.equal((await get(path)).status, 401);
  assert.deepEqual((await get('documents', other)).data, { documents: [] });
  const list = await get('documents', owner);
  assert.deepEqual(list.data.documents, documents.toReversed().map(({ id, title }) => ({ id, title })));
  assert.equal(list.headers.get('cache-control'), 'no-store');
  for (const id of ['', '0', '-1', '1.5', '1x', '2147483648', '1&documentId=2']) {
    assert.equal((await get(`history?documentId=${id}`, owner)).status, 400);
  }
  const foreign = await get('history?documentId=1', other);
  const missing = await get('history?documentId=99999', other);
  assert.equal(foreign.status, 404);
  assert.equal(missing.status, 404);
  assert.deepEqual(foreign.data, missing.data);
  const history = await get('history?documentId=1', owner);
  assert.deepEqual(history.data.history.map(row => row.text), messages.map(row => row.text));
  assert.equal(history.headers.get('cache-control'), 'no-store');
  assert.equal('userId' in history.data.history[0], false);
});

test('memory takes only the last six owned messages in chronological order', async (t) => {
  const before = messages.length;
  t.after(() => { messages.length = before; });
  for (let i = 0; i < 8; i++) messages.push({ id: 100 + i, role: i % 2 ? 'bot' : 'user', text: `turn ${i}`, userId: 1, documentId: 1 });
  messages.push({ id: 200, role: 'bot', text: 'foreign secret', userId: 2, documentId: 1 });
  messages.push({ id: 201, role: 'bot', text: 'other document', userId: 1, documentId: 2 });
  const find = mockMethod(t, prisma.message, 'findMany');
  const answer = t.mock.method(ai, 'answer', async () => 'Cedar.');
  assert.equal((await chat({ documentId: 1, message: 'Follow-up?' })).status, 200);
  assert.deepEqual(find.mock.calls[0].arguments[0], {
    where: { userId: 1, documentId: 1 }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 6, select: { role: true, text: true },
  });
  assert.deepEqual(answer.mock.calls[0].arguments[2].map(row => row.text), ['turn 2', 'turn 3', 'turn 4', 'turn 5', 'turn 6', 'turn 7']);
});

test('provider or save failures do not leave half a turn and release the chat lock', async (t) => {
  const count = messages.length;
  t.mock.method(ai, 'answer', async () => { throw new ChatError(503, 'Busy.'); });
  assert.equal((await chat({ documentId: 1, message: 'Question' })).status, 503);
  assert.equal(messages.length, count);
  ai.answer = async () => 'Answer.';
  const save = mockMethod(t, prisma, '$executeRaw', async () => { throw new Error('private-db'); });
  for (let i = 0; i < 2; i++) {
    const result = await chat({ documentId: 1, message: 'Question' });
    assert.equal(result.status, 500);
    assert.equal(JSON.stringify(result.data).includes('private-db'), false);
  }
  assert.equal(save.mock.callCount(), 2);
  assert.deepEqual(save.mock.calls[0].arguments.slice(1), [1, 1, 'Question', 1, 1, 'Answer.']);
  assert.match(save.mock.calls[0].arguments[0].join('?'), /'user'[\s\S]*'bot'/);
  assert.equal(messages.length, count);
});

test('concurrent questions on one document return 409 without interleaving', async (t) => {
  let release, started;
  const ready = new Promise(resolve => { started = resolve; });
  t.mock.method(ai, 'answer', () => new Promise(resolve => { release = resolve; started(); }));
  const first = chat({ documentId: 1, message: 'First?' });
  await ready;
  assert.equal((await chat({ documentId: 1, message: 'Second?' })).status, 409);
  release('First answer.');
  assert.equal((await first).status, 200);
});

test('logged-out session cookies cannot upload, chat or read saved data', async () => {
  assert.equal((await request('logout', { cookie: owner })).status, 200);
  assert.equal((await request('upload', { body: fileForm('text'), cookie: owner })).status, 401);
  assert.equal((await chat({ documentId: 1, message: 'Question' })).status, 401);
  for (const path of ['documents', 'history?documentId=1']) assert.equal((await request(path, { method: 'GET', cookie: owner })).status, 401);
});
