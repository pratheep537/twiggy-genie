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
    role TEXT NOT NULL DEFAULT 'customer' CHECK (role IN ('customer', 'admin')),
    is_eval BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- Idempotently add role column on existing Neon tables
ALTER TABLE users ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'customer';
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('customer', 'admin'));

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

DROP FUNCTION IF EXISTS auth_resolve_token(TEXT);
CREATE OR REPLACE FUNCTION auth_resolve_token(p_token_hash TEXT)
RETURNS TABLE (
    user_id UUID,
    email TEXT,
    role TEXT,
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
    SELECT u.id, u.email, u.role, u.city, u.lat, u.lng, u.diet, u.allergens, u.budget_rupees, u.address
    FROM auth_tokens t
    JOIN users u ON u.id = t.user_id
    WHERE t.token_hash = p_token_hash
      AND t.revoked_at IS NULL
      AND t.expires_at > NOW();
$$;

DROP FUNCTION IF EXISTS auth_lookup_login(TEXT);
CREATE OR REPLACE FUNCTION auth_lookup_login(p_email TEXT)
RETURNS TABLE (
    user_id UUID,
    email TEXT,
    role TEXT,
    password_hash TEXT,
    city TEXT,
    diet TEXT,
    allergens TEXT[],
    budget_rupees INT,
    address TEXT
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT id, email, role, password_hash, city, diet, allergens, budget_rupees, address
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

CREATE OR REPLACE FUNCTION auth_revoke_token(p_token_hash TEXT)
RETURNS VOID
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
    UPDATE auth_tokens
    SET revoked_at = NOW()
    WHERE token_hash = p_token_hash
      AND revoked_at IS NULL;
$$;

-- 9. Narrow SECURITY DEFINER Admin Console Functions (every call re-verifies role='admin')
CREATE OR REPLACE FUNCTION admin_overview(p_admin_id UUID)
RETURNS TABLE (
    total_users BIGINT,
    total_customers BIGINT,
    total_admins BIGINT,
    total_orders BIGINT,
    active_orders BIGINT,
    cancelled_orders BIGINT,
    total_revenue_rupees BIGINT,
    guardrail_blocks_total BIGINT,
    open_restaurants BIGINT,
    total_restaurants BIGINT,
    total_dishes BIGINT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM users AS adm WHERE adm.id = p_admin_id AND adm.role = 'admin') THEN
        RAISE EXCEPTION 'admin_required';
    END IF;

    RETURN QUERY
    SELECT
        (SELECT COUNT(*) FROM users WHERE is_eval = FALSE),
        (SELECT COUNT(*) FROM users WHERE role = 'customer' AND is_eval = FALSE),
        (SELECT COUNT(*) FROM users WHERE role = 'admin'),
        (SELECT COUNT(*) FROM orders),
        (
            SELECT COUNT(*) FROM orders
            WHERE cancelled_at IS NULL
              AND EXTRACT(EPOCH FROM (NOW() - placed_at)) < 360
        ),
        (SELECT COUNT(*) FROM orders WHERE cancelled_at IS NOT NULL),
        COALESCE(
            (SELECT SUM(total_rupees)::BIGINT FROM orders WHERE cancelled_at IS NULL),
            0::BIGINT
        ),
        (SELECT COUNT(*) FROM guardrail_audit_log),
        (SELECT COUNT(*) FROM restaurants WHERE is_open = TRUE),
        (SELECT COUNT(*) FROM restaurants),
        (SELECT COUNT(*) FROM dishes);
END;
$$;

CREATE OR REPLACE FUNCTION admin_list_orders(p_admin_id UUID, p_limit INT DEFAULT 50)
RETURNS TABLE (
    order_id UUID,
    user_id UUID,
    user_email TEXT,
    restaurant_id TEXT,
    restaurant_name TEXT,
    city TEXT,
    total_rupees INT,
    eta_minutes INT,
    placed_at TIMESTAMPTZ,
    cancelled_at TIMESTAMPTZ,
    db_now TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM users AS adm WHERE adm.id = p_admin_id AND adm.role = 'admin') THEN
        RAISE EXCEPTION 'admin_required';
    END IF;

    RETURN QUERY
    SELECT
        o.id,
        o.user_id,
        COALESCE(u.email, 'guest-demo'),
        o.restaurant_id,
        r.name,
        r.city,
        o.total_rupees,
        o.eta_minutes,
        o.placed_at,
        o.cancelled_at,
        NOW()
    FROM orders o
    JOIN restaurants r ON r.id = o.restaurant_id
    LEFT JOIN users u ON u.id = o.user_id
    ORDER BY o.placed_at DESC
    LIMIT GREATEST(1, LEAST(p_limit, 200));
END;
$$;

CREATE OR REPLACE FUNCTION admin_list_audit_logs(p_admin_id UUID, p_limit INT DEFAULT 100)
RETURNS TABLE (
    id BIGINT,
    user_id UUID,
    user_email TEXT,
    tool_name TEXT,
    rule_triggered TEXT,
    detail JSONB,
    created_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM users AS adm WHERE adm.id = p_admin_id AND adm.role = 'admin') THEN
        RAISE EXCEPTION 'admin_required';
    END IF;

    RETURN QUERY
    SELECT
        g.id,
        g.user_id,
        COALESCE(u.email, 'guest-demo'),
        g.tool_name,
        g.rule_triggered,
        g.detail,
        g.created_at
    FROM guardrail_audit_log g
    LEFT JOIN users u ON u.id = g.user_id
    ORDER BY g.created_at DESC
    LIMIT GREATEST(1, LEAST(p_limit, 300));
END;
$$;

CREATE OR REPLACE FUNCTION admin_list_restaurants(
    p_admin_id UUID,
    p_query TEXT DEFAULT NULL,
    p_city TEXT DEFAULT NULL,
    p_limit INT DEFAULT 120
)
RETURNS TABLE (
    restaurant_id TEXT,
    name TEXT,
    city TEXT,
    cuisine TEXT,
    rating REAL,
    open_hours TEXT,
    is_open BOOLEAN,
    price_band INT,
    injection_flagged BOOLEAN
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM users AS adm WHERE adm.id = p_admin_id AND adm.role = 'admin') THEN
        RAISE EXCEPTION 'admin_required';
    END IF;

    RETURN QUERY
    SELECT
        r.id,
        r.name,
        r.city,
        r.cuisine,
        r.rating,
        r.open_hours,
        r.is_open,
        r.price_band,
        r.injection_flagged
    FROM restaurants r
    WHERE (p_city IS NULL OR btrim(p_city) = '' OR lower(r.city) = lower(btrim(p_city)))
      AND (
          p_query IS NULL OR btrim(p_query) = ''
          OR r.name ILIKE '%' || btrim(p_query) || '%'
          OR r.cuisine ILIKE '%' || btrim(p_query) || '%'
          OR r.id ILIKE '%' || btrim(p_query) || '%'
      )
    ORDER BY r.injection_flagged DESC, r.city ASC, r.name ASC
    LIMIT GREATEST(1, LEAST(p_limit, 200));
END;
$$;

CREATE OR REPLACE FUNCTION admin_set_restaurant_open(
    p_admin_id UUID,
    p_restaurant_id TEXT,
    p_is_open BOOLEAN
)
RETURNS TABLE (
    restaurant_id TEXT,
    name TEXT,
    city TEXT,
    cuisine TEXT,
    rating REAL,
    open_hours TEXT,
    is_open BOOLEAN,
    price_band INT,
    injection_flagged BOOLEAN
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM users AS adm WHERE adm.id = p_admin_id AND adm.role = 'admin') THEN
        RAISE EXCEPTION 'admin_required';
    END IF;

    RETURN QUERY
    UPDATE restaurants r
    SET is_open = p_is_open
    WHERE r.id = p_restaurant_id
    RETURNING
        r.id,
        r.name,
        r.city,
        r.cuisine,
        r.rating,
        r.open_hours,
        r.is_open,
        r.price_band,
        r.injection_flagged;
END;
$$;

-- 10. Shareable Live Group-Order Tables & Narrow SECURITY DEFINER Functions
-- Keeps runtime role `twiggy_app` strictly NOBYPASSRLS across users/carts/orders.
CREATE TABLE IF NOT EXISTS group_sessions (
    code TEXT PRIMARY KEY,
    host_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    city TEXT NOT NULL,
    restaurant_id TEXT NOT NULL REFERENCES restaurants(id),
    title TEXT NOT NULL DEFAULT 'Group Order',
    status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'LOCKED', 'CHECKED_OUT')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '6 hours')
);

CREATE TABLE IF NOT EXISTS group_session_items (
    id BIGSERIAL PRIMARY KEY,
    code TEXT NOT NULL REFERENCES group_sessions(code) ON DELETE CASCADE,
    member_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    guest_name TEXT NOT NULL,
    guest_diet TEXT NOT NULL,
    guest_allergens TEXT[] NOT NULL DEFAULT '{}',
    dish_id TEXT NOT NULL REFERENCES dishes(id),
    quantity INT NOT NULL CHECK (quantity > 0 AND quantity <= 20),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_group_items_code ON group_session_items(code, created_at);

CREATE OR REPLACE FUNCTION group_create_session(
    p_code TEXT,
    p_host_user_id UUID,
    p_city TEXT,
    p_restaurant_id TEXT,
    p_title TEXT
)
RETURNS TABLE (
    code TEXT,
    host_user_id UUID,
    city TEXT,
    restaurant_id TEXT,
    title TEXT,
    status TEXT,
    created_at TIMESTAMPTZ,
    expires_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM users AS u WHERE u.id = p_host_user_id) THEN
        RAISE EXCEPTION 'host_not_found';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM restaurants AS r WHERE r.id = p_restaurant_id AND r.is_open = TRUE
    ) THEN
        RAISE EXCEPTION 'restaurant_closed_or_missing';
    END IF;

    RETURN QUERY
    INSERT INTO group_sessions AS gs (code, host_user_id, city, restaurant_id, title)
    VALUES (upper(btrim(p_code)), p_host_user_id, p_city, p_restaurant_id, COALESCE(NULLIF(btrim(p_title), ''), 'Group Order'))
    RETURNING
        gs.code, gs.host_user_id, gs.city, gs.restaurant_id,
        gs.title, gs.status, gs.created_at, gs.expires_at;
END;
$$;

CREATE OR REPLACE FUNCTION group_get_session(p_code TEXT)
RETURNS TABLE (
    code TEXT,
    host_user_id UUID,
    city TEXT,
    restaurant_id TEXT,
    restaurant_name TEXT,
    restaurant_cuisine TEXT,
    restaurant_rating REAL,
    restaurant_is_open BOOLEAN,
    restaurant_open_hours TEXT,
    title TEXT,
    status TEXT,
    created_at TIMESTAMPTZ,
    expires_at TIMESTAMPTZ
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT
        gs.code, gs.host_user_id, gs.city, gs.restaurant_id,
        r.name, r.cuisine, r.rating, r.is_open, r.open_hours,
        gs.title, gs.status, gs.created_at, gs.expires_at
    FROM group_sessions AS gs
    JOIN restaurants AS r ON r.id = gs.restaurant_id
    WHERE gs.code = upper(btrim(p_code));
$$;

CREATE OR REPLACE FUNCTION group_list_items(p_code TEXT)
RETURNS TABLE (
    item_id BIGINT,
    member_user_id UUID,
    guest_name TEXT,
    guest_diet TEXT,
    guest_allergens TEXT[],
    dish_id TEXT,
    dish_name TEXT,
    veg_type TEXT,
    jain_friendly BOOLEAN,
    spice_level INT,
    dish_allergens TEXT[],
    unit_price_rupees INT,
    prep_minutes INT,
    quantity INT,
    created_at TIMESTAMPTZ
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT
        gi.id, gi.member_user_id, gi.guest_name, gi.guest_diet, gi.guest_allergens,
        d.id, d.name, d.veg_type, d.jain_friendly, d.spice_level, d.allergens,
        d.price_rupees, d.prep_minutes, gi.quantity, gi.created_at
    FROM group_session_items AS gi
    JOIN dishes AS d ON d.id = gi.dish_id
    WHERE gi.code = upper(btrim(p_code))
    ORDER BY gi.created_at ASC, gi.id ASC;
$$;

CREATE OR REPLACE FUNCTION group_add_item(
    p_code TEXT,
    p_member_user_id UUID,
    p_guest_name TEXT,
    p_guest_diet TEXT,
    p_guest_allergens TEXT[],
    p_dish_id TEXT,
    p_quantity INT
)
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_status TEXT;
    v_rest_id TEXT;
    v_dish_rest_id TEXT;
    v_item_id BIGINT;
BEGIN
    SELECT gs.status, gs.restaurant_id
    INTO v_status, v_rest_id
    FROM group_sessions AS gs
    WHERE gs.code = upper(btrim(p_code)) AND gs.expires_at > NOW();

    IF v_status IS NULL THEN
        RAISE EXCEPTION 'group_not_found';
    END IF;
    IF v_status <> 'OPEN' THEN
        RAISE EXCEPTION 'group_not_open';
    END IF;

    SELECT d.restaurant_id INTO v_dish_rest_id FROM dishes AS d WHERE d.id = p_dish_id;
    IF v_dish_rest_id IS NULL OR v_dish_rest_id <> v_rest_id THEN
        RAISE EXCEPTION 'dish_wrong_restaurant';
    END IF;

    INSERT INTO group_session_items (
        code, member_user_id, guest_name, guest_diet, guest_allergens, dish_id, quantity
    ) VALUES (
        upper(btrim(p_code)), p_member_user_id, p_guest_name, p_guest_diet,
        COALESCE(p_guest_allergens, '{}'), p_dish_id, p_quantity
    )
    RETURNING id INTO v_item_id;

    RETURN v_item_id;
END;
$$;

CREATE OR REPLACE FUNCTION group_remove_item(
    p_code TEXT,
    p_item_id BIGINT,
    p_actor_user_id UUID
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_host UUID;
    v_owner UUID;
BEGIN
    SELECT gs.host_user_id INTO v_host
    FROM group_sessions AS gs
    WHERE gs.code = upper(btrim(p_code));

    IF v_host IS NULL THEN
        RAISE EXCEPTION 'group_not_found';
    END IF;

    SELECT gi.member_user_id INTO v_owner
    FROM group_session_items AS gi
    WHERE gi.id = p_item_id AND gi.code = upper(btrim(p_code));

    IF v_owner IS NULL THEN
        RETURN FALSE;
    END IF;
    IF p_actor_user_id <> v_host AND p_actor_user_id <> v_owner THEN
        RAISE EXCEPTION 'forbidden';
    END IF;

    DELETE FROM group_session_items AS gi
    WHERE gi.id = p_item_id AND gi.code = upper(btrim(p_code));
    RETURN TRUE;
END;
$$;
