import { useEffect, useState } from 'react'
import {
  AlertTriangle,
  Check,
  Clock,
  Copy,
  Loader2,
  Plus,
  Radio,
  Share2,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Trash2,
  Users,
  X,
} from 'lucide-react'
import {
  addCartItem,
  addGroupItem,
  checkoutGroupToCart,
  clearCart,
  createGroupSession,
  getGroupSession,
  getRestaurantMenu,
  removeGroupItem,
  solveGroupOrder,
  streamGroupState,
} from '../api/client'
import { ALLERGENS, DIETS, allergenLabel, dietLabel, formatRupees } from '../constants'
import { DietaryMark } from './FoodBadges'
import ModalShell from './ModalShell'

const OFFICE_TRIO_PRESET = [
  { name: 'You (Jain)', diet: 'jain', allergens: [] },
  { name: 'Sam', diet: 'veg', allergens: ['peanut'] },
  { name: 'Priya', diet: 'veg', allergens: ['dairy'] },
]

export default function GroupOrderModal({
  open,
  initialGroupCode,
  profile,
  onClose,
  onCartChange,
  onPreviewChange,
  onOpenCart,
  onNotify,
}) {
  const [tab, setTab] = useState(initialGroupCode ? 'room' : 'solver')
  const [guests, setGuests] = useState(OFFICE_TRIO_PRESET)
  const [budget, setBudget] = useState('900')
  const [maxEta, setMaxEta] = useState('')
  const [solving, setSolving] = useState(false)
  const [solveResult, setSolveResult] = useState(null)
  const [applyingPlan, setApplyingPlan] = useState(null)
  const [error, setError] = useState('')

  // Live Group Room state
  const [groupCodeInput, setGroupCodeInput] = useState(initialGroupCode || '')
  const [activeCode, setActiveCode] = useState(initialGroupCode || '')
  const [groupState, setGroupState] = useState(null)
  const [groupMenu, setGroupMenu] = useState(null)
  const [streamLive, setStreamLive] = useState(false)
  const [copied, setCopied] = useState(false)
  const [guestName, setGuestName] = useState('Me')
  const [guestDiet, setGuestDiet] = useState(profile?.diet || 'veg')
  const [guestAllergens, setGuestAllergens] = useState(profile?.allergens || [])
  const [addingDishId, setAddingDishId] = useState(null)
  const [checkingOut, setCheckingOut] = useState(false)

  // Subscribe to SSE group stream when a live group room is active
  useEffect(() => {
    if (!open || !activeCode) return undefined
    let cancelled = false
    const controller = new AbortController()

    getGroupSession(activeCode)
      .then((data) => {
        if (cancelled) return
        setGroupState(data)
        setError('')
        if (data?.restaurant?.restaurant_id) {
          getRestaurantMenu(data.restaurant.restaurant_id)
            .then((m) => {
              if (!cancelled) setGroupMenu(m)
            })
            .catch(() => null)
        }
      })
      .catch((err) => {
        if (!cancelled) setError(err.message || `Could not load group ${activeCode}.`)
      })

    streamGroupState({
      code: activeCode,
      signal: controller.signal,
      onEvent: (eventName, data) => {
        if (eventName === 'group' && data?.code) {
          setStreamLive(true)
          setGroupState(data)
        } else if (eventName === 'done') {
          setStreamLive(false)
        }
      },
    }).catch((err) => {
      if (err.name !== 'AbortError') setStreamLive(false)
    })

    return () => {
      cancelled = true
      controller.abort()
    }
  }, [open, activeCode])

  const updateGuest = (idx, patch) => {
    setGuests((prev) => prev.map((g, i) => (i === idx ? { ...g, ...patch } : g)))
  }

  const toggleGuestAllergen = (idx, aid) => {
    setGuests((prev) =>
      prev.map((g, i) => {
        if (i !== idx) return g
        const has = g.allergens.includes(aid)
        return {
          ...g,
          allergens: has ? g.allergens.filter((x) => x !== aid) : [...g.allergens, aid],
        }
      })
    )
  }

  const handleSolve = async () => {
    setSolving(true)
    setError('')
    try {
      const data = await solveGroupOrder({
        city: profile.city,
        guests,
        total_budget_rupees: budget ? Number(budget) : null,
        max_eta_minutes: maxEta ? Number(maxEta) : null,
      })
      setSolveResult(data)
      if (!data.plans?.length) {
        setError('No single open kitchen satisfied every guest constraint inside budget/ETA.')
      }
    } catch (err) {
      setError(err.message || 'Group solver failed.')
    } finally {
      setSolving(false)
    }
  }

  const handleAddPlanToCart = async (plan) => {
    setApplyingPlan(plan.label)
    setError('')
    try {
      await clearCart()
      const counts = {}
      for (const a of plan.assignments) {
        counts[a.dish_id] = (counts[a.dish_id] || 0) + 1
      }
      let latestCart = null
      for (const [dishId, qty] of Object.entries(counts)) {
        latestCart = await addCartItem(dishId, qty)
      }
      if (latestCart) onCartChange?.(latestCart)
      onPreviewChange?.(null)
      onClose()
      onOpenCart?.()
      onNotify?.(`Added ${plan.label} group plan (${plan.restaurant.name}) to cart`, 'success')
    } catch (err) {
      setError(err.message || 'Could not add group plan to cart.')
    } finally {
      setApplyingPlan(null)
    }
  }

  const handleLaunchGroupFromPlan = async (plan) => {
    setApplyingPlan(`live-${plan.label}`)
    setError('')
    try {
      const created = await createGroupSession({
        restaurant_id: plan.restaurant.restaurant_id,
        city: plan.restaurant.city,
        title: `${profile.city} Group Order (${plan.label})`,
        seed_items: plan.assignments.map((a) => ({
          guest_name: a.guest_name,
          guest_diet: a.diet,
          guest_allergens: a.allergens,
          dish_id: a.dish_id,
          quantity: 1,
        })),
      })
      setGroupState(created)
      setActiveCode(created.code)
      setGroupCodeInput(created.code)
      setTab('room')
      window.location.hash = `#group/${created.code}`
      onNotify?.(`Live group room ${created.code} created!`, 'success')
    } catch (err) {
      setError(err.message || 'Could not create live group room.')
    } finally {
      setApplyingPlan(null)
    }
  }

  const handleJoinCode = (e) => {
    e.preventDefault()
    const clean = groupCodeInput.trim().toUpperCase()
    if (!clean) return
    setError('')
    setActiveCode(clean)
    window.location.hash = `#group/${clean}`
  }

  const handleCopyShareLink = async () => {
    if (!activeCode) return
    const url = `${window.location.origin}/#group/${activeCode}`
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
      onNotify?.('Shareable group link copied!', 'success')
    } catch {
      onNotify?.(url, 'success')
    }
  }

  const handleAddForMe = async (dishId) => {
    if (!activeCode) return
    setAddingDishId(dishId)
    setError('')
    try {
      const next = await addGroupItem(activeCode, {
        guest_name: guestName.trim() || 'Guest',
        guest_diet: guestDiet,
        guest_allergens: guestAllergens,
        dish_id: dishId,
        quantity: 1,
      })
      setGroupState(next)
      onNotify?.('Added safely to group order!', 'success')
    } catch (err) {
      setError(err.message || 'Blocked by guest safety guardrails.')
    } finally {
      setAddingDishId(null)
    }
  }

  const handleRemoveItem = async (itemId) => {
    if (!activeCode) return
    setError('')
    try {
      const next = await removeGroupItem(activeCode, itemId)
      setGroupState(next)
    } catch (err) {
      setError(err.message || 'Could not remove item.')
    }
  }

  const handleHostCheckout = async () => {
    if (!activeCode) return
    setCheckingOut(true)
    setError('')
    try {
      const res = await checkoutGroupToCart(activeCode)
      onCartChange?.(res.cart)
      onPreviewChange?.(res.preview)
      onClose()
      onOpenCart?.()
      onNotify?.('Group items loaded into checkout & previewed!', 'success')
    } catch (err) {
      setError(err.message || 'Could not load group into checkout.')
    } finally {
      setCheckingOut(false)
    }
  }

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      ariaLabelledBy="group-order-title"
      variant="modal"
    >
      <div className="bg-white rounded-3xl overflow-hidden shadow-2xl border border-slate-200 flex flex-col max-h-[90dvh] animate-fade-up">
        {/* Header */}
        <div className="px-5 sm:px-6 py-4 border-b border-slate-200/80 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-orange-50 text-[#FC8019] flex items-center justify-center">
              <Users className="w-5 h-5" />
            </div>
            <div>
              <h1
                id="group-order-title"
                className="font-display font-extrabold text-lg text-slate-900"
              >
                Group Order &amp; AI CSP Solver
              </h1>
              <p className="text-xs text-slate-500">
                Multi-allergy single-kitchen solver + shareable live SSE group links
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
            aria-label="Close group order"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tabs */}
        <div className="px-5 sm:px-6 border-b border-slate-200/80 flex gap-2 shrink-0 bg-white">
          <button
            type="button"
            onClick={() => setTab('solver')}
            className={`inline-flex items-center gap-1.5 px-4 py-3 text-xs sm:text-sm font-bold border-b-2 transition-colors cursor-pointer ${
              tab === 'solver'
                ? 'border-[#FC8019] text-[#FC8019]'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <Sparkles className="w-4 h-4" />
            Multi-Guest AI Solver
          </button>
          <button
            type="button"
            onClick={() => setTab('room')}
            className={`inline-flex items-center gap-1.5 px-4 py-3 text-xs sm:text-sm font-bold border-b-2 transition-colors cursor-pointer ${
              tab === 'room'
                ? 'border-[#FC8019] text-[#FC8019]'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <Share2 className="w-4 h-4" />
            Live Group Room {activeCode ? `(${activeCode})` : ''}
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-6 bg-[#F8F9FB] space-y-5">
          {error && (
            <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-xs text-red-800 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* TAB 1: MULTI-GUEST AI CSP SOLVER */}
          {tab === 'solver' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-bold text-slate-700">
                  Guests in {profile.city} ({guests.length})
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setGuests(OFFICE_TRIO_PRESET)
                      setBudget('900')
                    }}
                    className="px-2.5 py-1 rounded-full bg-orange-50 border border-orange-200 text-[11px] font-bold text-[#C2410C] hover:bg-orange-100 cursor-pointer"
                  >
                    Office Trio (₹900): Jain + Peanut + Dairy
                  </button>
                  {guests.length < 10 && (
                    <button
                      type="button"
                      onClick={() =>
                        setGuests((prev) => [
                          ...prev,
                          { name: `Guest ${prev.length + 1}`, diet: 'veg', allergens: [] },
                        ])
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white border border-slate-200 text-[11px] font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
                    >
                      <Plus className="w-3 h-3" />
                      Add Guest
                    </button>
                  )}
                </div>
              </div>

              {/* Guest Rows */}
              <div className="space-y-2.5">
                {guests.map((g, idx) => (
                  <div
                    key={idx}
                    className="rounded-2xl bg-white border border-slate-200/80 p-3.5 space-y-2.5"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={g.name}
                        onChange={(e) => updateGuest(idx, { name: e.target.value })}
                        placeholder="Guest name"
                        className="h-8 px-2.5 rounded-lg bg-[#F5F6F8] border border-slate-200 text-xs font-bold text-slate-900 w-36 focus:bg-white focus:border-[#FC8019] focus:outline-none"
                      />
                      <select
                        value={g.diet}
                        onChange={(e) => updateGuest(idx, { diet: e.target.value })}
                        className="h-8 px-2.5 rounded-lg bg-[#F5F6F8] border border-slate-200 text-xs font-semibold text-slate-800 focus:bg-white focus:border-[#FC8019] focus:outline-none"
                      >
                        {DIETS.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.label}
                          </option>
                        ))}
                      </select>
                      {guests.length > 2 && (
                        <button
                          type="button"
                          onClick={() => setGuests((prev) => prev.filter((_, i) => i !== idx))}
                          className="ml-auto p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 cursor-pointer"
                          aria-label={`Remove ${g.name}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {ALLERGENS.map((a) => {
                        const active = g.allergens.includes(a.id)
                        return (
                          <button
                            key={a.id}
                            type="button"
                            onClick={() => toggleGuestAllergen(idx, a.id)}
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold border transition-colors cursor-pointer ${
                              active
                                ? 'bg-red-50 border-red-300 text-[#B91C1C]'
                                : 'bg-white border-slate-200 text-slate-500 hover:bg-slate-50'
                            }`}
                          >
                            {active ? `No ${a.label}` : a.label}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                ))}
              </div>

              {/* Shared Constraints + Solve CTA */}
              <div className="flex flex-wrap items-end gap-3 pt-1">
                <label className="text-[11px] font-bold text-slate-600 flex flex-col gap-1">
                  Shared Budget (₹)
                  <input
                    type="number"
                    min="100"
                    value={budget}
                    onChange={(e) => setBudget(e.target.value)}
                    placeholder="900"
                    className="h-10 w-32 px-3 rounded-xl bg-white border border-slate-200 text-sm font-bold text-slate-900 focus:border-[#FC8019] focus:outline-none"
                  />
                </label>
                <label className="text-[11px] font-bold text-slate-600 flex flex-col gap-1">
                  Max ETA (mins)
                  <input
                    type="number"
                    min="10"
                    value={maxEta}
                    onChange={(e) => setMaxEta(e.target.value)}
                    placeholder="Any"
                    className="h-10 w-28 px-3 rounded-xl bg-white border border-slate-200 text-sm font-bold text-slate-900 focus:border-[#FC8019] focus:outline-none"
                  />
                </label>
                <button
                  type="button"
                  onClick={handleSolve}
                  disabled={solving}
                  className="h-10 px-5 rounded-xl bg-[#FC8019] hover:bg-[#E56D0C] text-white text-xs font-extrabold inline-flex items-center gap-2 cursor-pointer disabled:opacity-60 shadow-sm shadow-orange-200"
                >
                  {solving ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Sparkles className="w-4 h-4" />
                  )}
                  {solving ? 'Solving CSP...' : 'Find Safe Kitchen & Plan'}
                </button>
              </div>

              {/* Elimination Funnel + Pareto Plans */}
              {solveResult && (
                <div className="space-y-3 pt-2">
                  <div className="rounded-2xl bg-slate-900 text-white p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="inline-flex items-center gap-1.5 font-bold text-emerald-400">
                      <ShieldCheck className="w-4 h-4" />
                      Solved in {solveResult.solver_ms} ms
                    </span>
                    <span className="text-slate-300 font-mono text-[11px]">
                      {solveResult.elimination_stats.total_in_city} kitchens →{' '}
                      {solveResult.elimination_stats.eliminated_closed} closed •{' '}
                      {solveResult.elimination_stats.eliminated_no_safe_combo} unsafe •{' '}
                      {solveResult.elimination_stats.eliminated_over_budget} over budget →{' '}
                      <strong className="text-white">
                        {solveResult.elimination_stats.feasible_restaurants} feasible
                      </strong>
                    </span>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
                    {solveResult.plans.map((plan) => (
                      <div
                        key={`${plan.label}-${plan.restaurant.restaurant_id}`}
                        className="rounded-2xl bg-white border border-slate-200/80 p-4 flex flex-col justify-between gap-3 shadow-xs"
                      >
                        <div className="space-y-2.5">
                          <div className="flex items-start justify-between gap-2">
                            <span className="px-2 py-0.5 rounded-full bg-orange-50 border border-orange-200 text-[10px] font-extrabold text-[#C2410C]">
                              {plan.label}
                            </span>
                            <span className="text-sm font-extrabold text-slate-900">
                              {formatRupees(plan.total_rupees)}
                            </span>
                          </div>

                          <div>
                            <h3 className="font-display font-bold text-sm text-slate-900">
                              {plan.restaurant.name}
                            </h3>
                            <p className="text-[11px] text-slate-500 flex items-center gap-2 mt-0.5">
                              <span>★ {plan.avg_dish_rating.toFixed(1)}</span>
                              <span>•</span>
                              <span className="inline-flex items-center gap-0.5">
                                <Clock className="w-3 h-3" />
                                {plan.eta_minutes}m
                              </span>
                            </p>
                          </div>

                          <p className="text-[10px] text-slate-500 leading-snug">
                            {plan.why_this_kitchen}
                          </p>

                          <div className="space-y-1.5 pt-1 border-t border-slate-100">
                            {plan.assignments.map((a, i) => (
                              <div key={i} className="text-[11px] flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <span className="font-bold text-slate-800">{a.guest_name}:</span>{' '}
                                  <span className="text-slate-600">{a.dish_name}</span>
                                  <span className="ml-1 text-[9px] font-bold text-[#0F8A65]">
                                    ✓ {dietLabel(a.diet)}
                                  </span>
                                </div>
                                <span className="font-bold text-slate-800 shrink-0">
                                  {formatRupees(a.price_rupees)}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>

                        <div className="space-y-1.5 pt-2 border-t border-slate-100">
                          <button
                            type="button"
                            disabled={Boolean(applyingPlan)}
                            onClick={() => handleAddPlanToCart(plan)}
                            className="w-full h-9 rounded-xl bg-[#0F8A65] hover:bg-[#0c7253] text-white text-[11px] font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                          >
                            <ShoppingBag className="w-3.5 h-3.5" />
                            {applyingPlan === plan.label ? 'Adding...' : 'Add Plan to Cart'}
                          </button>
                          <button
                            type="button"
                            disabled={Boolean(applyingPlan)}
                            onClick={() => handleLaunchGroupFromPlan(plan)}
                            className="w-full h-8 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-[11px] font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                          >
                            <Share2 className="w-3.5 h-3.5" />
                            {applyingPlan === `live-${plan.label}`
                              ? 'Launching...'
                              : 'Launch Live Shareable Link'}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB 2: LIVE GROUP ROOM (/#group/<code>) */}
          {tab === 'room' && (
            <div className="space-y-4">
              {!activeCode ? (
                <form onSubmit={handleJoinCode} className="rounded-2xl bg-white border border-slate-200 p-5 space-y-3">
                  <p className="font-display font-bold text-sm text-slate-900">
                    Join a friend&apos;s group order
                  </p>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={groupCodeInput}
                      onChange={(e) => setGroupCodeInput(e.target.value.toUpperCase())}
                      placeholder="e.g. TWG-7K9P"
                      className="flex-1 h-10 px-3 rounded-xl bg-[#F5F6F8] border border-slate-200 text-sm font-mono font-bold uppercase focus:bg-white focus:border-[#FC8019] focus:outline-none"
                    />
                    <button
                      type="submit"
                      className="h-10 px-5 rounded-xl bg-[#FC8019] text-white text-xs font-extrabold cursor-pointer"
                    >
                      Join Room
                    </button>
                  </div>
                </form>
              ) : !groupState ? (
                <div className="py-12 flex items-center justify-center gap-2 text-xs text-slate-500">
                  <Loader2 className="w-4 h-4 animate-spin text-[#FC8019]" />
                  Loading group room {activeCode}...
                </div>
              ) : (
                <div className="space-y-4">
                  {/* Room Banner */}
                  <div className="rounded-2xl bg-white border border-slate-200/80 p-4 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-extrabold bg-orange-50 text-[#C2410C] border border-orange-200 px-2 py-0.5 rounded-lg">
                          {groupState.code}
                        </span>
                        <h2 className="font-display font-extrabold text-base text-slate-900">
                          {groupState.restaurant?.name}
                        </h2>
                        {streamLive && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-[10px] font-bold text-[#0F8A65]">
                            <Radio className="w-3 h-3 animate-pulse" />
                            SSE Connected
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-500 mt-1">
                        {groupState.city} • {groupState.item_count} item(s) • Subtotal{' '}
                        <strong className="text-slate-900">
                          {formatRupees(groupState.subtotal_rupees)}
                        </strong>
                        {groupState.requires_high_value_confirm && ' • >₹2,000 confirm applies'}
                      </p>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={handleCopyShareLink}
                        className="inline-flex items-center gap-1.5 h-9 px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-xs font-bold text-slate-800 cursor-pointer"
                      >
                        {copied ? <Check className="w-3.5 h-3.5 text-[#0F8A65]" /> : <Copy className="w-3.5 h-3.5" />}
                        {copied ? 'Copied!' : 'Copy Share Link'}
                      </button>
                      {groupState.is_host && (
                        <button
                          type="button"
                          onClick={handleHostCheckout}
                          disabled={checkingOut || groupState.items.length === 0}
                          className="inline-flex items-center gap-1.5 h-9 px-4 rounded-xl bg-[#0F8A65] hover:bg-[#0c7253] text-white text-xs font-extrabold disabled:opacity-50 cursor-pointer"
                        >
                          <ShoppingBag className="w-3.5 h-3.5" />
                          {checkingOut ? 'Loading...' : 'Load Group into Checkout & Preview'}
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Live Roster */}
                  <div className="rounded-2xl bg-white border border-slate-200/80 p-4 space-y-2.5">
                    <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-400">
                      Live Group Cart ({groupState.items.length})
                    </h3>
                    {groupState.items.length === 0 ? (
                      <p className="text-xs text-slate-500">No items yet — add yours below!</p>
                    ) : (
                      <div className="divide-y divide-slate-100">
                        {groupState.items.map((item) => (
                          <div key={item.item_id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <DietaryMark vegType={item.veg_type} jainFriendly={item.jain_friendly} size="sm" />
                                <span className="font-bold text-slate-900">{item.guest_name}:</span>
                                <span className="text-slate-700">{item.dish_name} × {item.quantity}</span>
                                <span className="px-1.5 py-0.5 rounded-full bg-emerald-50 text-[#0F8A65] text-[9px] font-bold">
                                  {dietLabel(item.guest_diet)}
                                  {item.guest_allergens?.length
                                    ? ` • No ${item.guest_allergens.map(allergenLabel).join(', ')}`
                                    : ''}
                                </span>
                              </div>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <span className="font-extrabold text-slate-900">
                                {formatRupees(item.line_total_rupees)}
                              </span>
                              <button
                                type="button"
                                onClick={() => handleRemoveItem(item.item_id)}
                                className="p-1 rounded text-slate-400 hover:text-red-600 cursor-pointer"
                                title="Remove item"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Guest Safety Picker + Safe Menu */}
                  <div className="rounded-2xl bg-white border border-slate-200/80 p-4 space-y-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-extrabold text-slate-800">Add for me:</span>
                      <input
                        type="text"
                        value={guestName}
                        onChange={(e) => setGuestName(e.target.value)}
                        placeholder="Your name"
                        className="h-8 px-2.5 rounded-lg bg-[#F5F6F8] border border-slate-200 text-xs font-bold w-32"
                      />
                      <select
                        value={guestDiet}
                        onChange={(e) => setGuestDiet(e.target.value)}
                        className="h-8 px-2.5 rounded-lg bg-[#F5F6F8] border border-slate-200 text-xs font-semibold"
                      >
                        {DIETS.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.label}
                          </option>
                        ))}
                      </select>
                      <div className="flex flex-wrap gap-1">
                        {ALLERGENS.map((a) => {
                          const on = guestAllergens.includes(a.id)
                          return (
                            <button
                              key={a.id}
                              type="button"
                              onClick={() =>
                                setGuestAllergens((prev) =>
                                  prev.includes(a.id)
                                    ? prev.filter((x) => x !== a.id)
                                    : [...prev, a.id]
                                )
                              }
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold border cursor-pointer ${
                                on
                                  ? 'bg-red-50 border-red-300 text-[#B91C1C]'
                                  : 'bg-white border-slate-200 text-slate-500'
                              }`}
                            >
                              {on ? `No ${a.label}` : a.label}
                            </button>
                          )
                        })}
                      </div>
                    </div>

                    {groupMenu?.dishes && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-60 overflow-y-auto pr-1">
                        {groupMenu.dishes.map((dish) => (
                          <div
                            key={dish.dish_id}
                            className="rounded-xl border border-slate-200/80 p-2.5 flex items-center justify-between gap-2"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <DietaryMark vegType={dish.veg_type} jainFriendly={dish.jain_friendly} size="sm" />
                                <p className="text-xs font-bold text-slate-900 truncate">{dish.name}</p>
                              </div>
                              <p className="text-[11px] text-slate-500">
                                {formatRupees(dish.price_rupees)}
                                {dish.allergens?.length
                                  ? ` • Contains ${dish.allergens.map(allergenLabel).join(', ')}`
                                  : ''}
                              </p>
                            </div>
                            <button
                              type="button"
                              disabled={addingDishId === dish.dish_id}
                              onClick={() => handleAddForMe(dish.dish_id)}
                              className="shrink-0 px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-[#0F8A65] text-[11px] font-bold hover:bg-emerald-100 cursor-pointer disabled:opacity-50"
                            >
                              {addingDishId === dish.dish_id ? '...' : '+ Add'}
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </ModalShell>
  )
}
