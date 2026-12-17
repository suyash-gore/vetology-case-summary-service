# Design notes

*Scope: both sections describe proposed designs. Neither the Kafka consumer nor the human-review workflow is implemented in this repository. The application currently stores and returns each generated summary without human review. The development server binds to loopback (`127.0.0.1`) and is intended for local use, not network deployment.*

## 1. Kafka trigger and idempotency

When a radiologist finalizes a case, the radiology service publishes a `CaseFinalized` event containing a stable `eventId`, `clinicId`, `caseId` and `caseVersion`.

Kafka provides **at-least-once delivery**, so the consumer must expect duplicates. I would make processing idempotent in the database:

1. In one transaction, insert the event into a `processed_events` inbox table with a `UNIQUE(event_id)` constraint, and create a summary job with a unique key on `(clinicId, caseId, caseVersion)`. If either key already exists, treat the duplicate as already accepted and do not enqueue another job.
2. Commit the database transaction, then commit the Kafka offset. If the consumer crashes before the offset commit, redelivery finds the existing inbox/job records and does not create another job.
3. A worker atomically claims each pending job so two workers cannot process the same job concurrently. It generates the summary and stores the result against the same case version, protected by a unique constraint. Retries and dead-letter handling cover transient failures and poison messages.

This provides **one durable summary result per finalized case version**, even with duplicate Kafka messages. It does not guarantee that an external LLM is invoked exactly once: if the worker crashes after the LLM responds but before the result is saved, a retry may call it again. A provider-supported idempotency key can reduce that risk; the database still ensures only one result is persisted and released.

## 2. Human review before owner release

AI summaries are assistive, not authoritative. A well-formed response can still be clinically wrong, and prompt-injection safeguards cannot guarantee correctness.

The generated summary enters a **vet review queue** labelled "AI-generated — not reviewed". A veterinarian can review, edit, approve or reject it. Only approved or edited text is eligible to be shared with the pet owner; unreviewed or rejected text is never released. Cases with `followUpRecommended = true`, suspected prompt injection or generation/validation errors can be prioritised for review.

The system records the original output, final approved text, reviewer identity, decision and timestamps, along with model and prompt versions. Summaries never independently change case status, contact owners or trigger treatment.

**Implementation status:** both designs above are proposals. The current repository does not implement a Kafka consumer, summary-job queue, vet review queue, approval state or reviewer audit trail. The current application stores and returns a generated summary directly.
