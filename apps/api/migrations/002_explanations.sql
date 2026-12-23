-- One row per AI request. "body" stays null until the answer is complete, so failed attempts
-- still count towards the daily limit but are never shown.
CREATE TABLE explanations (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  fingerprint text NOT NULL,
  log_id      text NOT NULL,
  body        text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX explanations_latest_idx ON explanations (fingerprint, created_at DESC) WHERE body IS NOT NULL;
CREATE INDEX explanations_created_at_idx ON explanations (created_at);
