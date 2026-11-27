import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Pool } from "pg";
import { inventoryRepo } from "../src/repos/inventory.js";

describe("inventoryRepo", () => {
  it("maps numeric quantities and low-stock state", async () => {
    const pool = {
      query: async () => ({ rows: [{
        id: "ing_oil", name: "Oil", unit: "ml", stock_qty: "10.00", reserved_qty: "2.00",
        available_qty: "8.00", min_threshold: "8.00", cost_per_unit: "1.50",
      }] }),
    } as unknown as Pool;
    const row = (await inventoryRepo(pool).listIngredients())[0];
    assert.deepEqual(row, {
      id: "ing_oil", name: "Oil", unit: "ml", stock_qty: 10, reserved_qty: 2,
      available_qty: 8, min_threshold: 8, cost_per_unit: 1.5, low_stock: true,
    });
  });

  it("adjusts stock and records mutation in one transaction", async () => {
    const statements: string[] = [];
    const client = {
      query: async (text: string) => {
        statements.push(text);
        if (text.startsWith("SELECT stock_qty")) return { rows: [{ stock_qty: "2" }] };
        if (text.startsWith("UPDATE ingredients")) return { rows: [{
          id: "ing_oil", name: "Oil", unit: "ml", stock_qty: "12", reserved_qty: "0",
          available_qty: "12", min_threshold: "1", cost_per_unit: "2",
        }] };
        return { rows: [] };
      },
      release: () => undefined,
    };
    const pool = { connect: async () => client } as unknown as Pool;
    const row = await inventoryRepo(pool).adjustStock("ing_oil", { qty_add: 10, cost_per_unit: 2, notes: "restock" }, "admin");
    assert.equal(row.kind, "ok");
    assert.equal(row.data.stock_qty, 12);
    assert.deepEqual(statements, [
      "BEGIN",
      "SELECT stock_qty FROM ingredients WHERE id = $1 FOR UPDATE",
      "UPDATE ingredients SET stock_qty = stock_qty + $2, cost_per_unit = $3,\n             updated_at = CURRENT_TIMESTAMP\n           WHERE id = $1\n           RETURNING id, name, unit, stock_qty, reserved_qty,\n             stock_qty - reserved_qty AS available_qty, min_threshold, cost_per_unit",
      "INSERT INTO stock_mutations\n             (ingredient_id, type, qty_delta, balance_after, notes, actor)\n           VALUES ($1, $2, $3, $4, $5, $6)",
      "COMMIT",
    ]);
  });

  it("rejects stock reductions that would make stock negative", async () => {
    const statements: string[] = [];
    const client = {
      query: async (text: string) => {
        statements.push(text);
        if (text.startsWith("SELECT stock_qty")) return { rows: [{ stock_qty: "2" }] };
        return { rows: [] };
      },
      release: () => undefined,
    };
    const pool = { connect: async () => client } as unknown as Pool;
    const result = await inventoryRepo(pool).adjustStock("ing_oil", { qty_add: -3, cost_per_unit: 2, notes: "correction" }, "admin");
    assert.deepEqual(result, { kind: "insufficient_stock" });
    assert.deepEqual(statements, [
      "BEGIN",
      "SELECT stock_qty FROM ingredients WHERE id = $1 FOR UPDATE",
      "ROLLBACK",
    ]);
  });
});
