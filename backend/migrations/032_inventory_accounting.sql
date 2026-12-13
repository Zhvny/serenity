-- 032_inventory_accounting.sql -- UP: inventory, recipes, reservations, expenses, ledger.

CREATE TABLE IF NOT EXISTS ingredients (
  id VARCHAR(50) PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  unit VARCHAR(20) NOT NULL CHECK (unit IN ('gram', 'ml', 'pcs')),
  stock_qty NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (stock_qty >= 0),
  reserved_qty NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (reserved_qty >= 0),
  min_threshold NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (min_threshold >= 0),
  cost_per_unit NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (cost_per_unit >= 0),
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS recipe_items (
  id BIGSERIAL PRIMARY KEY,
  product_id VARCHAR(50) NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  ingredient_id VARCHAR(50) NOT NULL REFERENCES ingredients(id) ON DELETE RESTRICT,
  quantity_required NUMERIC(12, 4) NOT NULL CHECK (quantity_required > 0),
  UNIQUE (product_id, ingredient_id)
);

CREATE TABLE IF NOT EXISTS stock_mutations (
  id BIGSERIAL PRIMARY KEY,
  ingredient_id VARCHAR(50) NOT NULL REFERENCES ingredients(id) ON DELETE RESTRICT,
  type VARCHAR(20) NOT NULL CHECK (type IN ('in_purchase', 'reserve_order', 'release_order', 'out_order', 'rollback_cancel', 'adjustment')),
  qty_delta NUMERIC(12, 2) NOT NULL,
  balance_after NUMERIC(12, 2) NOT NULL CHECK (balance_after >= 0),
  ref_code VARCHAR(100),
  notes TEXT,
  actor VARCHAR(64) NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_stock_mutations_ing
  ON stock_mutations (ingredient_id, created_at DESC);

CREATE TABLE IF NOT EXISTS order_ingredient_reservations (
  order_id VARCHAR(50) NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  ingredient_id VARCHAR(50) NOT NULL REFERENCES ingredients(id) ON DELETE RESTRICT,
  quantity NUMERIC(12, 4) NOT NULL CHECK (quantity > 0),
  state VARCHAR(20) NOT NULL CHECK (state IN ('reserved', 'consumed', 'released')),
  expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (order_id, ingredient_id)
);

CREATE INDEX IF NOT EXISTS idx_order_reservations_expiry
  ON order_ingredient_reservations (state, expires_at);

CREATE TABLE IF NOT EXISTS expenses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  expense_date DATE NOT NULL DEFAULT CURRENT_DATE,
  category VARCHAR(50) NOT NULL CHECK (category IN ('raw_material', 'packaging', 'operational', 'transport', 'marketing', 'other')),
  amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
  vendor VARCHAR(100) NOT NULL,
  description TEXT NOT NULL,
  evidence_url VARCHAR(500) NOT NULL,
  voided_at TIMESTAMP WITH TIME ZONE,
  voided_by VARCHAR(64),
  void_reason TEXT,
  created_by VARCHAR(64) NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_expenses_date ON expenses (expense_date DESC);

CREATE TABLE IF NOT EXISTS accounting_entries (
  id BIGSERIAL PRIMARY KEY,
  entry_date DATE NOT NULL DEFAULT CURRENT_DATE,
  type VARCHAR(20) NOT NULL CHECK (type IN ('revenue', 'cogs', 'expense')),
  amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
  ref_type VARCHAR(50) NOT NULL,
  ref_id VARCHAR(100) NOT NULL,
  description TEXT NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (type, ref_type, ref_id)
);

CREATE INDEX IF NOT EXISTS idx_accounting_entries_date
  ON accounting_entries (entry_date DESC);

INSERT INTO ingredients (id, name, unit) VALUES
  ('ing_olive_oil', 'Olive oil', 'ml'),
  ('ing_quinoa', 'Quinoa kering', 'gram'),
  ('ing_chicken_breast', 'Chicken breast tanpa tulang', 'gram'),
  ('ing_chicken_thigh', 'Chicken thigh', 'gram'),
  ('ing_chicken_broth', 'Chicken broth', 'ml'),
  ('ing_corn', 'Jagung tongkol', 'pcs'),
  ('ing_red_pepper', 'Paprika merah', 'pcs'),
  ('ing_pine_nuts', 'Pine nuts', 'gram'),
  ('ing_feta', 'Feta cheese', 'gram'),
  ('ing_basil_bunch', 'Basil segar per ikat', 'pcs'),
  ('ing_fresh_basil', 'Basil segar', 'gram'),
  ('ing_lemon', 'Lemon', 'pcs'),
  ('ing_salt', 'Garam', 'gram'),
  ('ing_black_pepper', 'Lada hitam', 'gram'),
  ('ing_avocado', 'Alpukat', 'pcs'),
  ('ing_cocoa_powder', 'Cocoa powder tanpa gula', 'gram'),
  ('ing_maple_syrup', 'Maple syrup', 'gram'),
  ('ing_dark_choco', 'Dark chocolate chips', 'gram'),
  ('ing_green_apple', 'Granny Smith apple', 'pcs'),
  ('ing_cucumber', 'Timun', 'pcs'),
  ('ing_ginger', 'Jahe segar', 'gram'),
  ('ing_red_rice', 'Red rice kering', 'gram'),
  ('ing_garlic', 'Bawang putih', 'pcs'),
  ('ing_onion', 'Bawang bombai', 'pcs'),
  ('ing_sun_dried_tomato', 'Sun-dried tomato', 'gram'),
  ('ing_crushed_tomato', 'Crushed tomato', 'gram'),
  ('ing_dried_basil', 'Basil kering', 'gram'),
  ('ing_coconut_milk', 'Light coconut milk', 'ml'),
  ('ing_chia_seeds', 'Chia seeds', 'gram'),
  ('ing_coconut_flakes', 'Toasted coconut flakes', 'gram'),
  ('ing_mango', 'Mangga', 'gram'),
  ('ing_tea', 'Teh sangrai', 'gram'),
  ('ing_hot_water', 'Air panas', 'ml'),
  ('ing_fresh_milk', 'Susu segar', 'ml'),
  ('ing_stevia_powder', 'Stevia powder', 'gram'),
  ('ing_cup', 'Cup 300 ml', 'pcs'),
  ('ing_oats', 'Rolled oats', 'gram'),
  ('ing_peanut_butter', 'Peanut butter', 'gram'),
  ('ing_honey', 'Honey', 'gram'),
  ('ing_butter', 'Butter', 'gram'),
  ('ing_vanilla', 'Vanilla', 'ml'),
  ('ing_wrapper', 'Wrapper snack bar', 'pcs')
ON CONFLICT (id) DO NOTHING;

-- Quantities are per saleable unit; samp_004 stays inactive pending production testing.
-- Guard: fresh DB may not have seed sample products yet (CI migrates before seed).
INSERT INTO recipe_items (product_id, ingredient_id, quantity_required)
SELECT v.product_id, v.ingredient_id, v.quantity_required
FROM (VALUES
  ('samp_001', 'ing_olive_oil', 7.5000),
  ('samp_001', 'ing_quinoa', 21.2500),
  ('samp_001', 'ing_chicken_breast', 56.7500),
  ('samp_001', 'ing_chicken_broth', 60.0000),
  ('samp_001', 'ing_corn', 0.2500),
  ('samp_001', 'ing_red_pepper', 0.1250),
  ('samp_001', 'ing_pine_nuts', 4.2500),
  ('samp_001', 'ing_feta', 6.2500),
  ('samp_001', 'ing_basil_bunch', 0.1250),
  ('samp_001', 'ing_lemon', 0.0625),
  ('samp_001', 'ing_salt', 1.8750),
  ('samp_001', 'ing_black_pepper', 0.0625),
  ('samp_002', 'ing_avocado', 0.2222),
  ('samp_002', 'ing_cocoa_powder', 5.5556),
  ('samp_002', 'ing_maple_syrup', 6.6667),
  ('samp_002', 'ing_salt', 0.0556),
  ('samp_002', 'ing_dark_choco', 6.6667),
  ('samp_003', 'ing_green_apple', 2.0000),
  ('samp_003', 'ing_cucumber', 1.0000),
  ('samp_003', 'ing_ginger', 14.0000),
  ('samp_004', 'ing_red_rice', 41.6667),
  ('samp_004', 'ing_chicken_thigh', 150.0000),
  ('samp_004', 'ing_olive_oil', 7.5000),
  ('samp_004', 'ing_garlic', 0.3333),
  ('samp_004', 'ing_onion', 0.1667),
  ('samp_004', 'ing_red_pepper', 0.1667),
  ('samp_004', 'ing_sun_dried_tomato', 8.3333),
  ('samp_004', 'ing_crushed_tomato', 68.5000),
  ('samp_004', 'ing_chicken_broth', 91.6667),
  ('samp_004', 'ing_salt', 1.5000),
  ('samp_004', 'ing_black_pepper', 0.1667),
  ('samp_004', 'ing_dried_basil', 0.1167),
  ('samp_004', 'ing_fresh_basil', 1.6667),
  ('samp_005', 'ing_coconut_milk', 120.0000),
  ('samp_005', 'ing_chia_seeds', 18.0000),
  ('samp_005', 'ing_maple_syrup', 10.0000),
  ('samp_005', 'ing_mango', 100.0000),
  ('samp_005', 'ing_coconut_flakes', 4.0000),
  ('prod_roasted_milktea', 'ing_tea', 13.3333),
  ('prod_roasted_milktea', 'ing_hot_water', 33.3333),
  ('prod_roasted_milktea', 'ing_fresh_milk', 333.3333),
  ('prod_roasted_milktea', 'ing_stevia_powder', 6.6667),
  ('prod_roasted_milktea', 'ing_cup', 1.0000),
  ('prod_pb_bar', 'ing_oats', 11.2500),
  ('prod_pb_bar', 'ing_peanut_butter', 21.3333),
  ('prod_pb_bar', 'ing_honey', 5.3333),
  ('prod_pb_bar', 'ing_butter', 3.5833),
  ('prod_pb_bar', 'ing_vanilla', 0.4167),
  ('prod_pb_bar', 'ing_dark_choco', 14.1667),
  ('prod_pb_bar', 'ing_salt', 0.0833),
  ('prod_pb_bar', 'ing_wrapper', 1.0000)
) AS v(product_id, ingredient_id, quantity_required)
WHERE EXISTS (SELECT 1 FROM products p WHERE p.id = v.product_id)
ON CONFLICT (product_id, ingredient_id) DO UPDATE
SET quantity_required = EXCLUDED.quantity_required;

UPDATE products SET is_active = TRUE
WHERE id IN ('samp_001', 'samp_002', 'samp_003', 'samp_005');
UPDATE products SET is_active = FALSE WHERE id = 'samp_004';

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE ingredients, recipe_items,
  stock_mutations, order_ingredient_reservations, expenses, accounting_entries
  TO serenity_app, serenity_migrate;
GRANT USAGE, SELECT, UPDATE ON SEQUENCE recipe_items_id_seq, stock_mutations_id_seq,
  accounting_entries_id_seq TO serenity_app, serenity_migrate;
