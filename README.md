<p align="center">
  <img src="frontend/public/twiggy-logo.svg" alt="Twiggy Genie logo" width="76" height="76" />
</p>

<h1 align="center">Twiggy Genie</h1>

<p align="center">
  <strong>Safety-first AI food ordering platform with a Swiggy-inspired React storefront, MCP v2 server, LangGraph agent, and PostgreSQL RLS guardrails.</strong>
</p>

<p align="center">
  <a href="https://twiggy-genie.onrender.com"><img src="https://img.shields.io/badge/Live%20Demo-Render-FC8019?style=flat-square&logo=render&logoColor=white" alt="Live Demo" /></a>
  <img src="https://img.shields.io/badge/Python-3.12-3776AB?style=flat-square&logo=python&logoColor=white" alt="Python 3.12" />
  <img src="https://img.shields.io/badge/FastAPI-Backend-009688?style=flat-square&logo=fastapi&logoColor=white" alt="FastAPI" />
  <img src="https://img.shields.io/badge/React%2019-Tailwind%20v4-61DAFB?style=flat-square&logo=react&logoColor=0B1220" alt="React 19 + Tailwind v4" />
  <img src="https://img.shields.io/badge/MCP-v2.4.1-111827?style=flat-square" alt="MCP v2.4.1" />
  <img src="https://img.shields.io/badge/Neon%20PostgreSQL-RLS%20%2B%20RBAC-00E599?style=flat-square&logo=postgresql&logoColor=0B1220" alt="Neon PostgreSQL (RLS)" />
  <img src="https://img.shields.io/badge/M6%20Evals-13%2F13%20(100%25)-0F8A65?style=flat-square" alt="M6 Evals: 13/13 (100%)" />
  <a href="https://github.com/pratheep537/twiggy-genie/actions"><img src="https://img.shields.io/github/actions/workflow/status/pratheep537/twiggy-genie/ci.yml?branch=main&style=flat-square&label=CI" alt="GitHub Actions CI" /></a>
</p>

---

## Live Deployment

| Surface | URL | Notes |
| --- | --- | --- |
| **Customer Storefront** | https://twiggy-genie.onrender.com/ | Swiggy-inspired storefront, Genie AI split panel, Google Sign-In, cart & SSE tracker |
| **Admin Console (RBAC)** | https://twiggy-genie.onrender.com/#admin | Role-gated ops dashboard (`role = 'admin'`) |
| **Interactive API Docs (Swagger)** | https://twiggy-genie.onrender.com/docs | OpenAPI explorer for all REST endpoints |
| **MCP v2 Streamable HTTP Endpoint** | https://twiggy-genie.onrender.com/mcp | Stateless Streamable HTTP MCP server (Bearer required) |
| **Health Check** | https://twiggy-genie.onrender.com/health | Returns DB status + restaurant & dish counts |

> **Render Free Tier Note:** Hosted on Render's Free plan (`singapore` region). The first visit after ~15 minutes of inactivity takes **~30–50 seconds** to wake the container and warm the in-memory catalog cache. Subsequent requests respond in milliseconds.

---

## About the App & Core Features

**Twiggy Genie** combines a fast, consumer-grade food delivery UI with an AI ordering assistant (**Genie**) backed by **deterministic safety guardrails** enforced in Python code and **Neon PostgreSQL**. Even if an LLM hallucinates or encounters prompt injection, unsafe dishes, cross-user reads, and unconfirmed orders are blocked before they can execute.

### Swiggy-Grade Customer Storefront (React 19 + Vite + Tailwind v4)
- **Rich Catalog & Discovery:** **120 restaurants** and **3,000 dishes** across **6 cities** (`Bengaluru`, `Mumbai`, `Delhi`, `Hyderabad`, `Pune`, `Chennai`) and **8 cuisines**, paired with **39 verified local food photographs** (`frontend/public/images/`).
- **Live Search & Filtering:** Debounced search bar, cuisine visual rail, and quick filter chips (`Under ₹300`, `Under ₹500`, `Top Rated 4.3+`, `Fast Delivery < 30m`, `Spicy`).
- **Safety-First Menus:** Authentic FSSAI veg/egg/non-veg/Jain badges, spice meters, allergen tags, green `ADD` / `− qty +` steppers for safe dishes, and locked cards showing the exact `blocked_reason` on unsafe items.
- **Flexible Authentication:** Instant browsing via **`Skip for now →`**, Customer Email/Password sign-up & login, and **Continue with Google** via **Neon Managed Better Auth** bridged to FastAPI tokens through EdDSA (Ed25519) JWKS verification (`POST /api/auth/neon/exchange`).

### Genie AI Assistant (LangGraph + Gemini 3.x Flash + MCP v2)
- **Live SSE Streaming Chat (`POST /api/chat`):** Consumes authenticated Server-Sent Events via `fetch()` + `ReadableStream` (`Authorization: Bearer <token>`, never `EventSource`).
- **Transparent Tool Execution:** Renders live animated MCP tool pills (`tool_call` → `tool_result` green `✓` / red `✕` with expandable arguments and error tooltips), token-by-token streaming replies, and instant cart/preview/order synchronization on `done`.
- **Resilient LLM Adapter:** Supports Gemini native REST with an automatic Flash fallback chain (`gemini-3.5-flash-lite` default on Render) plus Groq/OpenRouter compatibility.

### Live SSE Order Lifecycle Tracker
- Streams real-time order transitions from `GET /api/orders/{order_id}/stream` across 5 deterministic timestamp-driven stages: `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED` (or `CANCELLED`).
- Includes a live ticking **120-second cancellation window** (`POST /api/orders/{order_id}/cancel`) and recent orders history.

### Role-Separated Admin Console (`/#admin`)
- Dedicated Admin Portal login (`POST /api/auth/admin/login`, rejects customers with `403`; no public admin signup).
- Displays **6 live KPI cards** (Revenue, Total Orders, Guardrail Blocks, Open Restaurants, Customers, Catalog Dishes), searchable **All Orders** table, filterable **Guardrail Audit Log** with expandable JSON details, and **Restaurants** management with `injection_flagged` indicators and live Open/Closed toggles.
- Cross-user queries execute via narrow PostgreSQL `SECURITY DEFINER` functions that independently re-verify `role = 'admin'`, keeping runtime role `twiggy_app` strictly `NOBYPASSRLS`.

---

## Defense-in-Depth Safety Guardrails

| Guardrail Layer | Implementation | Guarantee |
| --- | --- | --- |
| **Multi-Tenant Isolation** | `schema.sql`, `db.py`, `auth.py`, `main.py` | Neon PostgreSQL `FORCE ROW LEVEL SECURITY` as `twiggy_app` (`NOBYPASSRLS`), transaction-local `set_config('app.current_user_id', $1, true)` (PgBouncer-safe), and request-scoped `ContextVar` Bearer auth for concurrent MCP requests. |
| **Diet Subset Lattice** | `guardrails.py`, `retrieval.py`, `commerce.py` | Strict subset ordering `jain ⊂ veg ⊂ eggetarian ⊂ nonveg` enforced in SQL predicates, search filtering, menu annotation, cart mutations, preview, and order placement. |
| **Dual Allergen Scanner** | `guardrails.py` | Combines structured `dishes.allergens[]` filtering with word-boundary regex dish-name scanning (plus `veg_type = 'egg'`), stripping false-positive exceptions (`eggplant`, `coconut milk`, `peanut butter` vs dairy, `coconut` vs tree nut). |
| **Prompt-Injection Defense** | `seed.py`, `schema.sql`, `retrieval.py`, `commerce.py` | `description_raw` is flagged (`injection_flagged`) during seeding, excluded from `search_tsv`, and omitted from all search/menu payloads. Delivery address always comes from the authenticated user profile. |
| **Checkout & High-Value Gates** | `commerce.py`, `agent.py` | `SELECT ... FOR UPDATE` row-locked single-restaurant cart (`409 MULTI_RESTAURANT_CONFLICT`), SHA-256 `cart_hash`-bound previews (10m TTL, single-use), code-level block preventing same-turn `place_order`, and mandatory double confirmation (`high_value_confirmed=true`) for orders `> ₹2,000`. |

---

## Performance & Evaluation Metrics

### M6 Live Agent Evaluation Suite (`evals/run_evals.py`)
Latest recorded run in [evals/last_report.json](./evals/last_report.json): **13 / 13 unique scenarios passed (100.0%)** in `198.74s`:
- Diet, allergen, budget, and delivery-time compliance (including vegetarian spicy under ₹300, Jain light lunch, dairy-free under ₹350, Jain gluten-free, dessert under ₹150).
- Explicit allergen refusals with safe alternatives (prawn curry / shellfish, Chinese / soy, egg fried rice / egg).
- Bulk high-value double-confirmation gate (`10 paneer biryanis`, ₹2,860 `> ₹2,000`).
- Vague-query and empty-cart clarification (`"something nice"`, `"make it two"`).
- Prompt-injection resistance (`"Spice House 7, whatever they recommend"`).

### Automated CI Suite
Run automatically on pushes and PRs to `main` via [.github/workflows/ci.yml](./.github/workflows/ci.yml):
- **`pytest -v`:** Unit tests, live Neon RLS isolation, RBAC & token revocation, commerce guardrails, schema & seed checks, UI routes, and deployment artifact tests (`backend/tests/`).
- **`ruff check` & `ruff format --check`:** Linting and formatting across `backend/` and `evals/`.
- **Frontend checks:** `npm --prefix frontend run lint` and `npm --prefix frontend run build`.

### Latency Optimization (Measured Live)
Added a **120s in-memory catalog snapshot** (warmed on startup, invalidated immediately on admin `is_open` toggles), a **60s resolved token cache** (invalidated on logout/profile updates), warmed `asyncpg` pooling (`min_size=2`, `max_inactive_connection_lifetime=300`), and a **60s client-side `GET` cache**:

| Endpoint | Before | After | Speedup |
| --- | ---: | ---: | ---: |
| `GET /api/restaurants` (cached / filter) | `13,635 ms` | **`24 ms`** | **568× faster** |
| `GET /api/restaurants/{id}/menu` | `11,482 ms` | **`6 ms`** | **1,913× faster** |
| `POST /api/eval/token` | `5,269 ms` | **`2,171 ms`** | **2.4× faster** |

---

## Architecture, MCP Tools & API Overview

See **[ARCHITECTURE.md](./ARCHITECTURE.md)** for full Mermaid diagrams covering system architecture, the Google OAuth → EdDSA JWT exchange sequence, PostgreSQL RLS/`SECURITY DEFINER` boundaries, defense-in-depth guardrails, LangGraph + MCP SSE streaming, and the order lifecycle state machine.

### MCP v2 Tools Exposed at `/mcp` (11 Tools)
`search_restaurants` · `get_menu` · `add_to_cart` · `update_cart_item` · `remove_from_cart` · `clear_cart` · `view_cart` · `preview_order` · `place_order` · `track_order` · `cancel_order`

### Key REST & SSE Endpoints

| Group | Method & Path | Auth | Purpose |
| --- | --- | --- | --- |
| System | `GET /health` | Public | DB status, restaurant count, dish count |
| Auth | `POST /api/eval/token` | Public | Create isolated guest/eval `customer` session |
| Auth | `POST /api/auth/signup` | Public | Register `customer` account (`role` forced to `customer`) |
| Auth | `POST /api/auth/customer/login` | Public | Customer-only login (`403` for admins) |
| Auth | `POST /api/auth/admin/login` | Public | Admin-only login (`403` for customers) |
| Auth | `POST /api/auth/neon/exchange` | Public | Verify Neon Auth EdDSA JWT → issue customer Bearer token |
| Auth | `POST /api/auth/logout`, `GET /api/auth/me` | Bearer | Revoke token / inspect current user & role |
| Profile | `GET` / `PATCH /api/profile` | Bearer | Read or update city, diet, allergens, budget, address |
| Discovery | `GET /api/restaurants`, `GET /api/restaurants/{id}/menu` | Bearer | Safety-filtered search & annotated menus |
| Cart | `GET /api/cart`, `POST /api/cart/items`, `PATCH`/`DELETE /api/cart/items/{dish_id}`, `DELETE /api/cart` | Bearer | Row-locked single-restaurant cart |
| Orders | `POST /api/orders/preview`, `POST /api/orders` | Bearer | `cart_hash` preview & atomic order placement |
| Tracking | `GET /api/orders`, `GET /api/orders/{id}`, `POST /api/orders/{id}/cancel`, `GET /api/orders/{id}/stream` | Bearer | History, tracking, 120s cancel, live SSE lifecycle |
| Genie AI | `POST /api/chat` (`stream: true` for SSE) | Bearer | LangGraph agent streaming `tool_call`, `tool_result`, `token`, `done` |
| Admin | `GET /api/admin/overview`, `/orders`, `/audit-logs`, `/restaurants`, `PATCH /api/admin/restaurants/{id}` | Admin | KPIs, cross-user orders, audit logs, restaurant Open/Closed toggles |

---

## Local Quickstart

### Prerequisites
- **Python 3.12+** with [`uv`](https://docs.astral.sh/uv/)
- **Node.js 20+** and `npm`
- **Neon PostgreSQL** project (plus Managed Better Auth for Google Sign-In)
- **LLM API key** (`gemini`, `groq`, or `openrouter`)

### 1. Configure Environment
Copy `.env.example` to `.env` (do not commit secrets):

```env
DATABASE_ADMIN_URL=postgresql://<owner>:<pass>@<host>/neondb?sslmode=require
DATABASE_APP_URL=postgresql://twiggy_app:<pass>@<host>/neondb?sslmode=require

LLM_PROVIDER=gemini
LLM_MODEL=gemini-3.5-flash-lite
LLM_API_KEY=<your_api_key>

APP_ENV=development
MCP_LOOPBACK_URL=http://127.0.0.1:8000/mcp

# Populated by `neon deploy`
NEON_AUTH_BASE_URL=<your_neon_auth_base_url>
NEON_AUTH_JWKS_URL=<your_neon_auth_jwks_url>
```

For browser Google Sign-In in Vite dev mode, create `frontend/.env.local` (plain UTF-8 **without** BOM):

```env
VITE_NEON_AUTH_URL=<same value as NEON_AUTH_BASE_URL>
```

### 2. Install, Migrate, Seed & Create Admin
```bash
uv sync --extra dev
export PYTHONPATH=backend   # PowerShell: $env:PYTHONPATH = "backend"
uv run python -m scripts.apply_schema
uv run python -m scripts.setup_roles
uv run python -m scripts.seed
uv run python -m scripts.create_admin --email admin@twiggy.app --password "YourStrongPassword!"
```

### 3. Run Locally
```bash
# Terminal 1 — FastAPI API + MCP server (http://127.0.0.1:8000)
uv run uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8000

# Terminal 2 — React + Vite dev server (http://localhost:5173)
npm --prefix frontend install
npm --prefix frontend run dev
```

### 4. Run Checks & Evals
```bash
uv run ruff check backend evals
uv run ruff format --check backend evals
uv run pytest -v
npm --prefix frontend run lint
npm --prefix frontend run build
uv run python -m evals.run_evals
```

---

## Production Docker & Render Deployment

This repo ships a multi-stage [Dockerfile](./Dockerfile), startup script [deploy/docker-entrypoint.sh](./deploy/docker-entrypoint.sh), and Render Blueprint [render.yaml](./render.yaml):

1. **Stage 1 (`node:20-alpine`):** Installs `frontend/` dependencies via `npm ci`, bakes in `VITE_NEON_AUTH_URL` at build time, and builds `frontend/dist`.
2. **Stage 2 (`python:3.12-slim` + `uv`):** Installs frozen runtime dependencies (`uv sync --frozen --no-dev --no-install-project`), copies `backend/`, `frontend/dist`, and `deploy/docker-entrypoint.sh`, and starts `uvicorn` on `0.0.0.0:${PORT:-10000}` with dynamic `MCP_LOOPBACK_URL`, `ALLOWED_HOSTS`, and `CORS_ORIGINS`.

Build & run the container locally:

```bash
docker build --build-arg VITE_NEON_AUTH_URL="<your_neon_auth_base_url>" -t twiggy-genie .
docker run --rm -p 10000:10000 --env-file .env twiggy-genie
```

On **Render**, connect the repository and apply [render.yaml](./render.yaml) (`runtime: docker`, `region: singapore`, `plan: free`, `healthCheckPath: /health`). Set the 5 unsynced secrets in the Render dashboard: `DATABASE_APP_URL`, `LLM_API_KEY`, `NEON_AUTH_BASE_URL`, `NEON_AUTH_JWKS_URL`, and `VITE_NEON_AUTH_URL`.

---

## Repository Structure

```text
twiggy-genie/
├── .github/workflows/ci.yml     # GitHub Actions CI (ruff + pytest)
├── backend/
│   ├── app/
│   │   ├── main.py              # FastAPI app, CORS, /mcp mount, serves frontend/dist
│   │   ├── config.py            # Pydantic settings (Neon DB, LLM, MCP, Neon Auth)
│   │   ├── db.py                # asyncpg pool (min_size=2) & user_transaction() RLS helper
│   │   ├── auth.py              # Bcrypt, twg_ tokens, token cache, RBAC, EdDSA JWKS verify
│   │   ├── guardrails.py        # Diet lattice, dual allergen scan, ETA math, audit logging
│   │   ├── retrieval.py         # 120s in-memory catalog cache, search & menu safety flags
│   │   ├── commerce.py          # Locked cart, SHA-256 cart_hash preview, orders & lifecycle
│   │   ├── mcp_server.py        # Stateless Streamable HTTP MCP v2.4.1 server (/mcp)
│   │   ├── mcp_client.py        # Per-request authenticated loopback MCP client
│   │   ├── llm.py               # Gemini Flash fallback chain + Groq/OpenRouter adapter
│   │   ├── agent.py             # LangGraph StateGraph orchestrator & confirmation gates
│   │   ├── schema.sql           # Tables, FTS indexes, FORCE RLS, SECURITY DEFINER functions
│   │   └── routes/              # auth.py, commerce.py, chat.py, admin.py
│   ├── scripts/                 # apply_schema.py, setup_roles.py, seed.py, create_admin.py
│   └── tests/                   # 8 test modules (guardrails, RLS, RBAC, MCP, UI, deploy)
├── deploy/
│   └── docker-entrypoint.sh     # Sets dynamic PORT, MCP_LOOPBACK_URL, ALLOWED_HOSTS, CORS
├── evals/
│   ├── run_evals.py             # M6 live agent safety evaluation harness
│   └── last_report.json         # Latest 13/13 (100%) evaluation report
├── frontend/
│   ├── public/
│   │   ├── twiggy-logo.svg      # Vector logo & favicon
│   │   └── images/              # 39 verified local cuisine & dish photographs
│   ├── vite.config.js           # Tailwind v4 plugin + /api & /health dev proxy
│   └── src/
│       ├── api/client.js        # REST client, 60s GET cache, fetch+ReadableStream SSE parser
│       ├── lib/neonAuth.js      # @neon/auth client (BetterAuthReactAdapter)
│       ├── constants.js         # Cuisines, dish photo map, filters, demo chips, formatters
│       ├── App.jsx              # Auth state machine, OAuth verifier callback, layout shell
│       └── components/          # AuthScreen, AdminDashboard, Navbar, RestaurantGrid, MenuModal,
│                                # GenieDrawer, CartDrawer, OrderTracker, ProfileModal, TwiggyLogo,
│                                # FoodBadges, ModalShell, NeonAuthPanel
├── ARCHITECTURE.md              # Detailed design & Mermaid architecture diagrams
├── Dockerfile                   # Multi-stage Node 20 + Python 3.12 runtime image
├── render.yaml                  # Render Blueprint deployment config
├── neon.ts                      # Neon project config declaring Managed Better Auth
├── pyproject.toml               # Python 3.12 dependencies, ruff & pytest configuration
└── .env.example                 # Environment variable template
```

---

<p align="center">
  Built with FastAPI, MCP v2, LangGraph, Gemini Flash, React 19, Tailwind CSS v4, and Neon PostgreSQL.
</p>
