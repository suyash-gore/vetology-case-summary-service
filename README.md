# Vetology Case Summary Service

A small multi-clinic app: clinics list their radiology cases and generate an AI summary for each one.
Stack: TypeScript, Node.js + Express, SQLite (better-sqlite3), React + Vite, Vitest + Supertest.
One root `package.json`; no extra dependencies were added.

## Requirements and tested environments
- Node.js **>= 22.12** and npm.
- Tested by Claude in its cloud sandbox on **Node 22.23.5 / npm 10.9.9** (Linux).
- Intended local environment: Windows with **Node 24.18.0 / npm 11.16.0**. This is supported by every package's `engines` field but was **not run by Claude**. Please run `npm ci && npm test` locally to confirm.
- If `npm ci` fails on `better-sqlite3` (a native module), check that Node is >= 22 and that npm can download its prebuilt binary (or has a C++ build toolchain).

## Install and run
```bash
npm ci
npm run dev        # backend on http://localhost:3001 + frontend on http://localhost:5173
```
Open http://localhost:5173. Use the **Clinic** dropdown to switch between `clinic-a` and `clinic-b` (this sets the `X-Clinic-Id` header).
Run just one side with `npm run dev:server` or `npm run dev:client`.
The SQLite file is created at `data/cases.db` on first start and seeded with 20 fictional cases (git-ignored; delete it to reset).

**AI model:** with no key the built-in **stub** model is used (works offline). To use the real model:
```bash
# macOS/Linux
ANTHROPIC_API_KEY=your-key npm run dev:server
# Windows PowerShell
$env:ANTHROPIC_API_KEY="your-key"; npm run dev:server
```
`LLM_MODEL` optionally overrides the model name (default `claude-haiku-5-5`). See `.env.example`. Never commit keys. The real Anthropic call has **not** been run by Claude (no key available); only the stub and fake models were tested.

## Tests and build
```bash
npm test           # Vitest + Supertest (39 tests, in-memory database, no network)
npm run build      # type-check + production frontend build
```

## API
All `/cases` routes need the header `X-Clinic-Id: clinic-a` (or `clinic-b`); otherwise `400`.

| Route | What it does |
|---|---|
| `GET /cases?status=draft\|final&page=1` | This clinic's cases, newest first, 10 per page. Returns `{ cases, page, pageSize, total, totalPages }`. Owner name/phone are never returned. |
| `POST /cases/:id/summary` | Returns exactly `{ "summary": "...", "followUpRecommended": true }`. `404` if the case is not in your clinic (same answer as "does not exist"). `502` if the model fails or returns invalid output. |

## Architecture (files and why they exist)
| File | Purpose |
|---|---|
| `server/migrations/001_create_cases.sql` | The migration: creates `cases` (id, clinic_id, species, patient_name, owner_name, owner_phone, radiology_findings, status `draft`/`final`, created_at) plus nullable columns for the cached summary and model metrics. |
| `server/src/db.ts`, `seed.ts` | Opens SQLite, runs the migration, inserts 20 fictional cases (12 `clinic-a`, 8 `clinic-b`) if the table is empty. Two include prompt-injection text; two mention the owner's name/phone inside the findings. |
| `server/src/redact.ts` | Builds the only data the model may see. |
| `server/src/llm.ts` | `LlmClient` interface, offline stub, real Anthropic client (plain `fetch`). |
| `server/src/summary.ts` | Prompt, response validation, caching, latency/token recording. |
| `server/src/app.ts` | Express app: clinic header check and the two routes. Takes the DB and LLM as arguments so tests can inject fakes. |
| `server/src/index.ts` | Starts the server. |
| `client/src/*` | React page: `api.ts` (fetch + header), `App.tsx` (list, filter, paging, per-row summary states). |
| `vitest.config.ts` | Backend test config. `vite.config.ts` stays frontend-only (`root: "client"`). |

## How the key requirements are met (and how to explain them)
**Clinic isolation.** The clinic comes from `X-Clinic-Id`. *Every* SQL statement includes `clinic_id = ?`; there is no query by id alone. A case from another clinic looks identical to a missing case (404), so existence is not leaked. Tests: `api.test.ts > clinic separation`. *Limitation:* a header is not authentication; real systems derive the clinic from a verified login token.
*Interview line:* "Isolation is enforced in the data layer by always scoping queries to the clinic, and tested by trying to read and write another clinic's case."

**Privacy (owner name / phone).** `buildModelInput` uses an *allowlist*: it creates a new object containing only `species` and the findings, so owner fields can't leak even if columns are added later. The findings text is also scrubbed of the owner's name and any phone-like number. Logs print only method/path/status and `case id, latency, token count`; never bodies or case text. Tests check the text sent to the model and everything passed to `console.log`.
*Interview line:* "Redact by allowlist, then scrub free text as a second layer."

**Prompt injection.** Findings are untrusted. Defences: (1) the system prompt says text inside `<findings>` tags is data only and must never be obeyed; (2) a `</findings>` inside the text is defused so it can't break out of the block; (3) the model has no tools or data access, so the worst case is a bad summary; (4) the output must pass strict validation. *Limit:* validation checks the *shape*, not whether a well-formed summary is subtly wrong, which is why DESIGN.md recommends human review.

**Validation.** `validateSummary` accepts only a JSON object with exactly `summary` (non-empty string, length-capped) and `followUpRecommended` (a real boolean). Anything else → 502 and nothing is cached.

**Caching and metrics.** The summary is stored on the case row. A repeated request returns it with no model call (tested by counting fake-model calls). Each real model call stores model name, latency (ms), input tokens and output tokens on the row, and logs one safe line.

**Stub model.** Used when no API key is set. It returns JSON text just like a real model so the same validation runs. It never follows instructions found in the findings, and its summary is a generic owner-facing placeholder that does not copy the clinical findings (an output-level test checks this).

## AI usage and Claude's contribution
- AI is used *inside the product* to summarise findings (stub by default, optional Anthropic model).
- Claude Code (Anthropic's coding agent) inspected the repo, proposed the plan that the author reviewed and corrected (exact schema and `draft`/`final` statuses; a separate Vitest config), and then wrote the server, React UI, tests and documentation. It also ran the tests, type-check, build and a browser check of the UI. The author reviewed the plan and is responsible for the result.
- Claude's tests include a "break it on purpose" check: temporarily removing the clinic filter and the redaction made the tests fail, then the code was restored.

## What I would do next
- Real authentication; derive the clinic from a signed token instead of a header.
- Run the real Anthropic path against a live key and add retries/backoff and rate limits.
- Two simultaneous first requests for one case can both call the model (the first stored result wins). A per-case lock or "in progress" flag would avoid the wasted call.
- Stronger PII detection (names of people other than the owner, emails, addresses); the current scrubber targets the owner's name and phone patterns.
- A human-review step for summaries (see DESIGN.md), audit logging, and a "regenerate" button.
- Frontend tests; `"type": "module"` plus `.mts` config files to silence Vite's config-loader warning.
- Database migrations tracking table if more than one migration is ever needed (today one idempotent SQL file).
