import { useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Minus,
  Plus,
  ShieldAlert,
  ShoppingBag,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react'
import {
  clearCart,
  placeOrder,
  previewOrder,
  updateCartItem,
} from '../api/client'
import { formatRupees, formatTimeShort, formatWarningText, getDishImage } from '../constants'
import { DietaryMark } from './FoodBadges'
import ModalShell from './ModalShell'
import SafetyCertificate from './SafetyCertificate'

export default function CartDrawer({
  open,
  cart,
  preview,
  profile,
  onClose,
  onCartChange,
  onPreviewChange,
  onOrderPlaced,
  onOpenGenie,
  onNotify,
}) {
  const [busyDishId, setBusyDishId] = useState(null)
  const [clearing, setClearing] = useState(false)
  const [previewing, setPreviewing] = useState(false)
  const [placing, setPlacing] = useState(false)
  const [highValueConfirmed, setHighValueConfirmed] = useState(false)
  const [error, setError] = useState('')

  const handleQty = async (dishId, nextQty) => {
    setBusyDishId(dishId)
    setError('')
    try {
      const updated = await updateCartItem(dishId, Math.max(0, nextQty))
      onCartChange?.(updated)
      if (preview) onPreviewChange?.(null)
    } catch (err) {
      setError(err.message || 'Could not update cart item.')
    } finally {
      setBusyDishId(null)
    }
  }

  const handleClear = async () => {
    setClearing(true)
    setError('')
    try {
      const updated = await clearCart()
      onCartChange?.(updated)
      onPreviewChange?.(null)
      onNotify?.('Cart cleared', 'success')
    } catch (err) {
      setError(err.message || 'Could not clear cart.')
    } finally {
      setClearing(false)
    }
  }

  const handlePreview = async () => {
    setPreviewing(true)
    setError('')
    setHighValueConfirmed(false)
    try {
      const data = await previewOrder()
      onPreviewChange?.(data)
    } catch (err) {
      setError(err.message || 'Could not preview order.')
    } finally {
      setPreviewing(false)
    }
  }

  const handlePlaceOrder = async () => {
    if (!preview?.confirmation_id) return
    if (preview.requires_high_value_confirm && !highValueConfirmed) {
      setError('Please check the high-value double-confirmation box before placing.')
      return
    }
    setPlacing(true)
    setError('')
    try {
      const order = await placeOrder(preview.confirmation_id, highValueConfirmed)
      onPreviewChange?.(null)
      onOrderPlaced?.(order)
      onClose()
      onNotify?.(`Order placed! ID ${order.order_id.slice(0, 8)}`, 'success')
    } catch (err) {
      setError(err.message || 'Failed to place order.')
    } finally {
      setPlacing(false)
    }
  }

  const isEmpty = !cart || cart.empty || !cart.items || cart.items.length === 0
  const needsDoubleConfirm = Boolean(preview?.requires_high_value_confirm)

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      ariaLabelledBy="cart-drawer-title"
      variant="drawer-right"
    >
      <div className="h-full bg-white shadow-2xl border-l border-slate-200 flex flex-col animate-slide-in-right">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200/80 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-orange-50 text-[#FC8019] flex items-center justify-center">
              <ShoppingBag className="w-5 h-5" />
            </div>
            <div>
              <h1
                id="cart-drawer-title"
                className="font-display font-extrabold text-base text-slate-900 leading-tight"
              >
                Your Cart
              </h1>
              {!isEmpty && (
                <p className="text-[11px] font-medium text-slate-500">
                  {cart.item_count} {cart.item_count === 1 ? 'item' : 'items'} •{' '}
                  {cart.restaurant?.name}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1">
            {!isEmpty && (
              <button
                type="button"
                onClick={handleClear}
                disabled={clearing}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-red-600 hover:bg-red-50 disabled:opacity-50 cursor-pointer"
                title="Clear cart"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Clear
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
              aria-label="Close cart"
              autoFocus
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4 bg-[#F8F9FB]">
          {error && (
            <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-xs text-red-800 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {isEmpty ? (
            <div className="h-full flex flex-col items-center justify-center text-center py-12 space-y-3">
              <div className="w-16 h-16 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center">
                <ShoppingBag className="w-8 h-8" />
              </div>
              <h2 className="font-display font-bold text-lg text-slate-900">
                Your cart is empty
              </h2>
              <p className="text-xs text-slate-500 max-w-[260px]">
                Pick safe dishes from any restaurant menu or ask Twiggy Genie to build your order.
              </p>
              <button
                type="button"
                onClick={() => {
                  onClose()
                  onOpenGenie()
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#FC8019] text-white text-xs font-bold hover:bg-[#E56D0C] cursor-pointer"
              >
                <Sparkles className="w-4 h-4" />
                Ask Genie ✨
              </button>
            </div>
          ) : (
            <>
              {/* Restaurant summary card */}
              <div className="rounded-2xl bg-white border border-slate-200/80 p-3.5 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-display font-bold text-sm text-slate-900 truncate">
                    {cart.restaurant?.name}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {cart.restaurant?.cuisine} • {cart.restaurant?.city}
                  </p>
                </div>
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-orange-50 text-[#C2410C] text-[11px] font-bold shrink-0">
                  <Clock className="w-3 h-3" />
                  {cart.eta_minutes} mins
                </span>
              </div>

              {/* Cart Items */}
              <div className="rounded-2xl bg-white border border-slate-200/80 divide-y divide-slate-100">
                {cart.items.map((item) => {
                  const busy = busyDishId === item.dish_id
                  return (
                    <div key={item.dish_id} className="p-3.5 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        <img
                          src={getDishImage(item.name, cart.restaurant?.cuisine)}
                          alt={item.name}
                          className="w-11 h-11 rounded-lg object-cover border border-slate-200/70 shrink-0"
                          loading="lazy"
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <DietaryMark
                              vegType={item.veg_type}
                              jainFriendly={item.jain_friendly}
                              size="sm"
                            />
                            <p className="text-[13px] font-semibold text-slate-900 truncate">
                              {item.name}
                            </p>
                          </div>
                          <p className="text-[11px] text-slate-500">
                            {formatRupees(item.unit_price_rupees)} each
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-3 shrink-0">
                        <div className="inline-flex items-center rounded-lg border border-slate-200 bg-white overflow-hidden h-7">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleQty(item.dish_id, item.quantity - 1)}
                            className="w-7 h-full flex items-center justify-center text-[#0F8A65] hover:bg-emerald-50 disabled:opacity-40 cursor-pointer"
                            aria-label={`Decrease ${item.name}`}
                          >
                            <Minus className="w-3 h-3" />
                          </button>
                          <span className="min-w-6 text-center text-xs font-extrabold text-[#0F8A65]">
                            {item.quantity}
                          </span>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleQty(item.dish_id, item.quantity + 1)}
                            className="w-7 h-full flex items-center justify-center text-[#0F8A65] hover:bg-emerald-50 disabled:opacity-40 cursor-pointer"
                            aria-label={`Increase ${item.name}`}
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                        </div>

                        <span className="text-xs font-extrabold text-slate-900 min-w-[52px] text-right">
                          {formatRupees(item.line_total_rupees)}
                        </span>
                      </div>
                    </div>
                  )
                })}
              </div>

              {/* Bill Summary */}
              <div className="rounded-2xl bg-white border border-slate-200/80 p-4 space-y-2 text-xs">
                <div className="flex justify-between text-slate-600">
                  <span>Item Total</span>
                  <span className="font-semibold text-slate-900">
                    {formatRupees(cart.total_rupees)}
                  </span>
                </div>
                <div className="flex justify-between text-slate-600">
                  <span>Estimated Delivery</span>
                  <span className="font-semibold text-[#0F8A65]">{cart.eta_minutes} mins</span>
                </div>
                <div className="flex justify-between text-slate-600">
                  <span>Delivering to</span>
                  <span className="font-medium text-slate-800 truncate max-w-[190px]">
                    {profile.address || profile.city}
                  </span>
                </div>
                <div className="pt-2 border-t border-dashed border-slate-200 flex justify-between text-sm font-extrabold text-slate-900">
                  <span>To Pay</span>
                  <span>{formatRupees(cart.total_rupees)}</span>
                </div>
              </div>

              {/* High-Value Guardrail Status */}
              {cart.requires_high_value_confirm && (
                <div className="rounded-2xl bg-amber-50 border border-amber-200 p-3.5 space-y-1.5 text-xs text-amber-900">
                  <div className="flex items-center gap-1.5 font-bold">
                    <ShieldAlert className="w-4 h-4 text-amber-600" />
                    High-Value Order Check
                  </div>
                  <p className="font-semibold text-[#B45309]">
                    Orders above ₹2,000 require an extra confirmation after previewing.
                  </p>
                </div>
              )}

              {/* Order Preview Card */}
              {preview && (
                <div className="rounded-2xl bg-white border-2 border-[#FC8019]/50 p-4 space-y-3 shadow-sm animate-fade-up">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-[#0F8A65]">
                      <CheckCircle2 className="w-4 h-4" />
                      Preview Verified
                    </span>
                    <span className="text-[10px] font-mono bg-slate-100 text-slate-700 px-2 py-0.5 rounded">
                      {preview.confirmation_id.slice(0, 8)}...
                    </span>
                  </div>

                  <div className="text-[11px] text-slate-500 flex items-center justify-between">
                    <span>Confirmation ID bound to cart hash</span>
                    <span>Expires {formatTimeShort(preview.expires_at)}</span>
                  </div>

                  {preview.safety_proof && (
                    <SafetyCertificate proof={preview.safety_proof} compact />
                  )}

                  {preview.warnings &&
                    preview.warnings.filter((w) => !/profile budget/i.test(w)).length > 0 && (
                      <ul className="space-y-1.5 rounded-xl bg-amber-50 border border-amber-200 p-3 text-[11px] text-amber-900">
                        {preview.warnings
                          .filter((w) => !/profile budget/i.test(w))
                          .map((w, i) => (
                            <li key={i} className="flex items-start gap-1.5">
                              <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                              <span>{formatWarningText(w)}</span>
                            </li>
                          ))}
                      </ul>
                    )}

                  {needsDoubleConfirm && (
                    <label className="flex items-start gap-2.5 p-3 rounded-xl bg-red-50 border border-red-200 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={highValueConfirmed}
                        onChange={(e) => setHighValueConfirmed(e.target.checked)}
                        className="mt-0.5 w-4 h-4 accent-[#E43B4F]"
                      />
                      <span className="text-xs font-bold text-[#991B1B] leading-snug">
                        I explicitly confirm placing this high-value order of{' '}
                        {formatRupees(preview.total_rupees)} (&gt;₹2,000).
                      </span>
                    </label>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer CTA */}
        {!isEmpty && (
          <div className="p-4 bg-white border-t border-slate-200/80 space-y-2 shrink-0">
            {!preview ? (
              <button
                type="button"
                onClick={handlePreview}
                disabled={previewing}
                className="w-full h-12 rounded-xl bg-[#FC8019] text-white font-extrabold text-sm hover:bg-[#E56D0C] disabled:opacity-60 transition-colors cursor-pointer shadow-sm shadow-orange-200"
              >
                {previewing
                  ? 'Verifying Safety & Cart...'
                  : `Preview Order • ${formatRupees(cart.total_rupees)}`}
              </button>
            ) : (
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={handlePreview}
                  disabled={previewing || placing}
                  className="h-12 px-4 rounded-xl bg-slate-100 text-slate-700 font-bold text-xs hover:bg-slate-200 cursor-pointer"
                >
                  Refresh
                </button>
                <button
                  type="button"
                  onClick={handlePlaceOrder}
                  disabled={placing || (needsDoubleConfirm && !highValueConfirmed)}
                  className="flex-1 h-12 rounded-xl bg-[#0F8A65] text-white font-extrabold text-sm hover:bg-[#0c7253] disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer shadow-sm"
                >
                  {placing
                    ? 'Placing Order...'
                    : `Place Order • ${formatRupees(preview.total_rupees)}`}
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </ModalShell>
  )
}
