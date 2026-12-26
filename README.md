# Twiggy Genie

**AI-powered food delivery with deterministic safety guardrails, MCP tooling, PostgreSQL RLS, separate Customer/Admin RBAC, Neon Managed Better Auth (Google + Email), and live SSE streaming.**

Twiggy Genie pairs a Swiggy-inspired **React + Vite + Tailwind CSS v4** storefront with a **FastAPI** commerce API, a mounted stateless **Streamable HTTP MCP server**, a **LangGraph** Genie agent, and **Neon PostgreSQL** with strict transaction-local Row-Level Security (RLS). All safety invariants—diet rules, allergen dual-scanning, prompt-injection stripping, cart-hash confirmation, and high-value order double confirmation—are enforced in code and PostgreSQL, never delegated solely to LLM prompts.

---

## Key Features

- **Swiggy-Inspired Storefront (`frontend/`):**
  - Sticky navigation bar with active city & safety profile pill, debounced global search, live cart count badge, active order indicator, and **Ask Genie ✨** toggle.
  - Hero banner with live `/health` stats, scrollable cuisine category cards, and quick filter chips (`Under ₹300`, `Top Rated 4.3+`, `Fast Delivery < 30m`, `Spicy`).
  - Full menu modal displaying FSSAI-style veg/egg/non-veg/Jain badges, spice meters, allergen tags, green `ADD` / `− qty +` steppers for safe dishes, and locked red `blocked_reason` cards for unsafe dishes.
  - Cart drawer with single-restaurant conflict handling, server-verified `preview_order`, and a mandatory double-confirmation checkbox for orders **> ₹2,000**.
- **Live SSE Genie AI Split Panel (`POST /api/chat`):**
  - Consumes authenticated Server-Sent Events via `fetch()` + `ReadableStream` (`Authorization: Bearer <token>`—never `EventSource`).
  - Live animated MCP tool call pills (`tool_call` → `tool_result` green `✓` / red `✕` with expandable args & error details), token-by-token streaming, and automatic cart/preview/order synchronization on `done`.
  - Built-in demo chips for spicy veg filtering, bulk `> ₹2,000` orders, allergen blocking (`prawn curry`), and prompt-injection defense (`Spice House 7`).
- **Live SSE Order Tracker (`GET /api/orders/{order_id}/stream`):**
  - Real-time 5-step progress tracker (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED` or `CANCELLED`) with a ticking 120-second free-cancellation countdown and recent orders history.
- **Separate Customer & Admin Logins + RBAC:**
  - Dedicated **Customer Login** (email/password signup & login, **Continue with Google** via Neon Managed Better Auth, plus **Try Guest Demo** presets) and **Admin Portal** (sign-in only, also accessible at `/#admin`).
  - Full **Admin Console** (`role = 'admin'`): overview KPIs (revenue, orders, guardrail blocks, open restaurants, customers), searchable All Orders table, filterable Guardrail Audit Log with expandable JSON details, and Restaurants list highlighting `injection_flagged` entries with live Open/Closed toggles.
- **Deterministic Safety & Security:**
  - Strict diet lattice: `jain < veg < eggetarian < nonveg`.
  - Dual-layer allergen scanning (structured `allergens[]` + word-boundary dish-name regex with false-positive exception stripping such as `eggplant` and `coconut milk`).
  - Prompt-injection hygiene (`description_raw` excluded from search vectors and API payloads).
  - Row-Level Security (`FORCE ROW LEVEL SECURITY`) with least-privilege `twiggy_app` (`NOBYPASSRLS`) and `SECURITY DEFINER` admin functions that re-verify `role = 'admin'` inside PostgreSQL.

---

## Project Structure

```text
twiggy-genie/
├── backend/
│   ├── app/
│   │   ├── main.py              # FastAPI entrypoint, CORS, /mcp mount, serves frontend/dist
│   │   ├── config.py            # Pydantic settings (Neon DB, LLM, MCP, Neon Auth URLs)
│   │   ├── db.py                # asyncpg pool (PgBouncer-safe) & user_transaction() RLS helper
│   │   ├── auth.py              # Bcrypt, twg_ tokens, ContextVar, RBAC, Neon EdDSA JWT verification
│   │   ├── guardrails.py        # Diet lattice, dual allergen scan, ETA math, audit logging
│   │   ├── retrieval.py         # Safety-first FTS catalogue search & annotated menu loader
│   │   ├── commerce.py          # Locked cart, SHA-256 cart_hash preview, atomic orders & lifecycle
│   │   ├── mcp_server.py        # Official MCP SDK v2.4.1 stateless Streamable HTTP server (/mcp)
│   │   ├── mcp_client.py        # Per-request authenticated loopback MCP client
│   │   ├── llm.py               # Gemini (with fallback chain) & Groq/OpenRouter adapter
│   │   ├── agent.py             # LangGraph StateGraph orchestrator & confirmation gates
│   │   ├── schema.sql           # Tables, FTS indexes, RLS policies, SECURITY DEFINER functions
│   │   └── routes/
│   │       ├── auth.py          # /api/eval/token, /api/auth/*, /api/auth/neon/exchange, /api/profile
│   │       ├── commerce.py      # /api/restaurants, /api/cart, /api/orders & SSE /stream
│   │       ├── chat.py          # /api/chat (JSON & SSE) and session inspection
│   │       └── admin.py         # Role-gated /api/admin/* endpoints
│   ├── scripts/
│   │   ├── apply_schema.py      # Idempotent schema migration & twiggy_app grant refresh
│   │   ├── setup_roles.py       # Creates least-privilege NOBYPASSRLS role twiggy_app
│   │   ├── seed.py              # Dataset loader (120 restaurants, 3,000 dishes) & injection flagging
│   │   └── create_admin.py      # CLI/env admin provisioning (no public admin signup)
│   └── tests/                   # Unit + live Neon RLS/RBAC/commerce pytest suite (26 tests)
├── frontend/
│   ├── vite.config.js           # Tailwind v4 plugin + /api & /health dev proxy to :8000
│   └── src/
│       ├── api/client.js        # Auth storage, REST helpers, fetch+ReadableStream SSE parser
│       ├── lib/neonAuth.js      # @neon/auth client (BetterAuthReactAdapter)
│       ├── constants.js         # Cities, diets, allergens, presets, demo chips, formatters
│       ├── App.jsx              # Auth state machine, OAuth callback handler, workspace shell
│       └── components/
│           ├── AuthScreen.jsx      # Dual Customer/Admin portal + Google Sign-In + Guest Demo
│           ├── NeonAuthPanel.jsx   # Direct Neon Managed Better Auth email sign-up/in tester
│           ├── AdminDashboard.jsx  # KPIs, orders, guardrail audit log, restaurant toggles
│           ├── Navbar.jsx          # Sticky header, profile pill, search, cart/orders/Genie CTAs
│           ├── RestaurantGrid.jsx  # Hero, cuisine visual rail, quick filters, safe dish cards
│           ├── MenuModal.jsx       # Dish safety annotations, ADD steppers, locked blocks
│           ├── GenieDrawer.jsx     # Split panel SSE chat with live MCP tool pills
│           ├── CartDrawer.jsx      # Cart editor, preview confirmation, >₹2,000 checkbox
│           ├── OrderTracker.jsx    # Live SSE 5-step tracker & cancellation countdown
│           ├── ProfileModal.jsx    # Demo presets & custom safety profile form
│           ├── FoodBadges.jsx      # Veg/Egg/Non-Veg/Jain icons, spice meter, allergen chips
│           └── ModalShell.jsx      # Native <dialog> wrapper with light-dismiss & scroll lock
├── evals/
│   └── run_evals.py             # Automated safety & agent evaluation harness
├── neon.ts                      # Neon project config declaring Managed Better Auth (auth: true)
├── ARCHITECTURE.md              # Deep system architecture & Mermaid diagrams
├── pyproject.toml               # Python dependencies & ruff/pytest config
└── .env.example                 # Environment variable template
```

---

## Quickstart

### Prerequisites
- Python **3.11+** with [`uv`](https://docs.astral.sh/uv/)
- Node.js **20.19+** (22.20+ recommended for Neon skills) & `npm`
- A **Neon PostgreSQL** project (with Managed Better Auth enabled for Google/Neon Auth login)
- An LLM API key (`gemini`, `groq`, or `openrouter`)

### 1. Environment Configuration
Copy `.env.example` to `.env` and fill in your values (never commit `.env`):

```env
DATABASE_ADMIN_URL=postgresql://<owner>:<pass>@<host>/neondb?sslmode=require
DATABASE_APP_URL=postgresql://twiggy_app:<pass>@<host>/neondb?sslmode=require

LLM_PROVIDER=gemini
LLM_MODEL=gemini-2.5-flash
LLM_API_KEY=<your_api_key>

APP_ENV=development
MCP_LOOPBACK_URL=http://127.0.0.1:8000/mcp

# Populated automatically by `neon deploy`
NEON_AUTH_BASE_URL=<your_neon_auth_base_url>
NEON_AUTH_JWKS_URL=<your_neon_auth_jwks_url>
```

For Vite browser Google Sign-In, create `frontend/.env.local` (UTF-8 **without** BOM):

```env
VITE_NEON_AUTH_URL=<same value as NEON_AUTH_BASE_URL>
```

### 2. Database Setup & Admin Provisioning
```powershell
uv sync --extra dev
$env:PYTHONPATH = "backend"
uv run python -m scripts.apply_schema
uv run python -m scripts.setup_roles
uv run python -m scripts.seed
uv run python -m scripts.create_admin --email admin@twiggy.app --password "YourStrongPassword!"
```

### 3. Optional: Neon Managed Better Auth Setup
```powershell
npm install -g neon@latest
neon init -y --project-id <project-id> --branch production --services postgres,auth
neon deploy
neon neon-auth domain add http://localhost:5173
```

### 4. Run Backend & Frontend
```powershell
# Terminal 1 — FastAPI API + MCP server (http://127.0.0.1:8000)
.venv\Scripts\python.exe -m uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8000

# Terminal 2 — React + Vite dev server (http://localhost:5173)
npm --prefix frontend install
npm --prefix frontend run dev
```

- **Customer Portal / Storefront:** `http://localhost:5173/`
- **Admin Portal:** `http://localhost:5173/#admin`
- **API Docs (Swagger):** `http://127.0.0.1:8000/docs`
- **Health Check:** `http://127.0.0.1:8000/health`

---

## Core API Endpoints

| Group | Method & Path | Auth | Purpose |
| --- | --- | --- | --- |
| System | `GET /health` | Public | Status + restaurant/dish counts |
| Auth | `POST /api/eval/token` | Public | Create isolated guest/eval `customer` session |
| Auth | `POST /api/auth/signup` | Public | Register `customer` account (`role` always `customer`) |
| Auth | `POST /api/auth/customer/login` | Public | Customer-only email/password login (`403` for admins) |
| Auth | `POST /api/auth/admin/login` | Public | Admin-only email/password login (`403` for customers) |
| Auth | `POST /api/auth/neon/exchange` | Public | Verify Neon Auth EdDSA JWT → issue customer Bearer token |
| Auth | `POST /api/auth/logout` | Bearer | Revoke active Bearer token in PostgreSQL |
| Auth | `GET /api/auth/me` | Bearer | Return current user profile, `email`, and `role` |
| Profile | `GET / PATCH /api/profile` | Bearer | Read/update city, diet, allergens, budget, address |
| Discovery | `GET /api/restaurants` | Bearer | Safety-filtered search (`q`, `cuisine`, `max_price`, `min_rating`, `max_eta_minutes`, `min_spice_level`) |
| Discovery | `GET /api/restaurants/{id}/menu` | Bearer | Menu with per-dish `safe_for_user` and `blocked_reason` |
| Cart | `GET /api/cart`, `POST /api/cart/items`, `PATCH/DELETE /api/cart/items/{dish_id}`, `DELETE /api/cart` | Bearer | Row-locked single-restaurant cart |
| Orders | `POST /api/orders/preview` | Bearer | Mint `confirmation_id` bound to SHA-256 `cart_hash` |
| Orders | `POST /api/orders` | Bearer | Place order (`high_value_confirmed` required `> ₹2,000`) |
| Orders | `GET /api/orders`, `GET /api/orders/{id}`, `POST /api/orders/{id}/cancel` | Bearer | Order history, tracking, and 120s cancellation |
| SSE | `GET /api/orders/{id}/stream` | Bearer | Live SSE order lifecycle (`status`, `done`) |
| Genie AI | `POST /api/chat` | Bearer | Conversational agent (`stream: true` for SSE) |
| MCP | `POST /mcp` | Bearer | Stateless Streamable HTTP MCP server (11 tools) |
| Admin | `GET /api/admin/overview` | Admin | KPIs (revenue, orders, blocks, open restaurants) |
| Admin | `GET /api/admin/orders` | Admin | Cross-user order history |
| Admin | `GET /api/admin/audit-logs` | Admin | Guardrail audit log viewer |
| Admin | `GET / PATCH /api/admin/restaurants` | Admin | Catalogue view + `injection_flagged` + Open/Closed toggle |

---

## Testing & Verification

```powershell
npm --prefix frontend run build
npm --prefix frontend run lint
uv run ruff check backend evals
uv run ruff format --check backend evals
uv run pytest -v
```

For full design details, sequence diagrams, and security boundaries, see [ARCHITECTURE.md](./ARCHITECTURE.md).
