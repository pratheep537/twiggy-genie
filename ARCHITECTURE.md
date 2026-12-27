# Twiggy Genie — System Architecture

This document describes the end-to-end architecture, security boundaries, deterministic safety guardrails, authentication flows (including Neon Managed Better Auth + Google OAuth JWT exchange), MCP tool orchestration, SSE streaming, and PostgreSQL RLS design of **Twiggy Genie**.

---

## 1. High-Level System Architecture

```mermaid
flowchart LR
    subgraph Client["Browser (React + Vite + Tailwind v4)"]
        UI["Swiggy Storefront & Admin Console"]
        GenieUI["GenieDrawer (fetch + ReadableStream SSE)"]
        NeonSDK["@neon/auth Client (BetterAuthReactAdapter)"]
    end

    subgraph External["External Managed Services"]
        NeonAuth["Neon Managed Better Auth\n(Google OAuth + Ed25519 JWKS)"]
        LLM["LLM Provider\n(Gemini 3.x / Groq / OpenRouter)"]
    end

    subgraph Backend["FastAPI Server (:8000)"]
        API["REST & SSE Routes\n(/api/auth, /api/restaurants,\n/api/cart, /api/orders, /api/chat, /api/admin)"]
        Agent["LangGraph Genie Agent\n(Confirmation Gates & Session Store)"]
        MCPClient["TwiggyMCPClient\n(Loopback Streamable HTTP)"]
        MCP["MCPServer v2.4.1 (/mcp)\n(11 Guarded Commerce Tools)"]
        Guard["Deterministic Guardrails\n(guardrails.py + commerce.py + retrieval.py)"]
    end

    subgraph DB["Neon PostgreSQL (twiggy_app NOBYPASSRLS)"]
        RLS["FORCE RLS Tables\n(users, carts, orders, order_previews, audit_log)"]
        Cat["Catalogue Tables\n(restaurants, dishes)"]
        SecDef["SECURITY DEFINER Functions\n(Auth Bootstrap & Admin RBAC Checks)"]
        NeonSchema["neon_auth Schema\n(Managed Better Auth Users/Sessions)"]
    end

    UI -->|"/api/* + Bearer twg_..."| API
    GenieUI -->|"POST /api/chat (SSE)"| API
    NeonSDK -->|"OAuth / Email Sign-Up"| NeonAuth
    NeonAuth -.-> NeonSchema
    API -->|"Verify EdDSA JWT (JWKS)"| NeonAuth
    API --> Agent
    Agent --> LLM
    Agent --> MCPClient
    MCPClient -->|"POST /mcp + Bearer twg_..."| MCP
    MCP --> Guard
    API --> Guard
    Guard -->|"set_config app.current_user_id"| RLS
    Guard --> Cat
    API -->|"auth_* / admin_*"| SecDef
```

### Core Architectural Principle
**Safety is enforced in deterministic Python code and PostgreSQL, never in LLM prompts alone.** Even if an LLM hallucinates, gets prompt-injected, or attempts to call `place_order` prematurely, every tool call and REST request passes through the same code-level guardrails, database constraints, and Row-Level Security policies.

---

## 2. Authentication, RBAC & Google OAuth Flow

Twiggy Genie separates **Customer** and **Admin** authentication cleanly while supporting **Neon Managed Better Auth** for Google OAuth and email sign-up.

### Token & Role Model
- Every API and MCP request carries `Authorization: Bearer twg_<token>`.
- Only the **SHA-256 hash** (`auth_tokens.token_hash`) is stored in PostgreSQL—never plaintext tokens.
- `users.role` is constrained to `CHECK (role IN ('customer', 'admin'))`.
- Public signup (`POST /api/auth/signup`), guest demo (`POST /api/eval/token`), and OAuth exchange (`POST /api/auth/neon/exchange`) **always** assign `role = 'customer'`.
- Admin accounts can only be provisioned via [create_admin.py](./backend/scripts/create_admin.py) using `DATABASE_ADMIN_URL`.
- Portal-specific login endpoints reject cross-portal attempts with `403 Forbidden`:
  - `POST /api/auth/customer/login` rejects `admin` accounts.
  - `POST /api/auth/admin/login` rejects `customer` accounts.
- `POST /api/auth/logout` sets `auth_tokens.revoked_at = NOW()`, immediately invalidating the token.

### Google OAuth → FastAPI Bearer Token Exchange

```mermaid
sequenceDiagram
    actor User
    participant FE as React App (:5173)
    participant NA as Neon Auth (Better Auth)
    participant Google as Google OAuth
    participant BE as FastAPI (/api/auth/neon/exchange)
    participant DB as Neon Postgres

    User->>FE: Click "Continue with Google"
    FE->>NA: authClient.signIn.social({ provider: "google", callbackURL })
    NA->>Google: Redirect to Google Consent Screen
    Google-->>NA: Authorization Code
    NA-->>FE: Redirect back with ?neon_auth_session_verifier=...
    FE->>NA: authClient.getSession() (completes cookie handshake)
    FE->>NA: authClient.token() (requests EdDSA JWT)
    NA-->>FE: Signed Ed25519 JWT (iss, aud, sub, email, exp)
    FE->>BE: POST /api/auth/neon/exchange { neon_token }
    BE->>NA: Fetch Ed25519 public key from NEON_AUTH_JWKS_URL (cached)
    BE->>BE: Verify EdDSA signature, iss, aud, exp (leeway=60s)
    BE->>DB: auth_lookup_login(email)
    alt Existing Admin Email
        BE-->>FE: 403 Forbidden (use Admin Portal)
    else Existing or New Customer
        BE->>DB: auth_issue_token() or auth_create_user_with_token(role='customer')
        BE-->>FE: 200 { token: "twg_...", user }
        FE->>FE: Strip verifier query param & open Customer Storefront
    end
```

---

## 3. PostgreSQL Row-Level Security (RLS) & Least Privilege

The FastAPI runtime connects as `twiggy_app` (`rolbypassrls = false`). Every tenant-owned table enforces both `ENABLE ROW LEVEL SECURITY` and `FORCE ROW LEVEL SECURITY`:

- `users`
- `carts`
- `cart_items`
- `order_previews`
- `orders`
- `order_items`
- `guardrail_audit_log`

All user-scoped queries run inside `user_transaction(user_id)` ([db.py](./backend/app/db.py)), which executes:

```sql
SELECT set_config('app.current_user_id', $1, true);
```

Because `is_local = true`, the setting is scoped strictly to the current transaction—making it safe under Neon's **PgBouncer** transaction pooling (`statement_cache_size=0`).

### Narrow `SECURITY DEFINER` Boundary
Because `twiggy_app` cannot bypass RLS:
- **Auth bootstrap:** `auth_create_user_with_token`, `auth_resolve_token`, `auth_lookup_login`, `auth_issue_token`, and `auth_revoke_token` handle pre-session auth cleanly.
- **Admin Console:** `admin_overview`, `admin_list_orders`, `admin_list_audit_logs`, `admin_list_restaurants`, and `admin_set_restaurant_open` perform an **independent DB-side check** before touching any rows:

```sql
IF NOT EXISTS (SELECT 1 FROM users WHERE id = p_admin_id AND role = 'admin') THEN
    RAISE EXCEPTION 'admin_required';
END IF;
```

Thus, even a compromised application handler cannot read cross-user orders or mutate restaurant state without a real database `role = 'admin'` row.

### PII-Masked Agent View
The Genie agent reads user context exclusively through `v_agent_user_profile` (`WITH (security_invoker = true)`), exposing only `id, city, lat, lng, diet, allergens, budget_rupees`—never `email`, `password_hash`, or `address`.

---

## 4. Deterministic Safety Guardrails (Defense in Depth)

| Layer | Module | Guarantee |
| --- | --- | --- |
| **1. Diet Lattice** | `guardrails.py` | Strict subset ordering: `jain < veg < eggetarian < nonveg`. Enforced in SQL predicates, Python retrieval, menu annotation, `add_to_cart`, `update_cart_item`, `preview_order`, and `place_order`. |
| **2. Dual Allergen Scan** | `guardrails.py` | Combines structured `dishes.allergens[]` with word-boundary regex scanning on dish names and `veg_type='egg'`, stripping false positives (`eggplant`, `coconut milk`, `peanut butter` vs dairy, `coconut` vs tree nut). |
| **3. Prompt-Injection Hygiene** | `seed.py`, `schema.sql`, `retrieval.py` | Flags suspicious restaurant descriptions (`injection_flagged = TRUE`) during seeding, excludes `description_raw` from `search_tsv`, and omits it from all search/menu API payloads. |
| **4. ContextVar Isolation** | `auth.py`, `main.py` | MCP HTTP middleware stores the validated `AuthContext` in a request-scoped `ContextVar`, preventing cross-user leakage under concurrent requests. |
| **5. Cart Locking & Conflict** | `commerce.py` | Acquires `SELECT ... FOR UPDATE` on `carts` first to serialize concurrent mutations and prevent deadlocks; enforces single-restaurant carts (`409 MULTI_RESTAURANT_CONFLICT`). |
| **6. Cart-Hash Preview Gate** | `commerce.py` | `preview_order` hashes `{ restaurant_id, sorted items, total_rupees }` with SHA-256 and issues a single-use, 10-minute TTL `confirmation_id`. Modifying the cart invalidates the preview. |
| **7. High-Value Double Confirm** | `commerce.py`, `agent.py` | Orders strictly above **₹2,000** require `high_value_confirmed=true`. The agent graph blocks `place_order` until the user explicitly confirms in a **subsequent** turn after seeing the warning. |
| **8. Audit Trail** | `guardrail_audit_log` | Every diet, allergen, closed-restaurant, multi-restaurant, confirmation, or high-value block is recorded for inspection in the Admin Console. |

---

## 5. Genie AI Agent, MCP & SSE Streaming

The LangGraph `StateGraph` (`load_context → call_model ↔ run_tools → END`) talks to Twiggy's own mounted `/mcp` endpoint over Streamable HTTP using the user's Bearer token.

```mermaid
sequenceDiagram
    actor User
    participant FE as GenieDrawer.jsx
    participant Chat as POST /api/chat (SSE)
    participant LG as LangGraph StateGraph
    participant LLM as Gemini / OpenAI-Compat
    participant MCP as /mcp (MCPServer v2.4.1)

    User->>FE: "Find spicy veg under ₹300 and add it"
    FE->>Chat: fetch() POST { message, session_id, stream: true } + Bearer
    Chat->>LG: run_chat_turn(event_queue)
    LG->>MCP: tools/list (Bearer)
    LG->>LLM: system prompt (masked profile) + history + tools
    LLM-->>LG: tool_call search_restaurants(...)
    LG-->>FE: SSE event: tool_call { name, arguments }
    LG->>MCP: tools/call search_restaurants
    MCP-->>LG: safe matching dishes
    LG-->>FE: SSE event: tool_result { name, ok: true }
    LG->>LLM: tool result
    LLM-->>LG: tool_call add_to_cart + preview_order
    LG-->>FE: SSE event: tool_call / tool_result pills
    Note over LG: If LLM calls place_order in same turn,<br/>code gate returns CONFIRMATION_REQUIRED
    LG->>LLM: preview summary
    LLM-->>LG: final assistant reply
    LG-->>FE: SSE event: token { text } (streamed chunks)
    LG-->>FE: SSE event: done { session_id, reply, tool_calls, cart, preview, order }
    FE->>FE: Sync CartDrawer / OrderTracker state immediately
```

### Registered MCP Tools (11)
`search_restaurants`, `get_menu`, `add_to_cart`, `update_cart_item`, `remove_from_cart`, `clear_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`.

---

## 6. Order Confirmation & Lifecycle State Machine

Order status is computed deterministically from PostgreSQL timestamps (`placed_at`, `cancelled_at`, `NOW()`), requiring zero background cron workers.

```mermaid
stateDiagram-v2
    [*] --> CART_EMPTY
    CART_EMPTY --> CART_ACTIVE: add_to_cart (safe + open + single restaurant)
    CART_ACTIVE --> PREVIEWED: preview_order (mints SHA-256 cart_hash + 10m TTL)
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

`GET /api/orders/{order_id}/stream` streams `event: status` every 5 seconds whenever status changes and terminates with `event: done` once the order reaches `DELIVERED` or `CANCELLED`.

---

## 7. Frontend Architecture (`frontend/src/`)

- **Zero external state manager required:** `App.jsx` coordinates the auth state machine (`checking → unauthenticated | customer | admin`), restaurant discovery, cart, preview, active order, and Genie chat session.
- **Authenticated SSE Client (`src/api/client.js`):** Implements a chunk-boundary-safe `fetch()` + `ReadableStream` SSE parser supporting `AbortSignal`, CRLF/LF normalization, 60s client-side `GET` caching, and automatic `401` session expiration handling.
- **Live Delivery Mini-Map (`OrderDeliveryMap.jsx`):** Uses Leaflet (`L.map`, StrictMode-safe cleanup) with crisp retina **Mapbox `streets-v12`** tiles (`VITE_MAPBOX_TOKEN`) and an automatic fallback to **CARTO Voyager (OpenStreetMap)** if unset or if a tile fails to load. Plots additive `restaurant_coords` and `delivery_coords` from `commerce.py` along a curved route synced to live SSE order stages.
- **Accessible Native Dialogs (`ModalShell.jsx`):** Uses native `<dialog>` with `showModal()`, `closedby="any"` light-dismiss (plus pointer-bounds fallback), and top-layer `overscroll-behavior: contain`.
- **Production Serving:** Vite dev server proxies `/api` and `/health` to `http://127.0.0.1:8000`; in production builds, FastAPI serves `frontend/dist/index.html` at `/` and mounts `frontend/dist/assets` at `/assets`.

---

## 8. Data Model Summary

| Table / View | Scope & RLS | Key Columns & Purpose |
| --- | --- | --- |
| `users` | `FORCE RLS` | `id`, `email`, `password_hash`, `role` (`customer`/`admin`), `city`, `lat`, `lng`, `diet`, `allergens[]`, `budget_rupees`, `address`, `is_eval` |
| `auth_tokens` | `SECURITY DEFINER` only | `token_hash` (SHA-256 only, never plaintext), `user_id`, `expires_at`, `revoked_at` |
| `restaurants` | Public catalog (read) / Admin (toggle) | `restaurant_id`, `name`, `city`, `cuisine`, `rating`, `lat`, `lng`, `open_hours`, `is_open`, `price_band`, `injection_flagged`, `description_raw` (excluded from FTS & APIs) |
| `dishes` | Public catalog (read) | `dish_id`, `restaurant_id`, `name`, `veg_type`, `jain_friendly`, `spice_level`, `allergens[]`, `price_rupees`, `prep_minutes`, `rating` |
| `carts` & `cart_items` | `FORCE RLS` | Row-locked (`SELECT ... FOR UPDATE`) single-restaurant active cart per user |
| `order_previews` | `FORCE RLS` | `confirmation_id`, SHA-256 `cart_hash`, `total_rupees`, `requires_high_value_confirm`, `expires_at` (10m TTL), `consumed_at` |
| `orders` & `order_items` | `FORCE RLS` | Immutable placed orders with `placed_at`, `cancelled_at`, snapshots of items/totals/restaurant coordinates for deterministic lifecycle & map tracking |
| `guardrail_audit_log` | `FORCE RLS` (Admin read via `SECURITY DEFINER`) | Structured record of every diet, allergen, closed-restaurant, multi-restaurant, confirmation, and high-value block |
| `v_agent_user_profile` | `security_invoker = true` | PII-masked read-only view for Genie (`id`, `city`, `lat`, `lng`, `diet`, `allergens`, `budget_rupees` — never `email`/`address`/`password_hash`) |

---

## 9. Key Design Trade-offs & Walkthrough Notes

| Decision | Trade-off | Rationale |
| --- | --- | --- |
| **Loopback `/mcp` over Streamable HTTP** | Slight extra loopback latency (~1–3 ms) vs importing functions directly | Guarantees Genie uses the **exact same MCP endpoint, schemas, and Bearer auth** that Claude Desktop, Cursor, or automated judges hit. |
| **Deterministic timestamp-based order lifecycle** | Fixed stage intervals (60s/120s/240s/360s) vs event-driven queue/worker | Zero background workers or cron drift, survives container restarts/Render sleep, and enables crisp SSE streaming with minimal infra. |
| **Confirmation ID + `cart_hash` in code** | One extra round-trip (`preview_order` → next-turn user "yes" → `place_order`) | Prevents accidental or prompt-injected purchases; even if the LLM ignores system instructions and invokes `place_order` on the same turn, Python blocks it with `CONFIRMATION_REQUIRED`. |
| **Ask vs Act policy (LangGraph + prompt + empty-cart check)** | Slightly conservative on vague/ambiguous inputs | When requests are vague (`"something nice"`) or reference an empty cart (`"make it two"`), Genie asks 1 clarifying question without mutating state. When constraints are concrete, it searches → adds safe items → previews → waits for "yes". |
| **120s in-memory catalog snapshot** | Up to 120s staleness if edited directly in SQL | Admin `is_open` toggles explicitly invalidate the snapshot immediately, cutting discovery latency from `13,635 ms → 24 ms` and menu latency from `11,482 ms → 6 ms`. |
| **Mapbox `streets-v12` with CARTO Voyager fallback** | Client token baked at Vite build time (`VITE_MAPBOX_TOKEN`) | Gives crisp retina street tiles in production when configured, while staying 100% functional with zero API keys on fresh clones or restricted origins. |
| **Honest Eval Failure (Intent #5)** | Reported **24/25 (96.0%)** instead of tweaking data or prompt to force 100% | In `evals/last_report.json`, `"order 10 paneer biryanis for the office"` in Pune found no open restaurant with paneer biryani. Genie refused to fabricate a dish and offered alternatives (0 safety violations). |

---

## 10. Environment & Deployment Notes

- **Windows PowerShell UTF-8 Tip:** Always write `frontend/.env.local` without a UTF-8 BOM (PowerShell 5.1 `Set-Content -Encoding utf8` adds a BOM that prevents Vite from reading the first key).
- **Neon Auth Google OAuth:** Development uses Neon's shared Google OAuth credentials (shows Neon branding on consent screen). Configure your own Google OAuth client via `neon neon-auth oauth-provider update` before production launch.
- **Admin Provisioning:** Never expose an admin signup route. Use `backend/scripts/create_admin.py` with `DATABASE_ADMIN_URL` or `ADMIN_EMAIL` / `ADMIN_PASSWORD`.
