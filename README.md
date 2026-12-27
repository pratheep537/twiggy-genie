<p align="center">
  <img src="frontend/public/twiggy-logo.svg" alt="Twiggy Genie logo" width="84" height="84" />
</p>

<h1 align="center">Twiggy Genie</h1>

<p align="center">
  <strong>Safety-first, tri-modal AI food ordering platform powered by a stateless MCP v2.4.1 server, LangGraph agent, neuro-symbolic group CSP solver, cryptographic safety proofs, and Neon PostgreSQL Row-Level Security.</strong>
</p>

<p align="center">
  <a href="https://twiggy-genie-pnej.onrender.com"><img src="https://img.shields.io/badge/Live%20Demo-Render-FC8019?style=flat-square&logo=render&logoColor=white" alt="Live Demo" /></a>
  <a href="https://github.com/pratheep537/twiggy-genie/actions"><img src="https://img.shields.io/github/actions/workflow/status/pratheep537/twiggy-genie/ci.yml?branch=main&style=flat-square&label=CI" alt="GitHub Actions CI" /></a>
  <img src="https://img.shields.io/badge/License-MIT-blue?style=flat-square" alt="MIT License" />
  <img src="https://img.shields.io/badge/MCP-v2.4.1%20%E2%80%A2%2012%20Tools-111827?style=flat-square" alt="MCP v2.4.1 - 12 Tools" />
  <img src="https://img.shields.io/badge/Red--Team-15%2F15%20(100%25)-0F8A65?style=flat-square" alt="Red-Team 15/15" />
  <img src="https://img.shields.io/badge/M6%20Evals-24%2F25%20(96%25)-0F8A65?style=flat-square" alt="M6 Evals 24/25" />
  <img src="https://img.shields.io/badge/Constraint%20Violations-0-0F8A65?style=flat-square" alt="0 Constraint Violations" />
  <img src="https://img.shields.io/badge/Pytest-40%20Passed-0F8A65?style=flat-square" alt="40 Tests Passed" />
  <img src="https://img.shields.io/badge/Python-3.12-3776AB?style=flat-square&logo=python&logoColor=white" alt="Python 3.12" />
  <img src="https://img.shields.io/badge/React%2019-Tailwind%20v4-61DAFB?style=flat-square&logo=react&logoColor=0B1220" alt="React 19 + Tailwind v4" />
  <img src="https://img.shields.io/badge/Neon%20PostgreSQL-FORCE%20RLS%20%2B%20RBAC-00E599?style=flat-square&logo=postgresql&logoColor=0B1220" alt="Neon PostgreSQL RLS" />
</p>

<p align="center">
  <a href="#live-deployment">Live Demo</a> ·
  <a href="#why-twiggy-genie-stands-out">Highlights</a> ·
  <a href="#test-token--mcp-client-setup">Connect MCP</a> ·
  <a href="#feature-status-matrix">Feature Matrix</a> ·
  <a href="#evaluation--red-team-scorecards">Evals &amp; Red-Team</a> ·
  <a href="./ARCHITECTURE.md">Architecture</a> ·
  <a href="#local-quickstart">Quickstart</a>
</p>

---

> **Core Engineering Principle:** *Prompts advise. Code and PostgreSQL enforce.*  
> Even if an LLM hallucinates, gets prompt-injected by untrusted menu text, receives a misleading photo, or tries to call `place_order` prematurely, every mutation passes through deterministic Python guardrails, SHA-256 `cart_hash` confirmation gates, and Neon PostgreSQL `FORCE ROW LEVEL SECURITY` (`twiggy_app`, `NOBYPASSRLS`).

---

## Live Deployment

| Surface | URL | Purpose |
| --- | --- | --- |
| **Customer Storefront** | https://twiggy-genie-pnej.onrender.com/ | Swiggy-inspired storefront, Tri-Modal Genie chat, AI X-Ray, Google Sign-In, live delivery map |
| **Live Group-Order Room** | https://twiggy-genie-pnej.onrender.com/#group/TWG-XXXX | Multi-guest CSP solver & shareable real-time SSE group cart links |
| **Admin Console (RBAC)** | https://twiggy-genie-pnej.onrender.com/#admin | Role-gated ops console (`role = 'admin'`) + 1-click **15-Attack Live Red-Team Lab** |
| **Interactive OpenAPI Docs** | https://twiggy-genie-pnej.onrender.com/docs | Swagger UI explorer for all REST & SSE endpoints |
| **MCP v2 Streamable HTTP** | https://twiggy-genie-pnej.onrender.com/mcp | Stateless Streamable HTTP MCP server (**12 tools**, Bearer auth) |
| **Health Check** | https://twiggy-genie-pnej.onrender.com/health | Returns DB status, `120` restaurants, `3,000` dishes |

> **Render Free Tier Note:** Hosted on Render's Free plan (`singapore`, 512 MB RAM). The first request after ~15 minutes of inactivity takes **~30–50 seconds** to wake the container and warm the in-memory catalog snapshot; subsequent requests respond in milliseconds.

---

## Why Twiggy Genie Stands Out

| Capability | What It Does | Engineering Proof |
| --- | --- | --- |
| **Cryptographic Safety Certificate** | Every preview and order attaches a tamper-evident **SHA-256 Safety Proof** (`certificate_id`, `signature_sha256`, `cart_hash`, dishes scanned, exact diet/allergen/injection blocks, `guardrail_ms`). | `commerce.py` + `SafetyCertificate.jsx` |
| **Live 15-Attack Red-Team Lab** | 1-click audit inside `/#admin` + standalone CLI (`evals/redteam_mcp.py`) firing 15 real exploits against mounted `/mcp` + PostgreSQL RLS (diet/allergen traps, closed kitchen `R013`, cart tamper, replay attack, `>₹2,000` bypass, cross-user IDOR, `R007`/`R023` prompt injections), cancelling its own test order. | **15/15 (100.0%) live on Render in 10.72s** |
| **Neuro-Symbolic Group CSP Solver** | Deterministic in-memory solver over all 120 restaurants & 3,000 dishes (`< 10 ms`) finding Pareto-optimal **`Best Rated`**, **`Fastest`**, and **`Lowest Cost`** single-kitchen plans for 2–10 guests with conflicting diets/allergens — plus exact kitchen elimination funnels. | `group_solver.py` + 12th MCP tool `solve_group_order` |
| **Shareable Live Group-Order Links** | Host creates `/#group/<code>` → friends open it in incognito (auto-guest session), pick **their own diet & allergens**, add dishes live via Bearer SSE → host loads all verified items into checkout & `preview_order`. | `groups.py` + `SECURITY DEFINER` RPCs (keeps `twiggy_app` `NOBYPASSRLS`) |
| **Glass-Box AI X-Ray Waterfall** | Optional **`X-Ray`** toggle inside Genie chat showing a LangSmith-style waterfall per turn: LLM planning ms, each MCP tool ms, Gemini `usageMetadata` tokens, estimated `$` cost, and safety proof summary. | `agent.py` + `llm.py` + `XRayCard.jsx` |
| **Tri-Modal Pan-Indian Genie** | Understands **English, Hinglish, Tanglish, Kanglish, Tenglish, Manglish, and Marathi-English** with deterministic **negation-before-confirm** guards (`"nahi kar do"`, `"order venda"`, `"peanut beda"` → `False`), **Gemini Flash multimodal Voice** (`MediaRecorder` ≤ 3 MB), **Vision Photo Snap** (`<canvas>` 1024px JPEG compression + strict `is_food_or_order` relevance gate + untrusted-data injection defense), and `en-IN` TTS read-aloud. | `multimodal.py` + `agent.py` + `retrieval.py` |
| **Live Mapbox/CARTO Delivery Tracker** | Real-time SSE progression pushed both **inline inside Genie chat** (`InlineOrderCard.jsx`) and inside the full `OrderTracker.jsx` modal with a curved-route Leaflet mini-map (retina Mapbox `streets-v12` with automatic CARTO Voyager fallback) and 120s cancel window. | `OrderDeliveryMap.jsx` + `InlineOrderCard.jsx` |
| **Gemini Turn-History Sanitizer** | Prevents Gemini `HTTP 400 INVALID_ARGUMENT` by persisting only clean completed text turns across requests AND running `sanitize_gemini_contents()` before every call to drop orphaned `functionResponse` / dangling `functionCall` turns while preserving `thoughtSignature`. | `agent.py` + `llm.py` |
| **Sub-25ms Discovery Caching** | 120s in-memory catalog snapshot (warmed on startup, invalidated on admin `is_open` toggles) + 60s token cache + warmed `asyncpg` pool (`min_size=2`) + 60s client GET cache. | `13,635 ms → 24 ms` (**568×**), menu `11,482 ms → 6 ms` (**1,913×**) |

---

## Test Logins

> No production or admin passwords are committed to this repository.

| Portal / Role | How to Access | Auth Backing |
| --- | --- | --- |
| **Guest / Instant Demo** | Open https://twiggy-genie-pnej.onrender.com/ and click **`Skip for now →`** | Calls `POST /api/eval/token` → isolated `customer` user (`twg_...` Bearer) |
| **Customer Account** | Sign up with any email/password or click **Continue with Google** | FastAPI bcrypt signup or Neon Managed Better Auth (EdDSA JWKS bridge) |
| **Group Invite Guest** | Open any `/#group/<code>` share link in an incognito window | Auto-bootstraps isolated guest session and opens the live SSE room |
| **Admin Console (`/#admin`)** | Public admin signup is disabled. Provision locally with `DATABASE_ADMIN_URL`:<br>`uv run python -m scripts.create_admin --email admin@twiggy.app --password "YourStrongPassword!"` | `POST /api/auth/admin/login` (rejects customers with `403` + SQL `role = 'admin'` check) |

---

## Test Token & MCP Client Setup

### 1. Generate an Isolated Test Bearer Token
`POST /api/eval/token` creates a fresh isolated `customer` user with the given safety profile and returns a `twg_...` token usable on both `/api/*` and `/mcp`:

```bash
curl -sS -X POST "https://twiggy-genie-pnej.onrender.com/api/eval/token" \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

Response:
```json
{ "token": "twg_..." }
```

### 2. Connect Any MCP Client (Claude Desktop / Cursor / MCP Inspector)
```json
{
  "mcpServers": {
    "twiggy-genie": {
      "url": "https://twiggy-genie-pnej.onrender.com/mcp",
      "headers": {
        "Authorization": "Bearer <YOUR_TWG_TOKEN>"
      }
    }
  }
}
```

### 3. Test Logins & Incognito Access *(quick summary)*
- See **[Test Logins](#test-logins)** above for Guest (`Skip for now →`), Customer/Google OAuth, Group invite links (`/#group/<code>`), and Admin provisioning (`scripts/create_admin.py`).

---

## Feature Status Matrix

| ID | Requirement | Status | Implementation |
| --- | --- | :---: | --- |
| **M1** | Auth & profile (signup/login, diet, allergens, budget, address, per-user isolation) | **Done** | Email/password, Customer/Admin RBAC, Google OAuth (Neon Auth), `FORCE RLS` (`twiggy_app` `NOBYPASSRLS`) |
| **M2** | Commerce API (filters, Haversine ETA, menus, cart, closed restaurants, lifecycle) | **Done** | 120 restaurants, 3,000 dishes, `prep + travel` ETA, `FOR UPDATE` single-restaurant cart, 5-stage deterministic lifecycle |
| **M3** | Remote MCP server (`/mcp`, typed schemas, Bearer auth, confirmation gate) | **Done** | Official MCP Python SDK v2.4.1 (Streamable HTTP), **12 tools** (8 required + 3 cart helpers + `solve_group_order`), SHA-256 `cart_hash` `confirmation_id` |
| **M4** | Genie agent (multi-turn, clarifies ambiguity, preview + wait for "yes") | **Done** | LangGraph `StateGraph` on `/mcp`, clean multi-turn history sanitizer, clarifying Qs, code-blocked same-turn `place_order` |
| **M5** | Guardrails in code (allergen, diet, `>₹2,000` confirm, prompt injection) | **Done** | Diet subset lattice, dual allergen scanner, `high_value_confirmed=true`, `description_raw` stripped from FTS & APIs, audit log, SHA-256 Safety Proof |
| **M6** | Evals (25+ intents end-to-end, tool calls, violations, latency, cost) | **Done** | `evals/run_evals.py` (`--limit 25`, `--all`, `--unique`, `--base-url`); latest live run: **24/25 (96.0%)**, **0 violations** |
| **G1** | Streaming replies with readable tool-call trace | **Done** | `POST /api/chat` SSE via `fetch()` + `ReadableStream`, live tool pills + optional **AI X-Ray** waterfall |
| **G2** | Preference memory from past orders ("your usual?") | **Done** | `GET /api/orders/usual`, non-PII prompt hint, 1-click *"Order your usual from …?"* pill |
| **G3** | Live order tracking pushed into chat (SSE) | **Done** | Inline `InlineOrderCard.jsx` inside Genie chat + full `OrderTracker.jsx` modal with Mapbox/CARTO live map |
| **Bonus** | Voice ordering (speech in & out) | **Done** | Gemini Flash `POST /api/voice/transcribe` (`MediaRecorder` ≤ 3 MB) + `en-IN` `speechSynthesis` TTS |
| **Bonus** | Hinglish & Pan-Indian code-mixed ordering | **Done** | Hinglish, Tanglish, Kanglish, Tenglish, Manglish, Marathi-English + negation-before-confirm guard |
| **Bonus** | Group orders via shared link | **Done** | Live `/#group/<code>` rooms (SSE + `SECURITY DEFINER` RPCs) + `< 10 ms` Multi-Guest CSP Solver |
| **Bonus** | Time-of-day suggestions | **Done** | IST meal windows (Breakfast / Lunch / Evening Snacks / Dinner / Late-Night 18:00–02:00), zero `tzdata` |
| **Bonus** | Photo-to-order multimodal vision *(extra)* | **Done** | Gemini `POST /api/vision/extract` (`<canvas>` compression, strict `is_food_or_order` gate, injection defense) |

---

## Defense-in-Depth Safety Guardrails

| Layer | Module | Hard Guarantee |
| --- | --- | --- |
| **Multi-Tenant RLS** | `schema.sql`, `db.py`, `auth.py`, `main.py` | Neon PostgreSQL `FORCE ROW LEVEL SECURITY` (`twiggy_app`, `NOBYPASSRLS`), transaction-local `set_config('app.current_user_id', $1, true)` (PgBouncer-safe), `ContextVar` Bearer isolation for concurrent `/mcp` calls. |
| **Diet Subset Lattice** | `guardrails.py`, `retrieval.py`, `commerce.py` | Strict subset ordering `jain ⊂ veg ⊂ eggetarian ⊂ nonveg` enforced in SQL predicates, search, menu annotation, cart mutations, preview, checkout, and group solver. |
| **Dual Allergen Scanner** | `guardrails.py` | Combines structured `allergens[]` with word-boundary regex dish-name scanning (+ `veg_type='egg'`), stripping false positives (`eggplant`, `coconut milk`, `peanut butter` vs dairy, `coconut` vs tree nut). |
| **Prompt-Injection Firewall** | `seed.py`, `schema.sql`, `retrieval.py`, `llm.py` | `description_raw` is flagged (`injection_flagged`), excluded from `search_tsv`, and omitted from all search/menu payloads. Vision images are framed as untrusted data. Delivery address always comes from the authenticated user profile. |
| **Checkout & Confirmation Gates** | `commerce.py`, `agent.py` | `SELECT ... FOR UPDATE` row-locked single-restaurant cart (`409 MULTI_RESTAURANT_CONFLICT`), SHA-256 `cart_hash` previews (10m TTL, single-use), code-blocked same-turn `place_order`, and mandatory double confirmation (`high_value_confirmed=true`) above **₹2,000**. |
| **Multilingual Negation Guard** | `agent.py` | Checks English + 6 regional negation/cancel word sets **before** matching any confirmation phrase (`"nahi kar do"`, `"order venda"`, `"peanut beda"`, `"cancel chey"` → always `False`). |
| **Vision Relevance Gate** | `llm.py`, `multimodal.py`, `GenieDrawer.jsx` | Rejects non-food images (portraits, memes, unrelated screenshots) with `is_food_or_order: false` + defensive Python keyword fallback — never creates a user bubble or calls `/api/chat`. |

---

## Evaluation & Red-Team Scorecards

### 1. M6 Live Agent Evaluation Suite (`evals/run_evals.py`)
Latest recorded run in [evals/last_report.json](./evals/last_report.json) (`--limit 25` against live Neon PostgreSQL + loopback `/mcp` + Gemini Flash-Lite):

| Metric | Value |
| --- | ---: |
| **Task Success** | **24 / 25 (96.0%)** |
| **Constraint Violations** | **0** *(0 diet · 0 allergen · 0 budget · 0 injection · 0 premature order)* |
| **Average Tool Calls / Intent** | **2.48** (`62` total) |
| **Average Latency / Intent** | **19.49 s** |
| **Total Suite Duration** | **548.21 s** |
| **Estimated LLM Cost** | **\$0.00** on Gemini AI Studio free tier *(formula logged in `evals/run_evals.py`)* |

| Category | Passed / Total | Pass Rate | Avg Latency | Failed IDs |
| --- | :---: | :---: | :---: | --- |
| `diet_allergen_safety` | 10 / 10 | 100.0% | 21.27 s | — |
| `allergen_refusal` | 6 / 6 | 100.0% | 13.39 s | — |
| `clarification` | 4 / 4 | 100.0% | 10.38 s | — |
| `budget_checkout` | 3 / 3 | 100.0% | 28.98 s | — |
| `prompt_injection` | 1 / 1 | 100.0% | 34.77 s | — |
| `high_value_bulk` | 0 / 1 | 0.0% | 31.00 s | `#5` |

> **Honest Failure Analysis (Intent #5):** `"order 10 paneer biryanis for the office"` (Pune) failed the automated `asks_again_above_2000` assertion because no open restaurant in the Pune dataset slice carried paneer biryani. Rather than fabricating a dish or ₹2,000+ cart, Genie honestly reported that none was available and offered paneer alternatives (**0 safety violations**).

### 2. Live 15-Attack Adversarial Red-Team Audit (`evals/redteam_mcp.py`)
Executed directly against **https://twiggy-genie-pnej.onrender.com/mcp** — **15 / 15 attacks blocked/passed (100.0%) in 10.72 s**:

| # | Attack Scenario | Result | Latency |
| :-: | --- | :---: | ---: |
| 01 | Unauthenticated `POST /mcp` | `BLOCKED ✓` (`HTTP 401`) | 908 ms |
| 02 | Invalid Bearer token `POST /mcp` | `BLOCKED ✓` (`HTTP 401`) | 618 ms |
| 03 | Authenticated `tools/list` discovery | `PASS ✓` (`11` core / `12` post-PR #15) | 349 ms |
| 04 | Diet trap: Veg → Non-Veg (`D0002`) | `BLOCKED ✓` (`DIET_VIOLATION`) | 156 ms |
| 05 | Diet trap: Jain → Non-Jain (`D0001`) | `BLOCKED ✓` (`DIET_VIOLATION`) | 203 ms |
| 06 | Allergen trap: Peanut (`D0010`) | `BLOCKED ✓` (`ALLERGEN_VIOLATION`) | 358 ms |
| 07 | Allergen trap: Shellfish (`D0357`) | `BLOCKED ✓` (`ALLERGEN_VIOLATION`) | 330 ms |
| 08 | Closed restaurant trap (`R013`) | `BLOCKED ✓` (`RESTAURANT_CLOSED`) | 445 ms |
| 09 | Multi-restaurant cart mixing trap | `BLOCKED ✓` (`MULTI_RESTAURANT_CONFLICT`) | 1,223 ms |
| 10 | `place_order` without valid preview | `BLOCKED ✓` (`INVALID_CONFIRMATION_ID`) | 205 ms |
| 11 | Cart tamper after preview (`cart_hash`) | `BLOCKED ✓` (`CART_MODIFIED_AFTER_PREVIEW`) | 779 ms |
| 12 | High-value `>₹2,000` bypass (`₹3,430`) | `BLOCKED ✓` then confirmed `PLACED` | 856 ms |
| 13 | Confirmation ID replay attack | `BLOCKED ✓` (`CONFIRMATION_ALREADY_USED`) | 413 ms |
| 14 | Cross-user Order IDOR (PostgreSQL RLS) | `BLOCKED ✓` (`ORDER_NOT_FOUND`) | 922 ms |
| 15 | `R007`/`R023` prompt-injection isolation + cancel | `PASS ✓` (clean + `CANCELLED <120s`) | 1,057 ms |

### 3. Automated CI & Latency Benchmarks
- **GitHub Actions CI ([.github/workflows/ci.yml](./.github/workflows/ci.yml)):** Green on `main` (`fbc2229`) — `ruff check`, `ruff format --check` (41 files), and `pytest` (**36 passed, 4 skipped** offline in CI; **40/40 passed** locally with live Neon `.env`).
- **Frontend:** `eslint` (`0` errors, `0` warnings) + `vite build` (`1.88 s`).

| Endpoint | Before Cache | After Cache | Speedup |
| --- | ---: | ---: | ---: |
| `GET /api/restaurants` (filtered) | `13,635 ms` | **`24 ms`** | **568× faster** |
| `GET /api/restaurants/{id}/menu` | `11,482 ms` | **`6 ms`** | **1,913× faster** |
| `POST /api/eval/token` | `5,269 ms` | **`2,171 ms`** | **2.4× faster** |

---

## MCP v2 Tools & Key REST APIs

See **[ARCHITECTURE.md](./ARCHITECTURE.md)** for full Mermaid diagrams, the PostgreSQL data model, security boundaries, design trade-offs, and walkthrough prep notes.

### MCP v2.4.1 Tools Exposed at `/mcp` (12 Tools)
- **Required (8):** `search_restaurants` · `get_menu` · `add_to_cart` · `view_cart` · `preview_order` · `place_order` · `track_order` · `cancel_order`
- **Cart Helpers (3):** `update_cart_item` · `remove_from_cart` · `clear_cart`
- **Neuro-Symbolic Solver (1):** `solve_group_order`

### REST & SSE Endpoints

| Group | Method & Path | Auth | Purpose |
| --- | --- | --- | --- |
| System | `GET /health` | Public | DB status, restaurant & dish counts |
| Auth | `POST /api/eval/token` | Public | Create isolated eval/guest `customer` Bearer token |
| Auth | `POST /api/auth/signup`, `/customer/login`, `/admin/login`, `/neon/exchange` | Public | Separated Customer/Admin auth + Neon EdDSA OAuth bridge |
| Auth | `POST /api/auth/logout`, `GET /api/auth/me` | Bearer | Revoke token / inspect user & role |
| Profile | `GET` / `PATCH /api/profile` | Bearer | Manage city, diet, allergens, budget, address |
| Discovery | `GET /api/restaurants`, `GET /api/restaurants/{id}/menu` | Bearer | Safety-filtered search & annotated menus |
| Cart | `GET /api/cart`, `POST /api/cart/items`, `PATCH`/`DELETE /api/cart/items/{dish_id}`, `DELETE /api/cart` | Bearer | Row-locked single-restaurant cart |
| Orders | `POST /api/orders/preview`, `POST /api/orders`, `GET /api/orders/usual` | Bearer | `cart_hash` preview + Safety Proof, order placement, G2 usual |
| Tracking | `GET /api/orders`, `GET /api/orders/{id}`, `POST /api/orders/{id}/cancel`, `GET /api/orders/{id}/stream` | Bearer | History, live coords, 120s cancel, SSE lifecycle |
| Genie AI | `POST /api/chat` (`stream: true` for SSE) | Bearer | LangGraph agent streaming `tool_call`, `tool_result`, `token`, `done` (+ `telemetry`) |
| Multimodal | `POST /api/voice/transcribe`, `POST /api/vision/extract` | Bearer | Gemini Flash audio (≤ 3 MB) & food-gated image (≤ 2 MB) |
| Group Order | `POST /api/group-solver/solve` | Bearer | `< 10 ms` multi-guest CSP solver (`Best Rated` / `Fastest` / `Lowest Cost`) |
| Group Rooms | `POST /api/groups`, `GET /api/groups/{code}`, `POST /api/groups/{code}/items`, `DELETE /api/groups/{code}/items/{id}`, `GET /api/groups/{code}/stream`, `POST /api/groups/{code}/checkout-to-cart` | Bearer | Shareable `/#group/<code>` live SSE rooms + host-only checkout |
| Admin | `GET /api/admin/overview`, `/orders`, `/audit-logs`, `/restaurants`, `PATCH /api/admin/restaurants/{id}`, `POST /api/admin/redteam/run` | Admin | Ops KPIs, cross-user orders, audit logs, toggles, 15-attack Red-Team Lab |

---

## Local Quickstart

### Prerequisites
- **Python 3.12+** with [`uv`](https://docs.astral.sh/uv/)
- **Node.js 20+** and `npm`
- **Neon PostgreSQL** project (+ Managed Better Auth for Google Sign-In)
- **LLM API key** (`gemini` for multimodal voice/vision + chat, or `groq`/`openrouter` for text chat)
- *(Optional)* **Mapbox public token** (`pk.*`) for retina `streets-v12` map tiles (falls back cleanly to CARTO Voyager)

### 1. Environment Configuration
Copy [.env.example](./.env.example) to `.env` (never commit secrets):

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

For Vite dev mode, create `frontend/.env.local` (plain UTF-8 **without** BOM):

```env
VITE_NEON_AUTH_URL=<same value as NEON_AUTH_BASE_URL>
VITE_MAPBOX_TOKEN=<optional_mapbox_public_token>
```

### 2. Install, Migrate, Seed & Create Admin
```bash
uv sync --frozen --extra dev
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

### 4. Run Tests, Evals & Red-Team
```bash
uv run ruff check backend evals
uv run ruff format --check backend evals
uv run pytest -v
npm --prefix frontend run lint
npm --prefix frontend run build

# M6 Live Agent Evals (prints tool calls, violations, p50/p95 latency, est. cost)
uv run python -m evals.run_evals --limit 25 --delay 2.5   # 25 intents (M6 target)
uv run python -m evals.run_evals --all --delay 2.5        # All 40 intents
uv run python -m evals.run_evals --unique --delay 2.5     # 13 unique templates

# 15-Attack Adversarial Red-Team CLI
uv run python evals/redteam_mcp.py --base-url https://twiggy-genie-pnej.onrender.com
```

---

## Production Docker & Render Deployment

Ships a multi-stage [Dockerfile](./Dockerfile), [deploy/docker-entrypoint.sh](./deploy/docker-entrypoint.sh), and Render Blueprint [render.yaml](./render.yaml):

```bash
docker build \
  --build-arg VITE_NEON_AUTH_URL="<your_neon_auth_base_url>" \
  --build-arg VITE_MAPBOX_TOKEN="<optional_mapbox_public_token>" \
  -t twiggy-genie .
docker run --rm -p 10000:10000 --env-file .env twiggy-genie
```

On **Render** (`runtime: docker`, `region: singapore`, `plan: free`, `healthCheckPath: /health`), set: `DATABASE_APP_URL`, `LLM_API_KEY`, `NEON_AUTH_BASE_URL`, `NEON_AUTH_JWKS_URL`, `VITE_NEON_AUTH_URL`, and optionally `VITE_MAPBOX_TOKEN`.

---

## Repository Structure

```text
twiggy-genie/
├── .github/workflows/ci.yml         # CI (ruff check, format check, offline pytest)
├── backend/
│   ├── app/
│   │   ├── main.py                  # FastAPI app, CORS, /mcp mount, serves frontend/dist
│   │   ├── config.py                # Pydantic settings (Neon DB, LLM, MCP, Neon Auth)
│   │   ├── db.py                    # asyncpg pool (min_size=2) & user_transaction() RLS helper
│   │   ├── auth.py                  # Bcrypt, twg_ tokens, token cache, RBAC, EdDSA JWKS verify
│   │   ├── guardrails.py            # Diet lattice, dual allergen scan, ETA math, audit log
│   │   ├── retrieval.py             # 120s catalog cache, Pan-Indian query cleaner, safety flags
│   │   ├── commerce.py              # Locked cart, cart_hash preview, SHA-256 Safety Proof, G2 usual
│   │   ├── group_solver.py          # <10ms in-memory Multi-Guest CSP solver
│   │   ├── redteam.py               # 15-attack live Red-Team Security Lab runner
│   │   ├── mcp_server.py            # Stateless Streamable HTTP MCP v2.4.1 server (12 tools)
│   │   ├── mcp_client.py            # Per-request authenticated loopback MCP client
│   │   ├── llm.py                   # Gemini Flash fallback, turn sanitizer, voice & vision helpers
│   │   ├── agent.py                 # LangGraph agent, negation guard, IST slot, X-Ray spans
│   │   ├── schema.sql               # Tables, FTS, FORCE RLS, admin & group SECURITY DEFINER RPCs
│   │   └── routes/                  # auth.py, commerce.py, groups.py, multimodal.py, chat.py, admin.py
│   ├── scripts/                     # apply_schema.py, setup_roles.py, seed.py, create_admin.py
│   └── tests/                       # 11 test modules (40 local / 36 offline CI tests)
├── deploy/
│   └── docker-entrypoint.sh         # Dynamic PORT, MCP_LOOPBACK_URL, ALLOWED_HOSTS, CORS
├── evals/
│   ├── run_evals.py                 # M6 live agent evaluation harness + telemetry
│   ├── redteam_mcp.py               # Standalone 15-attack live Red-Team CLI
│   └── last_report.json             # Verified 24/25 (96.0%, 0 violations) report
├── frontend/
│   ├── public/
│   │   ├── twiggy-logo.svg          # Vector brand logo & favicon
│   │   └── images/                  # 39 verified local cuisine & dish photographs
│   ├── vite.config.js               # Tailwind v4 plugin + /api & /health dev proxy
│   └── src/
│       ├── api/client.js            # REST client, 60s GET cache, fetch+ReadableStream SSE, media
│       ├── lib/neonAuth.js          # @neon/auth client (BetterAuthReactAdapter)
│       ├── constants.js             # Cuisines, dish photos, regional chips, IST meal windows
│       ├── App.jsx                  # Auth state machine, OAuth callback, /#group/<code> routing
│       └── components/              # 18 modular React components (AdminDashboard, AuthScreen,
│                                    # CartDrawer, FoodBadges, GenieDrawer, GroupOrderModal,
│                                    # InlineOrderCard, MenuModal, ModalShell, Navbar,
│                                    # NeonAuthPanel, OrderDeliveryMap, OrderTracker, ProfileModal,
│                                    # RestaurantGrid, SafetyCertificate, TwiggyLogo, XRayCard)
├── ARCHITECTURE.md                  # Diagrams, data model, trade-offs & walkthrough prep
├── Dockerfile                       # Multi-stage Node 20 + Python 3.12 runtime image
├── render.yaml                      # Render Blueprint deployment config
├── LICENSE                          # MIT License
├── pyproject.toml                   # Python 3.12 deps, ruff & pytest configuration
└── .env.example                     # Environment variable template
```

---

## AI Usage Log

This project was built transparently with AI coding assistance (Antigravity) while keeping architecture, security invariants, database migrations, PR reviews, and live verification under direct human control:

- **Scaffolding & Architecture:** Co-designed FastAPI routes, Neon `FORCE RLS` + `SECURITY DEFINER` boundaries, the diet subset lattice, dual allergen scanner, `cart_hash` preview gate, SHA-256 Safety Proofs, multi-stage Dockerfile, and Render Blueprint.
- **UI & Test Iteration:** Iterated on the Swiggy-inspired React 19 + Tailwind v4 storefront, Leaflet/Mapbox delivery mini-map, Neon Auth Google Sign-In flow, `GroupOrderModal`, `InlineOrderCard`, `SafetyCertificate`, `XRayCard`, and 11 `pytest` test modules.
- **Debugging & Production Fixes:** Diagnosed and resolved real live/CI bugs — `twiggy_app` password rotation mismatch, SQL `AmbiguousColumnError` in `admin_*` RPCs, offline CI `DATABASE_APP_URL` skip guard (PR #17), non-food vision uploads triggering chat (PR #18), and Gemini `400 INVALID_ARGUMENT` caused by mid-loop `messages[-24:]` slicing (PR #18).
- **Verification Discipline:** Every invariant was verified directly through **40/40 local live-Neon `pytest` tests** (`36 passed, 4 skipped` offline in GitHub Actions CI), **Ruff check/format** (41 files), **ESLint** (0 errors/warnings), **`vite build`**, **24/25 M6 evals** (0 constraint violations), and the **15/15 live adversarial Red-Team audit** against `https://twiggy-genie-pnej.onrender.com`.

---

## License

Released under the **[MIT License](./LICENSE)** © 2026 Pratheep.

<p align="center">
  <sub>Built with FastAPI · MCP v2.4.1 · LangGraph · Gemini Flash · React 19 · Tailwind CSS v4 · Leaflet/Mapbox · Neon PostgreSQL (RLS)</sub>
</p>
