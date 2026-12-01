# File-by-file study guide and local change list

Use this alongside the two professor PDFs. The local workspace still contains
the uncommitted Part 3 work; the combined list below does not mean every file
was newly created for Part 4. No credentials are included in this guide.

## Request flow

`main.jsx` renders `App`. App restores the session and renders either auth forms
or `DocumentWorkspace`. The workspace loads owned document metadata and selects
the newest document. `Uploader` posts one file; `Chat` loads its history and
posts questions. Express checks the session and document ownership, reads six
recent messages through Prisma/Neon HTTPS, calls `gemini.js`, atomically inserts
the pair, and sends the answer. React renders the answer as plain text.

## Files changed or added for Part 4

| File | Responsibility / Part 4 change |
| --- | --- |
| `.node-version` | Pins the tested Node version for local/Render consistency |
| `README.md` | Setup, API behavior, security, instructor account, manual tests and Render commands |
| `docs/FILE_GUIDE.md` | This code walkthrough and complete combined local file list |
| `docs/REQUIREMENTS_PART4.md` | Both PDFs mapped to implementation, evidence and intentionally deferred submission |
| `docs/VALIDATION_PART4.md` | Actual tests, real answers, failed-run fixes and remaining limitations |
| `server/index.js` | Existing Express/auth/upload retained; production flag, secure cookies, docs/history routes, six-message lookup, atomic parameterized pair INSERT, concurrent-turn guard and static React serving |
| `server/gemini.js` | Server-only SDK factory, model/env handling, conversation role mapping, grounding/injection rules, retries and safe errors |
| `server/.env.example` | Placeholder settings, working model, APP_ENV explanation; no real credentials |
| `server/test/auth.test.js` | Existing auth tests updated for `/me` registrationOpen field |
| `server/test/docchat.test.js` | Real local HTTP and parser tests; mocked DB/AI; uploads, ownership, history, six-message scope/order, atomic writes, failure and concurrency checks |
| `server/test/gemini.test.js` | SDK request serialization, history roles, grounding, injection instructions, timeouts/retries/errors |
| `server/test/production.test.js` | Production registration, Secure cookies, trusted proxy, session revocation and actual built static assets |
| `server/scripts/verify-neon.js` | Existing real auth/HTTPS verification updated for registrationOpen |
| `server/scripts/verify-part3-neon.js` | Preserved command/file; now expects the Part 4 saved pair while checking real upload/ownership |
| `server/scripts/verify-live.js` | Real HTTP + Neon + Gemini; synthetic four-document workflow, memory, injection, restoration and preservation hashes |
| `client/src/App.jsx` | Preserves portfolio/theme/auth; passes registration flag and mounts user-keyed workspace |
| `client/src/components/DocumentWorkspace.jsx` | New owned-documents loader, retry, newest selection, saved-document selector; keyed children prevent stale conversation state |
| `client/src/components/Chat.jsx` | Restores server history, sends questions, displays responsive messages/loading/errors/disclaimer; aborts stale requests |
| `client/src/components/Uploader.jsx` | Preserved multipart/size checks; styled accessible upload label, current document title and title-aware callback |
| `client/src/components/RegisterForm.jsx` | Disables inputs/submission in production, displays explanation, preserves password validation |
| `client/src/components/docchat.test.jsx` | Upload/chat state, escaping/errors, restoration, document switching, retry, production registration and preserved portfolio/theme |
| `client/src/index.css` | Existing styling retained; workspace, uploader, selector and light/dark chat bubbles added |
| `client/README.md` | Part 2 V2 historical notes retained; current Part 4 behavior and build-before-tests clarified |

## Additional uncommitted Part 3 files preserved

These are also part of the complete local diff relative to the last commit:

| File | Purpose |
| --- | --- |
| `server/package.json` | Existing scripts and SDK/Multer/parser/lint dependencies |
| `server/package-lock.json` | Locked backend dependency resolution |
| `server/eslint.config.js` | Node ESLint rules |
| `server/scripts/verify-gemini.js` | Checks model availability and generateContent support without printing key |
| `server/fixtures/study.txt` | Synthetic plain-text facts for integration |
| `server/fixtures/study.md` | Synthetic Markdown facts for integration |
| `server/fixtures/study.pdf` | Real selectable-text PDF fixture |
| `client/package.json` | Existing React/Vite and test scripts/dependencies |
| `client/package-lock.json` | Locked frontend/test dependencies |
| `client/vitest.config.js` | jsdom React test configuration |

## Important unchanged files

| File / group | What to understand |
| --- | --- |
| `server/prisma/schema.prisma` | Existing User owns Documents/Messages; Message optionally belongs to Document; unchanged |
| `server/prisma/migrations/*` | Existing schema history; no new migration or edits |
| `client/src/main.jsx` | React entry point, StrictMode and global CSS import |
| `client/src/components/LoginForm.jsx` | Existing credential login with cookie fetch and validation/errors |
| `client/src/components/ProjectCard.jsx` | Existing portfolio card; intentionally retained |
| `client/src/assets/*`, `client/public/*`, `client/src/App.css` | Existing assets/styles; not removed to match a simplified guide |
| `client/index.html` | Vite HTML entry containing React root |
| `client/vite.config.js` | React plugin and development `/api` proxy to port 3000 |
| `client/eslint.config.js` | Frontend lint and React hooks rules |
| `.gitignore` | Excludes dependencies, `.env`, build and coverage; allows `.env.example` |
| `server/.env` | Private local configuration; unchanged by Part 4 work, including working model/key and database credentials |

`client/dist` is generated by the build and remains ignored. It is served by
Express locally and regenerated during a future Render build. The dependency
folders are generated and ignored as well. No Git index or commit was changed.

## Choices to explain in class

- Session user ID plus document ID prevents reading another account's data.
- Six messages limit conversation context; the full saved history is still
  displayed. `bot` is the database role and `model` is Gemini's role.
- A successful answer is saved with its question in one atomic INSERT. Tagged
  SQL parameters prevent input from becoming executable SQL and avoid this
  adapter's unsupported transaction API.
- Keys remount chat when changing documents/accounts; AbortController ignores
  old responses. Server history provides persistence, not localStorage.
- Registration is disabled at both UI and server; hiding a button alone would
  not prevent direct HTTP registration.
- Secure cookies need trusted HTTPS proxy information on Render. Strong secrets,
  bcrypt and ownership checks remain mandatory regardless of environment.
- Prompt-injection tests provide evidence, not a proof of absolute protection.
- Development uses Vite's API proxy; a production build is served from Express
  under one origin. No database migration is needed for this feature.
