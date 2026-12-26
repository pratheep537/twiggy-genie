import { DEFAULT_PROFILE } from '../constants'

const STORAGE_KEY = 'twiggy_genie_session_v1'

let sessionCache = loadStoredSession()
let bootstrapPromise = null

export class ApiError extends Error {
  constructor(message, { status = 500, code = 'API_ERROR', detail = null } = {}) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.detail = detail
  }
}

export function loadStoredSession() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed.token === 'string' && parsed.profile) {
      return parsed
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
  } catch {
    // Ignore quota errors
  }
}

export function getStoredProfile() {
  return sessionCache?.profile || DEFAULT_PROFILE
}

export function getStoredToken() {
  return sessionCache?.token || null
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
  const cleanProfile = {
    city: profile.city || DEFAULT_PROFILE.city,
    diet: profile.diet || DEFAULT_PROFILE.diet,
    allergens: Array.isArray(profile.allergens) ? profile.allergens : [],
    budget: Math.max(100, Number(profile.budget) || DEFAULT_PROFILE.budget),
    address: profile.address || `Central ${profile.city || DEFAULT_PROFILE.city}`,
  }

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
  const session = { token: data.token, profile: cleanProfile }
  saveStoredSession(session)
  return session
}

export async function ensureSession(preferredProfile = null) {
  if (preferredProfile) {
    return createProfileSession(preferredProfile)
  }
  if (sessionCache?.token) {
    return sessionCache
  }
  if (!bootstrapPromise) {
    bootstrapPromise = createProfileSession(DEFAULT_PROFILE).finally(() => {
      bootstrapPromise = null
    })
  }
  return bootstrapPromise
}

async function apiFetch(path, options = {}, { retryAuth = true } = {}) {
  const session = await ensureSession()
  const headers = {
    Accept: 'application/json',
    ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    ...(options.headers || {}),
    Authorization: `Bearer ${session.token}`,
  }

  const res = await fetch(path, {
    ...options,
    headers,
  })

  if (res.status === 401 && retryAuth) {
    const refreshed = await createProfileSession(session.profile || DEFAULT_PROFILE)
    const retryRes = await fetch(path, {
      ...options,
      headers: {
        ...headers,
        Authorization: `Bearer ${refreshed.token}`,
      },
    })
    if (!retryRes.ok) {
      const errBody = await retryRes.json().catch(() => null)
      throw parseErrorPayload(errBody, retryRes.status)
    }
    return retryRes.json()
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

  return apiFetch(`/api/restaurants?${qs.toString()}`)
}

export async function getRestaurantMenu(restaurantId) {
  return apiFetch(`/api/restaurants/${encodeURIComponent(restaurantId)}/menu`)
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

export async function getOrder(orderId) {
  return apiFetch(`/api/orders/${encodeURIComponent(orderId)}`)
}

export async function cancelOrder(orderId) {
  return apiFetch(`/api/orders/${encodeURIComponent(orderId)}/cancel`, {
    method: 'POST',
  })
}

/**
 * Consume an authenticated Server-Sent Events stream using fetch() + ReadableStream
 * (EventSource cannot send Authorization: Bearer headers).
 */
export async function consumeSSEStream(url, { method = 'GET', body = null, signal, onEvent }) {
  let session = await ensureSession()

  const doFetch = (token) =>
    fetch(url, {
      method,
      headers: {
        Accept: 'text/event-stream',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        Authorization: `Bearer ${token}`,
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal,
    })

  let res = await doFetch(session.token)
  if (res.status === 401) {
    session = await createProfileSession(session.profile || DEFAULT_PROFILE)
    res = await doFetch(session.token)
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
