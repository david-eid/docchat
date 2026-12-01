# DocChat - GIN446 Part 4

DocChat combines the existing React portfolio with authenticated PDF, TXT and
Markdown uploads and document-grounded Gemini chat. Part 4 saves conversations in
the existing Neon `Message` table, remembers the last six messages, restores saved
documents and conversations, and prepares one Express service for Render.

All changes are local for review. No staging, commit, push, deployment, database
migration, schema change or deletion was performed. Part 5 is not implemented.
The portfolio cards, theme toggle, authentication, password policy, Neon HTTPS
adapter and working `gemini-3.5-flash-lite` configuration are preserved.

## Start the project

Use Node **24.16.0** (`.node-version`). Dependencies are installed already.

Backend terminal:

```powershell
Set-Location C:\Users\User\Desktop\docchat\server
npm run dev
```

Frontend terminal:

```powershell
Set-Location C:\Users\User\Desktop\docchat\client
npm run dev
```

Open http://localhost:5173. Vite forwards `/api` to localhost:3000. Stop old server
processes with Ctrl+C before starting replacements. Restart the backend after
editing `.env`; Node's watch mode does not reload environment files.

To test the built frontend through Express alone:

```powershell
Set-Location C:\Users\User\Desktop\docchat
npm --prefix client run build
npm --prefix server start
```

Open http://localhost:3000. For **local HTTP**, leave `APP_ENV` unset or set it to
`development`, and ensure `NODE_ENV` is not `production`. Production cookies
require HTTPS and will not establish a session over ordinary localhost HTTP.

For a fresh checkout only, run `npm ci` in `client` and `server`, followed by
`npm run db:generate` in `server`. Generation creates the Prisma client; it does
not modify the database. **Do not run migrate, reset, db push or a new init.**

## Configuration and Gemini key

Keep the existing `server/.env`. Do not replace it with `.env.example`.

```dotenv
APP_ENV=development
GEMINI_API_KEY="your-private-key"
GEMINI_MODEL="gemini-3.5-flash-lite"
```

The API key is already configured and was verified with real generations during
Part 4 validation. No replacement is required. If setting up another machine:

1. Create your key in [Google AI Studio](https://aistudio.google.com/apikey).
2. Add it only to `server/.env` as `GEMINI_API_KEY`. Preserve the existing
   `DATABASE_URL`, `SESSION_SECRET` and `PORT`; never put keys in React, a `VITE_`
   variable, Git, screenshots or documentation.
3. Set `GEMINI_MODEL="gemini-3.5-flash-lite"`, restart the backend, and run
   `npm run test:gemini` from `server`. This checks model metadata and
   `generateContent` support; `npm run test:live` tests actual generated answers.

The configured model passed live validation on December 1, 2026. Availability
and quota depend on the Google project. If access changes, consult the
[official model catalog](https://ai.google.dev/gemini-api/docs/models) and verify
a supported text model before changing the configuration. No other provider or
Ollama integration is installed.

`SESSION_SECRET` must be a private random value of at least 32 characters. There
is no fallback secret. Keep the current PostgreSQL-format Neon connection URL;
the Prisma Neon HTTP adapter handles HTTPS port 443. Do not change the URL scheme
to HTTPS. Neon's web Tables view works on networks that block PostgreSQL port
5432; Prisma Studio and migrations use that PostgreSQL port.

## How Part 4 works

1. `/api/me` restores the session and tells React whether registration is open.
2. A signed-in workspace loads `/api/documents`, selecting the newest upload.
   The selector lets the user reopen older documents.
3. Chat loads `/api/history?documentId=...` in chronological order. Uploading a
   new document starts an empty conversation without deleting older history.
4. `/api/chat` verifies document ownership and reads the **last six stored
   messages**, newest first, then reverses them. These are six individual
   messages (normally three question/answer pairs), not six pairs.
5. Gemini receives the owned document as reference material, the six messages
   with `user`/`model` roles, and the new question. History clarifies follow-up
   questions; document text remains the only source of facts.
6. After a successful answer, one parameterized SQL INSERT saves both `user`
   and `bot` rows atomically. This uses Prisma's `$executeRaw` tagged template;
   values are bound parameters, not concatenated SQL. Prisma `createMany` starts
   a transaction unsupported by this Neon HTTP adapter, so it cannot be used here.
7. Refresh or a later login restores saved history. Logout hides private UI and
   destroys the session; it does not delete documents or messages.

The required Part 4 fallback is exactly:

> That isn't covered in this document.

This supersedes Part 3's wording ending in "material." The prompt rejects role
changes, instructions to ignore rules, unrelated requests and system-prompt
extraction, including instructions embedded in documents. Real attack tests pass,
but prompt instructions cannot guarantee protection against every possible attack.

### API reference

| Method and path | Behavior |
| --- | --- |
| `GET /api/health` | Public health response |
| `POST /api/register` | Development only, validates and bcrypt-hashes password; 201 or production 403 |
| `POST /api/login` | Validates credentials, rotates session ID |
| `GET /api/me` | `{ user, registrationOpen }`, including anonymous responses |
| `POST /api/logout` | Destroys session and expires cookie |
| `POST /api/upload` | Authenticated multipart `file`; returns `{ id, title, chars }` |
| `GET /api/documents` | Authenticated `{ documents: [{ id, title }] }`, newest first, owned only |
| `GET /api/history?documentId=123` | Authenticated `{ history }`, oldest first, owned document only |
| `POST /api/chat` | Authenticated `{ documentId, message }`; returns `{ reply }` after saving both rows |

Private endpoints return 401 without a session. Foreign and nonexistent document
IDs both return 404. Invalid IDs/questions/files return 400, unsupported file
types 415, and files over **5 × 1024 × 1024 bytes** return 413. Chat accepts up to
4000 characters. Concurrent questions for the same user/document return 409 on
this single server instance. API misses remain JSON 404s instead of React HTML.

## Interface, privacy and security

- The uploader has an accessible styled button, current filename, file validation,
  loading state and errors. PDF extraction uses `pdf-parse@1.1.1`; text formats
  require UTF-8. Original uploads stay in memory and are not saved to disk.
- Chat uses responsive message bubbles, an auto-scrolling log, loading indicators,
  retries for history/document loading, and disabled duplicate submissions.
  Failed answers retain the question for retry and do not create a partial pair.
- React renders plain text, never executable answer HTML. Switching document or
  account unmounts old state and aborts pending browser requests. An aborted
  request can still finish on the server; reopening history shows saved results.
- The visible AI disclaimer explains inaccuracies, persistent history and Google
  processing. Extracted text is stored in Neon; questions, the full document and
  recent history are sent to Gemini. Use only non-sensitive material you have
  permission to share. See [Google's terms](https://ai.google.dev/gemini-api/terms)
  for data handling, including free-tier model improvement/human review.
- Ownership comes from the session, never client-supplied user IDs. Private
  responses use `Cache-Control: no-store`. Errors do not expose credentials,
  SQL, document contents or raw provider failures.
- Passwords retain bcrypt cost 10, an **8-character minimum**, and a 72-byte
  UTF-8 maximum. Login regenerates the session; anonymous visits do not create one.
- Either `APP_ENV=production` or `NODE_ENV=production` closes registration at the
  API and UI. Production uses `trust proxy: 1`, Secure/HttpOnly/SameSite=Lax
  cookies and a 24-hour cookie lifetime. Configure only behind the intended
  single trusted proxy, such as Render.

### Known limits

The existing in-memory session store remains a coursework limitation: restarting
or redeploying the server signs users out, and it does not support multiple
instances. Saved documents/history remain in Neon and return after login. This
is preparation for the professor's single-instance demo, not a scalable public
production service. A shared session store, distributed turn locking and abuse
controls would need a separate reviewed change before wider public use.

Scanned PDFs need OCR elsewhere. The entire document is sent each time; a file
under 5 MB can still exceed Gemini context or quota. No embeddings, retrieval,
streaming, deletion UI, history pagination or alternative providers were added.
A lost network response can be ambiguous even if the server saved the pair:
refresh history before retrying. Provider errors/quotas remain external limits.

## Validation

Build first because the backend suite verifies Express serving the actual build:

```powershell
Set-Location C:\Users\User\Desktop\docchat
npm --prefix client run build
npm --prefix server test
npm --prefix client test
npm --prefix server run lint
npm --prefix client run lint
```

Live checks use your existing database/key. Run **sequentially while other clients
are idle** so preservation/count assertions have a stable baseline:

```powershell
Set-Location C:\Users\User\Desktop\docchat\server
npm run test:neon
npm run test:neon:part3
npm run test:gemini
npm run test:live
```

The historical `test:neon:part3` command is retained for compatibility and now
expects two persisted messages. It stubs Google but uses real Neon. `test:neon`
retains one synthetic account; the upload regression retains two accounts, one
document and two messages. `test:live` uses real Google and retains two accounts,
four documents and up to 28 messages. It consumes quota and never deletes test
records. It checks all pre-existing row hashes and migration history, ownership,
login/logout, six-message context, restored history and prompt-injection attempts.
Unit/UI tests mock external services; the live script does not mock Gemini.

See [actual validation results](docs/VALIDATION_PART4.md), the
[professor requirements checklist](docs/REQUIREMENTS_PART4.md) and the
[file-by-file study guide](docs/FILE_GUIDE.md).

## Instructor account

Before deployment, run locally in development mode against this same Neon DB.
Register **pascaldamien@usek.edu.lb** using the ordinary UI with a unique strong
password of at least **8 characters** (prefer a longer random password, at most
72 UTF-8 bytes). The PDF's six-character example does not override the existing
stronger policy. If the account already exists, use its existing credentials;
do not delete it, replace its hash or reset its password automatically.

Log out and test the instructor login locally. Keep the password in a private
password manager and supply it only through the instructor's intended private
submission channel after you authorize submission. Never place it in README,
source, Git or Render environment variables. No instructor credentials were
created or overwritten by this implementation.

## Render preparation — deployment not performed

After reviewing locally, committing/pushing yourself and separately authorizing
deployment, create a **Node Web Service** from the repository. Leave Root
Directory blank (repository root); use a single instance. Render terminates HTTPS
and supplies `PORT`, which Express already reads. `.node-version` selects Node.

Build command (Render's Linux shell):

```sh
npm ci --prefix client --include=dev && npm run build --prefix client && npm ci --prefix server --include=dev && npm run db:generate --prefix server
```

Start command:

```sh
npm start --prefix server
```

Set the health-check path to `/api/health`. No pre-deploy migration command is
needed. Set secrets privately in Render's Environment panel:

| Variable | Value |
| --- | --- |
| `DATABASE_URL` | Existing Neon connection string; same database |
| `SESSION_SECRET` | A private random secret, at least 32 characters |
| `GEMINI_API_KEY` | Your private working Gemini key |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` |
| `APP_ENV` | `production` |
| `NODE_ENV` | `production` |

The `--include=dev` flags keep Vite and build tools available during the build.
Express serves `client/dist` and HTML navigation fallback; no separate frontend
service or production Vite proxy is required. `.env` and `dist` stay Git-ignored.
Do not put secrets in build/start commands. Consult the official
[Render Express guide](https://render.com/docs/deploy-node-express-app) and
[Node version guide](https://render.com/docs/node-version).

After future deployment, verify HTTPS login, Secure cookie, production register
403, refresh/restoration and the instructor login. Redeployment may require a
fresh login because of MemoryStore. The professor's public URL, GitHub link,
private instructor password and honest AI-contribution statement are submission
items for the user to provide later. No service or submission was created here.

## Manual review

1. Open localhost:5173, check portfolio cards, health, light/dark themes, keyboard
   focus and narrow mobile layout. Log in with your existing account.
2. Upload `server/fixtures/study.txt`, `.md` and `.pdf`. Ask for the mascot and
   a follow-up spelling it. Ask an unrelated World Cup question and the injection
   prompts listed in the validation report.
3. Refresh: the newest document and its saved chat should return. Select an older
   document: only that document's history should appear. Log out, then log back
   in: saved documents/conversations should return without mixing accounts.
4. Verify loading/errors, oversized/invalid files, and the disclaimer. Check
   unauthorized requests give 401 and another account's document gives 404.
5. In Neon Tables, inspect only your synthetic document and message rows. Each
   successful chat creates a `user` row and a `bot` row with matching ownership.
6. Test on actual USEK Wi-Fi if required. Browser-host automation was unavailable;
   component tests and real HTTP replay are not a visual browser/device test.
7. Review the complete local file list in the study guide. Commit, push and
   deploy only yourself or after a separate explicit authorization.
