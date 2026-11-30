import type { PoolClient } from "pg";

export async function recordExpense(client: PoolClient, expenseId: string, expenseDate: string, amount: number, description: string): Promise<void> {
  await client.query(
    `INSERT INTO accounting_entries (entry_date, type, amount, ref_type, ref_id, description)
     VALUES ($1, 'expense', $2, 'expense', $3, $4)
     ON CONFLICT (type, ref_type, ref_id) DO NOTHING`,
    [expenseDate, amount, expenseId, description],
  );
}

export async function recordPaidOrder(client: PoolClient, orderId: string): Promise<void> {
  await client.query(
    `INSERT INTO accounting_entries (entry_date, type, amount, ref_type, ref_id, description)
     SELECT COALESCE(paid_at::date, CURRENT_DATE), 'revenue', total_amount, 'order', id, 'Pendapatan order lunas'
     FROM orders WHERE id = $1 AND parent_code IS NULL
     ON CONFLICT (type, ref_type, ref_id) DO NOTHING`,
    [orderId],
  );

  await client.query(
    `INSERT INTO accounting_entries (entry_date, type, amount, ref_type, ref_id, description)
     SELECT COALESCE(o.paid_at::date, CURRENT_DATE), 'cogs', SUM(r.cogs_amount), 'order', o.id, 'HPP order lunas'
     FROM orders o JOIN order_ingredient_reservations r ON r.order_id = o.id
     WHERE o.id = $1 AND r.state = 'consumed'
     GROUP BY o.id, o.paid_at
     HAVING SUM(r.cogs_amount) > 0
     ON CONFLICT (type, ref_type, ref_id) DO NOTHING`,
    [orderId],
  );
}
