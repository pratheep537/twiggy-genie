import { DEFAULT_PROFILE } from '../constants'

const STORAGE_KEY = 'twiggy_genie_session_v2'
const LEGACY_STORAGE_KEY = 'twiggy_genie_session_v1'

let sessionCache = loadStoredSession()
let authExpiredHandler = null

const GET_CACHE_TTL_MS = 60_000
const getCache = new Map()

function clearGetCache() {
  getCache.clear()
}

async function cachedApiGet(path) {
  const token = getStoredToken()
  const key = `${token || 'anon'}::${path}`
  const hit = getCache.get(key)
  if (hit && hit.expiresAt > Date.now()) {
    return hit.data
  }
  const data = await apiFetch(path)
  if (getCache.size > 100) getCache.clear()
  getCache.set(key, { data, expiresAt: Date.now() + GET_CACHE_TTL_MS })
  return data
}

export class ApiError extends Error {
  constructor(message, { status = 500, code = 'API_ERROR', detail = null } = {}) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.detail = detail
  }
}

export function setAuthExpiredHandler(fn) {
  authExpiredHandler = fn
}

export function loadStoredSession() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw)
      if (parsed && typeof parsed.token === 'string' && parsed.profile) {
        return {
          token: parsed.token,
          profile: parsed.profile,
          user: parsed.user || { role: 'customer', email: null, isGuest: true },
          authMode: parsed.authMode || (parsed.user?.role === 'admin' ? 'admin' : 'guest'),
        }
      }
    }
    // Migrate v1 guest token if present
    const legacy = localStorage.getItem(LEGACY_STORAGE_KEY)
    if (legacy) {
      const parsed = JSON.parse(legacy)
      if (parsed && typeof parsed.token === 'string' && parsed.profile) {
        return {
          token: parsed.token,
          profile: parsed.profile,
          user: { role: 'customer', email: null, isGuest: true },
          authMode: 'guest',
        }
      }
    }
  } catch {
    // Ignore storage parse failures
  }
  return null
}

function saveStoredSession(session) {
  sessionCache = session
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(session))
    localStorage.removeItem(LEGACY_STORAGE_KEY)
  } catch {
    // Ignore quota errors
  }
}

export function clearStoredSession() {
  sessionCache = null
  clearGetCache()
  try {
    localStorage.removeItem(STORAGE_KEY)
    localStorage.removeItem(LEGACY_STORAGE_KEY)
  } catch {
    // Ignore storage failures
  }
}

export function getStoredSession() {
  return sessionCache
}

export function getStoredProfile() {
  return sessionCache?.profile || DEFAULT_PROFILE
}

export function getStoredToken() {
  return sessionCache?.token || null
}

function profileFromUser(user, fallback = DEFAULT_PROFILE) {
  return {
    city: user?.city || fallback.city,
    diet: user?.diet || fallback.diet,
    allergens: Array.isArray(user?.allergens) ? user.allergens : [],
    budget: Math.max(100, Number(user?.budget) || fallback.budget),
    address: user?.address || `Central ${user?.city || fallback.city}`,
  }
}

function parseErrorPayload(payload, status) {
  if (!payload) {
    return new ApiError(`Request failed (${status})`, { status })
  }
  const detail = payload.detail
  if (detail && typeof detail === 'object') {
    const msg = String(detail.message || `Request failed (${status})`).replace(/\?(?=\d)/g, '₹')
    return new ApiError(msg, {
      status,
      code: detail.code || 'API_ERROR',
      detail: detail.detail || null,
    })
  }
  if (typeof detail === 'string') {
    return new ApiError(detail.replace(/\?(?=\d)/g, '₹'), { status })
  }
  if (Array.isArray(detail) && detail.length > 0) {
    return new ApiError(detail[0]?.msg || `Validation failed (${status})`, {
      status,
      code: 'VALIDATION_ERROR',
      detail,
    })
  }
  return new ApiError(`Request failed (${status})`, { status })
}

export async function createProfileSession(profile) {
  const cleanProfile = profileFromUser(profile, DEFAULT_PROFILE)

  const res = await fetch('/api/eval/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(cleanProfile),
  })

  if (!res.ok) {
    const body = await res.json().catch(() => null)
    throw parseErrorPayload(body, res.status)
  }

  const data = await res.json()
  const session = {
    token: data.token,
    profile: cleanProfile,
    user: { role: 'customer', email: null, isGuest: true, ...cleanProfile },
    authMode: 'guest',
  }
  saveStoredSession(session)
  return session
}

export async function customerSignup(payload) {
  const res = await fetch('/api/auth/signup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: payload.email.trim(),
      password: payload.password,
      city: payload.city || DEFAULT_PROFILE.city,
      diet: payload.diet || DEFAULT_PROFILE.diet,
      allergens: Array.isArray(payload.allergens) ? payload.allergens : [],
      budget: Math.max(100, Number(payload.budget) || DEFAULT_PROFILE.budget),
      address: payload.address || `Central ${payload.city || DEFAULT_PROFILE.city}`,
    }),
  })
  if (!res.ok) {
    const body = await res.json().catch(() => null)
    throw parseErrorPayload(body, res.status)
  }
  const data = await res.json()
  const user = { ...data.user, role: data.user?.role || 'customer', isGuest: false }
  const session = {
    token: data.token,
    profile: profileFromUser(user),
    user,
    authMode: 'customer',
  }
  saveStoredSession(session)
  return session
}

export async function customerLogin(email, password) {
  const res = await fetch('/api/auth/customer/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: email.trim(), password }),
  })
  if (!res.ok) {
    const body = await res.json().catch(() => null)
    throw parseErrorPayload(body, res.status)
  }
  const data = await res.json()
  const user = { ...data.user, role: 'customer', isGuest: false }
  const session = {
    token: data.token,
    profile: profileFromUser(user),
    user,
    authMode: 'customer',
  }
  saveStoredSession(session)
  return session
}

export async function adminLogin(email, password) {
  const res = await fetch('/api/auth/admin/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: email.trim(), password }),
  })
  if (!res.ok) {
    const body = await res.json().catch(() => null)
    throw parseErrorPayload(body, res.status)
  }
  const data = await res.json()
  const user = { ...data.user, role: 'admin', isGuest: false }
  const session = {
    token: data.token,
    profile: profileFromUser(user),
    user,
    authMode: 'admin',
  }
  saveStoredSession(session)
  return session
}

export async function exchangeNeonToken(neonToken, profileDefaults = DEFAULT_PROFILE) {
  const res = await fetch('/api/auth/neon/exchange', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      neon_token: neonToken,
      city: profileDefaults.city || DEFAULT_PROFILE.city,
      diet: profileDefaults.diet || DEFAULT_PROFILE.diet,
      allergens: Array.isArray(profileDefaults.allergens) ? profileDefaults.allergens : [],
      budget: Math.max(100, Number(profileDefaults.budget) || DEFAULT_PROFILE.budget),
      address: profileDefaults.address || `Central ${profileDefaults.city || DEFAULT_PROFILE.city}`,
    }),
  })
  if (!res.ok) {
    const body = await res.json().catch(() => null)
    throw parseErrorPayload(body, res.status)
  }
  const data = await res.json()
  const user = { ...data.user, role: 'customer', isGuest: false }
  const session = {
    token: data.token,
    profile: profileFromUser(user),
    user,
    authMode: 'customer',
  }
  saveStoredSession(session)
  return session
}

export async function logoutSession() {
  const token = getStoredToken()
  if (token) {
    await fetch('/api/auth/logout', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    }).catch(() => null)
  }
  clearStoredSession()
}

export async function updateCustomerProfile(profile) {
  const updated = await apiFetch('/api/profile', {
    method: 'PATCH',
    body: JSON.stringify({
      city: profile.city,
      diet: profile.diet,
      allergens: profile.allergens,
      budget: Math.max(100, Number(profile.budget) || DEFAULT_PROFILE.budget),
      address: profile.address,
    }),
  })
  if (sessionCache) {
    clearGetCache()
    const nextSession = {
      ...sessionCache,
      profile: profileFromUser(updated, sessionCache.profile),
      user: { ...sessionCache.user, ...updated, isGuest: sessionCache.authMode === 'guest' },
    }
    saveStoredSession(nextSession)
    return nextSession
  }
  return updated
}

export async function getCurrentUser() {
  const data = await apiFetch('/api/auth/me', {}, { notifyOn401: false })
  if (sessionCache) {
    const isGuest = !data.email
    const nextSession = {
      ...sessionCache,
      profile: profileFromUser(data, sessionCache.profile),
      user: { ...data, isGuest },
      authMode: data.role === 'admin' ? 'admin' : isGuest ? 'guest' : 'customer',
    }
    saveStoredSession(nextSession)
    return nextSession
  }
  return { user: data, profile: profileFromUser(data) }
}

async function apiFetch(path, options = {}, { notifyOn401 = true } = {}) {
  const token = getStoredToken()
  if (!token) {
    throw new ApiError('Please sign in to continue.', { status: 401, code: 'UNAUTHENTICATED' })
  }

  const headers = {
    Accept: 'application/json',
    ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    ...(options.headers || {}),
    Authorization: `Bearer ${token}`,
  }

  const res = await fetch(path, {
    ...options,
    headers,
  })

  if (res.status === 401) {
    if (notifyOn401) {
      clearStoredSession()
      authExpiredHandler?.()
    }
    const errBody = await res.json().catch(() => null)
    throw parseErrorPayload(errBody, 401)
  }

  if (!res.ok) {
    const errBody = await res.json().catch(() => null)
    throw parseErrorPayload(errBody, res.status)
  }

  return res.json()
}

export async function getHealth() {
  const res = await fetch('/health', { headers: { Accept: 'application/json' } })
  if (!res.ok) {
    throw new ApiError(`Health check failed (${res.status})`, { status: res.status })
  }
  return res.json()
}

export async function searchRestaurants(params = {}) {
  const qs = new URLSearchParams()
  if (params.q && params.q.trim()) qs.set('q', params.q.trim())
  if (params.cuisine) qs.set('cuisine', params.cuisine)
  if (params.max_price != null && params.max_price !== '') {
    qs.set('max_price', String(params.max_price))
  }
  if (params.min_rating != null && params.min_rating !== '') {
    qs.set('min_rating', String(params.min_rating))
  }
  if (params.max_eta_minutes != null && params.max_eta_minutes !== '') {
    qs.set('max_eta_minutes', String(params.max_eta_minutes))
  }
  if (params.min_spice_level != null && params.min_spice_level !== '') {
    qs.set('min_spice_level', String(params.min_spice_level))
  }
  if (params.include_closed) qs.set('include_closed', 'true')
  qs.set('limit', String(params.limit || 12))

  return cachedApiGet(`/api/restaurants?${qs.toString()}`)
}

export async function getRestaurantMenu(restaurantId) {
  return cachedApiGet(`/api/restaurants/${encodeURIComponent(restaurantId)}/menu`)
}

export async function getCart() {
  return apiFetch('/api/cart')
}

export async function addCartItem(dishId, quantity = 1) {
  return apiFetch('/api/cart/items', {
    method: 'POST',
    body: JSON.stringify({ dish_id: dishId, quantity }),
  })
}

export async function updateCartItem(dishId, quantity) {
  return apiFetch(`/api/cart/items/${encodeURIComponent(dishId)}`, {
    method: 'PATCH',
    body: JSON.stringify({ quantity }),
  })
}

export async function removeCartItem(dishId) {
  return apiFetch(`/api/cart/items/${encodeURIComponent(dishId)}`, {
    method: 'DELETE',
  })
}

export async function clearCart() {
  return apiFetch('/api/cart', { method: 'DELETE' })
}

export async function previewOrder() {
  return apiFetch('/api/orders/preview', { method: 'POST' })
}

export async function placeOrder(confirmationId, highValueConfirmed = false) {
  return apiFetch('/api/orders', {
    method: 'POST',
    body: JSON.stringify({
      confirmation_id: confirmationId,
      high_value_confirmed: Boolean(highValueConfirmed),
    }),
  })
}

export async function listOrders(limit = 10) {
  return apiFetch(`/api/orders?limit=${encodeURIComponent(limit)}`)
}

export async function getUsualOrder() {
  return apiFetch('/api/orders/usual')
}

export async function getOrder(orderId) {
  return apiFetch(`/api/orders/${encodeURIComponent(orderId)}`)
}

export async function cancelOrder(orderId) {
  return apiFetch(`/api/orders/${encodeURIComponent(orderId)}/cancel`, {
    method: 'POST',
  })
}

// --- Admin API Endpoints (role='admin' enforced server-side & in Postgres) ---
export async function getAdminOverview() {
  return apiFetch('/api/admin/overview')
}

export async function getAdminOrders(limit = 50) {
  return apiFetch(`/api/admin/orders?limit=${encodeURIComponent(limit)}`)
}

export async function getAdminAuditLogs(limit = 100) {
  return apiFetch(`/api/admin/audit-logs?limit=${encodeURIComponent(limit)}`)
}

export async function getAdminRestaurants({ q = '', city = '', limit = 120 } = {}) {
  const qs = new URLSearchParams()
  if (q && q.trim()) qs.set('q', q.trim())
  if (city && city.trim()) qs.set('city', city.trim())
  qs.set('limit', String(limit))
  return apiFetch(`/api/admin/restaurants?${qs.toString()}`)
}

export async function setAdminRestaurantOpen(restaurantId, isOpen) {
  return apiFetch(`/api/admin/restaurants/${encodeURIComponent(restaurantId)}`, {
    method: 'PATCH',
    body: JSON.stringify({ is_open: Boolean(isOpen) }),
  })
}

export async function runAdminRedTeam() {
  return apiFetch('/api/admin/redteam/run', { method: 'POST' })
}

/**
 * Consume an authenticated Server-Sent Events stream using fetch() + ReadableStream
 * (EventSource cannot send Authorization: Bearer headers).
 */
export async function consumeSSEStream(url, { method = 'GET', body = null, signal, onEvent }) {
  const token = getStoredToken()
  if (!token) {
    throw new ApiError('Please sign in to continue.', { status: 401, code: 'UNAUTHENTICATED' })
  }

  const res = await fetch(url, {
    method,
    headers: {
      Accept: 'text/event-stream',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      Authorization: `Bearer ${token}`,
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal,
  })

  if (res.status === 401) {
    clearStoredSession()
    authExpiredHandler?.()
    const errBody = await res.json().catch(() => null)
    throw parseErrorPayload(errBody, 401)
  }

  if (!res.ok) {
    const errBody = await res.json().catch(() => null)
    throw parseErrorPayload(errBody, res.status)
  }

  if (!res.body) {
    throw new ApiError('Streaming response body is unavailable', { status: 500 })
  }

  const reader = res.body.getReader()
  const decoder = new TextDecoder('utf-8')
  let buffer = ''

  const dispatchBlock = (rawBlock) => {
    const block = rawBlock.replace(/\r/g, '').trim()
    if (!block) return
    let eventName = 'message'
    const dataLines = []
    for (const line of block.split('\n')) {
      if (line.startsWith(':')) continue
      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim()
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trimStart())
      }
    }
    const rawData = dataLines.join('\n')
    let parsed
    if (rawData) {
      try {
        parsed = JSON.parse(rawData)
      } catch {
        parsed = { raw: rawData }
      }
    } else {
      parsed = {}
    }
    onEvent?.(eventName, parsed)
  }

  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const normalized = buffer.replace(/\r\n/g, '\n')
      const parts = normalized.split('\n\n')
      buffer = parts.pop() || ''
      for (const part of parts) {
        dispatchBlock(part)
      }
    }
    buffer += decoder.decode()
    if (buffer.trim()) {
      dispatchBlock(buffer)
    }
  } finally {
    try {
      reader.releaseLock()
    } catch {
      // Already released
    }
  }
}

export function streamGenieChat({ message, sessionId, signal, onEvent }) {
  return consumeSSEStream('/api/chat', {
    method: 'POST',
    body: {
      message,
      session_id: sessionId || null,
      stream: true,
    },
    signal,
    onEvent,
  })
}

export function streamOrderStatus({ orderId, signal, onEvent }) {
  return consumeSSEStream(`/api/orders/${encodeURIComponent(orderId)}/stream`, {
    method: 'GET',
    signal,
    onEvent,
  })
}

// --- Multi-Guest CSP Solver & Live Shareable Group-Order Endpoints ---
export async function solveGroupOrder(payload) {
  return apiFetch('/api/group-solver/solve', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export async function createGroupSession(payload) {
  return apiFetch('/api/groups', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export async function getGroupSession(code) {
  return apiFetch(`/api/groups/${encodeURIComponent(code)}`)
}

export async function addGroupItem(code, payload) {
  return apiFetch(`/api/groups/${encodeURIComponent(code)}/items`, {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export async function removeGroupItem(code, itemId) {
  return apiFetch(
    `/api/groups/${encodeURIComponent(code)}/items/${encodeURIComponent(itemId)}`,
    { method: 'DELETE' }
  )
}

export async function checkoutGroupToCart(code) {
  return apiFetch(`/api/groups/${encodeURIComponent(code)}/checkout-to-cart`, {
    method: 'POST',
  })
}

export function streamGroupState({ code, signal, onEvent }) {
  return consumeSSEStream(`/api/groups/${encodeURIComponent(code)}/stream`, {
    method: 'GET',
    signal,
    onEvent,
  })
}

// --- Multimodal Voice & Vision Endpoints (single Gemini LLM_API_KEY) ---
export async function transcribeVoice(audioBlob, city) {
  const token = getStoredToken()
  if (!token) {
    throw new ApiError('Please sign in to continue.', { status: 401, code: 'UNAUTHENTICATED' })
  }
  const form = new FormData()
  const ext = audioBlob.type?.includes('mp4') ? 'm4a' : audioBlob.type?.includes('ogg') ? 'ogg' : 'webm'
  form.append('audio', audioBlob, `voice.${ext}`)
  if (city) form.append('city', city)

  const res = await fetch('/api/voice/transcribe', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  })
  if (!res.ok) {
    const errBody = await res.json().catch(() => null)
    throw parseErrorPayload(errBody, res.status)
  }
  return res.json()
}

export async function extractOrderFromImage(imageBlob, city) {
  const token = getStoredToken()
  if (!token) {
    throw new ApiError('Please sign in to continue.', { status: 401, code: 'UNAUTHENTICATED' })
  }
  const form = new FormData()
  form.append('image', imageBlob, 'snap.jpg')
  if (city) form.append('city', city)

  const res = await fetch('/api/vision/extract', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  })
  if (!res.ok) {
    const errBody = await res.json().catch(() => null)
    throw parseErrorPayload(errBody, res.status)
  }
  return res.json()
}
