import { useEffect, useState } from 'react'
import {
  AlertTriangle,
  Clock,
  Lock,
  Minus,
  Plus,
  ShieldCheck,
  ShoppingBag,
  Star,
  X,
} from 'lucide-react'
import {
  addCartItem,
  clearCart,
  getRestaurantMenu,
  updateCartItem,
} from '../api/client'
import {
  formatRupees,
  getCuisineVisual,
  getDishImage,
  getRestaurantImage,
  priceBandLabel,
} from '../constants'
import { AllergenTags, DietaryMark, SpiceMeter } from './FoodBadges'
import ModalShell from './ModalShell'

export default function MenuModal({
  restaurant,
  cart,
  onClose,
  onCartChange,
  onOpenCart,
  onNotify,
}) {
  const [menu, setMenu] = useState(null)
  const [loading, setLoading] = useState(Boolean(restaurant?.restaurant_id))
  const [error, setError] = useState('')
  const [showSafeOnly, setShowSafeOnly] = useState(false)
  const [busyDishId, setBusyDishId] = useState(null)
  const [conflictDish, setConflictDish] = useState(null)

  const restaurantId = restaurant?.restaurant_id

  useEffect(() => {
    if (!restaurantId) return
    let active = true
    getRestaurantMenu(restaurantId)
      .then((data) => {
        if (active) {
          setMenu(data)
          setError('')
        }
      })
      .catch((err) => {
        if (active) setError(err.message || 'Failed to load restaurant menu.')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [restaurantId])

  const getQtyInCart = (dishId) => {
    const found = cart?.items?.find((i) => i.dish_id === dishId)
    return found ? Number(found.quantity) : 0
  }

  const handleAdd = async (dish) => {
    setBusyDishId(dish.dish_id)
    setConflictDish(null)
    try {
      const updated = await addCartItem(dish.dish_id, 1)
      onCartChange?.(updated)
      onNotify?.(`Added ${dish.name} to cart`, 'success')
    } catch (err) {
      if (err.code === 'MULTI_RESTAURANT_CONFLICT') {
        setConflictDish(dish)
      } else {
        onNotify?.(err.message || 'Could not add dish', 'error')
      }
    } finally {
      setBusyDishId(null)
    }
  }

  const handleReplaceCart = async () => {
    if (!conflictDish) return
    const dish = conflictDish
    setBusyDishId(dish.dish_id)
    try {
      await clearCart()
      const updated = await addCartItem(dish.dish_id, 1)
      onCartChange?.(updated)
      setConflictDish(null)
      onNotify?.(`Cart cleared & added ${dish.name}`, 'success')
    } catch (err) {
      onNotify?.(err.message || 'Failed to switch restaurant cart', 'error')
    } finally {
      setBusyDishId(null)
    }
  }

  const handleUpdateQty = async (dish, nextQty) => {
    setBusyDishId(dish.dish_id)
    try {
      const updated = await updateCartItem(dish.dish_id, Math.max(0, nextQty))
      onCartChange?.(updated)
    } catch (err) {
      onNotify?.(err.message || 'Could not update quantity', 'error')
    } finally {
      setBusyDishId(null)
    }
  }

  const dishes = menu?.dishes || []
  const safeCount = dishes.filter((d) => d.safe_for_user).length
  const blockedCount = dishes.length - safeCount
  const visibleDishes = showSafeOnly ? dishes.filter((d) => d.safe_for_user) : dishes
  const visual = getCuisineVisual(menu?.cuisine || restaurant?.cuisine)
  const heroPhoto = getRestaurantImage(restaurant || menu)

  const cartFromThisRestaurant =
    cart && !cart.empty && cart.restaurant?.restaurant_id === restaurantId

  return (
    <ModalShell
      open={Boolean(restaurant)}
      onClose={onClose}
      ariaLabelledBy="menu-modal-title"
      variant="modal"
    >
      <div className="bg-white rounded-3xl overflow-hidden shadow-2xl border border-slate-200 flex flex-col max-h-[90dvh] animate-fade-up">
        {/* Header */}
        <div className={`relative bg-gradient-to-br ${visual.gradient} p-5 sm:p-6 border-b border-slate-200/60 shrink-0`}>
          <button
            type="button"
            onClick={onClose}
            className="absolute right-4 top-4 w-9 h-9 rounded-full bg-white/90 hover:bg-white text-slate-700 flex items-center justify-center shadow-sm cursor-pointer transition-colors"
            aria-label="Close menu"
            autoFocus
          >
            <X className="w-5 h-5" />
          </button>

          <div className="flex items-start gap-4 pr-10">
            <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-2xl overflow-hidden bg-white shadow-md border-2 border-white shrink-0">
              <img
                src={heroPhoto || visual.image}
                alt={menu?.name || restaurant?.name}
                className="w-full h-full object-cover"
              />
            </div>
            <div className="min-w-0 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <h1
                  id="menu-modal-title"
                  className="font-display text-xl sm:text-2xl font-extrabold text-slate-900 leading-tight"
                >
                  {menu?.name || restaurant?.name}
                </h1>
                <span className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-md bg-[#0F8A65] text-white text-xs font-bold">
                  <Star className="w-3 h-3 fill-current" />
                  {Number(menu?.rating ?? restaurant?.rating ?? 0).toFixed(1)}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs font-medium text-slate-700">
                <span>{menu?.cuisine || restaurant?.cuisine}</span>
                <span className="text-slate-400">•</span>
                <span>{menu?.city || restaurant?.city}</span>
                <span className="text-slate-400">•</span>
                <span>{priceBandLabel(menu?.price_band || restaurant?.price_band)}</span>
                <span className="text-slate-400">•</span>
                <span className="inline-flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5 text-[#FC8019]" />
                  {menu?.travel_minutes ?? restaurant?.travel_minutes}m travel
                </span>
                <span className="text-slate-400">•</span>
                <span
                  className={`font-bold ${
                    (menu?.is_open ?? restaurant?.is_open)
                      ? 'text-[#0F8A65]'
                      : 'text-[#E43B4F]'
                  }`}
                >
                  {(menu?.is_open ?? restaurant?.is_open)
                    ? `Open (${menu?.open_hours || restaurant?.open_hours})`
                    : 'Closed'}
                </span>
              </div>

              {menu && (
                <div className="pt-1 flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-50 text-[#0F8A65] border border-emerald-200 text-[11px] font-bold">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    {safeCount} Safe
                  </span>
                  {blockedCount > 0 && (
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-red-50 text-[#E43B4F] border border-red-200 text-[11px] font-bold">
                      <Lock className="w-3 h-3" />
                      {blockedCount} Blocked by Guardrail
                    </span>
                  )}
                  <label className="ml-auto inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 bg-white/80 px-2.5 py-1 rounded-full cursor-pointer border border-slate-200/70">
                    <input
                      type="checkbox"
                      checked={showSafeOnly}
                      onChange={(e) => setShowSafeOnly(e.target.checked)}
                      className="accent-[#0F8A65] rounded"
                    />
                    Safe dishes only
                  </label>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Multi-restaurant conflict prompt */}
        {conflictDish && (
          <div className="mx-5 mt-4 p-3.5 rounded-2xl bg-amber-50 border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
            <div className="flex items-start gap-2.5 text-xs text-amber-900">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">Replace items in cart?</p>
                <p className="text-amber-800">
                  Your cart currently has items from{' '}
                  <strong>{cart?.restaurant?.name || 'another restaurant'}</strong>. Clear it to add{' '}
                  <strong>{conflictDish.name}</strong>.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setConflictDish(null)}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-600 hover:bg-amber-100 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleReplaceCart}
                className="px-3 py-1.5 rounded-lg text-xs font-bold bg-[#FC8019] text-white hover:bg-[#E56D0C] cursor-pointer"
              >
                Clear &amp; Add
              </button>
            </div>
          </div>
        )}

        {/* Dish List */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-3 bg-[#F8F9FB]">
          {loading && (
            <div className="space-y-3">
              {Array.from({ length: 5 }).map((_, i) => (
                <div key={i} className="h-24 rounded-2xl skeleton" />
              ))}
            </div>
          )}

          {error && (
            <div className="rounded-2xl bg-red-50 border border-red-200 p-4 text-sm text-red-800">
              {error}
            </div>
          )}

          {!loading && !error && visibleDishes.length === 0 && (
            <div className="text-center py-10 text-sm text-slate-500">
              No dishes match the current filter.
            </div>
          )}

          {!loading &&
            !error &&
            visibleDishes.map((dish) => {
              const safe = Boolean(dish.safe_for_user)
              const qty = getQtyInCart(dish.dish_id)
              const isBusy = busyDishId === dish.dish_id
              const dishPhoto = getDishImage(dish.name, menu?.cuisine || restaurant?.cuisine)

              return (
                <div
                  key={dish.dish_id}
                  className={`rounded-2xl p-3.5 sm:p-4 border transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
                    safe
                      ? 'bg-white border-slate-200/80 hover:border-orange-200 shadow-[0_1px_2px_rgba(15,23,42,0.03)]'
                      : 'bg-red-50/40 border-red-200/70 opacity-85'
                  }`}
                >
                  <div className="flex items-start gap-3.5 min-w-0 flex-1">
                    <div className="relative w-20 h-20 sm:w-24 sm:h-24 rounded-xl overflow-hidden bg-slate-100 shrink-0 border border-slate-200/60">
                      <img
                        src={dishPhoto}
                        alt={dish.name}
                        className={`w-full h-full object-cover ${safe ? '' : 'grayscale opacity-75'}`}
                        loading="lazy"
                      />
                      {!safe && (
                        <div className="absolute inset-0 bg-red-950/35 flex items-center justify-center">
                          <Lock className="w-5 h-5 text-white drop-shadow" />
                        </div>
                      )}
                    </div>

                    <div className="min-w-0 space-y-1.5 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <DietaryMark
                        vegType={dish.veg_type}
                        jainFriendly={dish.jain_friendly}
                        showLabel
                      />
                      <span className="text-[11px] font-mono text-slate-400">
                        {dish.dish_id}
                      </span>
                      <SpiceMeter level={dish.spice_level} />
                    </div>

                    <div className="flex flex-wrap items-baseline gap-2">
                      <h2
                        className={`font-display font-bold text-[15px] ${
                          safe ? 'text-slate-900' : 'text-slate-600 line-through decoration-red-300'
                        }`}
                      >
                        {dish.name}
                      </h2>
                      <span className="inline-flex items-center gap-0.5 text-[11px] font-bold text-[#0F8A65]">
                        <Star className="w-3 h-3 fill-current" />
                        {Number(dish.rating).toFixed(1)}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5 text-xs">
                      <span className="font-extrabold text-slate-900 text-sm">
                        {formatRupees(dish.price_rupees)}
                      </span>
                      <span className="inline-flex items-center gap-1 text-slate-500 font-medium">
                        <Clock className="w-3 h-3" />
                        {dish.eta_minutes} mins
                      </span>
                      <AllergenTags allergens={dish.allergens} />
                    </div>

                    {!safe && dish.blocked_reason && (
                      <div className="inline-flex items-start gap-1.5 mt-1 px-2.5 py-1.5 rounded-xl bg-red-100/80 border border-red-200 text-[11px] font-semibold text-[#B91C1C]">
                        <Lock className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                        <span>{String(dish.blocked_reason).replace(/\?(?=\d)/g, '₹')}</span>
                      </div>
                    )}
                    </div>
                  </div>

                  {/* Action column */}
                  <div className="shrink-0 flex sm:flex-col items-center sm:items-end justify-end">
                    {!safe ? (
                      <button
                        type="button"
                        disabled
                        className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl bg-red-100 text-[#B91C1C] border border-red-200 text-xs font-bold cursor-not-allowed"
                      >
                        <Lock className="w-3.5 h-3.5" />
                        Blocked
                      </button>
                    ) : qty > 0 ? (
                      <div className="inline-flex items-center rounded-xl border border-[#0F8A65] bg-white shadow-sm overflow-hidden h-9">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleUpdateQty(dish, qty - 1)}
                          className="w-9 h-full flex items-center justify-center text-[#0F8A65] hover:bg-emerald-50 disabled:opacity-50 cursor-pointer"
                          aria-label={`Decrease quantity of ${dish.name}`}
                        >
                          <Minus className="w-3.5 h-3.5 stroke-[2.5]" />
                        </button>
                        <span className="min-w-7 text-center text-sm font-extrabold text-[#0F8A65]">
                          {isBusy ? '·' : qty}
                        </span>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleUpdateQty(dish, qty + 1)}
                          className="w-9 h-full flex items-center justify-center text-[#0F8A65] hover:bg-emerald-50 disabled:opacity-50 cursor-pointer"
                          aria-label={`Increase quantity of ${dish.name}`}
                        >
                          <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleAdd(dish)}
                        className="h-9 min-w-[92px] px-4 rounded-xl bg-white border border-slate-200 text-[#0F8A65] font-extrabold text-xs tracking-wide shadow-sm hover:bg-[#0F8A65] hover:text-white hover:border-[#0F8A65] active:scale-[0.98] disabled:opacity-50 transition-all cursor-pointer"
                      >
                        {isBusy ? 'Adding...' : 'ADD'}
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
        </div>

        {/* Sticky Bottom Mini-Cart Bar */}
        {cartFromThisRestaurant && (
          <div className="shrink-0 p-3 sm:px-6 bg-[#0F8A65] text-white flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-sm font-bold">
              <ShoppingBag className="w-4 h-4" />
              <span>
                {cart.item_count} {cart.item_count === 1 ? 'item' : 'items'} •{' '}
                {formatRupees(cart.total_rupees)}
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                onClose()
                onOpenCart()
              }}
              className="px-4 py-2 rounded-xl bg-white text-[#0F8A65] text-xs font-extrabold hover:bg-emerald-50 transition-colors cursor-pointer"
            >
              View Cart →
            </button>
          </div>
        )}
      </div>
    </ModalShell>
  )
}
