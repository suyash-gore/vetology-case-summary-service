-- Migration 001: create the cases table.
-- Safe to run more than once (IF NOT EXISTS).
CREATE TABLE IF NOT EXISTS cases (
  id                    INTEGER PRIMARY KEY AUTOINCREMENT,
  clinic_id             TEXT NOT NULL,            -- which clinic owns this case
  species               TEXT NOT NULL,
  patient_name          TEXT NOT NULL,
  owner_name            TEXT NOT NULL,            -- private: never sent to the model, logs or API
  owner_phone           TEXT NOT NULL,            -- private: never sent to the model, logs or API
  radiology_findings    TEXT NOT NULL,            -- free text, treated as untrusted data
  status                TEXT NOT NULL CHECK (status IN ('draft', 'final')),
  created_at            TEXT NOT NULL,            -- ISO 8601 date/time

  -- Cached summary + model-call metrics. NULL until a summary is generated.
  summary               TEXT,
  follow_up_recommended INTEGER,                  -- 0 or 1
  summary_model         TEXT,
  summary_latency_ms    INTEGER,
  summary_input_tokens  INTEGER,
  summary_output_tokens INTEGER,
  summary_created_at    TEXT
);

-- Speeds up "this clinic's cases, newest first".
CREATE INDEX IF NOT EXISTS idx_cases_clinic_created
  ON cases (clinic_id, created_at DESC);
