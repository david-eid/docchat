# Professor requirements — Part 4

Both supplied PDFs were read completely: **14 pages** of `DocChat - Part 4.pdf`
and **7 pages** of `DocChat_How_It_Works.pdf`. The user's restrictions take
precedence over handout instructions to publish, deploy, delete portfolio files
or use weaker example credentials.

| Part 4 pages / requirement | Implementation | Verification / status |
| --- | --- | --- |
| 1–3: persist question and answer in existing Message table | `server/index.js` saves roles `user` and `bot` with session user ID and owned document ID | Real Neon pairs verified; no schema change |
| 1–3: conversation memory | Query last six messages by user/document, newest first, reverse before Gemini | Unit assertion and pass-through live context assertion; actual follow-ups passed |
| 1–3: Gemini conversation roles and grounding | `gemini.js` maps `bot` to `model`; appends current user question; facts restricted to document | SDK request tests and real TXT/MD/PDF answers |
| 1–3: fallback | Exact `That isn't covered in this document.` | All three real document formats returned exact text |
| 4: history endpoint | Authenticated `GET /api/history?documentId=...`, oldest first with ID tie-break | 401 without session; missing/foreign 404; chronological restoration verified |
| 5–7: owned documents endpoint | `GET /api/documents`, newest first, selects only ID/title | Owner list and empty other-account list verified live |
| 5–7: restore after refresh/login | App restores session, workspace loads newest document, Chat loads history | React remount/login tests and real HTTP cookie replay/relogin |
| 5–7: uploader and chat presentation | Accessible styled upload button, current title, saved-document selector, responsive bubbles and scrolling | React state tests pass; final visual/mobile check remains manual |
| 7: prompt-injection defense and testing | System rules reject override, role change, disclosure and unrelated tasks; document treated as data | Four real user attacks and one malicious-document test passed; not a universal guarantee |
| 8–10: development registration only | Either production flag disables backend route with 403 | Production HTTP test passes; development auth preserved |
| 8–10: registrationOpen flag | Both authenticated and anonymous `/api/me` responses include flag | API tests and disabled React form/forged-submit test |
| 8–10: instructor account | README gives development creation and login instructions for professor's specified email | Manual credential choice/setup; existing account never overwritten; minimum 8 retained |
| 11–13: serve built React from Express | Module-relative `client/dist`, static assets, HTML navigation fallback after API routes | Actual built HTML/assets and nested navigation pass; API misses stay JSON |
| 11–13: Render build/start/environment preparation | Root `.node-version`; README build/start commands, env table and health check | Local build/static serving pass; deployment deliberately not performed |
| 11–13: production session security | One trusted proxy, Secure/HttpOnly/SameSite cookies, strong secret, session rotation | Forwarded-HTTPS and plain-HTTP cookie behavior, logout and rotation tested |
| 14: public URL, repo, instructor password, AI contribution statement | README lists future private submission steps | Deferred to user: no staging, push, deployment or submission authorized |

The architecture guide's seven pages are reflected in the file-by-file guide:

- React/Vite entry point, App state/effects, forms, uploader, chat and CSS.
- Express middleware, routes, sessions, bcrypt and environment loading.
- Existing User/Document/Message relationships and Prisma client generation.
- End-to-end upload, document extraction, chat, memory and persistence flow.
- Production static serving, environment flags and deployment configuration.
- Server-only Gemini secrets and explicit document-only prompting.

Intentional adaptations to the sample code:

1. The existing **Neon HTTPS adapter** remains. A single parameterized
   `$executeRaw` INSERT saves both messages atomically; `createMany` was tested
   and rejected by this adapter's transaction limitation. No interactive
   transaction, unsafe SQL or schema change was introduced.
2. Ownership is checked on history and chat even where handout examples are
   shorter. Sorting uses ID to break equal timestamps.
3. `DocumentWorkspace.jsx` separates restoration from the existing portfolio App.
   All old portfolio cards/assets remain; they were not deleted to match the
   architecture guide's simplified screenshot/file list.
4. The existing 8-character password minimum and mandatory strong session secret
   remain; six-character examples and fallback secrets were not copied.
5. `NODE_ENV=production` also closes registration and enables Secure cookies,
   even if `APP_ENV` is missing. Express 5 uses a final middleware fallback
   instead of the incompatible bare `'*'` route pattern.
6. The working `gemini-3.5-flash-lite` stays configurable. No optional provider,
   Part 5, migration, deletion, Git mutation or deployment was added.

The local implementation is complete for review. Browser visual/device testing,
instructor credential setup and future hosted verification are explicitly
separate from the automated/local results.
