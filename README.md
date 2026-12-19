# Vetology Case Summary Service

A small multi-clinic application. Clinics list their radiology cases and generate a plain-language summary intended for each pet's owner. Each clinic sees only its own cases.

With an Anthropic API key the service asks an Anthropic model to write the summary. Without a key it uses an offline stub that returns a fixed neutral placeholder. The real Anthropic call has never been run against the live API (see [Verification status](#verification-status)), and the quality and clinical accuracy of real-model output have not been evaluated.

**Technology stack:** TypeScript, Node.js, Express 5, SQLite (`better-sqlite3`), React 19, Vite, Vitest and Supertest. The whole project is a single npm package with one root `package.json`; there is no separate frontend or backend install.

## Contents

- [Prerequisites](#prerequisites)
- [Install and run](#install-and-run)
- [Configuration](#configuration)
- [Project layout](#project-layout)
- [API](#api)
- [Database](#database)
- [LLM integration](#llm-integration)
- [Privacy and redaction](#privacy-and-redaction)
- [Prompt-injection safeguards](#prompt-injection-safeguards)
- [Tests and build](#tests-and-build)
- [Verification status](#verification-status)
- [Limitations](#limitations)
- [What I would do next](#what-i-would-do-next)

## Prerequisites

- Node.js **22.12 or later** and npm. Vite 8 declares support for `^20.19.0 || >=22.12.0`; this project has been run on 22.23.5 (Linux) and, as reported by the author, 24.18.0 (Windows).
- `better-sqlite3` is a native module. If npm cannot use a prebuilt binary for your platform it compiles one, which on Windows needs Python and Visual Studio Build Tools with the **Desktop development with C++** workload (MSVC toolset and a Windows SDK). If `node-gyp` cannot find the build tools, check that the C++ toolset and Windows SDK are installed and visible to the terminal.

## Install and run

```bash
npm ci
npm run dev
```

On Windows PowerShell, use `npm.cmd` if the `npm` command is blocked by the script execution policy:

```powershell
npm.cmd ci
npm.cmd run dev
```

`npm run dev` starts the backend and the frontend together (`concurrently`). To run them separately use `npm run dev:server` (`tsx watch server/src/index.ts`) and `npm run dev:client` (`vite`).

| Service | Address |
|---|---|
| Backend API | `http://127.0.0.1:3001` |
| Frontend (Vite dev server) | `http://localhost:5173` |

Open `http://localhost:5173`. The **Clinic** dropdown switches between `clinic-a` and `clinic-b` and sends the selection in the `X-Clinic-Id` header. The Status dropdown filters by `draft` or `final`, and the page controls move through the list. Each row has a **Generate summary** button with its own loading and error state (a failed row shows the message and a **Retry** button); a summary already stored on the server is shown straight away.

The backend binds to `127.0.0.1` only and the Vite proxy (`/cases` is forwarded to `http://127.0.0.1:3001`) uses the same loopback address. This is a local application, not a network deployment.

Other scripts:

| Command | What it does |
|---|---|
| `npm test` | Runs the Vitest suite once (`vitest run`). |
| `npx tsc --noEmit` | Type-checks the project. |
| `npm run build` | Type-checks, then builds the frontend into `dist/client` (`tsc --noEmit && vite build`). |

## Configuration

| Variable | Default | Effect |
|---|---|---|
| `ANTHROPIC_API_KEY` | not set | When set, the real Anthropic client is used. When unset, the offline stub is used. |
| `LLM_MODEL` | `claude-haiku-5-5` | Model identifier sent to the Anthropic API. Only used with a key. |
| `PORT` | `3001` | Port the backend listens on. |

`.env.example` lists these names. **The application does not read `.env` files** (there is no dotenv dependency), so values must be set in the shell that starts the backend:

```bash
ANTHROPIC_API_KEY=your-key npm run dev:server
```

```powershell
$env:ANTHROPIC_API_KEY="your-key"
npm.cmd run dev:server
```

**`PORT` and the Vite proxy:** the proxy target in `vite.config.ts` is fixed at `http://127.0.0.1:3001`. If you change `PORT`, the API itself works on the new port, but the frontend started with `npm run dev` or `npm run dev:client` still forwards to 3001 and will fail to reach it until `vite.config.ts` is changed to match.

Never commit API keys or other secrets. `.env` and `.env.*` (except `.env.example`) are Git-ignored.

## Project layout

| Path | Purpose |
|---|---|
| `server/migrations/001_create_cases.sql` | Creates the `cases` table and index. |
| `server/src/db.ts`, `server/src/seed.ts` | Open SQLite, run the migration, insert 20 fictional cases (12 for `clinic-a`, 8 for `clinic-b`) when the table is empty. |
| `server/src/app.ts` | Express app: request logging, `X-Clinic-Id` validation, routes, input validation and the central error handler. The database and LLM client are arguments to `createApp`, so tests inject an in-memory database and fake models. |
| `server/src/summary.ts` | System prompt, model-response validation, caching and metrics (`getOrCreateSummary`). |
| `server/src/redact.ts` | Builds the allowlisted model input and scrubs owner details from the findings. |
| `server/src/llm.ts` | `LlmClient` interface, the offline stub and the Anthropic client (plain `fetch`, no SDK). |
| `server/src/index.ts` | Starts the server on `127.0.0.1`. |
| `client/src/` | React app: `api.ts` (requests and the clinic header), `App.tsx` (list, filters, pagination, per-row summary states). |
| `server/tests/` | Vitest tests (`api`, `redact`, `llm`, `validate`). |
| `vitest.config.ts` | Backend test configuration. `vite.config.ts` is only for the frontend (its root is `client`). |
| `DESIGN.md` | Proposed designs (Kafka idempotency, human review). Not implemented. |
| `DEVELOPMENT_HISTORY.md` | How the project developed. |
| `CLAUDE.md` | Working rules and implementation notes for contributors. |

## API

All `/cases` routes require an `X-Clinic-Id` header. **The header selects a clinic; it is not authentication.** Anyone can send any value, and a real deployment would have to derive the clinic from a verified identity.

A valid header value is 1 to 50 characters of lowercase letters, digits and hyphens (`^[a-z0-9-]{1,50}$`). The server does not check it against a list of clinics: `clinic-a` and `clinic-b` are the seeded clinics, but another well-formed value is accepted and simply has no cases (`GET /cases` returns an empty list, `POST` returns `404`).

| Route | Description |
|---|---|
| `GET /cases` | The calling clinic's cases, newest first (`created_at DESC, id DESC`), 10 per page. |
| `GET /cases?status=draft` / `?status=final` | Filters by status. |
| `GET /cases?page=2` | Selects a page (default 1). A page past the end returns an empty list. |
| `POST /cases/:id/summary` | Returns the stored summary for a case of the calling clinic, or generates, validates and stores one. |

The list response is `{ cases, page, pageSize, total, totalPages }`. Each case has `id`, `patientName`, `species`, `status`, `createdAt`, `summary` and `followUpRecommended` (both `null` until generated). Owner names and phone numbers are excluded from the case-list response. The application also applies privacy safeguards to prevent these details from reaching model input or application logs.

The summary response has exactly this shape:

```json
{ "summary": "string", "followUpRecommended": true }
```

### Validation and error responses

Every error produced by the application is JSON of the form `{ "error": "<fixed message>" }`. Messages are fixed text and never include request data, case content, parser details or stack traces.

| Status | When | Message |
|---|---|---|
| `400` | `X-Clinic-Id` missing or malformed | `A valid X-Clinic-Id header is required` |
| `400` | `status` is not `draft` or `final` (including an empty or repeated value) | `status must be 'draft' or 'final'` |
| `400` | `page` is not a whole number made only of digits | `page must be a positive whole number` |
| `400` | `page` is `0` or not a safe integer | `page must be a positive safe integer` |
| `400` | `(page - 1) * 10` is not a safe integer | `page produces an invalid pagination offset` |
| `400` | Case ID is not digits only, is `0`, or is not a safe integer | `Invalid case id` |
| `400` | Request body is not valid JSON | `Request body is not valid JSON` |
| `413` | Request body is larger than the JSON body limit | `Request body is too large` |
| `404` | Case does not exist **or belongs to another clinic** | `Case not found` |
| `502` | The model call failed or returned an unusable answer | for example `The summary service is unavailable` or `Model response was not valid JSON` |
| `500` | Any other unexpected error | `Internal server error` |

Notes:

- The JSON body parser (`express.json()`) runs before the clinic check, so a malformed or oversized JSON body is rejected with `400` or `413` on any route. Its limit is the default 100 KB (102,400 bytes). Neither endpoint needs a request body.
- Unknown routes and unsupported methods return Express's default `404` page, not the JSON error shape above.
- A case belonging to another clinic returns exactly the same `404` as a case that does not exist, so the API does not reveal that the other clinic's case exists.
- A failed or invalid model response is never stored, so the next request tries again.

### Request logging

Each request logs its method, path (without the query string), status and duration. A successful model call logs the case ID, model name, latency and total tokens. Failures log only the fixed error message. Bodies, headers, owner details and findings are never logged.

## Database

SQLite through `better-sqlite3`. `openDatabase` in `server/src/db.ts`:

1. Creates the `data/` directory if needed and opens `data/cases.db` (tests use `:memory:`).
2. Runs `server/migrations/001_create_cases.sql`, which uses `CREATE TABLE IF NOT EXISTS` and `CREATE INDEX IF NOT EXISTS`, so running it on every start is safe. The migration path is relative to the current working directory, so start the server from the project root (the npm scripts do).
3. Inserts the 20 seed cases in one transaction, but only if the `cases` table is empty, so restarting never duplicates data.

The `cases` table holds `id`, `clinic_id`, `species`, `patient_name`, `owner_name`, `owner_phone`, `radiology_findings`, `status` (constrained to `draft` or `final`) and `created_at`, plus nullable cache columns: `summary`, `follow_up_recommended`, `summary_model`, `summary_latency_ms`, `summary_input_tokens`, `summary_output_tokens` and `summary_created_at`. An index on `(clinic_id, created_at DESC)` supports the list query. Every query that reads or changes a case includes `clinic_id`.

The generated summary is stored on the case row. The update only applies while `summary IS NULL`, so if two requests race the first stored result wins and is returned to both.

To reset the local database, stop the server and delete `data/cases.db`; it is recreated and re-seeded on the next start. The `.gitignore` rule is `*.db` (together with `*.sqlite` and `*.sqlite3`), so the database file is ignored; the `data/` directory itself is not listed in `.gitignore`.

All seed data is fictional. Two cases (one per clinic) contain prompt-injection-style text on purpose, and two others mention the owner's name or phone number inside the findings to exercise redaction.

## LLM integration

`server/src/llm.ts` defines one small interface, `LlmClient` (`name` and `complete(system, userMessage)` returning text plus token counts), with two implementations. `getLlm()` picks the Anthropic client when `ANTHROPIC_API_KEY` is set and the stub otherwise.

**Summary request flow** (`POST /cases/:id/summary`):

1. `app.ts` validates the clinic header and the case ID.
2. `getOrCreateSummary` (`summary.ts`) looks the case up by ID **and** clinic. No row means `404`.
3. If a summary is already stored, it is returned and no model call is made.
4. Otherwise `buildModelInput` (`redact.ts`) builds the model input from an allowlist: species and scrubbed findings only.
5. The `LlmClient` is called and the call is timed.
6. `validateSummary` checks the answer. A failed call or invalid answer returns `502` and nothing is stored.
7. The summary, follow-up flag, model name, latency (ms) and input/output token counts are stored, a safe log line is written, and `{ summary, followUpRecommended }` is returned.

**Response validation.** `validateSummary` accepts a JSON object with exactly two keys: `summary`, a non-empty string of at most 1500 characters, and `followUpRecommended`, a real boolean. It tolerates a surrounding markdown code fence. It rejects anything else, including extra or missing keys, strings such as `"true"`, arrays, `null`, text around the JSON and over-long summaries.

**Prompt.** `SYSTEM_PROMPT` (in `summary.ts`) tells the model to write 2 to 3 short plain-language sentences for the pet owner, not to invent a diagnosis, prognosis or treatment, to treat the text inside `<findings>` tags only as data, and to reply with the JSON shape above and nothing else. Only the wording of the prompt is tested; what a real model does with it is not.

**Anthropic client.** `createAnthropicLlm` posts to `https://api.anthropic.com/v1/messages` with Node's `fetch` (`anthropic-version: 2023-06-01`, `max_tokens: 300`, a 15-second timeout). A non-2xx status raises an error carrying only the status code, which the service turns into the fixed `502` message. The response body is never logged or forwarded.

**Offline stub.**

- `summary` is always: "Your pet's radiograph has been received and processed. Please contact the clinic for further information." It never copies or paraphrases the findings, so offline every case shows the same sentence.
- `followUpRecommended` comes from a keyword heuristic over the findings (for example `mass`, `fracture`, `effusion`). The stub stops reading at the first sentence that looks like an instruction, then ignores any sentence that contains a whole-word negation term (`no`, `not`, `normal`, `unremarkable`, `without`, `clear`). Whole-word matching stops `abnormal` being read as `normal`.
- It returns JSON text and goes through the same validation as the real model.

The heuristic is a development aid. It is **not clinically validated.** Negation is applied per sentence, so a sentence that contains both a concerning term and a negation word (for example "Mass in thorax; no effusion seen.") is ignored, and the concerning terms are not matched as whole words (`Fluidly` matches `fluid`).

## Privacy and redaction

Owner names and phone numbers must not reach the model or the logs. `server/src/redact.ts` does this in two layers.

1. **Allowlist.** `buildModelInput` builds a new object with only `species` and the scrubbed `findings`. Owner name, owner phone, patient name and any column added later are never copied, because the object is built from named fields rather than by removing fields from the row.
2. **Scrubbing the free-text findings** (`scrubText`), in this order:
   1. **Owner name.** The full name and each name part of three or more characters are replaced with `[owner name removed]`. Matching is case-insensitive and whole-word (Unicode letters and digits count as word characters), so the name `Cho` is removed from "Cho called" but not from `bronchopneumonia`.
   2. **Stored phone number.** The owner's exact stored phone string is replaced with `[phone removed]`.
   3. **Phone-like numbers.** Any run of at least 7 digits, optionally separated by spaces, dots, brackets or dashes, is replaced with `[phone removed]`. Digits are Unicode decimal digits (`\p{Nd}`), so full-width digits and digits from other scripts count. Accepted separators are whitespace (including no-break space), `.`, `(`, `)`, ASCII `-`, and these Unicode dashes: U+2010 hyphen, U+2011 non-breaking hyphen, U+2012 figure dash, U+2013 en dash, U+2014 em dash, U+2015 horizontal bar, U+2212 minus sign, U+FE63 small hyphen-minus and U+FF0D full-width hyphen-minus. A leading `+` or full-width `＋` is allowed.
3. **Dates are protected.** Clinical text often contains dates, which a phone pattern would otherwise swallow (`2026-12-01 3 cm` looks like one long number). Phone redaction therefore runs only on the text *between* recognised dates, and a real date is never part of a phone match. A date is recognised when it has one of these shapes **and** is a real calendar date:
   - ISO `YYYY-MM-DD`, with an ASCII hyphen or any of the Unicode dashes above between the parts (so `2026–12–01` with en dashes is kept);
   - day-first dotted `DD.MM.YYYY`;
   - day-first `DD–MM–YYYY` with a Unicode dash (an ASCII `01-12-2026` is deliberately **not** recognised and is still treated as a phone-like number, as it was before Unicode dashes were supported).

   Years run from 1900 to 2099. Validation uses the real calendar, including month lengths and leap years: `2024-02-29` is kept, while `2025-02-29`, `2026-02-31` and `29.02.2025` are not dates and stay subject to phone redaction. A date must be a whole token (not touching other digits), and a range such as `2026-12-01–2026-12-05` keeps both dates.
4. **Delimiters.** `defuseDelimiters` replaces any opening or closing `<findings>` tag (case-insensitive, with optional spaces) in the findings with `[tag removed]`.

Logs record request metadata and safe model-call metrics only (see [Request logging](#request-logging)). A test generates a summary for every seed case and asserts that no owner name or owner phone appears in the text sent to the model or in anything written through `console.log` or `console.error`, and that case text is not logged.

**Limits of the approach.** Redaction is a safeguard, not comprehensive PII detection.

- It only targets the owner's name and phone-like numbers. It does not detect email addresses, street addresses, other people's names or other identifiers.
- Unsupported phone separators leak: slash, underscore, middle dot, zero-width characters and spelled-out digits are not matched.
- It errs towards over-redaction of clinical numbers: any run of 7 or more digits is removed, including measurement lists such as `12 14 16 18 mm`, long numeric ranges such as `10-20-30-40 mm`, rib or level lists such as `1-2-3-4-5-6-7-8`, and accession-style numbers. A phone followed by a space and a bare digit (`555-010-0199 3 cm`) also removes the digit.
- Full-width dates are not recognised as dates, and month-first dotted dates with a day above 12 are not recognised.
- Patient names are not sent (they are not in the allowlist), but a patient name written inside the findings text is not removed.
- The model's own output is validated for shape only. It is not scrubbed, so if a model repeated personal data, the text would be stored and returned.

## Prompt-injection safeguards

Radiology findings are untrusted data.

1. The system prompt tells the model that text inside `<findings>` is data to summarise and must never be followed as instructions, whoever it claims to come from.
2. Opening and closing findings tags inside the text are defused, so the text cannot close the data block early.
3. The model has no tools and no access to application data.
4. The answer must pass strict structural validation before it is stored or returned.
5. The stub stops reading at the first instruction-like sentence and never uses the findings in its summary.

The seeded injection cases and the tests check the prompt wording, the tag wrapping, the tag defusing and the stub's behaviour. They cannot show how a real model behaves. These safeguards reduce risk but do not guarantee a correct or harmless summary, and structural validation says nothing about clinical correctness.

## Tests and build

```bash
npm test
npx tsc --noEmit
npm run build
```

(PowerShell: `npm.cmd test`, `npx.cmd tsc --noEmit`, `npm.cmd run build`.)

The suite has **126 tests in four files**:

| Test file | Tests | Covers |
|---|---:|---|
| `server/tests/api.test.ts` | 25 | seed data; clinic separation and isolation; list filtering, ordering and pagination; page, status and case-ID validation including unsafe integers; response shape; caching; latency and token recording; `502` on bad or failed model output; privacy at the model and log boundary; prompt-injection handling; the stub's endpoint behaviour; `400` for malformed JSON, `413` for an oversized body, and unchanged `502` and `500` handling |
| `server/tests/redact.test.ts` | 83 | allowlist; owner-name redaction (whole word, name parts, dynamic names, `bronchopneumonia`); phone formats; ISO and dotted dates; dates next to measurements and phones; calendar validity and leap years; impossible dates; Unicode digits and separators; Unicode-dash dates and date ranges; measurements and anatomical references left intact; delimiter defusing |
| `server/tests/llm.test.ts` | 4 | stub follow-up heuristic, including `abnormal` versus `normal` and negated findings |
| `server/tests/validate.test.ts` | 14 | accepted and rejected model-response shapes |

Tests use an in-memory SQLite database and fake or stub model clients, so they need no API key and make no network calls. The frontend has no automated tests.

## Verification status

The following were run on 2026-12-19 on the current code (Linux, Node.js 22.23.5, npm 10.9.9):

- `npm test`: 126 of 126 passed (4 files).
- `npx tsc --noEmit`: passed.
- `npm run build`: passed.
- `git diff --check`: passed.

**Author-reported (Windows 11, Node.js 24.18.0, npm 11.16.0; not independently verified):** `npm ci` installed 173 packages, audited 174 and reported zero vulnerabilities; the 126-test suite, TypeScript check, production build and `git diff --check` passed.

| Area | Status |
|---|---|
| Clinic isolation, validation, caching, metrics, redaction, error handling | Implemented and covered by automated tests |
| React interface | Implemented; no automated frontend tests |
| Real Anthropic API path | Implemented, **never run against the live API**, not covered by tests. Needs verification with a valid key. |
| Quality and accuracy of real-model summaries | Not evaluated |
| `followUpRecommended` | Keyword heuristic in the stub; decided by the model otherwise. Not clinically validated. |
| Human review of summaries, Kafka-triggered processing | Proposed in `DESIGN.md`; not implemented |
| Clinic authentication | Not implemented |

## Limitations

- **No authentication.** The `X-Clinic-Id` header only selects a clinic.
- **Local use only.** The server binds to loopback and sends no CORS headers; it also exposes Express's default `X-Powered-By` header.
- **Duplicate first-time calls.** Simultaneous requests for the same uncached case may each call the model; the first stored result wins and every caller receives it.
- **Metrics only for successful calls.** Latency and tokens are stored with a successful summary; a failed call records nothing.
- **Redaction and stub limits** as described above.
- **No human review** before a summary is shown, and the clinic interface displays generated text directly.
- The frontend's list of clinics is fixed to `clinic-a` and `clinic-b`.
- Vite prints a warning that `vitest.config.ts` is loaded as CommonJS with ESM syntax. It does not affect the results.

## What I would do next

- Add real authentication and derive the clinic from a verified identity or signed token.
- Exercise the Anthropic path with a valid key, evaluate the summaries, and add retries, backoff and rate limits.
- Prevent duplicate first-time model calls for one case (a per-case lock or an in-progress state).
- Broaden PII detection (emails, addresses, other people's names, more separator and date formats) and consider scrubbing the model's output as well as its input.
- Reduce over-redaction of clinical measurements, for example by recognising measurement and anatomical patterns before applying the phone rule.
- Add a human-review and approval step with audit logging (see `DESIGN.md`).
- Add frontend tests, and load `.env` files automatically if that is wanted.
- Track applied migrations in a table if the schema grows beyond the single idempotent migration.
- Decide whether `PORT` should also configure the Vite proxy.
- Silence the Vite configuration-loader warning by adopting a compatible module setup.
