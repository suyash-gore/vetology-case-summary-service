# Development History

## Purpose

This document explains the development approach, the reasoning behind the implementation, and the subsequent refinement of the Vetology Case Summary Service. It complements the Git commit history; it does not replace or reinterpret it.

## 1. Understanding the assignment before implementation

The work began by breaking the take-home assignment into its main responsibilities and acceptance criteria. The requirements were considered as connected parts of one service rather than as isolated coding tasks:

- **Case data and persistence:** define the SQLite case structure and prepare representative fictional data for two clinics.
- **API behaviour:** support clinic-scoped case listing, filtering, pagination and summary generation.
- **Privacy:** prevent owner names and phone numbers from being exposed through API responses, model input or logs.
- **Safe use of findings:** treat radiology findings as untrusted input and guard against instruction-like text embedded in that data.
- **Summary generation:** define the model interface, an offline stub, the response contract, validation, caching and model-call metrics.
- **User interface:** provide a simple way to select a clinic, browse cases and request a summary.
- **Verification and handover:** test the key requirements and document setup, operation, design decisions and limitations.

This decomposition helped establish the intended boundaries between the database, API, privacy layer, model integration, frontend and tests before the implementation was produced.

## 2. Planning and implementation workflow

The development used an AI-assisted, two-agent workflow for planning, technical reasoning, implementation direction and review. The work was guided by the assignment requirements and by explicit decisions about scope and expected behaviour.

The requirements were considered in stages:

1. Identify the functional requirements and the expected API behaviour.
2. Identify the privacy, clinic-isolation and prompt-injection constraints that the implementation had to preserve.
3. Decide the main application boundaries and the responsibilities of the server, database, model interface, frontend and tests.
4. Translate those decisions into a consolidated implementation brief with the relevant technical constraints and acceptance criteria.
5. Review the proposed implementation plan and clarify details that needed to match the assignment, including the database schema, the `draft` and `final` case statuses, and the separate Vitest configuration.
6. Inspect and verify the resulting implementation against the requirements, then address feedback through focused follow-up changes.

The initial implementation was therefore generated from one consolidated implementation brief. The stages above describe the requirement analysis and decision-making that informed that brief; they should not be read as a claim that the original implementation was delivered through a series of small implementation prompts or incremental commits.

## 3. Initial implementation and Git history

The initial application implementation was produced with Claude Code. It covered the core server, database integration, model interface, React frontend, automated tests and project documentation.

The original implementation was recorded in Git as one consolidated commit:

- `4e39f8534eb9fd0608a92f7a7d626ff062ff38a4` — initial consolidated implementation.

This commit structure reflects how the initial implementation was submitted to Git. It does not provide a granular, chronological record of every planning or implementation activity. The history has been retained as it occurred rather than retrospectively split into artificial commits.

## 4. Review and subsequent refinements

After the initial implementation, the work was reviewed against the assignment expectations and feedback. The summary instructions were refined so that generated text is explicitly written for pet owners in clear, everyday language rather than for veterinary clinicians.

The follow-up changes were committed separately:

- `03963f58d661dca892d9c26f16acd0e016c49e49` — update the summary instructions for pet owners.
- `851e447af0738f927200f9ab777e45fb82f849ff` — add a regression test for the owner-facing instructions.
- `13a734e919dc8cbe7083f51ab06d2f6e13a8e881` — document owner-facing case summaries.
- `64af585fdeb132ebeecf8cf4501510f7bca75965` — correct the owner-facing prompt test assertion.

A later review round identified three issues, which were addressed in pull request #2 (commit `cf0fc83cdfc0fcd6c67ff68901dbcdeaa320a6c0`, merged into `main` as `a5093a961a7a29e08dc7e23905715beddc8f2f72`):

- The offline stub no longer copies clinician findings into the owner-facing summary; it returns a fixed neutral placeholder.
- An endpoint-level regression test checks the summary the application actually returns, in addition to the existing test of the prompt wording.
- The README no longer tells readers to rerun the tests before the interview, and its test count was updated.

These commits represent the subsequent refinements that were actually recorded in Git. They are not presented as a reconstruction of the original implementation process.

## 5. Verification performed

The earlier repository verification included:

- An automated test suite with 39 tests after the owner-facing prompt refinements, including a regression test checking that the system prompt explicitly directs the model to write for the pet owner using everyday language.
- A 40-test suite after pull request #2; the count was confirmed from `npm test` output (3 test files, 40 passed).
- TypeScript and production-build verification in the earlier development environment.
- Tests using an in-memory SQLite database and fake model clients, so automated tests did not require an Anthropic API key or network access.

The real Anthropic API path was not exercised during the assignment because an API key was not available. It still requires independent verification with a valid key.

## 6. Ownership, review and technical understanding

AI assistance was used as part of the development workflow, but the submitted repository is the result that must be understood and defended by its author. The important engineering responsibilities include understanding the requirements, checking the proposed design against them, reviewing the implementation, identifying limitations, responding to feedback and being able to explain the code and its trade-offs.

The main areas prepared for technical walkthrough are:

- **Summary Endpoint:** clinic-scoped case lookup, cache-hit and cache-miss behaviour, construction of model input, model invocation, response validation, persistence, metrics and error handling.
- **Redaction:** allowlisted model input, owner-name and phone scrubbing, delimiter defusing and the limits of text-based redaction.
- **Testing:** how fake model clients and an in-memory database make key behaviours testable without calling an external model.
- **Design limitations:** caller-supplied clinic headers are not authentication; prompt-injection safeguards are mitigations rather than guarantees; structural validation does not establish clinical correctness; and the real Anthropic path was not live-tested.

A separate study resource was prepared to support a detailed, line-by-line review of the Summary Endpoint and Redaction implementation. That learning resource is supplementary; this document records the repository's development history and does not claim that preparation alone substitutes for being able to explain the implementation independently.

## 7. Accuracy of this record

This document intentionally distinguishes between:

- the requirement analysis and technical decisions that informed the implementation brief;
- the consolidated initial implementation commit;
- the later, separately recorded refinement commits; and
- the verification and learning work documented for the project.

It does not claim that the original implementation was developed through a granular sequence of commits, nor that the real external LLM integration was validated live. The Git history remains the authoritative record of the commits that were made.

## 8. Third review: redaction and final source audit

A third review identified two defects in the existing privacy scrubber:

- Owner-name matching used unrestricted substring replacement. With the seeded owner `Linda Cho`, the token `Cho` could be removed from the unrelated clinical word `bronchopneumonia`.
- The generic phone-like-number expression also matched ISO dates such as `2026-12-01`.

The redaction implementation was refined to match the full owner name and eligible name parts only at word boundaries, and to preserve ISO `YYYY-MM-DD` dates while continuing to redact phone-like sequences. Regression coverage was added for the `Linda Cho` / `bronchopneumonia` case, date preservation and continued phone redaction. The seeded-data privacy assertion was also changed to check complete name tokens rather than substrings, so it tests the intended privacy behaviour without treating harmless substrings inside clinical words as leaked names.

The source audit also found that the offline stub's negation expression could match `normal` inside `abnormal`. Negation terms now use whole-word matching, with regression tests confirming that an abnormal mass still sets the follow-up flag while normal or explicitly negated findings do not. This remains a simple keyword heuristic and is not clinically validated.

The audit tightened numeric input validation so case IDs, page values and calculated pagination offsets that cannot be represented safely return `400` rather than reaching SQLite with an unsafe numeric value.

The local backend now binds explicitly to `127.0.0.1`, and the Vite proxy targets that same loopback address. The exercise server is intended for local use, not network deployment.

### Local verification

The user completed a fresh dependency installation on Windows using `npm.cmd ci`:

- 173 packages installed.
- 174 packages audited.
- Zero vulnerabilities reported by npm.

The final automated suite passed **50/50 tests**:

| Test file | Tests passed |
|---|---:|
| `server/tests/api.test.ts` | 22 |
| `server/tests/redact.test.ts` | 10 |
| `server/tests/llm.test.ts` | 4 |
| `server/tests/validate.test.ts` | 14 |
| **Total** | **50** |

The tests exercise the stub and fake model clients. They do not exercise the live Anthropic API.

The final local verification was completed after all source and regression-test changes:

- Automated tests: 50/50 passed across four test files.
- TypeScript check (`npx.cmd tsc --noEmit`): passed.
- Production build (`npm.cmd run build`): passed.
- Git whitespace check (`git diff --check`): completed without whitespace errors.
- Dependency installation (`npm.cmd ci`): completed successfully.

The real Anthropic API path was not exercised because a valid API key was unavailable. It still requires independent verification with a valid key.

### Current source limitations

- The clinic identifier is supplied through `X-Clinic-Id`. It is a clinic-selection mechanism, not authentication.
- The redaction logic targets the owner's name and phone-like numbers. It is not comprehensive PII detection and does not guarantee that every personal identifier or every date format will be handled correctly.
- The stub's follow-up recommendation is a keyword heuristic, not a clinical assessment.
- The real model's output quality and clinical accuracy have not been evaluated.
- Simultaneous requests for the same case when no summary is cached may both call the model. The first stored result wins.
- The application currently returns generated summaries without a human-review or approval step.
- Kafka-triggered processing and the human-review workflow described in `DESIGN.md` are proposed designs, not implemented features.

### Third-review Git status

The third-review source changes and documentation updates were committed and pushed to the remote feature branch:

- **Branch:** `fix/third-review-redaction-audit`
- **Commit:** `b0189b6` — `Fix third-review redaction and validation issues`

The commit includes the source fixes, regression tests and refreshed documentation.

At the time of this record, the feature branch was two commits ahead of `main` and had no commits behind it. The third-review changes had not yet been merged into `main`.

The live Anthropic API path remains untested, as documented above.