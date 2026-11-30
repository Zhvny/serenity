import { describe, it, expect, vi, afterEach } from "vitest";
import { apiGet, getProducts, getCart, updateCartItem, removeCartItem, adminCreateIngredient, adminAdjustIngredient, adminReplaceRecipe, adminListExpenses, adminCreateExpense, adminVoidExpense, adminAccountingSummary, adminAccountingExportUrl, ApiError } from "./api.ts";

afterEach(() => vi.unstubAllGlobals());

describe("apiGet", () => {
  it("non-2xx → throw ApiError {code,message}", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ status: "error", code: "X", message: "Rusak" }), { status: 500 })));
    await expect(apiGet("/products")).rejects.toMatchObject({ code: "X", message: "Rusak" });
  });
  it("network gagal → throw ApiError NETWORK", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("down"); }));
    await expect(getProducts({})).rejects.toBeInstanceOf(ApiError);
  });
  it("response bukan JSON → throw ApiError", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("upstream unavailable", { status: 502 })));
    await expect(apiGet("/products")).rejects.toMatchObject({ code: "BAD_RESPONSE" });
  });
  it("kirim credentials include agar cookie sesi tersimpan", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ status: "success", data: [] })));
    vi.stubGlobal("fetch", f);
    await getProducts({});
    expect((f.mock.calls as unknown[][])[0]?.[1]).toMatchObject({ credentials: "include" });
  });
  it("query category+tag ter-encode", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ status: "success", data: [] })));
    vi.stubGlobal("fetch", f);
    await getProducts({ category: "cat_food", tag: "high-protein" });
    expect((f.mock.calls as unknown[][])[0]?.[0]).toContain("category=cat_food&tag=high-protein");
  });
});

describe("apiPut/apiDelete cart", () => {
  it("PUT kirim method+body benar", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ status: "success", data: { item_id: "i1", product_id: "p1", quantity: 2, note: null } })));
    vi.stubGlobal("fetch", f);
    await updateCartItem("i1", 2);
    const [url, init] = (f.mock.calls as unknown[][])[0] as [string, RequestInit];
    expect(url).toContain("/cart/items/i1");
    expect(init).toMatchObject({ method: "PUT", credentials: "include" });
    expect(JSON.parse(String(init.body))).toEqual({ quantity: 2 });
  });
  it("DELETE method benar", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ status: "success", data: { removed: true } })));
    vi.stubGlobal("fetch", f);
    await removeCartItem("i1");
    const [url, init] = (f.mock.calls as unknown[][])[0] as [string, RequestInit];
    expect(url).toContain("/cart/items/i1");
    expect(init).toMatchObject({ method: "DELETE", credentials: "include" });
  });
  it("getCart network gagal → ApiError", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("down"); }));
    await expect(getCart()).rejects.toBeInstanceOf(ApiError);
  });
});

describe("admin inventory API", () => {
  it("mutasi bahan mengambil CSRF lalu mengirim payload", async () => {
    const f = vi.fn(async (url: string) => url.includes("/csrf")
      ? new Response(JSON.stringify({ status: "success", data: { csrfToken: "csrf-1" } }))
      : new Response(JSON.stringify({ status: "success", data: { id: "ing-oat" } }), { status: 201 }));
    vi.stubGlobal("fetch", f);
    await adminCreateIngredient({ id: "ing-oat", name: "Oat", unit: "gram", min_threshold: 10, cost_per_unit: 2 });
    const [, request] = (f.mock.calls as unknown[][])[1] as [string, RequestInit];
    expect(request).toMatchObject({ method: "POST", credentials: "include" });
    expect(request.headers).toMatchObject({ "x-csrf-token": "csrf-1" });
    expect(JSON.parse(String(request.body))).toMatchObject({ id: "ing-oat", unit: "gram" });
  });

  it("stock adjustment and recipe replace use endpoint + body yang benar", async () => {
    const f = vi.fn(async (url: string) => url.includes("/csrf")
      ? new Response(JSON.stringify({ status: "success", data: { csrfToken: "csrf-2" } }))
      : new Response(JSON.stringify({ status: "success", data: [] })));
    vi.stubGlobal("fetch", f);
    await adminAdjustIngredient("ing-oat", { qty_add: 20, cost_per_unit: 3, notes: "Restock" });
    await adminReplaceRecipe("prod-1", [{ ingredient_id: "ing-oat", quantity_required: 5 }]);
    const calls = f.mock.calls as unknown[][];
    const adjust = calls.find(([url]) => String(url).includes("/adjust"));
    const recipe = calls.find(([url]) => String(url).includes("/recipe"));
    expect(adjust?.[0]).toContain("/admin/ingredients/ing-oat/adjust");
    expect(JSON.parse(String((adjust?.[1] as RequestInit).body))).toEqual({ qty_add: 20, cost_per_unit: 3, notes: "Restock" });
    expect(recipe?.[0]).toContain("/admin/products/prod-1/recipe");
    expect(JSON.parse(String((recipe?.[1] as RequestInit).body))).toEqual({ items: [{ ingredient_id: "ing-oat", quantity_required: 5 }] });
  });
});

describe("admin accounting API", () => {
  it("expense list mengirim filter bulan dan void", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ status: "success", data: [] })));
    vi.stubGlobal("fetch", f);
    await adminListExpenses("2026-11", true);
    expect((f.mock.calls as unknown[][])[0]?.[0]).toContain("/admin/expenses?month=2026-11&include_voided=true");
  });

  it("create dan void expense memakai CSRF + payload", async () => {
    const f = vi.fn(async (url: string) => url.includes("/csrf")
      ? new Response(JSON.stringify({ status: "success", data: { csrfToken: "csrf-expense" } }))
      : new Response(JSON.stringify({ status: "success", data: { id: "e1", voided: true } }), { status: 201 }));
    vi.stubGlobal("fetch", f);
    await adminCreateExpense({ expense_date: "2026-11-30", category: "operational", amount: 1000, vendor: "Vendor", description: "Test", evidence_url: "/receipt" });
    await adminVoidExpense("e1", "Duplikat");
    const calls = f.mock.calls as unknown[][];
    expect(calls.filter(([url]) => String(url).includes("/csrf"))).toHaveLength(2);
    expect(JSON.parse(String((calls[1]?.[1] as RequestInit).body))).toMatchObject({ amount: 1000 });
    expect(JSON.parse(String((calls[3]?.[1] as RequestInit).body))).toEqual({ reason: "Duplikat" });
  });

  it("summary memakai bulan ter-encode dan export memakai URL backend", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ status: "success", data: { month: "2026-11" } })));
    vi.stubGlobal("fetch", f);
    await adminAccountingSummary("2026-11");
    expect((f.mock.calls as unknown[][])[0]?.[0]).toContain("/admin/accounting/summary?month=2026-11");
    expect(adminAccountingExportUrl("2026-11")).toContain("/admin/accounting/export?month=2026-11");
  });
});
