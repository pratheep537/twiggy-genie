import { useEffect, useState } from 'react'
import { Ban, PackageCheck, Radio } from 'lucide-react'
import { cancelOrder, streamOrderStatus } from '../api/client'
import { ORDER_STEPS, formatRupees } from '../constants'
import SafetyCertificate from './SafetyCertificate'

export default function InlineOrderCard({ initialOrder, onOpenFullTracker, onOrderUpdate }) {
  const [liveSnapshot, setLiveSnapshot] = useState(null)
  const [streamLive, setStreamLive] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [error, setError] = useState('')

  const orderId = initialOrder?.order_id
  const order =
    liveSnapshot && liveSnapshot.order_id === orderId
      ? {
          ...initialOrder,
          ...liveSnapshot,
          safety_proof: liveSnapshot.safety_proof || initialOrder?.safety_proof,
        }
      : initialOrder

  const currentStatus = order?.status

  useEffect(() => {
    if (!orderId) return undefined
    if (currentStatus === 'DELIVERED' || currentStatus === 'CANCELLED') return undefined

    const controller = new AbortController()
    streamOrderStatus({
      orderId,
      signal: controller.signal,
      onEvent: (eventName, data) => {
        if (eventName === 'status' && data?.order_id) {
          setStreamLive(true)
          setLiveSnapshot(data)
          onOrderUpdate?.(data)
        } else if (eventName === 'done') {
          setStreamLive(false)
        }
      },
    }).catch((err) => {
      if (err.name !== 'AbortError') {
        setStreamLive(false)
      }
    })

    return () => {
      controller.abort()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderId])

  if (!order) return null

  const isCancelled = order.status === 'CANCELLED'
  const stepIdx = ORDER_STEPS.findIndex((s) => s.key === order.status)
  const restName = order.restaurant_name || order.restaurant?.name || 'Restaurant'

  const handleCancel = async () => {
    if (!order.order_id) return
    setCancelling(true)
    setError('')
    try {
      const updated = await cancelOrder(order.order_id)
      setStreamLive(false)
      setLiveSnapshot(updated)
      onOrderUpdate?.(updated)
    } catch (err) {
      setError(err.message || 'Could not cancel order.')
    } finally {
      setCancelling(false)
    }
  }

  return (
    <div className="rounded-xl bg-emerald-50/60 border border-emerald-200 p-3 space-y-2.5">
      <div className="flex items-start justify-between gap-2 text-xs">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className={`inline-flex items-center gap-1 font-bold ${
                isCancelled ? 'text-[#B91C1C]' : 'text-[#0F8A65]'
              }`}
            >
              {isCancelled ? (
                <Ban className="w-3.5 h-3.5" />
              ) : (
                <PackageCheck className="w-3.5 h-3.5" />
              )}
              {order.status.replace(/_/g, ' ')}
            </span>
            {streamLive && !isCancelled && order.status !== 'DELIVERED' && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-white border border-emerald-200 text-[9px] font-bold text-[#0F8A65]">
                <Radio className="w-2.5 h-2.5 animate-pulse" />
                LIVE
              </span>
            )}
          </div>
          <p className="text-[11px] text-slate-600 truncate mt-0.5">
            {restName} • ETA {order.eta_minutes}m
          </p>
        </div>
        <span className="font-extrabold text-slate-900 shrink-0">
          {formatRupees(order.total_rupees)}
        </span>
      </div>

      {!isCancelled && (
        <div className="flex items-center gap-1" aria-label="Order progress">
          {ORDER_STEPS.map((s, idx) => {
            const done = idx <= stepIdx || order.status === 'DELIVERED'
            const active = idx === stepIdx && order.status !== 'DELIVERED'
            return (
              <div
                key={s.key}
                title={s.label}
                className={`h-1.5 flex-1 rounded-full transition-colors ${
                  active
                    ? 'bg-[#FC8019] animate-pulse'
                    : done
                      ? 'bg-[#0F8A65]'
                      : 'bg-slate-200'
                }`}
              />
            )
          })}
        </div>
      )}

      {order.safety_proof && <SafetyCertificate proof={order.safety_proof} compact />}

      {error && <p className="text-[11px] text-red-700 font-medium">{error}</p>}

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => onOpenFullTracker?.(order)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0F8A65] text-white text-[11px] font-bold hover:bg-[#0c7253] cursor-pointer"
        >
          Open Full Tracker
        </button>
        {order.cancellable && !isCancelled && (
          <button
            type="button"
            disabled={cancelling}
            onClick={handleCancel}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-red-200 text-[#B91C1C] text-[11px] font-bold hover:bg-red-50 disabled:opacity-50 cursor-pointer"
          >
            {cancelling ? 'Cancelling...' : 'Cancel Order'}
          </button>
        )}
      </div>
    </div>
  )
}
