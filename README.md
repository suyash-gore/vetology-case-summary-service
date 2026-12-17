# Vetology Case Summary Service

A small multi-clinic application: clinics can list their radiology cases
and generate a plain-language AI summary intended for each pet's owner.
With an Anthropic API key a model is instructed to write the summary (its
output quality has not been evaluated); without one, the offline stub
returns a fixed placeholder instead (see [Stub model](#stub-model)).

**Technology stack:** TypeScript, Node.js, Express, SQLite
(`better-sqlite3`), React, Vite, Vitest and Supertest.

The project uses one root `package.json` and does not require a separate
frontend or backend installation.

## Requirements and tested environments

-   Node.js **22.12 or later** and npm.
-   **Author-reported local verification:** Windows 11, Node.js 24.18.0 and
    npm 11.16.0. That run covered the initial 38-test version (`npm.cmd ci`,
    `npm.cmd test` and `npm.cmd run build`). Subsequent review rounds added
    regression tests; this README does not record a Windows run of the
    current 43-test suite.
-   **Earlier Claude cloud verification (17 December 2026):** Node.js
    22.23.5 and npm 10.9.9 on Linux. The then-current 40-test suite,
    TypeScript check and production build passed before the third review
    fixes described in `DEVELOPMENT_HISTORY.md`.
-   **Third-review checkout:** the current source contains 43 automated
    tests. A fresh dependency installation was attempted during this
    review but did not complete in the available environment; therefore
    the updated test suite, TypeScript check and production build remain
    pending and must not be described as passing.

### Windows installation note

`better-sqlite3` is a native Node.js module. If npm cannot use a
compatible prebuilt binary and needs to compile it, the machine needs
Python and Visual Studio Build Tools with the **Desktop development with
C++** workload, an MSVC C++ toolset and a Windows SDK.

If `node-gyp` cannot detect an installed Visual Studio Build Tools
installation, check that the C++ toolset and Windows SDK are installed
and that the build tools are discoverable by the terminal. The exact
setup can vary between machines.

## Install and run

Install dependencies:

``` bash
npm ci
```

On Windows PowerShell, use `npm.cmd` if the `npm` command is blocked by
PowerShell's script execution policy:

``` powershell
npm.cmd ci
```

Start the backend and frontend together:

``` bash
npm run dev
```

On Windows PowerShell:

``` powershell
npm.cmd run dev
```

The services run at:

-   Backend API: `http://127.0.0.1:3001`
-   Frontend: `http://localhost:5173`

Open `http://localhost:5173` in a browser. Use the **Clinic** dropdown
to switch between `clinic-a` and `clinic-b`. The selected clinic is sent
in the `X-Clinic-Id` request header.

You can also run each part separately:

``` bash
npm run dev:server
npm run dev:client
```

On Windows PowerShell, use `npm.cmd run dev:server` or
`npm.cmd run dev:client`.

The backend binds to `127.0.0.1` for local development rather than
listening on every network interface. The Vite development proxy uses the
same loopback address.

The SQLite database is created at `data/cases.db` on first start and
seeded with 20 fictional cases across two clinics. The database
directory is Git-ignored. Delete `data/cases.db` while the application
is stopped to reset the local database and seed data.

## AI model configuration

When no API key is configured, the application uses its built-in **stub
model**, which works offline.

To use the real Anthropic model, set an API key before starting the
backend:

macOS/Linux:

``` bash
ANTHROPIC_API_KEY=your-key npm run dev:server
```

Windows PowerShell:

``` powershell
$env:ANTHROPIC_API_KEY="your-key"
npm.cmd run dev:server
```

`LLM_MODEL` can optionally override the model identifier configured by
the application. See `.env.example` for the available environment
variable names.

**Never commit API keys or other secrets.** The real Anthropic API path
(`createAnthropicLlm` in `server/src/llm.ts`) has **never been run
against the live API** because no API key was available, and the
automated tests do not cover it. It requires independent verification
with a valid API key. Only the stub model and fake model clients were
exercised.

## Tests and build

Run the clean-checkout verification:

``` bash
npm ci && npm test
```

On Windows PowerShell:

``` powershell
npm.cmd ci
npm.cmd test
```

Run the production build:

``` bash
npm run build
```

On Windows PowerShell:

``` powershell
npm.cmd run build
```

The current source contains **43 tests** across three files: 22 in
`server/tests/api.test.ts`, 7 in `server/tests/redact.test.ts` and 14 in
`server/tests/validate.test.ts`. They use Vitest, Supertest and an
in-memory SQLite database with the stub or a fake model client, so they
need no Anthropic API key and do not exercise the real Anthropic API.

The previous 40-test version passed in the Claude cloud environment on
17 December 2026. The three-review fixes added three regression checks.
The updated 43-test suite has not yet been run successfully in the current
checkout because dependency installation did not complete. Run the
commands above after a successful `npm ci` before treating the new suite
as verified.

Two tests concern owner-facing summaries, and they check different things:

-   **Prompt wording test** (`api.test.ts`): uses a fake model and checks
    that the system prompt sent to the model tells it to write directly for
    the pet owner, in everyday words, not for a clinician. It checks the
    instruction text only, not what a real model would produce.
-   **Endpoint-level stub test** (`api.test.ts`): calls
    `POST /cases/:id/summary` with the stub, for one seeded case that sets
    the follow-up flag and one that does not. It checks that the response
    has exactly the keys `summary` and `followUpRecommended`, that
    `summary` equals the fixed placeholder, that the flag matches the
    stub's keyword heuristic, and that no sentence of the case's clinician
    findings appears in the summary. It fails if the stub starts returning
    the findings.

The build command performs TypeScript type-checking and builds the
production frontend.

## API

All `/cases` routes require the `X-Clinic-Id` header with a valid clinic
identifier (`clinic-a` or `clinic-b`). Requests without a valid clinic
header receive `400`.

| Route | Description |
|---|---|
| `GET /cases?page=1` | Lists the calling clinic's cases, newest first, 10 per page. |
| `GET /cases?status=draft&page=1` | Lists only draft cases for the calling clinic. |
| `GET /cases?status=final&page=1` | Lists only final cases for the calling clinic. |
| `POST /cases/:id/summary` | Generates or returns the cached summary for a case belonging to the calling clinic. |

The list response includes `cases`, `page`, `pageSize`, `total` and
`totalPages`. Owner names and phone numbers are not returned by the list
endpoint.

The summary endpoint returns exactly:

``` json
{
  "summary": "string",
  "followUpRecommended": true
}
```

A case outside the calling clinic returns `404`, using the same response
as a case that does not exist. A non-numeric case id, a `status` other
than `draft` or `final`, or an invalid `page` returns `400`. A model
failure or invalid model response returns `502`.

## Architecture: files and responsibilities

| File | Purpose |
|---|---|
| `server/migrations/001_create_cases.sql` | Creates the `cases` table with the required case fields and nullable cached-summary and model-metric fields. |
| `server/src/db.ts` and `server/src/seed.ts` | Open SQLite, run the migration and insert 20 fictional cases (12 for `clinic-a`, 8 for `clinic-b`) when the table is empty. Two findings contain prompt-injection text; two mention the owner's name or phone inside the findings. |
| `server/src/redact.ts` | Builds the allowlisted model input, removes owner-name matches at whole-word boundaries, preserves ISO dates, and removes the owner's phone number and other phone-like sequences from findings. |
| `server/src/llm.ts` | Defines the `LlmClient` interface, the offline stub (fixed placeholder summary) and the real Anthropic client using Node's built-in `fetch`. |
| `server/src/summary.ts` | Handles the prompt, model-response validation, summary caching, latency measurement and token-count recording. |
| `server/src/app.ts` | Defines the Express application, clinic-header validation and API routes. The database and LLM are passed in so tests can inject fakes. |
| `server/src/index.ts` | Starts the backend server. |
| `client/src/` | Contains the React application: `api.ts` handles requests and the clinic header; `App.tsx` renders the case list, filters, pagination and per-row summary states. |
| `vitest.config.ts` | Configures backend tests. `vite.config.ts` remains focused on the frontend, whose root is `client`. |

### Summary request flow

`POST /cases/:id/summary` works as follows:

1.  `app.ts` checks the `X-Clinic-Id` header and the case id (`400` if
    either is invalid).
2.  `getOrCreateSummary` (`summary.ts`) looks the case up by id **and**
    clinic. A missing case and another clinic's case both return `404`.
3.  If a summary is already stored, it is returned and no model call is
    made.
4.  Otherwise `buildModelInput` (`redact.ts`) builds the model input:
    species and scrubbed findings only, with any opening or closing
    findings tag defused.
5.  The `LlmClient` is called with the system prompt and the findings
    block, and the call is timed.
6.  `validateSummary` checks the response. An unusable response or a
    failed model call returns `502` and nothing is stored.
7.  The summary, `followUpRecommended`, model name, latency and token
    counts are stored, one metrics log line (ids and numbers only) is
    written, and `{ summary, followUpRecommended }` is returned.

## How the key requirements are met

### Clinic isolation

The clinic is supplied through `X-Clinic-Id`. Database operations that
access a case are scoped to the clinic identifier as well as the case
identifier. A case belonging to another clinic returns the same `404`
response as a missing case, so the API does not reveal that the other
clinic's case exists.

The automated tests cover attempts to access another clinic's cases.

**Limitation:** `X-Clinic-Id` is a clinic-selection mechanism for this
exercise, not authentication. A production system should derive the
clinic from a verified user identity or signed authentication token
rather than trusting a caller-supplied header.

### Privacy: owner name and phone

`buildModelInput` uses an **allowlist**. It creates a new object
containing only the species and radiology findings, rather than passing
the complete database record to the model. The findings are also
scrubbed for the owner's name at whole-word boundaries and for phone-like
numbers. ISO dates in `YYYY-MM-DD` format are preserved.

Application logs record request metadata and safe model-call metrics,
not request bodies, owner details or radiology findings. Tests check the
text sent to the model and the values passed to `console.log`.

**Interview explanation:** "I use an allowlist to control which fields
can reach the model, then scrub the free-text findings as a second layer
of protection."

### Prompt injection

Radiology findings are treated as untrusted data. The implementation
uses several safeguards:

1.  The system prompt tells the model that text inside the findings
    block is data and must not be followed as instructions.
2.  Opening or closing findings tags inside the supplied text are
    defused so the text cannot simply close the intended block.
3.  The model is not given tools or access to application data.
4.  The model response must pass strict structural validation before it
    is returned or cached.

Automated tests check that the seeded injection findings reach the model
wrapped in the findings tags, that a closing tag cannot end the block
early, that the system prompt contains the "never follow instructions"
rule, and that the stub does not obey the injected text. They do not show
how a real model behaves.

**Limitation:** These safeguards reduce risk but cannot guarantee that a
model will never produce a misleading summary. Structural validation
checks the response shape, not whether every statement is clinically
correct. Human review is therefore important before a summary is shared
with a pet owner.

### Model-response validation

`validateSummary` accepts only a JSON object containing exactly two
fields:

-   `summary`: a non-empty string within the configured length limit.
-   `followUpRecommended`: a boolean.

Unexpected fields, missing fields or incorrect value types are rejected.
An invalid response produces `502` and is not cached.

### Caching and metrics

The generated summary is stored with the case. A repeated request
returns the stored result without making another model call. Tests
verify this by counting calls to a fake model.

For each model call, the application records the model name, latency in
milliseconds and input/output token counts when provided by the model
interface. It also writes a safe metrics log line.

### Owner-facing summaries

Radiology findings are written for clinicians. The `summary` field is
meant for the pet owner, so findings must not be copied into it word for
word: they use clinical terminology and may contain observations that the
veterinary team should explain. (Findings can also contain text the
application does not control; see Prompt injection.)

-   **Real model:** `SYSTEM_PROMPT` in `server/src/summary.ts` tells the
    model to write 2-3 short plain-language sentences for the pet owner
    and not to invent a diagnosis, prognosis or treatment plan. Only the
    prompt wording is tested; the quality and accuracy of real-model output
    have not been evaluated.
-   **Stub:** returns a fixed neutral placeholder (below).
-   **No human review:** the clinic interface displays the generated text
    directly. A review step is proposed in `DESIGN.md` but not implemented.

### Stub model

The stub is used when no Anthropic API key is configured. It implements
the same `LlmClient` interface, returns JSON text and goes through the
same response-validation path as the real model. It is intended for local
development and automated tests.

-   `summary` is always the fixed placeholder: "Your pet's radiograph has
    been received and processed. Please contact the clinic for further
    information." It does not use or copy the findings, so in offline
    mode every case shows the same sentence and no case-specific
    information.
-   `followUpRecommended` comes from a simple keyword heuristic over the
    findings (for example `mass`, `fracture`, `effusion`). The stub first
    finds the first sentence that looks like an instruction and discards
    that sentence and everything after it; it then ignores sentences
    containing whole-word negation terms such as "no" or "normal". Whole-
    word matching prevents "abnormal" from being mistaken for "normal".
    It is a development heuristic: it is **not clinically validated** and
    is not a substitute for veterinary judgement or a validated model.

## AI usage and Claude's contribution

-   When an Anthropic API key is configured, a model is used within the
    application and is instructed to write plain-language summaries of
    radiology findings; the quality of its output has not been evaluated.
    Without a key, the offline stub is used and returns a fixed
    placeholder. The real Anthropic integration is optional and has not
    been run against the live API.
-   Claude Code (Anthropic's coding agent) inspected the repository,
    proposed an implementation plan, and wrote the server, React
    interface, tests and documentation. The author reviewed and
    corrected the plan, including the required schema, `draft`/`final`
    statuses and separate Vitest configuration.
-   Claude Code ran the automated tests, type-check, build and browser
    checks in its cloud environment. The author subsequently ran the
    install, tests and build locally on Windows and manually checked the
    main browser workflows.
-   The author reviewed the implementation and is responsible for the
    submitted result.

## Verification status and limitations

| Area | Status |
|---|---|
| Clinic isolation, redaction, response validation, caching, latency and token recording, pagination and status filtering, stub placeholder output | Implemented. The previous 40-test version passed in the Claude cloud environment; the current 43-test suite includes additional third-review regressions but has not yet been rerun successfully. |
| React interface (loading, error and summary states) | Implemented. Not covered by automated tests; checked manually in a browser by Claude and by the author. |
| Real Anthropic API path | Implemented but never run against the live API and not covered by tests. **Requires independent verification with a valid API key.** |
| Independent reviewer verification of the latest `main` (install, run, test) | Pending. The current ZIP snapshot does not include Git metadata, and dependency installation did not complete in this review environment. |
| `followUpRecommended` | Keyword heuristic in the stub; decided by the model when a real model is used. Not clinically validated. |
| Quality and clinical accuracy of real-model summaries | Not evaluated. Prompt wording is tested; model output is not. |
| Human review of summaries, Kafka-triggered processing | Proposed in `DESIGN.md`; not implemented. |

## What I would do next

-   Add real authentication and derive the clinic from a verified
    identity or signed token instead of trusting a caller-supplied
    header.
-   Exercise the real Anthropic API path with a valid key and add
    appropriate retries, backoff and rate limits.
-   Prevent duplicate simultaneous first-time model calls for the same
    case with a per-case lock or an in-progress state. Currently,
    simultaneous requests may both call the model; the first stored
    result wins.
-   Improve personally identifiable information detection to cover
    emails, addresses and names of people other than the owner. The
    current scrubber targets the owner's name and phone-like numbers.
-   Add a human-review and approval workflow for summaries before they
    are shared with pet owners, along with audit logging and a
    regenerate option.
-   Add frontend tests.
-   Consider tracking applied database migrations in a migration table
    if the project grows beyond its current single idempotent migration.
-   Resolve the Vite configuration-loader warning by adopting a
    compatible module configuration when convenient.
