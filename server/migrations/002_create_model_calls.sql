-- Migration 002: one row per model invocation, whatever its outcome.
-- Safe to run more than once (IF NOT EXISTS).
-- No case text, findings, owner data or model output is stored here: only ids, numbers and a fixed outcome label.
CREATE TABLE IF NOT EXISTS model_calls (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  case_id       INTEGER NOT NULL REFERENCES cases (id),
  clinic_id     TEXT NOT NULL,
  model         TEXT NOT NULL,
  outcome       TEXT NOT NULL CHECK (outcome IN ('ok', 'invalid_response', 'rejected_pii', 'error')),
  latency_ms    INTEGER NOT NULL,
  input_tokens  INTEGER,                 -- NULL when the call failed before tokens were reported
  output_tokens INTEGER,
  created_at    TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_model_calls_case
  ON model_calls (clinic_id, case_id);
