<div align="center">
  <img src="frontend/public/brand/logo-lockup-light.png" alt="Serenity" width="320" />

  **Serenity — Healthy Pre-Order**

  ![Vite 8](https://img.shields.io/badge/Vite-8-93c572) ![React 19](https://img.shields.io/badge/React-19-3f6f3c) ![Hono](https://img.shields.io/badge/Hono-API-93c572) ![PostgreSQL 15](https://img.shields.io/badge/PostgreSQL-15-3f6f3c)

  Language: [Indonesia](README.md) · **English** · [中文](README.zh-CN.md)
</div>

Healthy food ordering and pre-order app; mains, healthy desserts, and healthy drinks in one menu, complete with nutrition and allergen info. Payment via quasi-static QRIS (manual admin verification).

## Key Features

- **Landing & Personalization** - pixel-bakery hero, Recommendations (need preferences + best-sellers), Reading picks (`/funfact`, `/posts/:id`), and `/faq`.
- **Menu & Product detail** - responsive 1→2→3 column grid + category/tag filters, nutrition (calories, protein, carbs, fat, fiber, sugar) + allergens (peanut, milk, gluten, egg, seafood, soy), bilingual ID/EN.
- **Cart** - portions, notes, Instant/Scheduled mode, pickup/delivery (map-based address via Leaflet/OSM), and optional contact details.
- **QRIS checkout** - Cloudflare Turnstile + honeypot + idempotency key, unique code + exact nominal + QR, status polling; `/thanks`, `/status/:code`, and `/riwayat` are session-bound (ADR-0001).
- **Admin** - session login (lockout + audit), product management, pending list/delivery fee/cancellation, Mark Paid (`paid_amount`), fulfillment `paid → preparing → ready → done`. On branch `feature/stage-2-3-hardening` (`b9a25e1`), includes **Stock/Recipe** (Stage 2) and **Finance** (Stage 3) tabs (not yet deployed to production baseline `a8370de`).
- **Security** - session/CSRF/rate-limit/audit log; write-only PII + 30-day TTL; fail-fast `INTERNAL_KEY` check outside development.

## Tech Stack

| Layer | Technology |
|---|---|
| Frontend | [Vite](https://vite.dev) 8 + [React](https://react.dev) 19 + React Compiler, react-router, native fetch, pixel-bakery CSS tokens (`DESIGN.md`), npm |
| Backend | Node 22 + [Hono](https://hono.dev) + strict TypeScript, `pg` Pool (parameterized), `zod`, `node --test` |
| Database | [PostgreSQL](https://www.postgresql.org) 15+ (numbered migrations + lock + checksum) |
| Payment | Quasi-static QRIS (no gateway) |
| Deploy | [Azure](https://azure.microsoft.com): Static Web Apps + Container Apps + PG Flexible + ACR + Key Vault |

## Directory Structure

```
serenity/
├── frontend/
│   ├── src/
│   │   ├── components/            # Header, FilterBar, ProductCard, LandingCard, Icon, Footer, LocationPicker, toggles, ErrorBoundary
│   │   ├── pages/                 # Landing, Menu, Detail, Cart, Checkout, Thanks, Status, History, FunFact, Faq, PostDetail, Admin, NotFound (+ *.test.tsx)
│   │   ├── pixel/ & fx/           # ASCII->SVG sprites + sound feedback
│   │   ├── i18n/                  # ID/EN dictionaries
│   │   ├── services/api.ts        # fetch wrapper + api.test.ts
│   │   └── theme-*.css            # pixel-bakery tokens (load order in main.tsx)
│   └── index.html
├── backend/
│   ├── src/
│   │   ├── routes/                # menu, cart, orders, qris, posts, recommend, internal, admin.ts
│   │   ├── services/              # menu, cart, orders, adminAuth, turnstile, idempotency, inventoryReservations, accounting, contact, recommend
│   │   ├── repos/                 # products, inventory, accounting
│   │   ├── db/{pool,redis}.ts     # PG pool + fail-open Redis
│   │   └── middleware/{csrf,security}.ts
│   ├── migrations/                # 001–033 (*.sql + *.down.sql; 001–031 on production a8370de) + seed_*.sql
│   ├── scripts/migrate.js         # numbered runner + lock + checksum
│   └── tests/                     # 30 node --test files (admin, cart, orders, qris, inventory, accounting, security, e2e…)
├── infra/                         # azure.sh (provisioning), db-roles.sql (2-role), pii-ttl.sql, restore-test.sh
├── .github/workflows/deploy.yml   # CI: lint → verify → acr build → migrate → rollout → SWA
└── README.md
```

Browse the code: [frontend](frontend/) · [backend](backend/) · [infra](infra/) · [CI deploy](.github/workflows/deploy.yml)

## Run (Development)

Prerequisites: Node.js 22+, PostgreSQL 15+, Redis (optional, fail-open rate-limit / `RATE_LIMIT_STORE=memory`).

```bash
# Database
createdb serenity

# Backend (:3000) — create backend/.env (see docs/env-reference.md)
cd backend/
npm ci
npm run migrate
psql "$DATABASE_URL" -f migrations/seed_dev.sql   # optional
npm run dev

# Frontend (:5173), other terminal
cd frontend/
npm install
npm run dev   # VITE_API_URL defaults to http://localhost:3000/api/v1
```

Verify: `npm test` (30 backend `node --test` files, 33 frontend Vitest files) + `tsc` + lint.

## License

`MIT LICENSE` (Copyright © 2026 Serenity).
