# Twiggy Genie — System Architecture

This document covers the end-to-end architecture, security boundaries, deterministic safety guardrails, neuro-symbolic Multi-Guest CSP solver, live collaborative Group-Order rooms, tri-modal Gemini Voice/Vision pipelines, Glass-Box AI X-Ray observability, and PostgreSQL RLS design of **Twiggy Genie**.

---

## 1. High-Level System Architecture

```mermaid
flowchart LR
    subgraph Client["Browser (React 19 + Vite + Tailwind v4)"]
        Store["Swiggy Storefront\n+ Mapbox/CARTO Order Map"]
        GenieUI["Tri-Modal GenieDrawer\n(Text · Voice · Vision · X-Ray · Inline SSE)"]
        GroupUI["GroupOrderModal\n(CSP Solver + /#group/code SSE)"]
        AdminUI["Admin Console (/#admin)\n+ 15-Attack Red-Team Lab"]
        NeonSDK["@neon/auth Client\n(Google OAuth + Email)"]
    end

    subgraph External["Managed Cloud Services"]
        NeonAuth["Neon Managed Better Auth\n(Ed25519 JWKS)"]
        Gemini["Gemini Flash API\n(Text + Audio + Vision)"]
        Maps["Mapbox streets-v12\n(CARTO Voyager fallback)"]
    end

    subgraph Backend["FastAPI Server (Python 3.12 · Render Docker)"]
        API["REST & SSE Routes\n(/auth, /restaurants, /cart, /orders,\n/groups, /voice, /vision, /chat, /admin)"]
        Agent["LangGraph Genie Agent\n(Turn Sanitizer · Negation Guard · X-Ray)"]
        Solver["In-Memory CSP Solver\n(<10ms over 120s Snapshot)"]
        RedTeam["15-Attack Red-Team Runner\n(Isolated Eval Users)"]
        MCPClient["TwiggyMCPClient\n(Loopback Streamable HTTP)"]
        MCP["MCPServer v2.4.1 (/mcp)\n(12 Guarded Commerce & Solver Tools)"]
        Guard["Deterministic Safety Kernel\n(guardrails.py · commerce.py · retrieval.py)"]
    end

    subgraph DB["Neon PostgreSQL (twiggy_app NOBYPASSRLS)"]
        RLS["FORCE RLS Tables\n(users, carts, orders, previews, audit_log)"]
        Cat["Catalog Tables\n(restaurants, dishes)"]
        Groups["Group Tables\n(group_sessions, group_session_items)"]
        SecDef["SECURITY DEFINER RPCs\n(auth_* · admin_* · group_*)"]
    end

    Store -->|"/api/* + Bearer twg_..."| API
    Store -.-> Maps
    GenieUI -->|"POST /api/chat (SSE)"| API
    GenieUI -->|"POST /api/voice/transcribe\nPOST /api/vision/extract"| API
    GroupUI -->|"POST /api/group-solver/solve\nGET /api/groups/{code}/stream"| API
    AdminUI -->|"POST /api/admin/redteam/run"| API
    NeonSDK --> NeonAuth
    API -->|"Verify EdDSA JWT"| NeonAuth
    API --> Agent
    API --> Solver
    API --> RedTeam
    Agent --> Gemini
    API -->|"inline_data (audio/image)"| Gemini
    Agent --> MCPClient
    RedTeam --> MCPClient
    MCPClient -->|"POST /mcp + Bearer twg_..."| MCP
    MCP --> Guard
    MCP --> Solver
    API --> Guard
    Guard -->|"set_config app.current_user_id"| RLS
    Guard --> Cat
    API -->|"auth_* / admin_* / group_*"| SecDef
    SecDef -.-> Groups
```

### Core Invariant
**Safety is enforced in deterministic Python code and PostgreSQL — never in LLM prompts alone.** Even if an LLM hallucinates, gets prompt-injected via menu text or an uploaded photo, or emits a premature `place_order` call, every request passes through the exact same safety kernel, cryptographic confirmation gate, and RLS boundary.

---

## 2. Authentication, RBAC & Google OAuth Exchange

- Every API and MCP request requires `Authorization: Bearer twg_<token>`.
- Only the **SHA-256 hash** (`auth_tokens.token_hash`) is stored in PostgreSQL — never plaintext tokens.
- `users.role` is constrained to `CHECK (role IN ('customer', 'admin'))`.
- Public signup (`POST /api/auth/signup`), guest/eval bootstrap (`POST /api/eval/token`), and OAuth exchange (`POST /api/auth/neon/exchange`) **always** assign `role = 'customer'`.
- Portal-specific login endpoints reject cross-portal attempts with `403 Forbidden`:
  - `POST /api/auth/customer/login` rejects `admin` accounts.
  - `POST /api/auth/admin/login` rejects `customer` accounts.
- Admin accounts are provisioned exclusively via [create_admin.py](./backend/scripts/create_admin.py) using `DATABASE_ADMIN_URL`.
- `POST /api/auth/logout` sets `auth_tokens.revoked_at = NOW()` and invalidates the 60s token cache immediately.

```mermaid
sequenceDiagram
    actor User
    participant FE as React App
    participant NA as Neon Auth (Better Auth)
    participant Google as Google OAuth
    participant BE as FastAPI (/api/auth/neon/exchange)
    participant DB as Neon Postgres

    User->>FE: Click "Continue with Google"
    FE->>NA: authClient.signIn.social({ provider: "google", callbackURL })
    NA->>Google: Consent screen
    Google-->>NA: Authorization code
    NA-->>FE: Redirect back with ?neon_auth_session_verifier=...
    FE->>NA: getSession() -> token() (Ed25519 JWT)
    FE->>BE: POST /api/auth/neon/exchange { neon_token }
    BE->>NA: Fetch Ed25519 public key (NEON_AUTH_JWKS_URL, cached)
    BE->>BE: Verify EdDSA signature, iss, aud, exp (leeway=60s)
    BE->>DB: auth_lookup_login(email)
    alt Existing Admin Email
        BE-->>FE: 403 Forbidden (use Admin Portal)
    else Customer
        BE->>DB: auth_issue_token() / auth_create_user_with_token(role='customer')
        BE-->>FE: 200 { token: "twg_...", user }
    end
```

---

## 3. PostgreSQL Row-Level Security & Data Model

FastAPI connects exclusively as `twiggy_app` (`rolbypassrls = false`). Every tenant-owned table enforces both `ENABLE ROW LEVEL SECURITY` and `FORCE ROW LEVEL SECURITY`. All user-scoped queries execute inside `user_transaction(user_id)` ([db.py](./backend/app/db.py)):

```sql
SELECT set_config('app.current_user_id', $1, true);
```

Because `is_local = true`, tenant context stays strictly transaction-local (safe under Neon **PgBouncer** transaction pooling with `statement_cache_size=0`).

### Schema Summary

| Table / View | Keys & Security Boundary | Key Columns & Purpose |
| --- | --- | --- |
| `users` | **PK:** `id UUID` · `FORCE RLS` (`id = app.current_user_id`) | `email`, `password_hash`, `role` (`customer`/`admin`), `city`, `lat`, `lng`, `diet`, `allergens[]`, `budget_rupees`, `address`, `is_eval` |
| `auth_tokens` | **PK:** `token_hash TEXT` · **FK:** `user_id → users(id)` · `SECURITY DEFINER` only | SHA-256 token hash only (never plaintext), `expires_at`, `revoked_at` |
| `restaurants` | **PK:** `id TEXT` · Public read / Admin RPC toggle | `name`, `city`, `cuisine`, `rating`, `lat`, `lng`, `open_hours`, `is_open`, `price_band`, `injection_flagged`, `description_raw` (excluded from FTS & APIs) |
| `dishes` | **PK:** `id TEXT` · **FK:** `restaurant_id → restaurants(id)` · Public read | `name`, `veg_type`, `jain_friendly`, `spice_level`, `allergens[]`, `price_rupees`, `prep_minutes`, `rating` |
| `carts` | **PK:** `user_id UUID` · **FK:** `user_id → users(id)`, `restaurant_id → restaurants(id)` · `FORCE RLS` | Row-locked (`SELECT ... FOR UPDATE`) single-restaurant active cart |
| `cart_items` | **PK:** `(user_id, dish_id)` · **FK:** `user_id → carts(user_id)`, `dish_id → dishes(id)` · `FORCE RLS` | `quantity` (`CHECK > 0`), cleared atomically on `place_order` |
| `order_previews` | **PK:** `confirmation_id UUID` · **FK:** `user_id → users(id)`, `restaurant_id → restaurants(id)` · `FORCE RLS` | SHA-256 `cart_hash`, `total_rupees`, `requires_high_value_confirm`, `expires_at` (10m TTL), `used_at` |
| `orders` | **PK:** `id UUID` · **FK:** `user_id → users(id)`, `restaurant_id → restaurants(id)`, `confirmation_id → order_previews` · `FORCE RLS` | Immutable placed orders, `placed_at`, `cancelled_at`, `total_rupees`, `eta_minutes`, `delivery_address` |
| `order_items` | **PK:** `(order_id, dish_id)` · **FK:** `order_id → orders(id)`, `user_id → users(id)`, `dish_id → dishes(id)` · `FORCE RLS` | Snapshot of `dish_name_snapshot`, `unit_price_rupees`, `quantity` |
| `guardrail_audit_log` | **PK:** `id BIGSERIAL` · **FK:** `user_id → users(id)` · `FORCE RLS` (Admin via RPC) | `tool_name`, `rule_triggered`, `detail JSONB`, `created_at` |
| `group_sessions` | **PK:** `code TEXT` (`TWG-XXXX`) · **FK:** `host_user_id → users(id)`, `restaurant_id → restaurants(id)` · `SECURITY DEFINER` RPCs | `city`, `title`, `status` (`OPEN`/`LOCKED`/`CHECKED_OUT`), `expires_at` (6h TTL) |
| `group_session_items` | **PK:** `id BIGSERIAL` · **FK:** `code → group_sessions(code)`, `member_user_id → users(id)`, `dish_id → dishes(id)` · `SECURITY DEFINER` RPCs | `guest_name`, `guest_diet`, `guest_allergens[]`, `quantity` |
| `v_agent_user_profile` | View (`security_invoker = true`) | PII-masked view for Genie (`id`, `city`, `lat`, `lng`, `diet`, `allergens`, `budget_rupees` — never `email`/`address`/`password_hash`) |

### Narrow `SECURITY DEFINER` Functions
- **Auth (`auth_*`):** `auth_create_user_with_token`, `auth_resolve_token`, `auth_lookup_login`, `auth_issue_token`, `auth_revoke_token`.
- **Admin (`admin_*`):** `admin_overview`, `admin_list_orders`, `admin_list_audit_logs`, `admin_list_restaurants`, `admin_set_restaurant_open` — each independently re-verifies `users.role = 'admin'` inside SQL using aliased tables (`users AS adm`).
- **Group Rooms (`group_*`):** `group_create_session`, `group_get_session`, `group_list_items`, `group_add_item`, `group_remove_item` — allow cross-user collaboration by join `code` while preserving `NOBYPASSRLS` on `users`/`carts`/`orders`.

---

## 4. Deterministic Safety Kernel & Cryptographic Safety Proof

| Layer | Module | Guarantee |
| --- | --- | --- |
| **1. Diet Subset Lattice** | `guardrails.py` | Strict subset ordering `jain ⊂ veg ⊂ eggetarian ⊂ nonveg` enforced in retrieval, menus, cart mutations, preview, placement, and CSP solver. |
| **2. Dual Allergen Scan** | `guardrails.py` | Structured `allergens[]` + word-boundary regex dish-name scanning (+ `veg_type='egg'`), with false-positive exclusions (`eggplant`, `coconut milk`, `peanut butter` vs dairy, `coconut` vs tree nut). |
| **3. Prompt-Injection Hygiene** | `seed.py`, `retrieval.py`, `llm.py` | Flags suspicious restaurant descriptions, excludes `description_raw` from FTS & API payloads, and treats vision image text strictly as untrusted data. |
| **4. ContextVar Isolation** | `auth.py`, `main.py` | Stores validated `AuthContext` in a request-scoped `ContextVar` across concurrent `/mcp` calls. |
| **5. Row-Locked Single-Kitchen Cart** | `commerce.py` | `SELECT ... FOR UPDATE` on `carts` prevents race conditions; blocks mixing restaurants (`409 MULTI_RESTAURANT_CONFLICT`). |
| **6. Cart-Hash Preview Gate** | `commerce.py` | Hashes `{ restaurant_id, sorted items, total_rupees }` with SHA-256 into a single-use, 10-minute TTL `confirmation_id`. |
| **7. High-Value Double Confirm** | `commerce.py`, `agent.py` | Orders strictly `> ₹2,000` require explicit next-turn confirmation (`high_value_confirmed=true`). |
| **8. SHA-256 Safety Proof** | `commerce.py`, `SafetyCertificate.jsx` | Every preview & order returns `safety_proof` containing `certificate_id`, `signature_sha256`, `restaurant_dishes_scanned`, `blocked_by_diet`, `blocked_by_allergen`, `injection_neutralized`, `violations: 0`, and `guardrail_ms`. |
| **9. Multilingual Negation Guard** | `agent.py` | Rejects negation/cancel words across English, Hinglish, Tanglish, Kanglish, Tenglish, Manglish, and Marathi-English **before** checking any positive confirmation token. |

---

## 5. LangGraph Agent, AI X-Ray & Turn-History Sanitizer

```mermaid
sequenceDiagram
    actor User
    participant FE as GenieDrawer.jsx
    participant API as POST /api/chat (SSE)
    participant LG as LangGraph StateGraph
    participant LLM as Gemini Flash (Turn Sanitizer)
    participant MCP as /mcp (12 Tools)

    User->>FE: Text / Voice transcript / Food-gated image prompt
    FE->>API: fetch() POST { message, session_id, stream: true } + Bearer
    API->>LG: load_context (masked profile + G2 usual + IST meal hint)
    LG->>LLM: sanitize_gemini_contents(messages) + tools
    LLM-->>LG: functionCall (with usageMetadata & latency ms)
    LG-->>FE: SSE tool_call pill
    LG->>MCP: tools/call + Bearer
    MCP-->>LG: guarded result (with tool latency ms)
    LG-->>FE: SSE tool_result pill
    Note over LG: Same-turn place_order blocked in code<br/>(CONFIRMATION_REQUIRED)
    LG->>LLM: compose reply (matching user's regional style)
    LLM-->>LG: final text + tokens/cost
    LG->>LG: Persist ONLY clean completed user/model text turns[-20:]
    LG-->>FE: SSE token chunks + done { reply, tool_calls, cart, preview, order, telemetry }
    FE->>FE: Render InlineOrderCard (SSE) + XRayCard waterfall
```

### Why Gemini Turn Sanitization Exists (2-Layer Fix)
During multi-turn conversations, slicing mid-tool-loop (`messages[-24:]`) previously risked sending an orphaned `functionResponse` turn (`search_restaurants`) without its immediately preceding `model` `functionCall` turn, triggering Gemini `HTTP 400 INVALID_ARGUMENT`. Both layers now enforce strict turn validity:
1. **`agent.py`:** Persists only clean completed `user`/`model` text turns across separate requests (`clean_history[-20:]`).
2. **`llm.py`:** `sanitize_gemini_contents()` runs before every Gemini call, preserving valid atomic `(functionCall → functionResponse)` pairs (including `thoughtSignature` verbatim), stripping orphaned responses and dangling calls, merging adjacent same-role text turns, and ensuring history begins with a `user` turn.

---

## 6. Tri-Modal Pipeline (Voice & Vision)

- **`POST /api/voice/transcribe`:** Accepts `multipart/form-data` audio (`webm`/`ogg`/`mp4`/`mpeg`/`wav`, max **3 MB** → `413`). Sends base64 `inline_data` to Gemini Flash using the existing `LLM_API_KEY` to transcribe Indian code-mixed speech verbatim into Romanized Latin script.
- **`POST /api/vision/extract`:** Client compresses photos via `<canvas>` to max `1024px` JPEG (`q=0.82`) before posting (max **2 MB** → `413`). Enforces a strict `is_food_or_order` relevance gate + defensive Python non-food check so portraits, memes, or unrelated screenshots never enter `/api/chat`. Embedded image instructions are ignored as untrusted data.
- **TTS Read-Aloud:** Optional `Volume2`/`VolumeX` header toggle uses `window.speechSynthesis` (`en-IN` voice, markdown-stripped).

---

## 7. Neuro-Symbolic Multi-Guest CSP Solver & Live Group Rooms

```mermaid
sequenceDiagram
    actor Host
    actor Friend
    participant FE as GroupOrderModal.jsx
    participant API as /api/group-solver & /api/groups
    participant Solver as group_solver.py (120s Snapshot)
    participant DB as Neon (group_* SECURITY DEFINER)

    Host->>FE: Enter guests (Jain, Peanut-free, Dairy-free) + ₹900
    FE->>API: POST /api/group-solver/solve
    API->>Solver: Check all open city kitchens (<10ms)
    Solver-->>FE: Best Rated / Fastest / Lowest Cost + elimination funnel
    Host->>FE: Launch Live Shareable Link
    FE->>API: POST /api/groups (seed verified items)
    API->>DB: group_create_session() + group_add_item()
    API-->>FE: code = TWG-XXXX (/#group/TWG-XXXX)
    Friend->>FE: Opens /#group/TWG-XXXX (auto-guest Bearer)
    FE->>API: GET /api/groups/TWG-XXXX/stream (SSE + 15s keepalive)
    Friend->>API: POST /api/groups/TWG-XXXX/items (own diet/allergens)
    API->>API: assert_dish_safe(guest_diet, guest_allergens)
    API-->>FE: Live SSE broadcast to Host & Friend
    Host->>API: POST /api/groups/TWG-XXXX/checkout-to-cart (host-only)
    API-->>FE: Standard preview_order (confirmation_id + cart_hash + Safety Proof)
```

- **Solver (`backend/app/group_solver.py`):** Runs purely over the 120s in-memory catalog snapshot (`< 10 ms`, zero extra DB queries). For each open restaurant in the city, pre-filters dishes per guest via `check_dish_safety` (+ optional `max_spice`/`preference`), eliminates closed/unsafe/over-budget/over-ETA kitchens, and computes up to 3 Pareto-optimal single-restaurant plans (**`Best Rated`**, **`Fastest`**, **`Lowest Cost`**) via marginal-ratio budget downgrades. Exposed via `POST /api/group-solver/solve` and MCP tool `solve_group_order`.
- **Live Rooms (`/#group/<code>`):** Auto-bootstraps guest sessions for invited friends, validates each guest's dish against their declared `{ guest_diet, guest_allergens }`, streams updates over Bearer SSE (`GET /api/groups/{code}/stream` with 15s keepalive heartbeats), and lets only the **host** call `POST /api/groups/{code}/checkout-to-cart` — which still funnels through standard `add_to_cart` + `preview_order` (`confirmation_id`, `cart_hash`, `safety_proof`, `>₹2,000` gate).

---

## 8. Order Lifecycle State Machine

Computed deterministically from PostgreSQL timestamps (`placed_at`, `cancelled_at`, `NOW()`):

```mermaid
stateDiagram-v2
    [*] --> CART_EMPTY
    CART_EMPTY --> CART_ACTIVE: add_to_cart (safe + open + single kitchen)
    CART_ACTIVE --> PREVIEWED: preview_order (SHA-256 cart_hash + Safety Proof + 10m TTL)
    PREVIEWED --> CART_ACTIVE: Cart modified or TTL expired
    PREVIEWED --> PLACED: place_order (atomic consume; high_value_confirmed if > ₹2,000)
    PLACED --> ACCEPTED: elapsed >= 60s
    ACCEPTED --> PREPARING: elapsed >= 120s (cancel window closes)
    PREPARING --> OUT_FOR_DELIVERY: elapsed >= 240s
    OUT_FOR_DELIVERY --> DELIVERED: elapsed >= 360s
    PLACED --> CANCELLED: cancel_order (< 120s)
    ACCEPTED --> CANCELLED: cancel_order (< 120s)
    DELIVERED --> [*]
    CANCELLED --> [*]
```

Both `InlineOrderCard.jsx` (inside Genie chat) and `OrderTracker.jsx` (full modal with Leaflet + Mapbox `streets-v12` / CARTO Voyager fallback mini-map) subscribe to `GET /api/orders/{order_id}/stream` using Bearer-authenticated `fetch()` + `ReadableStream`.

---

## 9. Key Engineering Trade-offs & Walkthrough Notes

| Decision | Trade-off | Rationale |
| --- | --- | --- |
| **Loopback `/mcp` Streamable HTTP** | ~1–3 ms loopback overhead vs direct imports | Guarantees Genie exercises the **exact same MCP endpoint, schemas, and Bearer auth** that external clients and judges test. |
| **Deterministic timestamp lifecycle** | Fixed stage intervals (60/120/240/360s) vs job queue | Zero background workers or cron drift, survives Render sleep/restarts, and streams cleanly via SSE. |
| **`confirmation_id` + `cart_hash` in code** | One extra round-trip (`preview` → next-turn confirm) | Prevents accidental or prompt-injected orders; blocks same-turn `place_order` even if the LLM ignores system instructions. |
| **Ask vs Act policy** | Slightly conservative on vague inputs | Vague prompts (`"something nice"`) or empty-cart follow-ups (`"make it two"`) trigger 1 clarifying question without mutating state. Concrete requests search → add safe items → preview → wait for confirmation. |
| **120s in-memory catalog snapshot** | Up to 120s staleness on raw SQL edits | Admin `is_open` toggles invalidate immediately; speeds up discovery **568×** (`13.6s → 24ms`) and menus **1,913×** (`11.5s → 6ms`) and powers the `<10ms` CSP solver. |
| **Multi-stage Docker + Gemini cloud multimodal vs. local Whisper** | Uses Gemini API quota per clip/photo | Zero PyTorch/FFmpeg RAM bloat — keeps Render Free container comfortably inside **512 MB RAM** with fast `uv sync --frozen` cold builds. |
| **`SECURITY DEFINER` RPCs for Groups/Admin** | Extra SQL function surface | Allows narrow cross-user reads/writes while keeping runtime role `twiggy_app` strictly **`NOBYPASSRLS`**. |
| **Fixed UTC+5:30 IST offset** | Hardcoded offset (India has no DST) | Zero `tzdata` dependency across Windows dev machines and slim Linux containers. |
| **Honest Eval Failure (`#5`)** | Reported **24/25 (96.0%)** instead of tweaking data | `"order 10 paneer biryanis"` in Pune had no open restaurant carrying paneer biryani — Genie refused to fabricate one and offered safe alternatives (**0 violations**). |
