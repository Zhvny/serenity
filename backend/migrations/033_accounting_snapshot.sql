-- 033_accounting_snapshot.sql -- UP: snapshot biaya bahan saat reservasi.

ALTER TABLE order_ingredient_reservations
  ADD COLUMN IF NOT EXISTS unit_cost NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
  ADD COLUMN IF NOT EXISTS cogs_amount NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (cogs_amount >= 0);

CREATE INDEX IF NOT EXISTS idx_accounting_entries_ref
  ON accounting_entries (ref_type, ref_id, type);

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE order_ingredient_reservations, accounting_entries TO serenity_app, serenity_migrate;
