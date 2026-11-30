import type { Pool } from "pg";
import { recordExpense } from "../services/accounting.js";

export type ExpenseInput = {
  expense_date: string;
  category: "raw_material" | "packaging" | "operational" | "transport" | "marketing" | "other";
  amount: number;
  vendor: string;
  description: string;
  evidence_url: string;
};

type ExpenseRow = {
  id: string;
  expense_date: string;
  category: ExpenseInput["category"];
  amount: string | number;
  vendor: string;
  description: string;
  evidence_url: string;
  voided_at: string | null;
  voided_by: string | null;
  void_reason: string | null;
  created_by: string;
  created_at: string;
};

function expense(row: ExpenseRow) {
  return { ...row, amount: Number(row.amount), is_voided: row.voided_at !== null };
}

export async function listExpenses(pool: Pool, month: string | undefined, includeVoided: boolean) {
  const where: string[] = [];
  const values: string[] = [];
  if (!includeVoided) where.push("voided_at IS NULL");
  if (month !== undefined) {
    values.push(`${month}-01`);
    where.push(`expense_date >= $${values.length}::date AND expense_date < ($${values.length}::date + INTERVAL '1 month')`);
  }
  const filter = where.length === 0 ? "" : `WHERE ${where.join(" AND ")}`;
  const rows = (await pool.query<ExpenseRow>(
    `SELECT id, expense_date, category, amount, vendor, description, evidence_url,
            voided_at, voided_by, void_reason, created_by, created_at
     FROM expenses ${filter} ORDER BY expense_date DESC, created_at DESC LIMIT 500`, values,
  )).rows;
  return rows.map(expense);
}

export async function createExpense(pool: Pool, input: ExpenseInput, actor: string) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const row = (await client.query<ExpenseRow>(
      `INSERT INTO expenses (expense_date, category, amount, vendor, description, evidence_url, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id, expense_date, category, amount, vendor, description, evidence_url,
                 voided_at, voided_by, void_reason, created_by, created_at`,
      [input.expense_date, input.category, input.amount, input.vendor, input.description, input.evidence_url, actor],
    )).rows[0];
    if (row === undefined) throw new Error("expense insert tidak mengembalikan baris");
    await recordExpense(client, row.id, input.expense_date, input.amount, input.description);
    await client.query(
      "INSERT INTO audit_logs (actor, action, detail) VALUES ($1, $2, $3)",
      [actor, "create_expense", JSON.stringify({ id: row.id, amount: input.amount, category: input.category })],
    );
    await client.query("COMMIT");
    return expense(row);
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch { /* koneksi mungkin rusak */ }
    throw error;
  } finally { client.release(); }
}

export type VoidExpenseResult = "ok" | "not_found" | "already_void";

export async function voidExpense(pool: Pool, id: string, actor: string, reason: string): Promise<VoidExpenseResult> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const row = (await client.query<{ voided_at: string | null }>("SELECT voided_at FROM expenses WHERE id = $1 FOR UPDATE", [id])).rows[0];
    if (row === undefined) { await client.query("ROLLBACK"); return "not_found"; }
    if (row.voided_at !== null) { await client.query("ROLLBACK"); return "already_void"; }
    await client.query(
      "UPDATE expenses SET voided_at = CURRENT_TIMESTAMP, voided_by = $2, void_reason = $3 WHERE id = $1",
      [id, actor, reason],
    );
    await client.query(
      "INSERT INTO audit_logs (actor, action, detail) VALUES ($1, $2, $3)",
      [actor, "void_expense", JSON.stringify({ id, reason })],
    );
    await client.query("COMMIT");
    return "ok";
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch { /* koneksi mungkin rusak */ }
    throw error;
  } finally { client.release(); }
}

type SummaryRow = { revenue: string; cogs: string; paid_order_count: string; opex: string; expense_count: string };

export async function summary(pool: Pool, month: string) {
  const row = (await pool.query<SummaryRow>(
    `SELECT
       COALESCE((SELECT SUM(amount) FROM accounting_entries WHERE type = 'revenue' AND entry_date >= $1::date AND entry_date < ($1::date + INTERVAL '1 month')), 0) AS revenue,
       COALESCE((SELECT SUM(amount) FROM accounting_entries WHERE type = 'cogs' AND entry_date >= $1::date AND entry_date < ($1::date + INTERVAL '1 month')), 0) AS cogs,
       (SELECT COUNT(DISTINCT ref_id) FROM accounting_entries WHERE type = 'revenue' AND entry_date >= $1::date AND entry_date < ($1::date + INTERVAL '1 month')) AS paid_order_count,
       COALESCE((SELECT SUM(amount) FROM expenses WHERE voided_at IS NULL AND expense_date >= $1::date AND expense_date < ($1::date + INTERVAL '1 month')), 0) AS opex,
       (SELECT COUNT(*) FROM expenses WHERE voided_at IS NULL AND expense_date >= $1::date AND expense_date < ($1::date + INTERVAL '1 month')) AS expense_count`,
    [`${month}-01`],
  )).rows[0];
  if (row === undefined) throw new Error("summary query tidak mengembalikan baris");
  const revenue = Number(row.revenue);
  const cogs = Number(row.cogs);
  const opex = Number(row.opex);
  const gross_profit = revenue - cogs;
  const net_profit = gross_profit - opex;
  const contribution_margin = revenue > 0 ? gross_profit / revenue : null;
  return { month, revenue, cogs, gross_profit, opex, net_profit, contribution_margin, break_even_nominal: contribution_margin !== null && contribution_margin > 0 ? opex / contribution_margin : null, paid_order_count: Number(row.paid_order_count), expense_count: Number(row.expense_count) };
}

type DailyRow = { day: string; revenue: string; cogs: string; opex: string; paid_order_count: string; expense_count: string };

export async function dailySummary(pool: Pool, month: string) {
  const rows = (await pool.query<DailyRow>(
    `WITH days AS (
       SELECT generate_series($1::date, ($1::date + INTERVAL '1 month - 1 day')::date, INTERVAL '1 day')::date AS day
     ), rev AS (
       SELECT entry_date AS day, SUM(amount) AS amount, COUNT(DISTINCT ref_id) AS count FROM accounting_entries
       WHERE type = 'revenue' AND entry_date >= $1::date AND entry_date < ($1::date + INTERVAL '1 month') GROUP BY entry_date
     ), cogs AS (
       SELECT entry_date AS day, SUM(amount) AS amount FROM accounting_entries
       WHERE type = 'cogs' AND entry_date >= $1::date AND entry_date < ($1::date + INTERVAL '1 month') GROUP BY entry_date
     ), exp AS (
       SELECT expense_date AS day, SUM(amount) AS amount, COUNT(*) AS count FROM expenses
       WHERE voided_at IS NULL AND expense_date >= $1::date AND expense_date < ($1::date + INTERVAL '1 month') GROUP BY expense_date
     )
     SELECT days.day, COALESCE(rev.amount, 0) AS revenue, COALESCE(cogs.amount, 0) AS cogs,
            COALESCE(exp.amount, 0) AS opex, COALESCE(rev.count, 0) AS paid_order_count, COALESCE(exp.count, 0) AS expense_count
     FROM days LEFT JOIN rev USING (day) LEFT JOIN cogs USING (day) LEFT JOIN exp USING (day) ORDER BY days.day`,
    [`${month}-01`],
  )).rows;
  return rows.map((row) => { const revenue = Number(row.revenue); const cogs = Number(row.cogs); const opex = Number(row.opex); return { date: row.day, revenue, cogs, gross_profit: revenue - cogs, opex, net_profit: revenue - cogs - opex, paid_order_count: Number(row.paid_order_count), expense_count: Number(row.expense_count) }; });
}
