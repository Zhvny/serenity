-- 033_accounting_snapshot.down.sql -- DOWN

DROP INDEX IF EXISTS idx_accounting_entries_ref;
ALTER TABLE order_ingredient_reservations
  DROP COLUMN IF EXISTS cogs_amount,
  DROP COLUMN IF EXISTS unit_cost;
