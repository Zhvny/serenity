<div align="center">
  <img src="frontend/public/brand/logo-lockup-light.png" alt="Serenity" width="320" />

  **Serenity — 健康预订**

  ![Vite 8](https://img.shields.io/badge/Vite-8-93c572) ![React 19](https://img.shields.io/badge/React-19-3f6f3c) ![Hono](https://img.shields.io/badge/Hono-API-93c572) ![PostgreSQL 15](https://img.shields.io/badge/PostgreSQL-15-3f6f3c)

  语言: [Indonesia](README.md) · [English](README.en.md) · **中文**
</div>

健康食品订购与预订应用；主食、健康甜点、健康饮品集中在一个菜单中，并附营养成分与过敏原信息。通过准静态 QRIS 付款（管理员人工核验）。

## 主要功能

- **首页与个性化推荐** - pixel-bakery 主视觉、推荐菜单（需求偏好 + 畅销商品）、精选文章（`/funfact`、`/posts/:id`）及 `/faq`。
- **菜单与商品详情** - 1→2→3 列响应式网格 + 分类/标签筛选、营养成分（热量、蛋白质、碳水、脂肪、纤维、糖）+ 过敏原（花生、牛奶、麸质、鸡蛋、海鲜、大豆），支持印尼语/英语双语。
- **购物车** - 份量、备注、即时/预约模式、自取/配送（Leaflet/OSM 地图选址）及可选联系方式。
- **QRIS 结账** - Cloudflare Turnstile + 蜜罐 + 幂等键、唯一付款码 + 精确金额 + 二维码、状态轮询；`/thanks`、`/status/:code` 与 `/riwayat` 绑定会话（ADR-0001）。
- **管理后台** - 会话登录（锁定 + 审计）、商品管理、待处理订单/配送费/取消订单、标记已付（`paid_amount`）、履约流程 `paid → preparing → ready → done`。`feature/stage-2-3-hardening` 分支（`b9a25e1`）另含**库存/配方**（Stage 2）与**财务**（Stage 3）标签页（尚未部署至生产基线 `a8370de`）。
- **安全** - 会话/CSRF/限流/审计日志；PII 只写不读 + 30 天 TTL；非开发环境强制校验 `INTERNAL_KEY`。

## 技术栈

| 层 | 技术 |
|---|---|
| 前端 | [Vite](https://vite.dev) 8 + [React](https://react.dev) 19 + React Compiler、react-router、原生 fetch、pixel-bakery CSS 变量（`DESIGN.md`）、npm |
| 后端 | Node 22 + [Hono](https://hono.dev) + 严格 TypeScript、`pg` 连接池（参数化查询）、`zod`、`node --test` |
| 数据库 | [PostgreSQL](https://www.postgresql.org) 15+（编号迁移 + 锁 + 校验和） |
| 支付 | 准静态 QRIS（无支付网关） |
| 部署 | [Azure](https://azure.microsoft.com)：Static Web Apps + Container Apps + PG Flexible + ACR + Key Vault |

## 目录结构

```
serenity/
├── frontend/
│   ├── src/
│   │   ├── components/            # Header、FilterBar、ProductCard、LandingCard、Icon、Footer、LocationPicker、toggles、ErrorBoundary
│   │   ├── pages/                 # Landing、Menu、Detail、Cart、Checkout、Thanks、Status、History、FunFact、Faq、PostDetail、Admin、NotFound（+ *.test.tsx）
│   │   ├── pixel/ & fx/           # ASCII->SVG 像素精灵 + 音效反馈
│   │   ├── i18n/                  # 印尼语/英语词典
│   │   ├── services/api.ts        # fetch 封装 + api.test.ts
│   │   └── theme-*.css            # pixel-bakery 样式变量（在 main.tsx 中按序加载）
│   └── index.html
├── backend/
│   ├── src/
│   │   ├── routes/                # menu、cart、orders、qris、posts、recommend、internal、admin.ts
│   │   ├── services/              # menu、cart、orders、adminAuth、turnstile、idempotency、inventoryReservations、accounting、contact、recommend
│   │   ├── repos/                 # products、inventory、accounting
│   │   ├── db/{pool,redis}.ts     # PG 连接池 + 降级 Redis
│   │   └── middleware/{csrf,security}.ts
│   ├── migrations/                # 001–033（*.sql + *.down.sql；生产基线 a8370de 为 001–031）+ seed_*.sql
│   ├── scripts/migrate.js         # 编号迁移执行器 + 锁 + 校验和
│   └── tests/                     # 30 个 node --test 文件（admin、cart、orders、qris、inventory、accounting、security、e2e…）
├── infra/                         # azure.sh（资源开通）、db-roles.sql（双角色）、pii-ttl.sql、restore-test.sh
├── .github/workflows/deploy.yml   # CI：lint → verify → acr 构建 → 迁移 → 滚动发布 → SWA
└── README.md
```

浏览代码: [frontend](frontend/) · [backend](backend/) · [infra](infra/) · [CI deploy](.github/workflows/deploy.yml)

## 运行（开发）

前置要求：Node.js 22+、PostgreSQL 15+、Redis（可选，支持限流降级或 `RATE_LIMIT_STORE=memory`）。

```bash
# 数据库
createdb serenity

# 后端（:3000）— 创建 backend/.env（参考 docs/env-reference.md）
cd backend/
npm ci
npm run migrate
psql "$DATABASE_URL" -f migrations/seed_dev.sql   # 可选
npm run dev

# 前端（:5173），另一个终端
cd frontend/
npm install
npm run dev   # VITE_API_URL 默认为 http://localhost:3000/api/v1
```

验证：`npm test`（30 个后端 `node --test` 测试文件、33 个前端 Vitest 测试文件）+ `tsc` + lint。

## 许可证

`MIT LICENSE`（Copyright © 2026 Serenity）。
