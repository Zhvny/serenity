-- 032_inventory_accounting.down.sql -- DOWN

REVOKE USAGE, SELECT, UPDATE ON SEQUENCE recipe_items_id_seq, stock_mutations_id_seq,
  accounting_entries_id_seq FROM serenity_app, serenity_migrate;
REVOKE SELECT, INSERT, UPDATE, DELETE ON TABLE ingredients, recipe_items,
  stock_mutations, order_ingredient_reservations, expenses, accounting_entries
  FROM serenity_app, serenity_migrate;

-- 026 deactivated all sample products; restore that pre-032 state.
UPDATE products SET is_active = FALSE
WHERE id IN ('samp_001', 'samp_002', 'samp_003', 'samp_005');

DROP INDEX IF EXISTS idx_accounting_entries_date;
DROP INDEX IF EXISTS idx_expenses_date;
DROP INDEX IF EXISTS idx_order_reservations_expiry;
DROP INDEX IF EXISTS idx_stock_mutations_ing;
DROP TABLE IF EXISTS accounting_entries;
DROP TABLE IF EXISTS expenses;
DROP TABLE IF EXISTS order_ingredient_reservations;
DROP TABLE IF EXISTS stock_mutations;
DROP TABLE IF EXISTS recipe_items;
DROP TABLE IF EXISTS ingredients;
