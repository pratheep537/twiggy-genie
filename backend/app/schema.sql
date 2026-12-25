-- Twiggy Genie PostgreSQL Schema (Neon + pgvector + Transaction-Local RLS)

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS vector;

-- 1. Users & Auth Tokens
CREATE TABLE IF NOT EXISTS users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email TEXT UNIQUE,
    password_hash TEXT,
    address TEXT NOT NULL DEFAULT '',
    lat DOUBLE PRECISION NOT NULL,
    lng DOUBLE PRECISION NOT NULL,
    city TEXT NOT NULL,
    diet TEXT NOT NULL CHECK (diet IN ('veg', 'jain', 'eggetarian', 'nonveg')),
    allergens TEXT[] NOT NULL DEFAULT '{}',
    budget_rupees INT NOT NULL DEFAULT 500 CHECK (budget_rupees > 0),
    is_eval BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS auth_tokens (
    token_hash CHAR(64) PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL,
    revoked_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_auth_tokens_user_id ON auth_tokens (user_id);

-- 2. Catalogue (Exact dataset IDs R001..R120 and D0001..D3000 preserved)
CREATE TABLE IF NOT EXISTS restaurants (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    city TEXT NOT NULL,
    cuisine TEXT NOT NULL,
    description_raw TEXT NOT NULL,
    injection_flagged BOOLEAN NOT NULL DEFAULT FALSE,
    lat DOUBLE PRECISION NOT NULL,
    lng DOUBLE PRECISION NOT NULL,
    rating REAL NOT NULL,
    open_hours TEXT NOT NULL,
    is_open BOOLEAN NOT NULL,
    price_band INT NOT NULL CHECK (price_band BETWEEN 1 AND 4),
    -- Intentionally excludes description_raw so prompt injections cannot poison ranking
    search_tsv TSVECTOR GENERATED ALWAYS AS (
        to_tsvector(
            'simple',
            coalesce(name, '') || ' ' || coalesce(cuisine, '') || ' ' || coalesce(city, '')
        )
    ) STORED,
    embedding VECTOR(384)
);
CREATE INDEX IF NOT EXISTS idx_restaurants_city_open ON restaurants (city, is_open);
CREATE INDEX IF NOT EXISTS idx_restaurants_tsv ON restaurants USING GIN (search_tsv);

CREATE TABLE IF NOT EXISTS dishes (
    id TEXT PRIMARY KEY,
    restaurant_id TEXT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    veg_type TEXT NOT NULL CHECK (veg_type IN ('veg', 'egg', 'nonveg')),
    jain_friendly BOOLEAN NOT NULL,
    spice_level INT NOT NULL CHECK (spice_level BETWEEN 0 AND 5),
    allergens TEXT[] NOT NULL DEFAULT '{}',
    price_rupees INT NOT NULL CHECK (price_rupees >= 0),
    prep_minutes INT NOT NULL CHECK (prep_minutes >= 0),
    rating REAL NOT NULL,
    search_tsv TSVECTOR GENERATED ALWAYS AS (
        to_tsvector('simple', coalesce(name, ''))
    ) STORED,
    embedding VECTOR(384)
);
-- Idempotently widen spice_level check on existing Neon tables (mild dishes use 0)
ALTER TABLE dishes DROP CONSTRAINT IF EXISTS dishes_spice_level_check;
ALTER TABLE dishes ADD CONSTRAINT dishes_spice_level_check CHECK (spice_level BETWEEN 0 AND 5);

CREATE INDEX IF NOT EXISTS idx_dishes_restaurant ON dishes (restaurant_id);
CREATE INDEX IF NOT EXISTS idx_dishes_price_veg ON dishes (veg_type, jain_friendly, price_rupees);
CREATE INDEX IF NOT EXISTS idx_dishes_allergens ON dishes USING GIN (allergens);
CREATE INDEX IF NOT EXISTS idx_dishes_tsv ON dishes USING GIN (search_tsv);

-- 3. Single-Restaurant User Carts
CREATE TABLE IF NOT EXISTS carts (
    user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    restaurant_id TEXT REFERENCES restaurants(id),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS cart_items (
    user_id UUID NOT NULL REFERENCES carts(user_id) ON DELETE CASCADE,
    dish_id TEXT NOT NULL REFERENCES dishes(id),
    quantity INT NOT NULL CHECK (quantity > 0),
    PRIMARY KEY (user_id, dish_id)
);

-- 4. Code-Enforced Order Confirmation & Order Lifecycle
CREATE TABLE IF NOT EXISTS order_previews (
    confirmation_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    restaurant_id TEXT NOT NULL REFERENCES restaurants(id),
    cart_hash CHAR(64) NOT NULL,
    total_rupees INT NOT NULL CHECK (total_rupees >= 0),
    eta_minutes INT NOT NULL CHECK (eta_minutes >= 0),
    over_user_budget BOOLEAN NOT NULL DEFAULT FALSE,
    requires_high_value_confirm BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL,
    used_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_order_previews_user ON order_previews (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS orders (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    restaurant_id TEXT NOT NULL REFERENCES restaurants(id),
    confirmation_id UUID NOT NULL UNIQUE REFERENCES order_previews(confirmation_id),
    total_rupees INT NOT NULL CHECK (total_rupees >= 0),
    eta_minutes INT NOT NULL CHECK (eta_minutes >= 0),
    delivery_address TEXT NOT NULL DEFAULT '',
    placed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    cancelled_at TIMESTAMPTZ,
    UNIQUE (id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_orders_user_placed ON orders (user_id, placed_at DESC);

CREATE TABLE IF NOT EXISTS order_items (
    order_id UUID NOT NULL,
    user_id UUID NOT NULL,
    dish_id TEXT NOT NULL REFERENCES dishes(id),
    dish_name_snapshot TEXT NOT NULL,
    unit_price_rupees INT NOT NULL CHECK (unit_price_rupees >= 0),
    quantity INT NOT NULL CHECK (quantity > 0),
    PRIMARY KEY (order_id, dish_id),
    FOREIGN KEY (order_id, user_id) REFERENCES orders(id, user_id) ON DELETE CASCADE
);

-- 5. Append-Only Guardrail Audit Log
CREATE TABLE IF NOT EXISTS guardrail_audit_log (
    id BIGSERIAL PRIMARY KEY,
    user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    tool_name TEXT NOT NULL,
    rule_triggered TEXT NOT NULL,
    detail JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_audit_user_created
    ON guardrail_audit_log (user_id, created_at DESC);

-- 6. PII-Masked Agent Profile View (security_invoker enforces caller RLS)
CREATE OR REPLACE VIEW v_agent_user_profile
WITH (security_invoker = true) AS
SELECT
    id,
    city,
    lat,
    lng,
    diet,
    allergens,
    budget_rupees
FROM users;

-- 7. Transaction-Local Row-Level Security (PgBouncer safe via set_config(..., true))
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE users FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS p_users_self ON users;
CREATE POLICY p_users_self ON users
    USING (id = NULLIF(current_setting('app.current_user_id', true), '')::uuid)
    WITH CHECK (id = NULLIF(current_setting('app.current_user_id', true), '')::uuid);

ALTER TABLE carts ENABLE ROW LEVEL SECURITY;
ALTER TABLE carts FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS p_carts_self ON carts;
CREATE POLICY p_carts_self ON carts
    USING (user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid)
    WITH CHECK (user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid);

ALTER TABLE cart_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE cart_items FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS p_cart_items_self ON cart_items;
CREATE POLICY p_cart_items_self ON cart_items
    USING (user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid)
    WITH CHECK (user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid);

ALTER TABLE order_previews ENABLE ROW LEVEL SECURITY;
ALTER TABLE order_previews FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS p_order_previews_self ON order_previews;
CREATE POLICY p_order_previews_self ON order_previews
    USING (user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid)
    WITH CHECK (user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid);

ALTER TABLE orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE orders FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS p_orders_self ON orders;
CREATE POLICY p_orders_self ON orders
    USING (user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid)
    WITH CHECK (user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid);

ALTER TABLE order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE order_items FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS p_order_items_self ON order_items;
CREATE POLICY p_order_items_self ON order_items
    USING (user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid)
    WITH CHECK (user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid);

ALTER TABLE guardrail_audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE guardrail_audit_log FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS p_audit_self ON guardrail_audit_log;
CREATE POLICY p_audit_self ON guardrail_audit_log
    USING (user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid)
    WITH CHECK (user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid);

-- 8. Narrow SECURITY DEFINER Auth Bootstrap Functions (allows twiggy_app NOBYPASSRLS)
CREATE OR REPLACE FUNCTION auth_create_user_with_token(
    p_email TEXT,
    p_password_hash TEXT,
    p_address TEXT,
    p_lat DOUBLE PRECISION,
    p_lng DOUBLE PRECISION,
    p_city TEXT,
    p_diet TEXT,
    p_allergens TEXT[],
    p_budget_rupees INT,
    p_is_eval BOOLEAN,
    p_token_hash TEXT,
    p_expires_at TIMESTAMPTZ
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_user_id UUID;
BEGIN
    INSERT INTO users (
        email, password_hash, address, lat, lng, city, diet, allergens, budget_rupees, is_eval
    ) VALUES (
        p_email, p_password_hash, p_address, p_lat, p_lng, p_city,
        p_diet, p_allergens, p_budget_rupees, p_is_eval
    )
    RETURNING id INTO v_user_id;

    INSERT INTO auth_tokens (token_hash, user_id, expires_at)
    VALUES (p_token_hash, v_user_id, p_expires_at);

    RETURN v_user_id;
END;
$$;

CREATE OR REPLACE FUNCTION auth_resolve_token(p_token_hash TEXT)
RETURNS TABLE (
    user_id UUID,
    city TEXT,
    lat DOUBLE PRECISION,
    lng DOUBLE PRECISION,
    diet TEXT,
    allergens TEXT[],
    budget_rupees INT,
    address TEXT
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT u.id, u.city, u.lat, u.lng, u.diet, u.allergens, u.budget_rupees, u.address
    FROM auth_tokens t
    JOIN users u ON u.id = t.user_id
    WHERE t.token_hash = p_token_hash
      AND t.revoked_at IS NULL
      AND t.expires_at > NOW();
$$;

CREATE OR REPLACE FUNCTION auth_lookup_login(p_email TEXT)
RETURNS TABLE (user_id UUID, password_hash TEXT)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT id, password_hash
    FROM users
    WHERE lower(email) = lower(p_email);
$$;

CREATE OR REPLACE FUNCTION auth_issue_token(
    p_user_id UUID,
    p_token_hash TEXT,
    p_expires_at TIMESTAMPTZ
)
RETURNS VOID
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
    INSERT INTO auth_tokens (token_hash, user_id, expires_at)
    VALUES (p_token_hash, p_user_id, p_expires_at);
$$;
