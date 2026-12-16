# Vetology Case Summary Service

A small multi-clinic application: clinics can list their radiology cases
and generate a plain-language AI summary intended for each pet's owner.

**Technology stack:** TypeScript, Node.js, Express, SQLite
(`better-sqlite3`), React, Vite, Vitest and Supertest.

The project uses one root `package.json` and does not require a separate
frontend or backend installation.

## Requirements and tested environments

-   Node.js **22.12 or later** and npm.
-   **Locally verified by the author:** Windows 11, Node.js 24.18.0 and
    npm 11.16.0. The initial submission passed `npm.cmd ci`, `npm.cmd test`
    (38 tests) and `npm.cmd run build`. One owner-facing prompt regression test
    has since been added; rerun the current suite before the interview.
-   **Claude cloud environment:** Node.js 22.23.5 and npm 10.9.9 on
    Linux. Installation, tests and build were also verified in that
    environment.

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

-   Backend API: `http://localhost:3001`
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
was not exercised during this assignment because no API key was
available. The stub model and fake models used by the automated tests
were tested.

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

The automated test suite now contains **39 tests** using Vitest, Supertest
and an in-memory SQLite database. The additional regression test checks that
the model is instructed to write for the pet owner. The tests do not require
network access or an Anthropic API key. Rerun `npm.cmd test` to verify the
current post-review version.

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
as a case that does not exist. A model failure or invalid model response
returns `502`.

## Architecture: files and responsibilities

| File | Purpose |
|---|---|
| `server/migrations/001_create_cases.sql` | Creates the `cases` table with the required case fields and nullable cached-summary and model-metric fields. |
| `server/src/db.ts` and `server/src/seed.ts` | Open SQLite, run the migration and insert 20 fictional cases (12 for `clinic-a`, 8 for `clinic-b`) when the table is empty. Two findings contain prompt-injection text; two mention the owner's name or phone inside the findings. |
| `server/src/redact.ts` | Builds the allowlisted model input and removes the owner's name and phone-like numbers from findings. |
| `server/src/llm.ts` | Defines the `LlmClient` interface, offline stub and real Anthropic client using Node's built-in `fetch`. |
| `server/src/summary.ts` | Handles the prompt, model-response validation, summary caching, latency measurement and token-count recording. |
| `server/src/app.ts` | Defines the Express application, clinic-header validation and API routes. The database and LLM are passed in so tests can inject fakes. |
| `server/src/index.ts` | Starts the backend server. |
| `client/src/` | Contains the React application: `api.ts` handles requests and the clinic header; `App.tsx` renders the case list, filters, pagination and per-row summary states. |
| `vitest.config.ts` | Configures backend tests. `vite.config.ts` remains focused on the frontend, whose root is `client`. |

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
scrubbed for the owner's name and phone-like numbers.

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
2.  A closing findings tag inside the supplied text is defused so the
    text cannot simply close the intended block.
3.  The model is not given tools or access to application data.
4.  The model response must pass strict structural validation before it
    is returned or cached.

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

### Stub model

The stub is used when no Anthropic API key is configured. It returns
JSON text through the same model interface and response-validation path
as the real model. It is intended for local development and testing; it
is not a substitute for a clinically validated AI model.

## AI usage and Claude's contribution

-   AI is used within the application to summarise radiology findings.
    The stub is used by default; the real Anthropic integration is
    optional.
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
