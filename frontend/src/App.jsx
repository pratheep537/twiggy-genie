import { useCallback, useEffect, useRef, useState } from 'react'
import {
  AlertCircle,
  Bike,
  CheckCircle2,
  ChevronRight,
  Loader2,
  ShieldCheck,
  Sparkles,
} from 'lucide-react'
import {
  createProfileSession,
  exchangeNeonToken,
  getCart,
  getCurrentUser,
  getHealth,
  getStoredSession,
  listOrders,
  logoutSession,
  searchRestaurants,
  setAuthExpiredHandler,
  updateCustomerProfile,
} from './api/client'
import { authClient } from './lib/neonAuth'
import AdminDashboard from './components/AdminDashboard'
import AuthScreen from './components/AuthScreen'
import CartDrawer from './components/CartDrawer'
import GenieDrawer from './components/GenieDrawer'
import GroupOrderModal from './components/GroupOrderModal'
import MenuModal from './components/MenuModal'
import Navbar from './components/Navbar'
import OrderTracker from './components/OrderTracker'
import ProfileModal from './components/ProfileModal'
import RestaurantGrid from './components/RestaurantGrid'
import { DEFAULT_PROFILE, formatRupees } from './constants'

const EMPTY_FILTERS = {
  cuisine: '',
  max_price: null,
  min_rating: null,
  max_eta_minutes: null,
  min_spice_level: null,
}

function extractGroupCodeFromHash() {
  if (typeof window === 'undefined') return ''
  const match = window.location.hash.match(/^#group\/([A-Za-z0-9-]+)$/i)
  return match ? match[1].toUpperCase() : ''
}

export default function App() {
  const [authState, setAuthState] = useState(() => {
    if (getStoredSession()?.token) return 'checking'
    if (typeof window !== 'undefined' && window.location.search.includes('neon_auth_session_verifier')) {
      return 'checking'
    }
    if (extractGroupCodeFromHash()) return 'checking'
    return 'unauthenticated'
  }) // checking | unauthenticated | customer | admin
  const [sessionUser, setSessionUser] = useState(() => getStoredSession()?.user || null)
  const [authMode, setAuthMode] = useState(() => getStoredSession()?.authMode || 'guest')
  const [profile, setProfile] = useState(() => getStoredSession()?.profile || DEFAULT_PROFILE)
  const [health, setHealth] = useState(null)

  const [searchQuery, setSearchQuery] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [filters, setFilters] = useState(EMPTY_FILTERS)

  const [restaurants, setRestaurants] = useState([])
  const [loadingRestaurants, setLoadingRestaurants] = useState(true)
  const [restaurantsError, setRestaurantsError] = useState('')
  const [discoveryVersion, setDiscoveryVersion] = useState(0)

  const [selectedRestaurant, setSelectedRestaurant] = useState(null)
  const [cart, setCart] = useState({ empty: true, items: [], item_count: 0, total_rupees: 0 })
  const [orderPreview, setOrderPreview] = useState(null)

  const [cartOpen, setCartOpen] = useState(false)
  const [ordersOpen, setOrdersOpen] = useState(false)
  const [profileOpen, setProfileOpen] = useState(false)
  const [initialGroupCode, setInitialGroupCode] = useState(() => extractGroupCodeFromHash())
  const [groupOpen, setGroupOpen] = useState(() => Boolean(extractGroupCodeFromHash()))
  const [genieOpen, setGenieOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  )

  const [activeOrder, setActiveOrder] = useState(null)
  const [genieSessionId, setGenieSessionId] = useState(null)
  const [genieMessages, setGenieMessages] = useState([])

  const [toast, setToast] = useState(null)
  const toastTimerRef = useRef(null)

  const showToast = useCallback((message, tone = 'success') => {
    clearTimeout(toastTimerRef.current)
    setToast({ message, tone, id: Date.now() })
    toastTimerRef.current = setTimeout(() => setToast(null), 3400)
  }, [])

  const resetCustomerWorkspace = useCallback(() => {
    setSelectedRestaurant(null)
    setOrderPreview(null)
    setGenieSessionId(null)
    setGenieMessages([])
    setActiveOrder(null)
    setCart({ empty: true, items: [], item_count: 0, total_rupees: 0 })
    setCartOpen(false)
    setOrdersOpen(false)
    setProfileOpen(false)
    setSearchQuery('')
    setDebouncedQuery('')
    setFilters(EMPTY_FILTERS)
  }, [])

  const handleAuthExpired = useCallback(() => {
    resetCustomerWorkspace()
    setSessionUser(null)
    setAuthState('unauthenticated')
  }, [resetCustomerWorkspace])

  useEffect(() => {
    setAuthExpiredHandler(handleAuthExpired)
    return () => setAuthExpiredHandler(null)
  }, [handleAuthExpired])

  // Debounce global search
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(searchQuery), 260)
    return () => clearTimeout(timer)
  }, [searchQuery])

  // Verify existing stored token or complete Google OAuth / Neon Auth callback on load
  useEffect(() => {
    if (authState !== 'checking') return undefined
    let active = true

    const completeAuthCheck = async () => {
      const hasVerifier = window.location.search.includes('neon_auth_session_verifier')
      if (getStoredSession()?.token && !hasVerifier) {
        try {
          const session = await getCurrentUser()
          if (!active) return
          setSessionUser(session.user)
          setProfile(session.profile)
          setAuthMode(session.authMode)
          setAuthState(session.user?.role === 'admin' ? 'admin' : 'customer')
          return
        } catch {
          // Fall through to Neon Auth check or unauthenticated
        }
      }

      if (authClient && hasVerifier) {
        try {
          // Ensure @neon/auth finishes exchanging neon_auth_session_verifier for a session cookie first
          await authClient.getSession()
          const tokenRes = await authClient.token()
          const neonJwt = tokenRes?.data?.token
          if (neonJwt) {
            const session = await exchangeNeonToken(neonJwt, DEFAULT_PROFILE)
            if (!active) return
            window.history.replaceState({}, document.title, window.location.pathname + window.location.hash)
            setSessionUser(session.user)
            setProfile(session.profile)
            setAuthMode(session.authMode)
            setAuthState('customer')
            showToast(`Signed in with Google (${session.user.email})`, 'success')
            return
          }
        } catch (err) {
          if (active) {
            showToast(err?.message || 'Could not complete Google Sign-In.', 'error')
          }
        }
        window.history.replaceState({}, document.title, window.location.pathname + window.location.hash)
      }

      // Auto-bootstrap guest session when opening a shareable /#group/<code> invite link
      const inviteCode = extractGroupCodeFromHash()
      if (inviteCode) {
        try {
          const guestSession = await createProfileSession(DEFAULT_PROFILE)
          if (!active) return
          setSessionUser(guestSession.user)
          setProfile(guestSession.profile)
          setAuthMode(guestSession.authMode)
          setInitialGroupCode(inviteCode)
          setGroupOpen(true)
          setAuthState('customer')
          showToast(`Joined group invite ${inviteCode}`, 'success')
          return
        } catch {
          // Fall through to unauthenticated
        }
      }

      if (active) setAuthState('unauthenticated')
    }

    completeAuthCheck()
    return () => {
      active = false
    }
  }, [authState, showToast])

  // Load initial health, cart, and latest order when entering customer storefront
  useEffect(() => {
    if (authState !== 'customer') return undefined
    let active = true
    Promise.allSettled([getHealth(), getCart(), listOrders(5)]).then(
      ([healthRes, cartRes, ordersRes]) => {
        if (!active) return
        if (healthRes.status === 'fulfilled') setHealth(healthRes.value)
        if (cartRes.status === 'fulfilled') setCart(cartRes.value)
        if (ordersRes.status === 'fulfilled') {
          const orders = ordersRes.value?.orders || []
          const live = orders.find(
            (o) => o.status !== 'DELIVERED' && o.status !== 'CANCELLED'
          )
          if (live) setActiveOrder(live)
          else if (orders[0]) setActiveOrder(orders[0])
        }
      }
    )
    return () => {
      active = false
    }
  }, [authState, sessionUser?.user_id])

  const triggerDiscoveryReload = useCallback(() => {
    setDiscoveryVersion((v) => v + 1)
  }, [])

  useEffect(() => {
    if (authState !== 'customer') return undefined
    let active = true
    searchRestaurants({
      q: debouncedQuery,
      cuisine: filters.cuisine || undefined,
      max_price: filters.max_price,
      min_rating: filters.min_rating,
      max_eta_minutes: filters.max_eta_minutes,
      min_spice_level: filters.min_spice_level,
      limit: 12,
    })
      .then((data) => {
        if (!active) return
        setRestaurants(data.restaurants || [])
        setRestaurantsError('')
      })
      .catch((err) => {
        if (!active) return
        setRestaurantsError(err.message || 'Failed to load restaurants.')
      })
      .finally(() => {
        if (active) setLoadingRestaurants(false)
      })
    return () => {
      active = false
    }
  }, [authState, debouncedQuery, filters, discoveryVersion])

  const handleAuthenticated = (session) => {
    resetCustomerWorkspace()
    setSessionUser(session.user)
    setProfile(session.profile)
    setAuthMode(session.authMode)
    setLoadingRestaurants(true)
    if (session.user?.role === 'admin') {
      setAuthState('admin')
      showToast('Signed in to Admin Console', 'success')
    } else {
      setAuthState('customer')
      triggerDiscoveryReload()
      showToast(
        session.authMode === 'guest'
          ? `Showing safe food in ${session.profile.city}`
          : `Welcome, ${session.user.email}`,
        'success'
      )
    }
  }

  const handleLogout = async () => {
    await logoutSession()
    if (authClient) {
      await authClient.signOut().catch(() => null)
    }
    resetCustomerWorkspace()
    setSessionUser(null)
    setAuthMode('guest')
    setAuthState('unauthenticated')
    showToast('Signed out successfully', 'success')
  }

  const handleToggleCuisine = (cuisineName) => {
    setFilters((prev) => ({
      ...prev,
      cuisine: prev.cuisine === cuisineName ? '' : cuisineName,
    }))
  }

  const handleToggleQuickFilter = (chip) => {
    setFilters((prev) => {
      const active = Object.entries(chip.patch).every(([k, v]) => prev[k] === v)
      const next = { ...prev }
      for (const [k, v] of Object.entries(chip.patch)) {
        next[k] = active ? null : v
      }
      return next
    })
  }

  const handleClearFilters = () => {
    setSearchQuery('')
    setDebouncedQuery('')
    setFilters(EMPTY_FILTERS)
  }

  const handleSaveProfile = async (nextProfile) => {
    if (authMode === 'customer') {
      const updatedSession = await updateCustomerProfile(nextProfile)
      setProfile(updatedSession.profile)
      setSessionUser(updatedSession.user)
      setLoadingRestaurants(true)
      setOrderPreview(null)
      setGenieSessionId(null)
      setGenieMessages([])
      showToast(
        `Saved profile: ${updatedSession.profile.city} (${updatedSession.profile.diet})`,
        'success'
      )
      triggerDiscoveryReload()
      return
    }

    // Guest demo mode issues a fresh isolated profile token
    const session = await createProfileSession(nextProfile)
    setProfile(session.profile)
    setSessionUser(session.user)
    setSelectedRestaurant(null)
    setOrderPreview(null)
    setGenieSessionId(null)
    setGenieMessages([])
    setActiveOrder(null)
    setCart({ empty: true, items: [], item_count: 0, total_rupees: 0 })
    setLoadingRestaurants(true)
    showToast(`Switched demo profile to ${session.profile.city} (${session.profile.diet})`, 'success')
    triggerDiscoveryReload()
  }

  const handleOrderPlaced = (order) => {
    setActiveOrder(order)
    setOrderPreview(null)
    setCart({ empty: true, items: [], item_count: 0, total_rupees: 0 })
    setOrdersOpen(true)
  }

  if (authState === 'checking') {
    return (
      <div className="min-h-dvh flex flex-col items-center justify-center bg-[#F5F6F8] gap-3">
        <Loader2 className="w-8 h-8 animate-spin text-[#FC8019]" />
        <p className="text-sm font-semibold text-slate-600">Verifying session...</p>
      </div>
    )
  }

  if (authState === 'unauthenticated') {
    return <AuthScreen onAuthenticated={handleAuthenticated} />
  }

  if (authState === 'admin') {
    return <AdminDashboard user={sessionUser} onLogout={handleLogout} />
  }

  const hasActiveLiveOrder = Boolean(
    activeOrder && activeOrder.status !== 'DELIVERED' && activeOrder.status !== 'CANCELLED'
  )

  return (
    <div className="min-h-dvh flex flex-col bg-[#F5F6F8] text-[#1F242D]">
      <Navbar
        profile={profile}
        user={sessionUser}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        cartItemCount={Number(cart?.item_count || 0)}
        hasActiveOrder={hasActiveLiveOrder}
        genieOpen={genieOpen}
        onOpenProfile={() => setProfileOpen(true)}
        onOpenCart={() => setCartOpen(true)}
        onOpenOrders={() => setOrdersOpen(true)}
        onOpenGroupOrder={() => setGroupOpen(true)}
        onToggleGenie={() => setGenieOpen((v) => !v)}
        onResetHome={() => {
          handleClearFilters()
          window.scrollTo({ top: 0, behavior: 'smooth' })
        }}
        onLogout={handleLogout}
      />

      <div className="flex-1 flex w-full">
        <main className="flex-1 min-w-0 px-4 sm:px-6 lg:px-8 py-5 sm:py-7 pb-24">
          <RestaurantGrid
            profile={profile}
            health={health}
            restaurants={restaurants}
            loading={loadingRestaurants}
            error={restaurantsError}
            searchQuery={searchQuery}
            filters={filters}
            onToggleCuisine={handleToggleCuisine}
            onToggleQuickFilter={handleToggleQuickFilter}
            onClearFilters={handleClearFilters}
            onSelectRestaurant={(rest) => setSelectedRestaurant(rest)}
            onOpenGenie={() => setGenieOpen(true)}
            onOpenProfile={() => setProfileOpen(true)}
            onQuickSearch={(term) => {
              setSearchQuery(term)
              setDebouncedQuery(term)
            }}
            onRetry={() => {
              setLoadingRestaurants(true)
              triggerDiscoveryReload()
            }}
          />

          <footer className="mt-12 pt-6 border-t border-slate-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-500">
            <div className="flex items-center gap-1.5 font-medium">
              <ShieldCheck className="w-4 h-4 text-[#0F8A65]" />
              <span>
                Twiggy Genie — Deterministic Diet, Allergen, Budget &amp; Prompt-Injection Guardrails
              </span>
            </div>
            <div className="text-[11px] text-slate-400">
              {sessionUser?.email ? `Signed in as ${sessionUser.email}` : 'Live SSE Streaming'}
            </div>
          </footer>
        </main>

        <GenieDrawer
          open={genieOpen}
          profile={profile}
          sessionId={genieSessionId}
          messages={genieMessages}
          setMessages={setGenieMessages}
          setSessionId={setGenieSessionId}
          onClose={() => setGenieOpen(false)}
          onResetChat={() => {
            setGenieSessionId(null)
            setGenieMessages([])
          }}
          onCartSync={(nextCart) => nextCart && setCart(nextCart)}
          onPreviewSync={(p) => setOrderPreview(p)}
          onOrderPlaced={handleOrderPlaced}
          onOpenCart={() => setCartOpen(true)}
          onOpenOrder={(ord) => {
            setActiveOrder(ord)
            setOrdersOpen(true)
          }}
        />
      </div>

      {/* Floating Active Order Live Banner */}
      {hasActiveLiveOrder && !ordersOpen && (
        <div className="fixed bottom-4 left-4 right-4 sm:right-auto z-30 animate-fade-up">
          <button
            type="button"
            onClick={() => setOrdersOpen(true)}
            className="w-full sm:w-auto flex items-center gap-3 px-4 py-3 rounded-2xl bg-slate-900 text-white shadow-xl shadow-slate-900/20 hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <span className="w-9 h-9 rounded-xl bg-[#0F8A65] flex items-center justify-center shrink-0">
              <Bike className="w-5 h-5" />
            </span>
            <div className="text-left min-w-0 pr-2">
              <div className="flex items-center gap-2 text-xs font-extrabold">
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                <span>{activeOrder.status.replace(/_/g, ' ')}</span>
                <span className="text-slate-400">•</span>
                <span>{formatRupees(activeOrder.total_rupees)}</span>
              </div>
              <p className="text-[11px] text-slate-300 truncate max-w-[220px]">
                {activeOrder.restaurant_name || activeOrder.restaurant?.name || 'Your order'} • ETA{' '}
                {activeOrder.eta_minutes}m
              </p>
            </div>
            <ChevronRight className="w-4 h-4 text-slate-400 shrink-0 ml-auto" />
          </button>
        </div>
      )}

      {!genieOpen && (
        <button
          type="button"
          onClick={() => setGenieOpen(true)}
          className="fixed bottom-5 right-5 z-30 inline-flex items-center gap-2 px-4 py-3 rounded-full bg-[#FC8019] text-white font-extrabold text-sm shadow-xl shadow-orange-300/60 hover:bg-[#E56D0C] active:scale-95 transition-all cursor-pointer"
        >
          <Sparkles className="w-4 h-4" />
          Ask Genie
        </button>
      )}

      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed top-20 right-4 sm:right-6 z-[60] max-w-sm rounded-2xl px-4 py-3 shadow-xl border flex items-center gap-2.5 text-xs font-bold animate-fade-up ${
            toast.tone === 'error'
              ? 'bg-red-50 border-red-200 text-[#991B1B]'
              : 'bg-white border-emerald-200 text-[#0F8A65]'
          }`}
        >
          {toast.tone === 'error' ? (
            <AlertCircle className="w-4 h-4 shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          )}
          <span>{toast.message}</span>
        </div>
      )}

      <MenuModal
        key={selectedRestaurant?.restaurant_id || 'menu-closed'}
        restaurant={selectedRestaurant}
        cart={cart}
        onClose={() => setSelectedRestaurant(null)}
        onCartChange={setCart}
        onOpenCart={() => setCartOpen(true)}
        onNotify={showToast}
      />

      <CartDrawer
        key={`${cartOpen}-${orderPreview?.confirmation_id || 'no-preview'}`}
        open={cartOpen}
        cart={cart}
        preview={orderPreview}
        profile={profile}
        onClose={() => setCartOpen(false)}
        onCartChange={setCart}
        onPreviewChange={setOrderPreview}
        onOrderPlaced={handleOrderPlaced}
        onOpenGenie={() => setGenieOpen(true)}
        onNotify={showToast}
      />

      <OrderTracker
        open={ordersOpen}
        activeOrder={activeOrder}
        onSelectOrder={(ord) => setActiveOrder(ord)}
        onOrderUpdate={(ord) => {
          if (activeOrder?.order_id === ord.order_id) {
            setActiveOrder(ord)
          }
        }}
        onClose={() => setOrdersOpen(false)}
        onNotify={showToast}
      />

      <ProfileModal
        key={profileOpen ? `profile-${profile.city}-${profile.diet}-${profile.budget}` : 'profile-closed'}
        open={profileOpen}
        profile={profile}
        onClose={() => setProfileOpen(false)}
        onSave={handleSaveProfile}
      />

      <GroupOrderModal
        key={`${groupOpen}-${initialGroupCode}`}
        open={groupOpen}
        initialGroupCode={initialGroupCode}
        profile={profile}
        onClose={() => {
          setGroupOpen(false)
          if (extractGroupCodeFromHash()) {
            window.history.replaceState({}, document.title, window.location.pathname)
            setInitialGroupCode('')
          }
        }}
        onCartChange={setCart}
        onPreviewChange={setOrderPreview}
        onOpenCart={() => setCartOpen(true)}
        onNotify={showToast}
      />
    </div>
  )
}
