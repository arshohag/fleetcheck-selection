-- One selection per company per quarter, enforced by the database, not only by code.
CREATE TABLE selections (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id        uuid        NOT NULL REFERENCES companies(id),
  quarter           text        NOT NULL CHECK (quarter ~ '^\d{4}-Q[1-4]$'),
  percentage_bp     integer     NOT NULL CHECK (percentage_bp BETWEEN 0 AND 10000),
  eligible_count    integer     NOT NULL,
  selected_count    integer     NOT NULL,
  snapshot_hash     text        NOT NULL,   -- SHA-256 of the sorted eligible ids
  snapshot_uri      text        NOT NULL,   -- the id list itself, in S3 with Object Lock
  seed_hex          text        NOT NULL,
  seed_commitment   text        NOT NULL,
  algorithm_version text        NOT NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, quarter)
);

CREATE TABLE selection_items (
  selection_id uuid NOT NULL REFERENCES selections(id),
  vehicle_id   uuid NOT NULL,
  PRIMARY KEY (selection_id, vehicle_id)
);

-- Selections are evidence: no edits, no deletes.
CREATE FUNCTION forbid_change() RETURNS trigger AS $$
BEGIN RAISE EXCEPTION 'selection records are immutable'; END; $$ LANGUAGE plpgsql;
CREATE TRIGGER selections_immutable BEFORE UPDATE OR DELETE ON selections
  FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER selection_items_immutable BEFORE UPDATE OR DELETE ON selection_items
  FOR EACH ROW EXECUTE FUNCTION forbid_change();

-- Idempotent write used by the service:
-- INSERT INTO selections (...) VALUES (...) ON CONFLICT (company_id, quarter) DO NOTHING RETURNING *;
-- (when nothing is returned, SELECT the existing row and return that)
