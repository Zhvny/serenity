import type { Pool } from "pg";

type IngredientRow = {
  id: string;
  name: string;
  unit: "gram" | "ml" | "pcs";
  stock_qty: string | number;
  reserved_qty: string | number;
  available_qty: string | number;
  min_threshold: string | number;
  cost_per_unit: string | number;
};

type RecipeRow = {
  ingredient_id: string;
  ingredient_name: string;
  unit: "gram" | "ml" | "pcs";
  quantity_required: string | number;
};

function ingredient(row: IngredientRow) {
  return {
    id: row.id,
    name: row.name,
    unit: row.unit,
    stock_qty: Number(row.stock_qty),
    reserved_qty: Number(row.reserved_qty),
    available_qty: Number(row.available_qty),
    min_threshold: Number(row.min_threshold),
    cost_per_unit: Number(row.cost_per_unit),
    low_stock: Number(row.available_qty) <= Number(row.min_threshold),
  };
}

function recipeItem(row: RecipeRow) {
  return {
    ingredient_id: row.ingredient_id,
    ingredient_name: row.ingredient_name,
    unit: row.unit,
    quantity_required: Number(row.quantity_required),
  };
}

const ingredientSelect = `
  SELECT id, name, unit, stock_qty, reserved_qty,
    stock_qty - reserved_qty AS available_qty, min_threshold, cost_per_unit
  FROM ingredients`;

export function inventoryRepo(pool: Pool) {
  return {
    async listIngredients() {
      const { rows } = await pool.query<IngredientRow>(`${ingredientSelect} ORDER BY name`);
      return rows.map(ingredient);
    },

    async createIngredient(input: { id: string; name: string; unit: string; min_threshold: number; cost_per_unit: number }) {
      const { rows } = await pool.query<IngredientRow>(
        `INSERT INTO ingredients (id, name, unit, min_threshold, cost_per_unit)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, name, unit, stock_qty, reserved_qty,
           stock_qty - reserved_qty AS available_qty, min_threshold, cost_per_unit`,
        [input.id, input.name, input.unit, input.min_threshold, input.cost_per_unit],
      );
      const row = rows[0];
      if (row === undefined) throw new Error("Ingredient insert tidak mengembalikan baris");
      return ingredient(row);
    },

    async updateIngredient(id: string, input: { name: string; unit: string; min_threshold: number; cost_per_unit: number }) {
      const { rows } = await pool.query<IngredientRow>(
        `UPDATE ingredients SET name = $2, unit = $3, min_threshold = $4,
           cost_per_unit = $5, updated_at = CURRENT_TIMESTAMP
         WHERE id = $1
         RETURNING id, name, unit, stock_qty, reserved_qty,
           stock_qty - reserved_qty AS available_qty, min_threshold, cost_per_unit`,
        [id, input.name, input.unit, input.min_threshold, input.cost_per_unit],
      );
      const row = rows[0];
      return row === undefined ? null : ingredient(row);
    },

    async adjustStock(id: string, input: { qty_add: number; cost_per_unit: number; notes: string }, actor: string) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const current = await client.query<{ stock_qty: string | number }>(
          "SELECT stock_qty FROM ingredients WHERE id = $1 FOR UPDATE", [id],
        );
        if (current.rows[0] === undefined) {
          await client.query("ROLLBACK");
          return { kind: "not_found" as const };
        }
        if (Number(current.rows[0].stock_qty) + input.qty_add < 0) {
          await client.query("ROLLBACK");
          return { kind: "insufficient_stock" as const };
        }
        const updated = await client.query<IngredientRow>(
          `UPDATE ingredients SET stock_qty = stock_qty + $2, cost_per_unit = $3,
             updated_at = CURRENT_TIMESTAMP
           WHERE id = $1
           RETURNING id, name, unit, stock_qty, reserved_qty,
             stock_qty - reserved_qty AS available_qty, min_threshold, cost_per_unit`,
          [id, input.qty_add, input.cost_per_unit],
        );
        const row = updated.rows[0];
        if (row === undefined) throw new Error("Stock update tidak mengembalikan baris");
        await client.query(
          `INSERT INTO stock_mutations
             (ingredient_id, type, qty_delta, balance_after, notes, actor)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [id, input.qty_add >= 0 ? "in_purchase" : "adjustment", input.qty_add, row.stock_qty, input.notes, actor],
        );
        await client.query("COMMIT");
        return { kind: "ok" as const, data: ingredient(row) };
      } catch (error) {
        try { await client.query("ROLLBACK"); } catch { /* koneksi mungkin rusak */ }
        throw error;
      } finally {
        client.release();
      }
    },

    async getRecipe(productId: string) {
      const { rows } = await pool.query<RecipeRow>(
        `SELECT r.ingredient_id, i.name AS ingredient_name, i.unit, r.quantity_required
         FROM recipe_items r JOIN ingredients i ON i.id = r.ingredient_id
         WHERE r.product_id = $1 ORDER BY i.name`,
        [productId],
      );
      return rows.map(recipeItem);
    },

    async replaceRecipe(productId: string, items: Array<{ ingredient_id: string; quantity_required: number }>) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("DELETE FROM recipe_items WHERE product_id = $1", [productId]);
        for (const item of items) {
          await client.query(
            `INSERT INTO recipe_items (product_id, ingredient_id, quantity_required)
             VALUES ($1, $2, $3)`,
            [productId, item.ingredient_id, item.quantity_required],
          );
        }
        await client.query("COMMIT");
      } catch (error) {
        try { await client.query("ROLLBACK"); } catch { /* koneksi mungkin rusak */ }
        throw error;
      } finally {
        client.release();
      }
      return this.getRecipe(productId);
    },
  };
}
