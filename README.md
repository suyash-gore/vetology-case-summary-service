# Vetology Case Summary Service

A small multi-clinic application: clinics can list their radiology cases and generate a plain-language AI summary intended for each pet's owner.

With an Anthropic API key, the application can call an Anthropic model to generate a summary. Without a key, the offline stub returns a fixed neutral placeholder instead. The quality and clinical accuracy of real-model output have not been evaluated.

**Technology stack:** TypeScript, Node.js, Express, SQLite (`better-sqlite3`), React, Vite, Vitest and Supertest.

The project uses one root `package.json`; a separate frontend or backend installation is not required.

## Requirements and tested environments

- Node.js **22.12 or later** and npm.
- **Author-reported local environment:** Windows 11, Node.js 24.18.0 and npm 11.16.0.
- `npm.cmd ci` completed successfully, installing 173 packages; npm audited 174 packages and reported zero vulnerabilities.
- The current automated suite passed **92/92 tests** locally.
- Final local verification also passed: TypeScript check, production build and `git diff --check`.
- **Earlier Claude cloud verification (17 December 2026):** Node.js 22.23.5 and npm 10.9.9 on Linux. The earlier 40-test suite, TypeScript check and production build passed before the third-review changes.

### Windows installation note

`better-sqlite3` is a native Node.js module. If npm cannot use a compatible prebuilt binary and needs to compile it, the machine needs Python and Visual Studio Build Tools with the **Desktop development with C++** workload, an MSVC C++ toolset and a Windows SDK.

If `node-gyp` cannot detect an installed Visual Studio Build Tools installation, check that the C++ toolset and Windows SDK are installed and that the build tools are discoverable by the terminal.

## Install and run

Install dependencies:

```bash
npm ci
```

On Windows PowerShell, use `npm.cmd` if the `npm` command is blocked by PowerShell's script execution policy:

```powershell
npm.cmd ci
```

Start the backend and frontend together:

```bash
npm run dev
```

On Windows PowerShell:

```powershell
npm.cmd run dev
```

The services run at:

- Backend API: `http://127.0.0.1:3001`
- Frontend: `http://localhost:5173`

Open `http://localhost:5173` in a browser. Use the **Clinic** dropdown to switch between `clinic-a` and `clinic-b`. The selected clinic is sent in the `X-Clinic-Id` request header.

You can also run each part separately:

```bash
npm run dev:server
npm run dev:client
```

On Windows PowerShell, use `npm.cmd run dev:server` or `npm.cmd run dev:client`.

The backend binds to `127.0.0.1` for local development rather than listening on every network interface. The Vite development proxy uses the same loopback address. This exercise server is not configured for network deployment.

The SQLite database is created at `data/cases.db` on first start and seeded with 20 fictional cases across two clinics. The database directory is Git-ignored. Delete `data/cases.db` while the application is stopped to reset the local database and seed data.

## AI model configuration

When no API key is configured, the application uses its built-in **stub model**, which works offline.

To use the real Anthropic model, set an API key before starting the backend.

macOS/Linux:

```bash
ANTHROPIC_API_KEY=your-key npm run dev:server
```

Windows PowerShell:

```powershell
$env:ANTHROPIC_API_KEY="your-key"
npm.cmd run dev:server
```

`LLM_MODEL` can optionally override the model identifier configured by the application. See `.env.example` for the available environment variable names.

**Never commit API keys or other secrets.** The real Anthropic API path (`createAnthropicLlm` in `server/src/llm.ts`) has **not been run against the live API** because no API key was available. Automated tests use the stub or fake model clients; they do not exercise the real Anthropic service. Independent verification with a valid API key is still required.

## Tests and build

Run the tests:

```bash
npm test
```

On Windows PowerShell:

```powershell
npm.cmd test
```

Run the TypeScript check:

```bash
npx tsc --noEmit
```

On Windows PowerShell:

```powershell
npx.cmd tsc --noEmit
```

Run the production build:

```bash
npm run build
```

On Windows PowerShell:

```powershell
npm.cmd run build
```

### Current test coverage

The current source contains **92 automated tests across four files**:

| Test file | Tests |
|---|---:|
| `server/tests/api.test.ts` | 22 |
| `server/tests/redact.test.ts` | 52 |
| `server/tests/llm.test.ts` | 4 |
| `server/tests/validate.test.ts` | 14 |
| **Total** | **92** |

The tests use Vitest, Supertest, an in-memory SQLite database, and stub or fake model clients. They do not require an Anthropic API key or call the live Anthropic API.

The test suite covers clinic separation, API validation, pagination, response validation, caching, redaction, prompt-injection safeguards, stub behaviour and regression cases.

Two tests concerning owner-facing summaries check different things:

- **Prompt wording test:** uses a fake model and checks that the system prompt instructs the model to write directly for the pet owner in everyday language, not for a clinician. It checks the instruction text, not what a real model produces.
- **Endpoint-level stub test:** calls `POST /cases/:id/summary` with the stub. It checks the exact response keys, the fixed placeholder, the follow-up flag produced by the stub heuristic, and that clinician findings do not appear in the owner-facing placeholder.

**Final local verification:** The latest test run passed **92/92 tests**. The TypeScript check (`npx.cmd tsc --noEmit`), production build (`npm.cmd run build`) and Git whitespace check (`git diff --check`) also completed successfully after the final API regression tests were added.

## API

All `/cases` routes require the `X-Clinic-Id` header with a valid clinic identifier (`clinic-a` or `clinic-b`). Requests without a valid clinic header receive `400`.

| Route | Description |
|---|---|
| `GET /cases?page=1` | Lists the calling clinic's cases, newest first, 10 per page. |
| `GET /cases?status=draft&page=1` | Lists only draft cases for the calling clinic. |
| `GET /cases?status=final&page=1` | Lists only final cases for the calling clinic. |
| `POST /cases/:id/summary` | Generates or returns the cached summary for a case belonging to the calling clinic. |

The list response includes `cases`, `page`, `pageSize`, `total` and `totalPages`. Owner names and phone numbers are not returned by the list endpoint.

The summary endpoint returns exactly:

```json
{
  "summary": "string",
  "followUpRecommended": true
}
```

A case outside the calling clinic returns `404`, using the same response as a case that does not exist. A non-numeric or unsafe case ID, an unsupported `status`, or an invalid or unsafe `page` value returns `400`. A model failure or invalid model response returns `502`.

Pagination validates both the page number and the calculated offset as safe integers before querying SQLite.

## Architecture: files and responsibilities

| File | Purpose |
|---|---|
| `server/migrations/001_create_cases.sql` | Creates the `cases` table with the required case fields and nullable cached-summary and model-metric fields. |
| `server/src/db.ts` and `server/src/seed.ts` | Open SQLite, run the migration and insert 20 fictional cases (12 for `clinic-a`, 8 for `clinic-b`) when the table is empty. |
| `server/src/redact.ts` | Builds allowlisted model input, removes owner-name matches at whole-word boundaries, preserves valid ISO `YYYY-MM-DD` and dotted `DD.MM.YYYY` calendar dates, and removes the owner's phone number and other phone-like sequences from findings. |
| `server/src/llm.ts` | Defines the `LlmClient` interface, the offline stub and the real Anthropic client using Node's built-in `fetch`. |
| `server/src/summary.ts` | Handles the prompt, model-response validation, summary caching, latency measurement and token-count recording. |
| `server/src/app.ts` | Defines the Express application, clinic-header validation and API routes. The database and LLM are passed in so tests can inject fakes. |
| `server/src/index.ts` | Starts the backend server, explicitly binding it to `127.0.0.1`. |
| `client/src/` | Contains the React application: `api.ts` handles requests and the clinic header; `App.tsx` renders the case list, filters, pagination and per-row summary states. |
| `vitest.config.ts` | Configures backend tests. `vite.config.ts` remains focused on the frontend, whose root is `client`. |

### Summary request flow

`POST /cases/:id/summary` works as follows:

1. `app.ts` checks the `X-Clinic-Id` header and validates the case ID. Invalid input receives `400`.
2. `getOrCreateSummary` (`summary.ts`) looks the case up by ID **and** clinic. A missing case and another clinic's case both return `404`.
3. If a summary is already stored, it is returned and no model call is made.
4. Otherwise, `buildModelInput` (`redact.ts`) creates the model input from an allowlist: species and scrubbed findings only. Opening or closing findings tags are defused.
5. The `LlmClient` is called with the system prompt and findings block, and the call is timed.
6. `validateSummary` checks the response. An unusable response or failed model call returns `502` and nothing is stored.
7. The summary, follow-up flag, model name, latency and token counts are stored. A safe metrics log line is written, and `{ summary, followUpRecommended }` is returned.

## How the key requirements are met

### Clinic isolation

The clinic is supplied through `X-Clinic-Id`. Database operations that access a case are scoped to the clinic identifier as well as the case identifier. A case belonging to another clinic returns the same `404` response as a missing case, so the API does not reveal that the other clinic's case exists.

Automated tests cover attempts to access another clinic's cases.

**Limitation:** `X-Clinic-Id` is a clinic-selection mechanism for this exercise, not authentication. A production system should derive the clinic from a verified user identity or signed authentication token rather than trusting a caller-supplied header.

### Privacy: owner name and phone

`buildModelInput` uses an **allowlist**. It creates a new object containing only the species and radiology findings, rather than passing the complete database record to the model.

The findings are scrubbed for the owner's full name and eligible name components at whole-word boundaries, as well as phone-like numbers. Valid calendar dates in ISO `YYYY-MM-DD` and day-first dotted `DD.MM.YYYY` formats (years 1900–2099) are preserved; impossible dates remain subject to phone redaction.

Application logs record request metadata and safe model-call metrics, not request bodies, owner details or radiology findings. Tests inspect the text sent to the model and the values passed to `console.log`.

**Limitation:** this is a targeted safeguard, not comprehensive personally identifiable information detection. It does not guarantee detection of emails, addresses, all date formats, or names of people other than the owner.

**Interview explanation:** "I use an allowlist to control which fields can reach the model, then scrub the free-text findings as a second layer of protection."

### Prompt injection

Radiology findings are treated as untrusted data. The implementation uses several safeguards:

1. The system prompt tells the model that text inside the findings block is data and must not be followed as instructions.
2. Opening or closing findings tags inside the supplied text are defused so the text cannot simply close the intended block.
3. The model is not given tools or access to application data.
4. The model response must pass strict structural validation before it is returned or cached.

Automated tests check that seeded injection findings reach the model wrapped in findings tags, that a closing tag cannot end the block early, that the system prompt contains the instruction not to follow embedded instructions, and that the stub does not obey injected text. They do not demonstrate how a real model behaves.

**Limitation:** these safeguards reduce risk but cannot guarantee that a model will never produce a misleading summary. Structural validation checks response shape, not whether every statement is clinically correct. Human review is important before a summary is shared with a pet owner.

### Model-response validation

`validateSummary` accepts only a JSON object containing exactly two fields:

- `summary`: a non-empty string within the configured length limit.
- `followUpRecommended`: a boolean.

Unexpected fields, missing fields or incorrect value types are rejected. An invalid response produces `502` and is not cached.

### Caching and metrics

The generated summary is stored with the case. A repeated request returns the stored result without making another model call. Tests verify this by counting calls to a fake model.

For each model call, the application records the model name, latency in milliseconds and input/output token counts when provided by the model interface. It also writes a safe metrics log line.

**Concurrency limitation:** simultaneous requests for the same case when no summary is cached may both call the model. The first stored result wins. A per-case lock or in-progress state would be a future improvement.

### Owner-facing summaries

Radiology findings are written for clinicians. The `summary` field is meant for the pet owner, so findings must not be copied into it word for word. They use clinical terminology and may contain observations that the veterinary team should explain.

- **Real model:** `SYSTEM_PROMPT` in `server/src/summary.ts` tells the model to write 2–3 short plain-language sentences for the pet owner and not to invent a diagnosis, prognosis or treatment plan. Only the prompt wording is tested; real-model output quality and accuracy have not been evaluated.
- **Stub:** returns a fixed neutral placeholder.
- **No human review:** the clinic interface displays generated text directly. A review step is proposed in `DESIGN.md` but is not implemented.

### Stub model

The stub is used when no Anthropic API key is configured. It implements the same `LlmClient` interface, returns JSON text and goes through the same response-validation path as the real model. It is intended for local development and automated tests.

- `summary` is always the fixed placeholder: "Your pet's radiograph has been received and processed. Please contact the clinic for further information." It does not use or copy the findings, so in offline mode every case shows the same sentence and no case-specific information.
- `followUpRecommended` comes from a simple keyword heuristic over the findings (for example, `mass`, `fracture` and `effusion`). The stub first finds the first sentence that looks like an instruction and discards that sentence and everything after it. It then ignores sentences containing whole-word negation terms such as "no" or "normal". Whole-word matching prevents "abnormal" from being mistaken for "normal".

This is a development heuristic. It is **not clinically validated** and is not a substitute for veterinary judgement or a validated model.

## AI usage and Claude's contribution

- The application can use an Anthropic model when an API key is configured. Without a key, it uses the offline stub and returns a fixed placeholder. The real Anthropic integration has not been run against the live API.
- Claude Code (Anthropic's coding agent) inspected the repository, proposed an implementation plan, and wrote the server, React interface, tests and documentation. The author reviewed and corrected the plan, including the required schema, `draft`/`final` statuses and separate Vitest configuration.
- Claude Code ran automated tests, type-checking, build and browser checks in its cloud environment during earlier development. The author subsequently ran the installation and final 50-test suite locally on Windows. The final TypeScript check and production build also passed locally after the last API regression tests were added.
- The author reviewed the implementation and is responsible for the submitted result.

## Verification status and limitations

| Area | Status |
|---|---|
| Clinic isolation, redaction, response validation, caching, latency and token recording, pagination and status filtering | Implemented. Current automated suite: 50/50 tests passed locally. |
| React interface (loading, error and summary states) | Implemented. Not covered by automated frontend tests; main workflows were checked manually. |
| TypeScript check and production build | Passed locally after the final API regression tests were added. |
| Git whitespace check | `git diff --check` completed without whitespace errors. |
| Real Anthropic API path | Implemented but never run against the live API and not covered by tests. Requires independent verification with a valid API key. |
| `followUpRecommended` | Keyword heuristic in the stub; decided by the model when a real model is used. Not clinically validated. |
| Quality and clinical accuracy of real-model summaries | Not evaluated. Prompt wording is tested; model output is not. |
| Human review of summaries and Kafka-triggered processing | Proposed in `DESIGN.md`; not implemented. |
| Clinic authentication | Not implemented. The caller-supplied clinic header is not authentication. |

## What I would do next

- Add real authentication and derive the clinic from a verified identity or signed token instead of trusting a caller-supplied header.
- Exercise the real Anthropic API path with a valid key and add appropriate retries, backoff and rate limits.
- Prevent duplicate simultaneous first-time model calls for the same case with a per-case lock or an in-progress state.
- Improve personally identifiable information detection to cover emails, addresses, all relevant date formats and names of people other than the owner.
- Add a human-review and approval workflow for summaries before they are shared with pet owners, along with audit logging and a regenerate option.
- Add frontend tests.
- Consider tracking applied database migrations in a migration table if the project grows beyond its current single idempotent migration.
- Resolve the Vite configuration-loader warning by adopting a compatible module configuration when convenient.