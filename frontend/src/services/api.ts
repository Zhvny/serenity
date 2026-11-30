export class ApiError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

type ApiBody<T> = { status: string; data?: T; code?: string; message?: string };

async function readBody<T>(res: Response): Promise<ApiBody<T>> {
  try {
    return await res.json() as ApiBody<T>;
  } catch {
    throw new ApiError("BAD_RESPONSE", "Respons server tidak valid");
  }
}

export type Nutrition = { calories_kcal: number; protein_g: number; carbs_g: number; fat_g: number; fiber_g: number; sugar_g: number };
export type Product = { id: string; name: string; category_id: string; price: number; tags: string[]; image_url: string | null; description: string | null; name_en: string | null; description_en: string | null; source: string; is_active: boolean; nutrition: Nutrition; allergens: string[] };
export type Category = { id: string; name: string; description: string | null };
export type CartItem = { item_id: string; product_id: string; quantity: number; note: string | null };

const BASE = import.meta.env.VITE_API_URL as string | undefined ?? "http://localhost:3000/api/v1";

const CART_STORAGE_KEY = "serenity_cart_id";

export function getStoredCartId(): string | null {
  try {
    return localStorage.getItem(CART_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function storeCartId(id: string | null | undefined): void {
  if (!id) return;
  try {
    localStorage.setItem(CART_STORAGE_KEY, id);
  } catch {
    // Abaikan jika localStorage dibatasi
  }
}

function withCartHeader(headers: Record<string, string> = {}): Record<string, string> {
  const cartId = getStoredCartId();
  if (cartId) {
    return { ...headers, "x-cart-id": cartId };
  }
  return headers;
}

function captureCartId(res: Response, bodyData?: unknown): void {
  const fromHeader = res.headers.get("x-cart-id");
  if (fromHeader) {
    storeCartId(fromHeader);
    return;
  }
  if (bodyData && typeof bodyData === "object" && "cart_id" in bodyData) {
    const fromBody = (bodyData as { cart_id?: unknown }).cart_id;
    if (typeof fromBody === "string") {
      storeCartId(fromBody);
    }
  }
}

export async function apiGet<T>(path: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, { headers: withCartHeader(), credentials: "include" });
  } catch {
    throw new ApiError("NETWORK", "Tidak dapat menghubungi server");
  }
  const body = await readBody<T>(res);
  if (!res.ok || body.status !== "success") {
    throw new ApiError(body.code ?? "UNKNOWN", body.message ?? "Terjadi kesalahan");
  }
  captureCartId(res, body.data);
  return body.data as T;
}

export async function apiPost<T>(path: string, input: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, { method: "POST", headers: withCartHeader({ "content-type": "application/json" }), body: JSON.stringify(input), credentials: "include" });
  } catch {
    throw new ApiError("NETWORK", "Tidak dapat menghubungi server");
  }
  const body = await readBody<T>(res);
  if (!res.ok || body.status !== "success") {
    throw new ApiError(body.code ?? "UNKNOWN", body.message ?? "Terjadi kesalahan");
  }
  captureCartId(res, body.data);
  return body.data as T;
}

export async function apiPut<T>(path: string, input: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, { method: "PUT", headers: withCartHeader({ "content-type": "application/json" }), body: JSON.stringify(input), credentials: "include" });
  } catch {
    throw new ApiError("NETWORK", "Tidak dapat menghubungi server");
  }
  const body = await readBody<T>(res);
  if (!res.ok || body.status !== "success") {
    throw new ApiError(body.code ?? "UNKNOWN", body.message ?? "Terjadi kesalahan");
  }
  captureCartId(res, body.data);
  return body.data as T;
}

export async function apiDelete<T>(path: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, { method: "DELETE", headers: withCartHeader(), credentials: "include" });
  } catch {
    throw new ApiError("NETWORK", "Tidak dapat menghubungi server");
  }
  const body = await readBody<T>(res);
  if (!res.ok || body.status !== "success") {
    throw new ApiError(body.code ?? "UNKNOWN", body.message ?? "Terjadi kesalahan");
  }
  captureCartId(res, body.data);
  return body.data as T;
}
export function getCategories(): Promise<Category[]> {
  return apiGet<Category[]>("/categories");
}

export function getProducts(filter: { category?: string; tag?: string }): Promise<Product[]> {
  const q = new URLSearchParams();
  if (filter.category !== undefined) q.set("category", filter.category);
  if (filter.tag !== undefined) q.set("tag", filter.tag);
  const s = q.toString();
  return apiGet<Product[]>(s === "" ? "/products" : `/products?${s}`);
}

export function getProduct(id: string): Promise<Product> {
  return apiGet<Product>(`/products/${encodeURIComponent(id)}`);
}

export function addToCart(input: { product_id: string; quantity: number; note?: string }): Promise<CartItem> {
  return apiPost<CartItem>("/cart/add", input);
}

export function getCart(): Promise<CartItem[]> {
  return apiGet<CartItem[]>("/cart");
}

export function updateCartItem(item_id: string, quantity: number, note?: string | null): Promise<CartItem> {
  return apiPut<CartItem>(`/cart/items/${encodeURIComponent(item_id)}`, note === undefined ? { quantity } : { quantity, note });
}

export function removeCartItem(item_id: string): Promise<{ removed: boolean }> {
  return apiDelete<{ removed: boolean }>(`/cart/items/${encodeURIComponent(item_id)}`);
}

export type DeliveryMethod = "pickup" | "delivery";

export function checkoutCart(input: { mode: "instant" | "scheduled"; scheduled_at?: string; delivery_method: DeliveryMethod; delivery_address?: string | null; delivery_lat?: number | null; delivery_lng?: number | null; customer_name?: string; customer_phone?: string }): Promise<{ mode: string; delivery_method: DeliveryMethod; delivery_address: string | null; items: CartItem[] }> {
  return apiPost<{ mode: string; delivery_method: DeliveryMethod; delivery_address: string | null; items: CartItem[] }>("/cart/checkout", input);
}

// --- Admin ---

async function parse<T>(res: Response): Promise<T> {
  const body = (await res.json()) as { status: string; data?: T; code?: string; message?: string };
  if (!res.ok || body.status !== "success") {
    throw new ApiError(body.code ?? "UNKNOWN", body.message ?? "Terjadi kesalahan");
  }
  return body.data as T;
}

// Ambil token CSRF (set cookie csrf_token + kembalikan token untuk header x-csrf-token).
async function getCsrf(): Promise<string> {
  const res = await fetch(`${BASE}/csrf`, { credentials: "include" });
  return parse<{ csrfToken: string }>(res).then((d) => d.csrfToken);
}

async function adminMutate<T>(path: string, method: "POST" | "PUT" | "DELETE", input?: unknown): Promise<T> {
  const token = await getCsrf();
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      method,
      headers: { "content-type": "application/json", "x-csrf-token": token },
      body: input === undefined ? undefined : JSON.stringify(input),
      credentials: "include",
    });
  } catch {
    throw new ApiError("NETWORK", "Tidak dapat menghubungi server");
  }
  return parse<T>(res);
}

export function adminLogin(username: string, password: string): Promise<null> {
  return adminMutate<null>("/admin/login", "POST", { username, password });
}

export function adminLogout(): Promise<null> {
  return adminMutate<null>("/admin/logout", "POST");
}

export function adminListProducts(): Promise<Product[]> {
  return apiGet<Product[]>("/admin/products");
}

export function adminCreateProduct(product: { id: string; name: string; category_id: string; price: number; tags: string[]; image_url?: string | null; name_en?: string | null; description_en?: string | null }): Promise<{ id: string }> {
  return adminMutate<{ id: string }>("/admin/products", "POST", product);
}

export function adminDeactivateProduct(id: string): Promise<{ deactivated: boolean }> {
  return adminMutate<{ deactivated: boolean }>(`/admin/products/${encodeURIComponent(id)}/deactivate`, "POST");
}

export function adminReactivateProduct(id: string): Promise<{ reactivated: boolean }> {
  return adminMutate<{ reactivated: boolean }>(`/admin/products/${encodeURIComponent(id)}/reactivate`, "POST");
}

export function adminUpdateProduct(id: string, product: { name: string; category_id: string; price: number; tags: string[]; image_url?: string | null; description?: string | null; name_en?: string | null; description_en?: string | null }): Promise<{ id: string }> {
  return adminMutate<{ id: string }>(`/admin/products/${encodeURIComponent(id)}`, "PUT", product);
}

export type Ingredient = {
  id: string;
  name: string;
  unit: "gram" | "ml" | "pcs";
  stock_qty: number;
  reserved_qty: number;
  available_qty: number;
  min_threshold: number;
  cost_per_unit: number;
  low_stock: boolean;
};

export type IngredientInput = { name: string; unit: Ingredient["unit"]; min_threshold: number; cost_per_unit: number };

export function adminListIngredients(): Promise<Ingredient[]> {
  return apiGet<Ingredient[]>("/admin/ingredients");
}

export function adminCreateIngredient(input: IngredientInput & { id: string }): Promise<Ingredient> {
  return adminMutate<Ingredient>("/admin/ingredients", "POST", input);
}

export function adminUpdateIngredient(id: string, input: IngredientInput): Promise<Ingredient> {
  return adminMutate<Ingredient>(`/admin/ingredients/${encodeURIComponent(id)}`, "PUT", input);
}

export function adminAdjustIngredient(id: string, input: { qty_add: number; cost_per_unit: number; notes: string }): Promise<Ingredient> {
  return adminMutate<Ingredient>(`/admin/ingredients/${encodeURIComponent(id)}/adjust`, "POST", input);
}

export type RecipeItem = { ingredient_id: string; ingredient_name: string; unit: Ingredient["unit"]; quantity_required: number };

export function adminGetRecipe(productId: string): Promise<RecipeItem[]> {
  return apiGet<RecipeItem[]>(`/admin/products/${encodeURIComponent(productId)}/recipe`);
}

export function adminReplaceRecipe(productId: string, items: Array<{ ingredient_id: string; quantity_required: number }>): Promise<RecipeItem[]> {
  return adminMutate<RecipeItem[]>(`/admin/products/${encodeURIComponent(productId)}/recipe`, "PUT", { items });
}

export type AdminExpense = {
  id: string;
  expense_date: string;
  category: "raw_material" | "packaging" | "operational" | "transport" | "marketing" | "other";
  amount: number;
  vendor: string;
  description: string;
  evidence_url: string;
  voided_at: string | null;
  voided_by: string | null;
  void_reason: string | null;
  created_by: string;
  created_at: string;
  is_voided: boolean;
};

export type AdminExpenseInput = Omit<AdminExpense, "id" | "voided_at" | "voided_by" | "void_reason" | "created_by" | "created_at" | "is_voided">;

export type AccountingSummary = {
  month: string;
  revenue: number;
  cogs: number;
  gross_profit: number;
  opex: number;
  net_profit: number;
  contribution_margin: number | null;
  break_even_nominal: number | null;
  paid_order_count: number;
  expense_count: number;
};

export type AccountingDay = {
  date: string;
  revenue: number;
  cogs: number;
  gross_profit: number;
  opex: number;
  net_profit: number;
  paid_order_count: number;
  expense_count: number;
};

export function adminListExpenses(month?: string, includeVoided = false): Promise<AdminExpense[]> {
  const query = new URLSearchParams();
  if (month !== undefined) query.set("month", month);
  if (includeVoided) query.set("include_voided", "true");
  const suffix = query.toString();
  return apiGet<AdminExpense[]>(suffix === "" ? "/admin/expenses" : `/admin/expenses?${suffix}`);
}

export function adminCreateExpense(input: AdminExpenseInput): Promise<AdminExpense> {
  return adminMutate<AdminExpense>("/admin/expenses", "POST", input);
}

export function adminVoidExpense(id: string, reason: string): Promise<{ voided: boolean }> {
  return adminMutate<{ voided: boolean }>(`/admin/expenses/${encodeURIComponent(id)}/void`, "POST", { reason });
}

export function adminAccountingSummary(month: string): Promise<AccountingSummary> {
  return apiGet<AccountingSummary>(`/admin/accounting/summary?month=${encodeURIComponent(month)}`);
}

export function adminAccountingExportUrl(month: string): string {
  return `${BASE}/admin/accounting/export?month=${encodeURIComponent(month)}`;
}

export type PendingOrder = { id: string; unique_code: string; total_amount: number; paid_amount: number | null; status: string; delivery_method: string; delivery_fee: number | null; created_at: string; customer_name?: string | null; paid_at?: string | null; queue_date?: string | null; queue_no?: number | null };

export function adminListOrders(status = "pending_payment"): Promise<PendingOrder[]> {
  return apiGet<PendingOrder[]>(`/admin/orders?status=${encodeURIComponent(status)}`);
}

export type OrderItemDetail = { product_id: string; name: string; quantity: number; note: string | null; price_at_order: number };
export type OrderDetail = {
  id: string; unique_code: string; total_amount: number; paid_amount: number | null; parent_code: string | null; status: string; mode: string;
  scheduled_at: string | null; delivery_method: string; delivery_address: string | null;
  delivery_fee: number | null;
  delivery_lat: string | null; delivery_lng: string | null; created_at: string; items: OrderItemDetail[];
  customer_name?: string | null; customer_phone?: string | null;
  cancel_reason?: string | null; delivery_receipt_url?: string | null; paid_at?: string | null; queue_date?: string | null; queue_no?: number | null;
  settle_info: { sisa: number; anak_lunas: number; bisa: boolean } | null;
};

export function adminOrderDetail(code: string): Promise<OrderDetail> {
  return apiGet<OrderDetail>(`/admin/orders/${encodeURIComponent(code)}`);
}

export function adminAdvanceOrder(code: string): Promise<{ status: string }> {
  return adminMutate<{ status: string }>(`/admin/orders/${encodeURIComponent(code)}/advance`, "POST");
}

export function adminCancelOrder(code: string, reason?: string): Promise<{ status: string }> {
  return adminMutate<{ status: string }>(`/admin/orders/${encodeURIComponent(code)}/cancel`, "POST", { reason });
}

export function adminMarkPaid(code: string, paidAmount: number): Promise<{ paid: boolean; changed: boolean; status: string | null }> {
  return adminMutate<{ paid: boolean; changed: boolean; status: string | null }>(`/admin/orders/${encodeURIComponent(code)}/mark-paid`, "POST", { paid_amount: paidAmount });
}

export function adminSettleParent(code: string): Promise<{ status: string }> {
  return adminMutate<{ status: string }>(`/admin/orders/${encodeURIComponent(code)}/settle-parent`, "POST");
}

export function adminSetDeliveryFee(code: string, fee: number, receiptUrl?: string | null): Promise<{ delivery_fee: number; delivery_receipt_url?: string | null }> {
  return adminMutate<{ delivery_fee: number; delivery_receipt_url?: string | null }>(`/admin/orders/${encodeURIComponent(code)}/delivery-fee`, "POST", { delivery_fee: fee, delivery_receipt_url: receiptUrl });
}

export type Post = { id: string; title: string; body: string; excerpt: string | null; title_en: string | null; body_en: string | null; excerpt_en: string | null; tag: string; product_id: string | null; image_url: string | null; product_ids: string[]; created_at: string };

export function getPosts(): Promise<Post[]> {
  return apiGet<Post[]>("/posts");
}

export type PostDetail = Post & { products: Array<{ id: string; name: string; name_en: string | null; price: number; image_url: string | null }> };

export function getPost(id: string): Promise<PostDetail> {
  return apiGet<PostDetail>(`/posts/${encodeURIComponent(id)}`);
}

export function getTrending(): Promise<Post[]> {
  return apiGet<Post[]>("/posts/trending");
}

export function recordPostView(id: string): Promise<{ recorded: boolean }> {
  return apiPost<{ recorded: boolean }>(`/posts/${encodeURIComponent(id)}/view`, {});
}

export type Need = "diet" | "muscle" | "diabetes" | "allergy_free" | "low_sugar";

export function getPreference(): Promise<{ needs: Need[] } | null> {
  return apiGet<{ needs: Need[] } | null>("/preferences");
}

export function savePreference(needs: Need[]): Promise<{ needs: Need[] }> {
  return apiPut<{ needs: Need[] }>("/preferences", { needs });
}

export type Recommendation = { id: string; name: string; name_en: string | null; category_id: string; price: number; image_url: string | null };

export function getRecommendations(): Promise<Recommendation[]> {
  return apiGet<Recommendation[]>("/products/recommendations");
}

export function adminCreatePost(input: { title: string; body: string; excerpt?: string | null; title_en?: string | null; body_en?: string | null; excerpt_en?: string | null; tag: string; product_id?: string | null; image_url?: string | null; product_ids?: string[] }): Promise<{ id: string }> {
  return adminMutate<{ id: string }>("/admin/posts", "POST", input);
}

export type AdminPost = { id: string; title: string; body: string; excerpt: string | null; title_en: string | null; body_en: string | null; excerpt_en: string | null; tag: string; product_id: string | null; image_url: string | null; product_ids: string[]; deleted_at: string | null; created_at: string };

export function adminListPosts(): Promise<AdminPost[]> {
  return apiGet<AdminPost[]>("/admin/posts");
}

export function adminUpdatePost(id: string, input: { title: string; body: string; excerpt?: string | null; title_en?: string | null; body_en?: string | null; excerpt_en?: string | null; tag: string; product_id?: string | null; image_url?: string | null; product_ids?: string[] }): Promise<{ id: string }> {
  return adminMutate<{ id: string }>(`/admin/posts/${encodeURIComponent(id)}`, "PUT", input);
}

export function adminDeletePost(id: string): Promise<{ id: string }> {
  return adminMutate<{ id: string }>(`/admin/posts/${encodeURIComponent(id)}`, "DELETE");
}

export function adminRestorePost(id: string): Promise<{ id: string }> {
  return adminMutate<{ id: string }>(`/admin/posts/${encodeURIComponent(id)}/restore`, "POST");
}

// --- QRIS (public cart flow) ---

export type ThanksData = {
  order_id?: string;
  unique_code: string;
  nominal: number;
  paid_amount: number | null;
  paid_at?: string | null;
  queue_date?: string | null;
  queue_no?: number | null;
  donation_consent: boolean;
  qr_url: string | null;
  status: string;
  mode?: string;
  scheduled_at?: string | null;
  delivery_method?: string;
  delivery_address?: string | null;
  delivery_fee?: number | null;
  delivery_receipt_url?: string | null;
  cancel_reason?: string | null;
};

export function generateCode(donationConsent = false, turnstileToken = "", honeypot = ""): Promise<{ order_id: string; unique_code: string; qr_url: string; nominal: number }> {
  return apiPost<{ order_id: string; unique_code: string; qr_url: string; nominal: number }>("/orders/generate-code", { donation_consent: donationConsent, turnstile_token: turnstileToken, website: honeypot });
}

export function getThanks(ref: string): Promise<ThanksData> {
  return apiGet<ThanksData>(`/thanks?ref=${encodeURIComponent(ref)}`);
}

export type HistoryOrder = {
  id: string; unique_code: string; total_amount: number; paid_amount: number | null;
  status: string; parent_code: string | null; donation_consent: boolean; created_at: string;
  delivery_method: string; delivery_fee: number | null;
  delivery_address?: string | null; mode?: string; scheduled_at?: string | null;
  paid_at?: string | null; queue_date?: string | null; queue_no?: number | null;
  cancel_reason?: string | null; delivery_receipt_url?: string | null;
  items: Array<{ product_id: string; name: string; name_en: string | null; quantity: number }>;
};

export function getMyOrders(status?: string): Promise<HistoryOrder[]> {
  return apiGet<HistoryOrder[]>(status === undefined ? "/orders/mine" : `/orders/mine?status=${encodeURIComponent(status)}`);
}

export function topupOrder(code: string): Promise<{ order_id: string; unique_code: string; qr_url: string; nominal: number }> {
  return apiPost<{ order_id: string; unique_code: string; qr_url: string; nominal: number }>(`/orders/${encodeURIComponent(code)}/topup`, {});
}
