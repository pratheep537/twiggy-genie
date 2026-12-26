import { useCallback, useEffect, useRef, useState } from 'react'
import {
  AlertCircle,
  Bike,
  CheckCircle2,
  ChevronRight,
  ShieldCheck,
  Sparkles,
} from 'lucide-react'
import {
  createProfileSession,
  ensureSession,
  getCart,
  getHealth,
  getStoredProfile,
  listOrders,
  searchRestaurants,
} from './api/client'
import CartDrawer from './components/CartDrawer'
import GenieDrawer from './components/GenieDrawer'
import MenuModal from './components/MenuModal'
import Navbar from './components/Navbar'
import OrderTracker from './components/OrderTracker'
import ProfileModal from './components/ProfileModal'
import RestaurantGrid from './components/RestaurantGrid'
import { formatRupees } from './constants'

const EMPTY_FILTERS = {
  cuisine: '',
  max_price: null,
  min_rating: null,
  max_eta_minutes: null,
  min_spice_level: null,
}

export default function App() {
  const [profile, setProfile] = useState(() => getStoredProfile())
  const [bootstrapped, setBootstrapped] = useState(false)
  const [health, setHealth] = useState(null)

  const [searchQuery, setSearchQuery] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [filters, setFilters] = useState(EMPTY_FILTERS)

  const [restaurants, setRestaurants] = useState([])
  const [loadingRestaurants, setLoadingRestaurants] = useState(true)
  const [restaurantsError, setRestaurantsError] = useState('')

  const [selectedRestaurant, setSelectedRestaurant] = useState(null)
  const [cart, setCart] = useState({ empty: true, items: [], item_count: 0, total_rupees: 0 })
  const [orderPreview, setOrderPreview] = useState(null)

  const [cartOpen, setCartOpen] = useState(false)
  const [ordersOpen, setOrdersOpen] = useState(false)
  const [profileOpen, setProfileOpen] = useState(false)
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

  // Debounce global search
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(searchQuery), 260)
    return () => clearTimeout(timer)
  }, [searchQuery])

  // Bootstrap session + /health + initial cart & latest order
  useEffect(() => {
    let active = true
    async function init() {
      try {
        const session = await ensureSession()
        if (!active) return
        setProfile(session.profile)

        const [healthRes, cartRes, ordersRes] = await Promise.allSettled([
          getHealth(),
          getCart(),
          listOrders(5),
        ])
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
      } catch (err) {
        if (active) {
          setRestaurantsError(
            err.message || 'Unable to connect to Twiggy Genie backend. Is it running on port 8000?'
          )
        }
      } finally {
        if (active) setBootstrapped(true)
      }
    }
    init()
    return () => {
      active = false
    }
  }, [])

  const [discoveryVersion, setDiscoveryVersion] = useState(0)

  const triggerDiscoveryReload = useCallback(() => {
    setDiscoveryVersion((v) => v + 1)
  }, [])

  useEffect(() => {
    if (!bootstrapped) return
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
  }, [bootstrapped, debouncedQuery, filters, discoveryVersion])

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
    const session = await createProfileSession(nextProfile)
    setProfile(session.profile)
    setSelectedRestaurant(null)
    setOrderPreview(null)
    setGenieSessionId(null)
    setGenieMessages([])
    setActiveOrder(null)
    setCart({ empty: true, items: [], item_count: 0, total_rupees: 0 })
    setLoadingRestaurants(true)
    showToast(`Switched profile to ${session.profile.city} (${session.profile.diet})`, 'success')

    try {
      const cartData = await getCart()
      setCart(cartData)
    } catch {
      // Fresh profile cart is empty
    }
    triggerDiscoveryReload()
  }

  const handleOrderPlaced = (order) => {
    setActiveOrder(order)
    setOrderPreview(null)
    setCart({ empty: true, items: [], item_count: 0, total_rupees: 0 })
    setOrdersOpen(true)
  }

  const handleCartSyncFromGenie = (nextCart) => {
    if (nextCart) {
      setCart(nextCart)
    }
  }

  const hasActiveLiveOrder = Boolean(
    activeOrder && activeOrder.status !== 'DELIVERED' && activeOrder.status !== 'CANCELLED'
  )

  return (
    <div className="min-h-dvh flex flex-col bg-[#F5F6F8] text-[#1F242D]">
      <Navbar
        profile={profile}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        cartItemCount={Number(cart?.item_count || 0)}
        hasActiveOrder={hasActiveLiveOrder}
        genieOpen={genieOpen}
        onOpenProfile={() => setProfileOpen(true)}
        onOpenCart={() => setCartOpen(true)}
        onOpenOrders={() => setOrdersOpen(true)}
        onToggleGenie={() => setGenieOpen((v) => !v)}
        onResetHome={() => {
          handleClearFilters()
          window.scrollTo({ top: 0, behavior: 'smooth' })
        }}
      />

      <div className="flex-1 flex w-full max-w-[1440px] mx-auto">
        <main className="flex-1 min-w-0 px-4 sm:px-6 py-5 sm:py-7 pb-24">
          <RestaurantGrid
            profile={profile}
            health={health}
            restaurants={restaurants}
            loading={!bootstrapped || loadingRestaurants}
            error={restaurantsError}
            searchQuery={searchQuery}
            filters={filters}
            onToggleCuisine={handleToggleCuisine}
            onToggleQuickFilter={handleToggleQuickFilter}
            onClearFilters={handleClearFilters}
            onSelectRestaurant={(rest) => setSelectedRestaurant(rest)}
            onOpenGenie={() => setGenieOpen(true)}
            onOpenProfile={() => setProfileOpen(true)}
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
              MCP Streamable HTTP • Live SSE Streaming
            </div>
          </footer>
        </main>

        {/* Desktop Split Panel / Mobile Drawer for Genie */}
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
          onCartSync={handleCartSyncFromGenie}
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

      {/* Floating Ask Genie pill when closed */}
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

      {/* Toast Notification */}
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

      {/* Modals & Drawers */}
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
    </div>
  )
}
