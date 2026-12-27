import { useEffect, useRef, useState } from 'react'
import {
  Ban,
  Bike,
  Check,
  ChefHat,
  Clock,
  PackageCheck,
  Radio,
  Receipt,
  RefreshCw,
  ShoppingBag,
  X,
} from 'lucide-react'
import { cancelOrder, listOrders, streamOrderStatus } from '../api/client'
import { ORDER_STEPS, formatRupees, formatTimeShort } from '../constants'
import ModalShell from './ModalShell'
import OrderDeliveryMap from './OrderDeliveryMap'
import SafetyCertificate from './SafetyCertificate'

const CANCELLABLE_WINDOW_SEC = 120

const STEP_ICONS = {
  PLACED: ShoppingBag,
  ACCEPTED: Receipt,
  PREPARING: ChefHat,
  OUT_FOR_DELIVERY: Bike,
  DELIVERED: PackageCheck,
}

export default function OrderTracker({
  open,
  activeOrder,
  onSelectOrder,
  onOrderUpdate,
  onClose,
  onNotify,
}) {
  const [recentOrders, setRecentOrders] = useState([])
  const [loadingList, setLoadingList] = useState(false)
  const [liveSnapshot, setLiveSnapshot] = useState(null)
  const [streamState, setStreamState] = useState('idle') // idle | live | done | error
  const [cancelling, setCancelling] = useState(false)
  const [error, setError] = useState('')
  const [secondsTick, setSecondsTick] = useState(0)
  const abortRef = useRef(null)

  const tracked =
    liveSnapshot && liveSnapshot.order_id === activeOrder?.order_id
      ? liveSnapshot
      : activeOrder || null

  const refreshRecentOrders = () => {
    setLoadingList(true)
    listOrders(10)
      .then((data) => {
        const orders = data.orders || []
        setRecentOrders(orders)
        if (!activeOrder && orders.length > 0) {
          onSelectOrder?.(orders[0])
        }
      })
      .catch((err) => {
        setError(err.message || 'Could not load recent orders.')
      })
      .finally(() => {
        setLoadingList(false)
      })
  }

  useEffect(() => {
    if (!open) return
    let active = true
    listOrders(10)
      .then((data) => {
        if (!active) return
        const orders = data.orders || []
        setRecentOrders(orders)
        if (!activeOrder && orders.length > 0) {
          onSelectOrder?.(orders[0])
        }
      })
      .catch((err) => {
        if (active) setError(err.message || 'Could not load recent orders.')
      })
    return () => {
      active = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  // Subscribe to SSE live status stream when tracker is open with an active order
  const orderId = open ? activeOrder?.order_id : null

  useEffect(() => {
    abortRef.current?.abort()
    if (!orderId) return undefined

    const controller = new AbortController()
    abortRef.current = controller

    streamOrderStatus({
      orderId,
      signal: controller.signal,
      onEvent: (eventName, data) => {
        if (eventName === 'status' && data?.order_id) {
          setLiveSnapshot(data)
          setStreamState('live')
          setError('')
          setSecondsTick(0)
          onOrderUpdate?.(data)
          setRecentOrders((prev) => {
            const exists = prev.some((o) => o.order_id === data.order_id)
            if (!exists) return [data, ...prev]
            return prev.map((o) => (o.order_id === data.order_id ? { ...o, ...data } : o))
          })
        } else if (eventName === 'done') {
          setStreamState('done')
        }
      },
    }).catch((err) => {
      if (err.name !== 'AbortError') {
        setStreamState('error')
        setError(err.message || 'Live tracker stream disconnected.')
      }
    })

    return () => {
      controller.abort()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderId])

  // Smooth local countdown tick for cancellation window
  useEffect(() => {
    if (!open || !tracked?.cancellable) return
    const timer = setInterval(() => {
      setSecondsTick((t) => t + 1)
    }, 1000)
    return () => clearInterval(timer)
  }, [open, tracked?.cancellable, tracked?.order_id, tracked?.elapsed_seconds])

  const handleCancel = async () => {
    if (!tracked?.order_id) return
    setCancelling(true)
    setError('')
    try {
      const updated = await cancelOrder(tracked.order_id)
      setLiveSnapshot(updated)
      setStreamState('done')
      onOrderUpdate?.(updated)
      setRecentOrders((prev) =>
        prev.map((o) => (o.order_id === updated.order_id ? { ...o, ...updated } : o))
      )
      onNotify?.('Order cancelled successfully', 'success')
    } catch (err) {
      setError(err.message || 'Could not cancel order.')
    } finally {
      setCancelling(false)
    }
  }

  const isCancelled = tracked?.status === 'CANCELLED'
  const currentStepIdx = tracked
    ? ORDER_STEPS.findIndex((s) => s.key === tracked.status)
    : -1

  const elapsedNow = Number(tracked?.elapsed_seconds || 0) + secondsTick
  const cancelSecsLeft = Math.max(0, CANCELLABLE_WINDOW_SEC - elapsedNow)
  const restName = tracked?.restaurant_name || tracked?.restaurant?.name || 'Restaurant'

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      ariaLabelledBy="order-tracker-title"
      variant="modal"
    >
      <div className="bg-white rounded-3xl overflow-hidden shadow-2xl border border-slate-200 flex flex-col max-h-[90dvh] animate-fade-up">
        {/* Header */}
        <div className="px-5 sm:px-6 py-4 border-b border-slate-200/80 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-50 text-[#0F8A65] flex items-center justify-center">
              <Bike className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1
                  id="order-tracker-title"
                  className="font-display font-extrabold text-lg text-slate-900"
                >
                  Orders &amp; Live Tracker
                </h1>
                {streamState === 'live' && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-[10px] font-bold text-[#0F8A65]">
                    <Radio className="w-3 h-3 animate-pulse" />
                    SSE Live
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500">
                Real-time lifecycle streamed via Bearer-authenticated SSE
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={refreshRecentOrders}
              disabled={loadingList}
              className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
              title="Refresh orders"
              aria-label="Refresh orders"
            >
              <RefreshCw className={`w-4 h-4 ${loadingList ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
              aria-label="Close order tracker"
              autoFocus
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5 sm:p-6 bg-[#F8F9FB] space-y-5">
          {error && (
            <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-xs text-red-800">
              {error}
            </div>
          )}

          {/* Active Order Tracker Card */}
          {tracked ? (
            <div className="rounded-2xl bg-white border border-slate-200/80 p-5 space-y-5 shadow-xs">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-display font-extrabold text-lg text-slate-900">
                      {restName}
                    </h2>
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-[11px] font-extrabold uppercase tracking-wide ${
                        isCancelled
                          ? 'bg-red-100 text-[#B91C1C]'
                          : tracked.status === 'DELIVERED'
                            ? 'bg-emerald-100 text-[#0F8A65]'
                            : 'bg-orange-100 text-[#C2410C]'
                      }`}
                    >
                      {tracked.status.replace(/_/g, ' ')}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 mt-1 flex flex-wrap items-center gap-2">
                    <span className="font-mono">#{tracked.order_id.slice(0, 8)}</span>
                    <span>•</span>
                    <span>Placed {formatTimeShort(tracked.placed_at)}</span>
                    <span>•</span>
                    <span className="font-bold text-slate-800">
                      {formatRupees(tracked.total_rupees)}
                    </span>
                  </p>
                </div>

                {!isCancelled && tracked.status !== 'DELIVERED' && (
                  <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-orange-50 text-[#C2410C] text-xs font-extrabold shrink-0">
                    <Clock className="w-4 h-4" />
                    ETA {tracked.eta_minutes} mins
                  </div>
                )}
              </div>

              {/* Live Delivery Mini-Map (Leaflet + OpenStreetMap / CARTO Voyager) */}
              <OrderDeliveryMap order={tracked} elapsedSeconds={elapsedNow} />

              {tracked.safety_proof && (
                <SafetyCertificate proof={tracked.safety_proof} />
              )}

              {/* 5-step Swiggy Progress Bar */}
              {isCancelled ? (
                <div className="rounded-2xl bg-red-50 border border-red-200 p-4 flex items-center gap-3 text-sm text-[#991B1B]">
                  <Ban className="w-6 h-6 shrink-0 text-[#E43B4F]" />
                  <div>
                    <p className="font-bold">This order was cancelled</p>
                    <p className="text-xs text-red-700">
                      Cancelled at {formatTimeShort(tracked.cancelled_at) || 'just now'}.
                    </p>
                  </div>
                </div>
              ) : (
                <div className="relative pt-2 pb-1">
                  {/* Connector line */}
                  <div
                    className="hidden sm:block absolute top-6 left-7 right-7 h-1 bg-slate-200 rounded-full"
                    aria-hidden="true"
                  />
                  <div
                    className="hidden sm:block absolute top-6 left-7 h-1 bg-[#0F8A65] rounded-full transition-all duration-500"
                    style={{
                      width:
                        currentStepIdx >= 0
                          ? `calc(${(currentStepIdx / (ORDER_STEPS.length - 1)) * 100}% - 14px)`
                          : '0%',
                    }}
                    aria-hidden="true"
                  />

                  <div className="grid grid-cols-1 sm:grid-cols-5 gap-3 sm:gap-2 relative z-10">
                    {ORDER_STEPS.map((step, idx) => {
                      const done = idx < currentStepIdx || tracked.status === 'DELIVERED'
                      const active = idx === currentStepIdx && tracked.status !== 'DELIVERED'
                      const Icon = STEP_ICONS[step.key] || Check

                      return (
                        <div
                          key={step.key}
                          className="flex sm:flex-col items-center sm:text-center gap-3 sm:gap-1.5"
                        >
                          <div
                            className={`w-9 h-9 rounded-full flex items-center justify-center border-2 transition-all shrink-0 ${
                              done
                                ? 'bg-[#0F8A65] border-[#0F8A65] text-white'
                                : active
                                  ? 'bg-[#FC8019] border-[#FC8019] text-white ring-4 ring-orange-100 scale-105'
                                  : 'bg-white border-slate-300 text-slate-400'
                            }`}
                          >
                            {done ? <Check className="w-4 h-4 stroke-[3]" /> : <Icon className="w-4 h-4" />}
                          </div>
                          <div>
                            <p
                              className={`text-xs font-bold leading-tight ${
                                done || active ? 'text-slate-900' : 'text-slate-400'
                              }`}
                            >
                              {step.label}
                            </p>
                            <p className="text-[10px] text-slate-500">{step.desc}</p>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>
              )}

              {/* Cancellation Window */}
              {tracked.cancellable && !isCancelled && (
                <div className="pt-3 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="text-xs text-slate-600">
                    Free cancellation available for{' '}
                    <strong className="font-mono text-[#E43B4F]">
                      {Math.floor(cancelSecsLeft / 60)}:
                      {String(cancelSecsLeft % 60).padStart(2, '0')}
                    </strong>
                  </div>
                  <button
                    type="button"
                    onClick={handleCancel}
                    disabled={cancelling || cancelSecsLeft === 0}
                    className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-red-50 text-[#B91C1C] border border-red-200 text-xs font-bold hover:bg-red-100 disabled:opacity-50 cursor-pointer"
                  >
                    <Ban className="w-3.5 h-3.5" />
                    {cancelling ? 'Cancelling...' : 'Cancel Order'}
                  </button>
                </div>
              )}

              {/* Items Breakdown */}
              {tracked.items && tracked.items.length > 0 && (
                <div className="pt-3 border-t border-slate-100 space-y-1.5">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                    Items Ordered
                  </p>
                  {tracked.items.map((item, i) => (
                    <div
                      key={`${item.dish_id}-${i}`}
                      className="flex justify-between text-xs text-slate-700"
                    >
                      <span>
                        <strong className="text-slate-900">{item.quantity}×</strong> {item.name}
                      </span>
                      <span className="font-semibold text-slate-900">
                        {formatRupees(
                          item.line_total_rupees || item.unit_price_rupees * item.quantity
                        )}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="rounded-2xl bg-white border border-slate-200/80 p-8 text-center space-y-2">
              <ShoppingBag className="w-8 h-8 mx-auto text-slate-300" />
              <p className="font-display font-bold text-slate-900">No active orders yet</p>
              <p className="text-xs text-slate-500">
                Place an order from the menu or ask Genie to see live SSE tracking here.
              </p>
            </div>
          )}

          {/* Recent Orders List */}
          <div className="space-y-2.5">
            <h2 className="font-display font-bold text-sm text-slate-800 px-1">
              Recent Orders
            </h2>
            {recentOrders.length === 0 && !loadingList ? (
              <p className="text-xs text-slate-500 px-1">No past orders in this profile session.</p>
            ) : (
              <div className="space-y-2">
                {recentOrders.map((ord) => {
                  const selected = tracked?.order_id === ord.order_id
                  return (
                    <button
                      key={ord.order_id}
                      type="button"
                      onClick={() => onSelectOrder?.(ord)}
                      className={`w-full text-left rounded-xl p-3.5 border transition-all flex items-center justify-between gap-3 cursor-pointer ${
                        selected
                          ? 'bg-orange-50/60 border-[#FC8019] shadow-xs'
                          : 'bg-white border-slate-200/80 hover:border-slate-300'
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="font-bold text-sm text-slate-900 truncate">
                          {ord.restaurant_name || ord.restaurant?.name || ord.restaurant_id}
                        </p>
                        <p className="text-[11px] text-slate-500 flex items-center gap-1.5">
                          <span className="font-mono">#{ord.order_id.slice(0, 8)}</span>
                          <span>•</span>
                          <span>{formatTimeShort(ord.placed_at)}</span>
                        </p>
                      </div>
                      <div className="text-right shrink-0 space-y-0.5">
                        <p className="text-xs font-extrabold text-slate-900">
                          {formatRupees(ord.total_rupees)}
                        </p>
                        <span
                          className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            ord.status === 'CANCELLED'
                              ? 'bg-red-100 text-[#B91C1C]'
                              : ord.status === 'DELIVERED'
                                ? 'bg-emerald-100 text-[#0F8A65]'
                                : 'bg-orange-100 text-[#C2410C]'
                          }`}
                        >
                          {ord.status.replace(/_/g, ' ')}
                        </span>
                      </div>
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </ModalShell>
  )
}
