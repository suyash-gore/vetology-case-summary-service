# Design notes

## 1. Kafka and idempotency
**Scenario assumed:** case events (e.g. `case.finalised`) arrive on a Kafka topic and each should trigger a summary. Kafka delivers *at least once*: a consumer crash before committing its offset, or a rebalance, means the same event can arrive twice. The goal is "processed once in effect".

- **Idempotency key.** Every event carries a stable id (or we use `clinicId + caseId + event version`). Before work starts, the consumer inserts that key into a `processed_events` table with a `UNIQUE` constraint, in the *same database transaction* as the result. A duplicate hits the constraint and is skipped.
- **The summary is already idempotent by design.** The result is stored on the case row and `UPDATE ... WHERE summary IS NULL` means a second run can never overwrite the first; later requests read the stored value and do not call the model again (the cost and latency we most want to avoid).
- **Order of operations.** Call the model, store result + key atomically, *then* commit the Kafka offset. If we crash in between, the redelivered event finds the stored result and finishes without a second model call.
- **Concurrency.** Partition by `caseId` so one case's events are handled in order by one consumer; add a per-case "in progress" marker so two workers cannot both call the model.
- **Poison messages.** Retry with backoff a few times, then send to a dead-letter topic so one bad event does not block the partition.

## 2. Human review of AI summaries
Summaries are assistive, not authoritative: a vet remains responsible, and prompt injection or model error can produce a well-formed but wrong summary (schema validation cannot catch that).

- **Label and attribute.** The UI shows "AI-generated, not reviewed". We already store model name, latency and tokens; we would also store the prompt version.
- **Review states.** Add `review_status` (`unreviewed`, `approved`, `edited`, `rejected`), reviewer id and timestamp. Only approved/edited text is exported to reports or owners.
- **Triage first.** Cases where `followUpRecommended` is true, where the findings looked like an injection attempt, or where validation failed or was retried go to the top of a review queue. Low-risk cases are sampled for periodic spot checks.
- **Never auto-act.** A summary never changes a case status, sends messages, or triggers treatment on its own.
- **Audit and feedback.** Keep the original model output, the reviewer's edit and the decision; reviewer edits and rejections become an evaluation set for improving prompts and spotting drift.
