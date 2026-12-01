import express from 'express';
import session from 'express-session';
import bcrypt from 'bcrypt';
import { PrismaClient } from '@prisma/client';
// Prisma 6 exports HTTP in capitals; alias it to the name used in Part 2 V2.
import { PrismaNeonHTTP as PrismaNeonHttp } from '@prisma/adapter-neon';
import { loadEnvFile } from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import multer from 'multer';
import pdfParse from 'pdf-parse/lib/pdf-parse.js';
import { extname } from 'node:path';
import { ChatError, createAnswerer } from './gemini.js';

try {
  loadEnvFile(new URL('.env', import.meta.url));
} catch (error) {
  // eslint-disable-next-line preserve-caught-error -- Keep environment details out of startup errors.
  if (error.code !== 'ENOENT') throw new Error('Could not load server/.env');
}

if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32) {
  throw new Error('Set SESSION_SECRET in server/.env to a private random value of at least 32 characters.');
}

if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL not loaded. Start from server with: node --watch --env-file=.env index.js');
}

// The adapter sends runtime queries over HTTPS (443), not PostgreSQL TCP (5432).
const adapter = new PrismaNeonHttp(process.env.DATABASE_URL, {});
export const prisma = new PrismaClient({ adapter });
// APP_ENV is the handout's deployment flag. NODE_ENV also fails closed.
export const IS_PRODUCTION = process.env.APP_ENV === 'production' || process.env.NODE_ENV === 'production';
const REGISTRATION_OPEN = !IS_PRODUCTION;
export const app = express();
app.disable('x-powered-by');
if (IS_PRODUCTION) app.set('trust proxy', 1); // Render terminates HTTPS one hop upstream.
app.use(express.json()); // Read JSON request bodies.

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', message: 'Server is alive' });
});

const cookieOptions = {
  httpOnly: true,
  sameSite: 'lax',
  secure: IS_PRODUCTION,
  path: '/',
};

// MemoryStore is sufficient for local coursework. Server restarts end sessions.
app.use(session({
  name: 'docchat.sid',
  secret: process.env.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: { ...cookieOptions, maxAge: 24 * 60 * 60 * 1000 },
}));

export const ai = { answer: createAnswerer({
  apiKey: process.env.GEMINI_API_KEY,
  model: process.env.GEMINI_MODEL,
}) };

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 0 },
});

function requireLogin(req, res, next) {
  res.set('Cache-Control', 'no-store');
  if (!req.session.userId) return res.status(401).json({ error: 'Please log in.' });
  next();
}

const safeUser = { id: true, name: true };
const normalizeEmail = (value) => typeof value === 'string' ? value.trim().toLowerCase() : '';
const validEmail = (email) => email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
const validPassword = (password) => typeof password === 'string'
  && password.length > 0 && Buffer.byteLength(password, 'utf8') <= 72;

async function logIn(req, userId) {
  // Replace the old session ID when authentication succeeds.
  await new Promise((resolve, reject) => req.session.regenerate((error) => error ? reject(error) : resolve()));
  req.session.userId = userId;
  await new Promise((resolve, reject) => req.session.save((error) => error ? reject(error) : resolve()));
}

app.post('/api/register', async (req, res) => {
  if (!REGISTRATION_OPEN) return res.status(403).json({ error: 'Sign-up is disabled on this educational demo. Accounts are created during development only.' });
  const { name, password } = req.body ?? {};
  const email = normalizeEmail(req.body?.email);
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 100 || !validEmail(email)
    || !validPassword(password) || password.length < 8) {
    return res.status(400).json({ error: 'Enter a name (1–100 characters), a valid email, and a password of at least 8 characters (at most 72 UTF-8 bytes).' });
  }
  try {
    const user = await prisma.user.create({
      data: { email, name: name.trim(), password: await bcrypt.hash(password, 10) },
      select: safeUser,
    });
    await logIn(req, user.id);
    res.status(201).json({ user });
  } catch (error) {
    // Prisma 6's Neon HTTP adapter can return PostgreSQL's unique-violation code.
    if (error.code === 'P2002' || error.code === '23505') {
      return res.status(409).json({ error: 'An account with this email already exists.' });
    }
    throw error;
  }
});

app.post('/api/login', async (req, res) => {
  const email = normalizeEmail(req.body?.email);
  const password = req.body?.password;
  if (!validEmail(email) || !validPassword(password)) {
    return res.status(400).json({ error: 'Enter a valid email and password.' });
  }
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user || !await bcrypt.compare(password, user.password)) {
    return res.status(401).json({ error: 'Incorrect email or password.' });
  }
  await logIn(req, user.id);
  res.json({ user: { id: user.id, name: user.name } });
});

app.get('/api/me', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (!req.session.userId) return res.json({ user: null, registrationOpen: REGISTRATION_OPEN });
  const user = await prisma.user.findUnique({ where: { id: req.session.userId }, select: safeUser });
  if (!user) delete req.session.userId;
  res.json({ user, registrationOpen: REGISTRATION_OPEN });
});

app.post('/api/logout', (req, res, next) => {
  req.session.destroy((error) => {
    if (error) return next(error);
    res.clearCookie('docchat.sid', cookieOptions);
    res.json({ success: true });
  });
});

app.post('/api/upload', requireLogin, (req, res, next) => {
  upload.single('file')(req, res, (error) => {
    if (error) {
      const tooLarge = error.code === 'LIMIT_FILE_SIZE';
      return res.status(tooLarge ? 413 : 400).json({
        error: tooLarge ? 'File is too large. Maximum size is 5 MB.' : 'Upload one file using the file field.',
      });
    }
    next();
  });
}, async (req, res) => {
  const file = req.file;
  if (!file) return res.status(400).json({ error: 'Choose a PDF, TXT or Markdown file.' });
  const extension = extname(file.originalname).toLowerCase();
  const types = {
    '.pdf': ['application/pdf', 'application/octet-stream'],
    '.txt': ['text/plain', 'application/octet-stream'],
    '.md': ['text/markdown', 'text/x-markdown', 'text/plain', 'application/octet-stream'],
    '.markdown': ['text/markdown', 'text/x-markdown', 'text/plain', 'application/octet-stream'],
  };
  if (!types[extension]?.includes(file.mimetype)) {
    return res.status(415).json({ error: 'Only PDF, TXT and Markdown files are supported.' });
  }
  let text;
  try {
    if (extension === '.pdf') {
      if (!file.buffer.subarray(0, 1024).includes(Buffer.from('%PDF-'))) throw new Error('Not a PDF');
      // This legacy PDF.js expects Uint8Array.slice() to copy, unlike Buffer.slice().
      text = (await pdfParse(new Uint8Array(file.buffer))).text;
    } else {
      text = new TextDecoder('utf-8', { fatal: true }).decode(file.buffer);
    }
    // PostgreSQL cannot store NUL; binary files should not be disguised as text.
    // eslint-disable-next-line no-control-regex -- Deliberately reject binary control bytes.
    if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(text)) throw new Error('Not plain text');
    if (!text.trim()) {
      return res.status(400).json({ error: 'No readable text found. Use a text-based PDF or a non-empty UTF-8 TXT/Markdown file. Scanned PDFs need OCR first.' });
    }
  } catch {
    return res.status(400).json({ error: 'Could not read that file. Try a text-based PDF or a UTF-8 TXT/Markdown file.' });
  }
  // Ownership always comes from the session, never from an uploaded form field.
  const doc = await prisma.document.create({
    data: { title: file.originalname, content: text, userId: req.session.userId },
    select: { id: true, title: true },
  });
  res.json({ id: doc.id, title: doc.title, chars: text.length });
});

const validDocumentId = (id) => Number.isInteger(id) && id > 0 && id <= 2147483647;
const activeChats = new Set(); // Single-instance demo: avoid interleaved turns for one document.

app.get('/api/documents', requireLogin, async (req, res) => {
  const documents = await prisma.document.findMany({
    where: { userId: req.session.userId },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { id: true, title: true },
  });
  res.json({ documents });
});

app.get('/api/history', requireLogin, async (req, res) => {
  const value = req.query.documentId;
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value) || !validDocumentId(Number(value))) {
    return res.status(400).json({ error: 'Choose a valid document.' });
  }
  const documentId = Number(value);
  const where = { userId: req.session.userId, documentId };
  const doc = await prisma.document.findFirst({ where: { id: documentId, userId: req.session.userId }, select: { id: true } });
  if (!doc) return res.status(404).json({ error: 'Upload a document first.' });
  const history = await prisma.message.findMany({
    where, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true, role: true, text: true, createdAt: true },
  });
  res.json({ history });
});

app.post('/api/chat', requireLogin, async (req, res) => {
  const { message, documentId } = req.body ?? {};
  if (!validDocumentId(documentId)
    || typeof message !== 'string' || !message.trim() || message.length > 4000) {
    return res.status(400).json({ error: 'Choose a document and enter a question of 1–4000 characters.' });
  }
  const doc = await prisma.document.findFirst({
    where: { id: documentId, userId: req.session.userId },
  });
  // Identical response for missing and another user's document prevents IDOR.
  if (!doc) return res.status(404).json({ error: 'Upload a document first.' });
  if (!doc.content.trim()) return res.status(400).json({ error: 'This document has no readable text. Upload another file.' });
  const chatKey = `${req.session.userId}:${documentId}`;
  if (activeChats.has(chatKey)) return res.status(409).json({ error: 'A question is already being answered for this document. Please wait.' });
  activeChats.add(chatKey);
  try {
    const where = { userId: req.session.userId, documentId };
    const past = await prisma.message.findMany({
      where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 6,
      select: { role: true, text: true },
    });
    const reply = await ai.answer(doc.content, message.trim(), past.reverse());
    // Prisma createMany starts a transaction unsupported by this HTTP adapter.
    // A single parameterized INSERT is atomic and needs no transaction session.
    await prisma.$executeRaw`
      INSERT INTO "Message" ("userId", "documentId", "role", "text") VALUES
      (${where.userId}, ${documentId}, 'user', ${message.trim()}),
      (${where.userId}, ${documentId}, 'bot', ${reply})
    `;
    res.json({ reply });
  } catch (error) {
    if (error instanceof ChatError) return res.status(error.status).json({ error: error.message });
    throw error;
  } finally {
    activeChats.delete(chatKey);
  }
});

// API misses must stay JSON; never fall through to the React page.
app.use('/api', (req, res) => res.status(404).json({ error: 'API endpoint not found.' }));
const buildDirectory = fileURLToPath(new URL('../client/dist/', import.meta.url));
app.use(express.static(buildDirectory));
app.use((req, res, next) => {
  if (!['GET', 'HEAD'].includes(req.method) || extname(req.path) || !req.accepts('html')) {
    return res.status(404).json({ error: 'Not found.' });
  }
  res.set('Cache-Control', 'no-cache');
  res.sendFile(`${buildDirectory}/index.html`, (error) => {
    if (error?.code === 'ENOENT') return res.status(503).json({ error: 'Build the React client before serving the site.' });
    if (error) next(error);
  });
});

// Do not send Prisma errors or connection details to the browser or console.
app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (error.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON request.' });
  if (error.type === 'entity.too.large') return res.status(413).json({ error: 'Request is too large.' });
  res.status(500).json({ error: 'Unable to complete the request. Please try again later.' });
});

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = process.env.PORT || 3000;
  app.listen(port, () => console.log(`Server running on http://localhost:${port}`));
}
