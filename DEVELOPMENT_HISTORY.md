# Development History

## Purpose

This document records how the Vetology Case Summary Service was built and refined: the decisions taken, the defects found and fixed, the regression coverage added and the verified test results at each milestone. It complements the Git history and does not replace it. Dates are commit dates from `git log`; pull-request numbers refer to this repository. Current behaviour is documented in `README.md`; this file is the historical record.

## 1. Understanding the assignment

Work began by breaking the assignment into responsibilities and acceptance criteria, treated as parts of one service rather than isolated tasks:

- **Case data and persistence:** the SQLite case structure and representative fictional data for two clinics.
- **API behaviour:** clinic-scoped listing, status filtering, pagination and summary generation.
- **Privacy:** keeping owner names and phone numbers out of API responses, model input and logs.
- **Safe use of findings:** treating radiology findings as untrusted input and guarding against instruction-like text embedded in them.
- **Summary generation:** a model interface, an offline stub, the response contract, validation, caching and model-call metrics.
- **User interface:** selecting a clinic, browsing cases and requesting a summary.
- **Verification and handover:** tests for the key requirements, and documentation of setup, behaviour, design decisions and limitations.

The main boundaries were fixed before implementation: database, API, privacy layer, model integration, frontend and tests. Two decisions shaped the structure. The database and the model client are passed into `createApp` so tests can use an in-memory database and fake models. A separate `vitest.config.ts` keeps `vite.config.ts` dedicated to the frontend.

## 2. Initial implementation (2026-12-10)

The first implementation was written from one consolidated implementation brief and then checked against the requirements. It was recorded in Git as a single commit, and the history has not been split retrospectively:

- `b3925fe`, `401452b`, `5e13c46`: project structure, TypeScript, Vite and dependency configuration, and the project instruction file.
- `4e39f85`: the consolidated implementation (server, database, model interface, React interface, tests).
- `7fb0e8f`: submission documentation.
- `80eb5b8`: pull request #1 merged into `main`.
- `684ee49` (2026-12-11): `.gitignore` update.

At `4e39f85` the suite had **38 tests** in three files.

The real Anthropic API path was written but could not be exercised because no API key was available. That is still the case.

## 3. Owner-facing summaries (2026-12-16)

The summaries are meant for pet owners, but the first prompt asked for text for a clinician. The prompt was changed so the model writes 2 to 3 plain-language sentences for the owner, without inventing a diagnosis, prognosis or treatment:

- `03963f5`: updated the summary instructions.
- `851e447`: added a regression test for the owner-facing instructions.
- `13a734e`, `681e3d7`: documentation and test-count updates.
- `64af585`: corrected the prompt-test assertion.

At `64af585` the suite had **39 tests**. `b6512cd` added the first version of this history document.

## 4. Offline stub no longer echoes findings (PR #2, merged 2026-12-17)

The first stub built its `summary` from the clinician's findings. That conflicted with the owner-facing goal because clinical wording could reach the owner unexplained. Commit `cf0fc83` (merged as `a5093a9`) changed the stub to return one fixed, neutral placeholder sentence and left the `followUpRecommended` heuristic as it was. The existing prompt test only checked the wording of the system prompt, so an endpoint-level test was added that calls `POST /cases/:id/summary` with the stub and checks the exact response keys, the placeholder, the follow-up flag and that no sentence of the findings appears in the summary. The README was corrected at the same time.

At `cf0fc83` the suite had **40 tests**.

## 5. Documentation refresh (PR #3, merged 2026-12-17)

`57cc0da` revised the README, `CLAUDE.md`, the scope note in `DESIGN.md` and this history to match the code at the time and to state limitations explicitly: no authentication, the real API path untested, the stub heuristic not clinically validated, and no human review. `DESIGN.md` describes only proposals (Kafka idempotency and human review).

## 6. Redaction and validation hardening (PR #4, merged 2026-12-17)

A source audit found several defects, fixed in `b0189b6` with follow-up documentation commits `e0e8d66` and `9e8a8fe`, merged as `df4eb9f`:

- **Owner-name matching used substring replacement.** With the seeded owner `Linda Cho`, the token `Cho` was removed from the unrelated clinical word `bronchopneumonia`. Matching now uses the full name and name parts of three or more characters at whole-word boundaries.
- **The phone pattern matched ISO dates** such as `2026-12-01`. ISO `YYYY-MM-DD` dates are now preserved while phone-like sequences are still redacted.
- **The stub's negation check matched `normal` inside `abnormal`.** Negation terms now use whole-word matching, with tests showing that an abnormal mass still sets the follow-up flag while normal or negated findings do not.
- **Numeric input validation was incomplete.** Case IDs, page values and the calculated pagination offset must now be safe integers, otherwise the request gets `400`.
- **The server listened on all interfaces by default.** It now binds explicitly to `127.0.0.1`, and the Vite proxy targets the same address (`850dc88` made the proxy change).
- The privacy assertion over the seed data now checks complete name tokens, so harmless substrings inside clinical words are not counted as leaks.

At `b0189b6` the suite had **50 tests** in four files (a new `llm.test.ts` and a larger `redact.test.ts`).

## 7. Date-aware phone redaction (PR #5, `17575a2`, 2026-12-19)

Further testing of the phone pattern found two defects. Because the pattern allows whitespace inside a number, `Study 2026-12-01 3 cm mass` was read as one long number (the date plus the following digit) and redacted, which damaged the clinical sentence. Dotted dates such as `01.12.2026` had no protection at all.

The fix changed the order of operations rather than the pattern. The text is split around recognised dates, phone redaction runs only on the pieces between them, and the dates are put back untouched. Two date forms are recognised: ISO `YYYY-MM-DD` and day-first dotted `DD.MM.YYYY`, years 1900 to 2099. Each candidate is then checked against the real calendar (month lengths and leap years), so impossible values such as `2026-02-31` and `29.02.2025` are not exempted from phone redaction. The regression tests cover dates next to measurements and phone numbers, valid and invalid dates, leap years and phone numbers placed before and after dates. Observed limitations were recorded: month-first dotted dates with a day above 12 are redacted, and a phone followed by a space and a bare digit also loses that digit.

At `17575a2` the suite had **92 tests** (API 22, redaction 52, LLM 4, validation 14).

## 8. JSON error handling and Unicode hardening (PR #6, `0983d89`, 2026-12-19)

A stress test of the current code found two groups of defects.

**Request-body errors returned `500`.** The central error handler treated every error that was not a `SummaryError` as an internal fault, including the errors thrown by `express.json()`. A malformed JSON body or one over the 100 KB default limit is a client error. The handler now maps `entity.parse.failed` to `400` (`Request body is not valid JSON`) and `entity.too.large` to `413` (`Request body is too large`), with fixed messages that expose no parser detail. `SummaryError` still returns `502` and unexpected errors still return `500`.

**Phone numbers written with Unicode characters were not redacted.** Non-breaking hyphens, en dashes and full-width digits all bypassed the ASCII-only phone pattern. The pattern now accepts Unicode decimal digits (`\p{Nd}`), a full-width `＋`, and a shared list of dash look-alikes: U+2010 to U+2015, U+2212, U+FE63 and U+FF0D.

Widening the phone pattern had a side effect that was found and fixed in the same pull request: dates written with Unicode dashes (for example `2026–12–01`) were no longer protected by the date logic and were redacted, which also removed the digit of a following measurement. Date recognition now accepts the same dash list in ISO dates, and adds day-first `DD–MM–YYYY` with a Unicode dash. Real calendar validation is unchanged, so impossible dates written with Unicode dashes are still redacted, and ranges such as `2026–12–01–2026–12–05` are kept. ASCII `DD-MM-YYYY` was left unrecognised on purpose so existing ASCII behaviour did not change.

Regression coverage added: tests for `400` and `413`, for `502` and `500` staying unchanged, for every supported digit and separator variant, for Unicode-dash dates followed by measurements, for impossible Unicode-dash dates and date ranges, and for ordinary measurements and anatomical references staying intact.

At `0983d89` the suite had **126 tests** (API 25, redaction 83, LLM 4, validation 14).

Observed and deliberately left unchanged: chained numeric ranges of seven or more digits (for example `10–20–30–40 mm`) are redacted as phone numbers; full-width dates are not recognised; slash, underscore, middle-dot and zero-width separators are not matched, because supporting them risks false positives and needs its own design decision.

## 9. Fifth review cycle: redaction strategy, call records, error handling and frontend state

Twelve observations were checked first against the baseline code (`6d1b589`); the defects were reproduced with probes, and mutation tests showed the old suite still passed 126 of 126 when the case-insensitive name flag, stored-phone matching, the first-writer guard or the log-safety rules were removed. Work was done in four pushed checkpoints on `fix/fifth-feedback-remediation`:

1. **Redaction (`dcea0dd`).** Replaced the single broad phone pattern with two tiers: guaranteed matching of the stored owner name and normalised-digit phone, and a selective heuristic for unknown numbers that keeps decimals, ranges, small-number lists and unit-bound numbers. Added curly-apostrophe, hyphenated and title-only short-name handling, more date formats (`15.1.2026`, `01.12.26`, `2026.12.01`, `YYYYMMDD`) and `<findings …>` / `</findings/>` delimiter variants. One existing assertion changed: `Seen 01-12-2026 3 cm` now gives `Seen [phone removed] 3 cm` because a trailing measurement digit is kept; the date-like number is still redacted.
2. **Model calls (`d933a63`).** Migration `002_create_model_calls.sql` and ordered migration execution; a `model_calls` row for every invocation (ok, error, invalid, rejected); replies containing the owner's name or phone are rejected before storage; in-process single-flight. Regression tests fail when single-flight, the `summary IS NULL` guard or the reply check is removed (checked by mutation).
3. **HTTP errors and logging (`e0d3933`).** Logger moved before the body parser; malformed URL encoding, unknown charset and unsupported encoding return 4xx with fixed messages; tests fail if error objects, stacks or bodies are logged.
4. **Frontend (`19f69fb`).** Summary state moved into `summaryStore.ts`, so loading and error states survive changing clinic, filter or page and a running case is never requested twice.

A live check with the real server on loopback (stub model) confirmed identical responses for five simultaneous requests, `404` for another clinic's case, and the fixed 4xx responses and log lines above. The stub answers too quickly for that check to prove overlap; the overlap is proven by the automated test with a delayed model. The Anthropic path was not exercised.

5. **Follow-up fixes (`f19fda6`).** If `generate()` threw synchronously, the wrapper settled before `request()` registered its promise, leaving a finished promise in the `running` map that blocked every retry; a `finished` flag now prevents that, and a regression test (synchronous throw on the first call, success on the second) checks that the retry calls `generate()` again and reaches `done`. In `App.tsx` the first render after a clinic, filter or page change showed the previous list under the new selection; the loaded list and error are now stored with their selection and only matching data is shown. The unknown-charset test was tightened to assert exactly `415` and the fixed message (implementation unchanged). The suite is then 215 tests in 7 files.

6. **Cross-process de-duplication.** Migration `003_create_summary_claims.sql` adds a claim table; `getOrCreateSummary` inserts a claim inside an immediate transaction (30-second lease, token-checked release in `finally`, expired claims taken over, waiters poll), and `openDatabase` sets a 5-second `busy_timeout`. `summaryClaims.test.ts` starts real separate Node.js processes: four simultaneous processes made exactly one model call, and a process killed while holding the claim was replaced after the lease expired. Removing the claim made the multi-process test fail (checked by mutation in a scratch copy). An earlier note that this gap was a limitation is superseded for processes sharing one SQLite file.
7. **Component tests.** `jsdom`, `@testing-library/react` and `@testing-library/dom` were added as development dependencies, and `vitest.config.ts` now includes `*.test.tsx`. `App.test.tsx` has 7 tests with a mocked API and hand-resolved promises. The previous-clinic test uses a `MutationObserver`, because React Testing Library flushes every render before returning and the end state alone cannot show a one-render flash; against the `App.tsx` of `19f69fb` that test fails. Removing the stale-response guard or the disabled summary button also makes tests fail. The suite is then 227 tests in 9 files.

Observed and left unchanged: duplicate-call protection covers one SQLite file on one machine only; a model call longer than the lease could be duplicated; component tests run in jsdom, not a real browser.

## 10. Verified test milestones

Test counts up to `0983d89` were obtained by running `vitest run` against each commit on 2026-12-19; the later rows are the counts observed at each pushed checkpoint of the fifth review cycle, using the current dependency installation. They were not copied from earlier documentation.

| Commit | Milestone | Test files | Tests |
|---|---|---:|---:|
| `4e39f85` | Initial implementation | 3 | 38 |
| `64af585` | Owner-facing prompt test | 3 | 39 |
| `cf0fc83` | Fixed stub placeholder (PR #2) | 3 | 40 |
| `b0189b6` | Redaction and validation hardening (PR #4) | 4 | 50 |
| `17575a2` | Date-aware phone redaction (PR #5) | 4 | 92 |
| `0983d89` | JSON errors and Unicode hardening (PR #6) | 4 | 126 |
| `dcea0dd` | Redaction strategy rewrite | 4 | 186 |
| `d933a63` | Model-call records, reply rejection, single-flight | 5 | 198 |
| `e0d3933` | Request logging and 4xx handling | 6 | 206 |
| `19f69fb` | Frontend summary store | 7 | 214 |
| `f19fda6` | Synchronous-failure retry fix and regression test | 7 | 215 |
| `3bc0d13` | Cross-process summary claims and React component tests | 9 | 227 |

## 11. Current status

State of branch `fix/fifth-feedback-remediation` (not yet merged) at the time of the documentation update:

- **Run in the Claude Code Linux session on 2026-12-22 (from command output):** `npm test` passed 227 of 227 tests in nine files; `npx tsc --noEmit`, `npm run build` and `git diff --check` passed.
- **Verified by the author on Windows (Windows 11, Node.js 24.18.0, npm 11.16.0) at `3bc0d13` (author-reported, not re-run by Claude Code):** `npx.cmd vitest run server/tests/summaryClaims.test.ts` 5 of 5; `npx.cmd vitest run server/tests/App.test.tsx` 7 of 7; `npm.cmd test` 227 of 227 across 9 files; `npx.cmd tsc --noEmit`, `npm.cmd run build` and `git diff --check` passed; working tree clean and the branch synchronised with origin. Dependencies on that machine were installed with `npm install --ignore-scripts` after `jsdom` was reported missing; a fresh Windows `npm ci` was **not** tested for this commit. The Vite configuration-loader warning appeared during the tests and build and did not block them.
- Earlier author-verified Windows run at `f19fda6` (215 tests in 7 files): summary-store tests 9 of 9, `npm.cmd test`, `npx.cmd tsc --noEmit`, `npm.cmd run build` and `git diff --check` passed.
- Not validated: the real Anthropic API, real-model summary quality, a real browser, and behaviour across separate databases or network file systems.
- The real Anthropic API path has never been run against the live service; automated tests use the stub and fake model clients.
- The quality and clinical accuracy of real-model summaries have not been evaluated, and the stub's follow-up heuristic is not clinically validated.
- `X-Clinic-Id` selects a clinic and is not authentication.
- Redaction targets the owner's name and phone-like numbers only; it is not comprehensive PII detection.
- Simultaneous first-time requests for the same case share one model call within a process and, via the claim lease, across processes using the same SQLite file; a call longer than the lease could be duplicated and the first stored result wins.
- Kafka-triggered processing and human review are proposals in `DESIGN.md`, not implemented features.

The full list of limitations and next steps is in `README.md`.
