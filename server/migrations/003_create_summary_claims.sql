-- Migration 003: short-lived "I am generating this summary" claims.
-- Lets separate server processes sharing one database file avoid calling the model twice for the same case.
-- A claim has an expiry time (a lease), so a process that crashes cannot lock a case forever.
-- Safe to run more than once (IF NOT EXISTS). Holds no case text.
CREATE TABLE IF NOT EXISTS summary_claims (
  case_id    INTEGER PRIMARY KEY REFERENCES cases (id),
  token      TEXT NOT NULL,      -- random value so only the owner can release its own claim
  expires_at INTEGER NOT NULL    -- milliseconds since 1970; after this the claim is stale
);
