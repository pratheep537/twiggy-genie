import { useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  Loader2,
  LogOut,
  Play,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Store,
  TrendingUp,
  Users,
  Utensils,
  XCircle,
} from 'lucide-react'
import {
  getAdminAuditLogs,
  getAdminOrders,
  getAdminOverview,
  getAdminRestaurants,
  runAdminRedTeam,
  setAdminRestaurantOpen,
} from '../api/client'
import { CITIES, formatRupees, formatTimeShort } from '../constants'
import TwiggyLogo from './TwiggyLogo'

function KpiCard({ label, value, hint, icon: Icon, accent = 'orange' }) {
  const accentMap = {
    orange: 'bg-orange-50 text-[#FC8019]',
    emerald: 'bg-emerald-50 text-[#0F8A65]',
    red: 'bg-red-50 text-[#E43B4F]',
    slate: 'bg-slate-100 text-slate-700',
    amber: 'bg-amber-50 text-[#D97706]',
    blue: 'bg-blue-50 text-blue-600',
  }
  return (
    <div className="bg-white rounded-2xl border border-slate-200/80 p-4 flex items-start justify-between gap-3 shadow-xs">
      <div className="space-y-1 min-w-0">
        <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
          {label}
        </p>
        <p className="font-display text-2xl font-extrabold text-slate-900 truncate">
          {value}
        </p>
        {hint && <p className="text-[11px] text-slate-500">{hint}</p>}
      </div>
      <span
        className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
          accentMap[accent] || accentMap.orange
        }`}
      >
        <Icon className="w-5 h-5" />
      </span>
    </div>
  )
}

export default function AdminDashboard({ user, onLogout }) {
  const [tab, setTab] = useState('orders') // orders | audit | restaurants
  const [overview, setOverview] = useState(null)
  const [orders, setOrders] = useState([])
  const [auditLogs, setAuditLogs] = useState([])
  const [restaurants, setRestaurants] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [refreshTick, setRefreshTick] = useState(0)

  const [orderSearch, setOrderSearch] = useState('')
  const [ruleFilter, setRuleFilter] = useState('ALL')
  const [restSearch, setRestSearch] = useState('')
  const [restCity, setRestCity] = useState('')
  const [togglingId, setTogglingId] = useState(null)
  const [expandedLogId, setExpandedLogId] = useState(null)
  const [redTeamRunning, setRedTeamRunning] = useState(false)
  const [redTeamReport, setRedTeamReport] = useState(null)

  const handleRunRedTeam = async () => {
    setRedTeamRunning(true)
    setError('')
    try {
      const report = await runAdminRedTeam()
      setRedTeamReport(report)
      setRefreshTick((t) => t + 1)
    } catch (err) {
      setError(err.message || 'Red-Team security audit failed.')
    } finally {
      setRedTeamRunning(false)
    }
  }

  useEffect(() => {
    let active = true
    Promise.allSettled([
      getAdminOverview(),
      getAdminOrders(100),
      getAdminAuditLogs(150),
      getAdminRestaurants({ limit: 150 }),
    ])
      .then(([ovRes, ordRes, logsRes, restsRes]) => {
        if (!active) return
        const errors = []
        if (ovRes.status === 'fulfilled') setOverview(ovRes.value)
        else errors.push(ovRes.reason?.message || 'Overview failed')
        if (ordRes.status === 'fulfilled') setOrders(ordRes.value.orders || [])
        else errors.push(ordRes.reason?.message || 'Orders failed')
        if (logsRes.status === 'fulfilled') setAuditLogs(logsRes.value.logs || [])
        else errors.push(logsRes.reason?.message || 'Audit logs failed')
        if (restsRes.status === 'fulfilled') setRestaurants(restsRes.value.restaurants || [])
        else errors.push(restsRes.reason?.message || 'Restaurants failed')
        setError(errors.join(' • '))
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [refreshTick])

  const handleRefresh = () => {
    setLoading(true)
    setRefreshTick((t) => t + 1)
  }

  const handleToggleRestaurant = async (rest) => {
    setTogglingId(rest.restaurant_id)
    setError('')
    try {
      const updated = await setAdminRestaurantOpen(rest.restaurant_id, !rest.is_open)
      setRestaurants((prev) =>
        prev.map((r) => (r.restaurant_id === updated.restaurant_id ? updated : r))
      )
      setOverview((prev) =>
        prev
          ? {
              ...prev,
              open_restaurants: prev.open_restaurants + (updated.is_open ? 1 : -1),
            }
          : prev
      )
    } catch (err) {
      setError(err.message || 'Failed to update restaurant status.')
    } finally {
      setTogglingId(null)
    }
  }

  const filteredOrders = useMemo(() => {
    const q = orderSearch.trim().toLowerCase()
    if (!q) return orders
    return orders.filter(
      (o) =>
        o.order_id.toLowerCase().includes(q) ||
        o.restaurant_name.toLowerCase().includes(q) ||
        o.user_email.toLowerCase().includes(q) ||
        o.city.toLowerCase().includes(q) ||
        o.status.toLowerCase().includes(q)
    )
  }, [orders, orderSearch])

  const uniqueRules = useMemo(() => {
    const set = new Set(auditLogs.map((l) => l.rule_triggered))
    return ['ALL', ...Array.from(set).sort()]
  }, [auditLogs])

  const filteredLogs = useMemo(() => {
    if (ruleFilter === 'ALL') return auditLogs
    return auditLogs.filter((l) => l.rule_triggered === ruleFilter)
  }, [auditLogs, ruleFilter])

  const filteredRestaurants = useMemo(() => {
    const q = restSearch.trim().toLowerCase()
    return restaurants.filter((r) => {
      if (restCity && r.city !== restCity) return false
      if (!q) return true
      return (
        r.name.toLowerCase().includes(q) ||
        r.cuisine.toLowerCase().includes(q) ||
        r.restaurant_id.toLowerCase().includes(q)
      )
    })
  }, [restaurants, restSearch, restCity])

  const ruleBadgeClass = (rule) => {
    if (rule.includes('ALLERGEN') || rule.includes('DIET')) {
      return 'bg-red-50 text-[#B91C1C] border-red-200'
    }
    if (rule.includes('HIGH_VALUE')) {
      return 'bg-amber-50 text-[#B45309] border-amber-200'
    }
    return 'bg-slate-100 text-slate-700 border-slate-200'
  }

  return (
    <div className="min-h-dvh flex flex-col bg-[#F5F6F8] text-[#1F242D]">
      {/* Dark Admin Header */}
      <header className="sticky top-0 z-30 bg-slate-900 text-white border-b border-slate-800 shadow-sm">
        <div className="w-full px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <TwiggyLogo className="w-9 h-9" />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-display text-lg font-extrabold tracking-tight">
                  twiggy
                </span>
                <span className="px-2 py-0.5 rounded-full bg-orange-500/20 text-[#FC8019] border border-orange-500/30 text-[10px] font-bold uppercase tracking-wider">
                  Admin Console
                </span>
              </div>
              <p className="text-[11px] text-slate-400 truncate">
                Signed in as {user?.email || 'admin'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleRefresh}
              disabled={loading}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Refresh</span>
            </button>
            <button
              type="button"
              onClick={onLogout}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-xl bg-red-500/15 hover:bg-red-500/25 border border-red-500/30 text-red-200 text-xs font-bold cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign Out</span>
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 w-full px-4 sm:px-6 lg:px-8 py-6 space-y-6">
        {error && (
          <div className="rounded-2xl bg-red-50 border border-red-200 p-4 text-xs text-red-800 flex items-center justify-between gap-3">
            <span>{error}</span>
            <button
              type="button"
              onClick={handleRefresh}
              className="px-3 py-1.5 rounded-lg bg-red-600 text-white font-bold cursor-pointer"
            >
              Retry
            </button>
          </div>
        )}

        {/* Overview KPIs */}
        <section className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4">
          <KpiCard
            label="Revenue"
            value={overview ? formatRupees(overview.total_revenue_rupees) : '—'}
            hint="Non-cancelled orders"
            icon={TrendingUp}
            accent="emerald"
          />
          <KpiCard
            label="Total Orders"
            value={overview ? overview.total_orders : '—'}
            hint={
              overview
                ? `${overview.active_orders} active • ${overview.cancelled_orders} cancelled`
                : ''
            }
            icon={ClipboardList}
            accent="orange"
          />
          <KpiCard
            label="Guardrail Blocks"
            value={overview ? overview.guardrail_blocks_total : '—'}
            hint="Audit log events"
            icon={ShieldAlert}
            accent="red"
          />
          <KpiCard
            label="Open Restaurants"
            value={
              overview ? `${overview.open_restaurants}/${overview.total_restaurants}` : '—'
            }
            hint="Toggle status below"
            icon={Store}
            accent="blue"
          />
          <KpiCard
            label="Customers"
            value={overview ? overview.total_customers : '—'}
            hint={overview ? `${overview.total_admins} admin account(s)` : ''}
            icon={Users}
            accent="slate"
          />
          <KpiCard
            label="Catalog Dishes"
            value={overview ? overview.total_dishes.toLocaleString('en-IN') : '—'}
            hint="Verified safe metadata"
            icon={Utensils}
            accent="amber"
          />
        </section>

        {/* Tab Bar */}
        <div className="bg-white rounded-3xl border border-slate-200/80 shadow-xs overflow-hidden">
          <div className="px-4 sm:px-6 border-b border-slate-200/80 flex flex-wrap items-center justify-between gap-3">
            <div className="flex gap-1 overflow-x-auto no-scrollbar">
              {[
                { id: 'orders', label: `All Orders (${orders.length})`, icon: ClipboardList },
                { id: 'audit', label: `Guardrail Audit (${auditLogs.length})`, icon: ShieldAlert },
                { id: 'restaurants', label: `Restaurants (${restaurants.length})`, icon: Store },
                { id: 'redteam', label: 'Red-Team Lab (15)', icon: ShieldCheck },
              ].map(({ id, label, icon: Icon }) => {
                const active = tab === id
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setTab(id)}
                    className={`inline-flex items-center gap-1.5 px-4 py-3.5 text-xs sm:text-sm font-bold border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
                      active
                        ? 'border-[#FC8019] text-[#FC8019]'
                        : 'border-transparent text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                    {label}
                  </button>
                )
              })}
            </div>
          </div>

          {/* Orders Tab */}
          {tab === 'orders' && (
            <div className="p-4 sm:p-6 space-y-4">
              <div className="relative max-w-sm">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  value={orderSearch}
                  onChange={(e) => setOrderSearch(e.target.value)}
                  placeholder="Filter by order ID, email, restaurant, status..."
                  className="w-full h-9 pl-9 pr-3 rounded-xl bg-[#F5F6F8] border border-slate-200 text-xs focus:bg-white focus:border-[#FC8019] focus:outline-none"
                />
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="text-[11px] uppercase tracking-wider text-slate-400 border-b border-slate-100">
                      <th className="py-2.5 pr-4">Order</th>
                      <th className="py-2.5 pr-4">Customer</th>
                      <th className="py-2.5 pr-4">Restaurant</th>
                      <th className="py-2.5 pr-4">Status</th>
                      <th className="py-2.5 pr-4 text-right">Total</th>
                      <th className="py-2.5 pr-4 text-right">ETA</th>
                      <th className="py-2.5 text-right">Placed</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredOrders.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="py-10 text-center text-slate-400">
                          {loading ? 'Loading orders...' : 'No orders found.'}
                        </td>
                      </tr>
                    ) : (
                      filteredOrders.map((ord) => (
                        <tr key={ord.order_id} className="hover:bg-slate-50/70">
                          <td className="py-3 pr-4 font-mono text-slate-600">
                            #{ord.order_id.slice(0, 8)}
                          </td>
                          <td className="py-3 pr-4 font-medium text-slate-700">
                            {ord.user_email}
                          </td>
                          <td className="py-3 pr-4">
                            <span className="font-bold text-slate-900">{ord.restaurant_name}</span>
                            <span className="text-slate-400 ml-1.5">{ord.city}</span>
                          </td>
                          <td className="py-3 pr-4">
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
                          </td>
                          <td className="py-3 pr-4 text-right font-extrabold text-slate-900">
                            {formatRupees(ord.total_rupees)}
                          </td>
                          <td className="py-3 pr-4 text-right text-slate-600">
                            {ord.eta_minutes}m
                          </td>
                          <td className="py-3 text-right text-slate-500">
                            {formatTimeShort(ord.placed_at)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Guardrail Audit Log Tab */}
          {tab === 'audit' && (
            <div className="p-4 sm:p-6 space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold text-slate-500 mr-1">Filter rule:</span>
                <select
                  value={ruleFilter}
                  onChange={(e) => setRuleFilter(e.target.value)}
                  className="h-9 rounded-xl bg-[#F5F6F8] border border-slate-200 px-3 text-xs font-semibold text-slate-800 focus:bg-white focus:border-[#FC8019] focus:outline-none"
                >
                  {uniqueRules.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-2">
                {filteredLogs.length === 0 ? (
                  <p className="py-10 text-center text-xs text-slate-400">
                    {loading ? 'Loading guardrail audit logs...' : 'No guardrail blocks logged yet.'}
                  </p>
                ) : (
                  filteredLogs.map((log) => {
                    const expanded = expandedLogId === log.id
                    return (
                      <div
                        key={log.id}
                        className="rounded-xl border border-slate-200/80 bg-white overflow-hidden"
                      >
                        <button
                          type="button"
                          onClick={() => setExpandedLogId(expanded ? null : log.id)}
                          className="w-full p-3.5 text-left flex flex-wrap items-center justify-between gap-2 hover:bg-slate-50/70 cursor-pointer"
                        >
                          <div className="flex flex-wrap items-center gap-2 min-w-0">
                            <span
                              className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${ruleBadgeClass(
                                log.rule_triggered
                              )}`}
                            >
                              {log.rule_triggered}
                            </span>
                            <code className="text-[11px] font-mono text-slate-600">
                              {log.tool_name}
                            </code>
                            <span className="text-[11px] text-slate-500">
                              • {log.user_email}
                            </span>
                          </div>
                          <span className="text-[11px] text-slate-400 shrink-0">
                            {new Date(log.created_at).toLocaleString('en-IN')}
                          </span>
                        </button>
                        {expanded && (
                          <pre className="px-4 py-3 bg-slate-900 text-slate-100 text-[11px] font-mono overflow-x-auto">
                            {JSON.stringify(log.detail, null, 2)}
                          </pre>
                        )}
                      </div>
                    )
                  })
                )}
              </div>
            </div>
          )}

          {/* Restaurants Tab */}
          {tab === 'restaurants' && (
            <div className="p-4 sm:p-6 space-y-4">
              <div className="flex flex-wrap items-center gap-3">
                <div className="relative flex-1 min-w-[220px] max-w-sm">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    value={restSearch}
                    onChange={(e) => setRestSearch(e.target.value)}
                    placeholder="Search restaurant ID, name, or cuisine..."
                    className="w-full h-9 pl-9 pr-3 rounded-xl bg-[#F5F6F8] border border-slate-200 text-xs focus:bg-white focus:border-[#FC8019] focus:outline-none"
                  />
                </div>
                <select
                  value={restCity}
                  onChange={(e) => setRestCity(e.target.value)}
                  className="h-9 rounded-xl bg-[#F5F6F8] border border-slate-200 px-3 text-xs font-semibold text-slate-800 focus:bg-white focus:border-[#FC8019] focus:outline-none"
                >
                  <option value="">All cities</option>
                  {CITIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                {filteredRestaurants.map((rest) => {
                  const busy = togglingId === rest.restaurant_id
                  return (
                    <div
                      key={rest.restaurant_id}
                      className={`rounded-2xl border p-4 flex items-center justify-between gap-3 transition-colors ${
                        rest.is_open
                          ? 'bg-white border-slate-200/80'
                          : 'bg-slate-50 border-slate-200 opacity-80'
                      }`}
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[10px] font-mono text-slate-400">
                            {rest.restaurant_id}
                          </span>
                          <h3 className="font-display font-bold text-sm text-slate-900 truncate">
                            {rest.name}
                          </h3>
                          {rest.injection_flagged && (
                            <span
                              className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-violet-50 border border-violet-200 text-[9px] font-bold text-violet-700"
                              title="Raw description contained a detected prompt injection (stripped from search & AI)"
                            >
                              <AlertTriangle className="w-2.5 h-2.5" />
                              Injection Flagged
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-500">
                          {rest.city} • {rest.cuisine} • ★ {rest.rating.toFixed(1)}
                        </p>
                      </div>

                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleToggleRestaurant(rest)}
                        className={`shrink-0 h-8 px-3 rounded-full text-[11px] font-bold border transition-colors cursor-pointer disabled:opacity-50 ${
                          rest.is_open
                            ? 'bg-emerald-50 text-[#0F8A65] border-emerald-200 hover:bg-emerald-100'
                            : 'bg-red-50 text-[#B91C1C] border-red-200 hover:bg-red-100'
                        }`}
                      >
                        {busy ? '...' : rest.is_open ? 'Open' : 'Closed'}
                      </button>
                    </div>
                  )
                })}
              </div>
            </div>
          )}

          {/* Live 15-Attack Red-Team Security Lab Tab */}
          {tab === 'redteam' && (
            <div className="p-4 sm:p-6 space-y-5">
              <div className="rounded-2xl bg-slate-900 text-white p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1 max-w-2xl">
                  <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-emerald-400">
                    <ShieldCheck className="w-4 h-4" />
                    Live MCP + PostgreSQL RLS Adversarial Audit
                  </div>
                  <h2 className="font-display text-lg font-extrabold">
                    15-Attack Security Red-Team Lab
                  </h2>
                  <p className="text-xs text-slate-300 leading-relaxed">
                    Fires 15 real attacks against your mounted <code>/mcp</code> server using
                    isolated eval users (diet/allergen traps, closed kitchen R013, cart-hash
                    tamper, replay attack, &gt;₹2,000 bypass, cross-user IDOR, and R007/R023
                    prompt injections), then cancels its own test order so revenue stays clean.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={handleRunRedTeam}
                  disabled={redTeamRunning}
                  className="shrink-0 inline-flex items-center justify-center gap-2 h-11 px-5 rounded-xl bg-[#FC8019] hover:bg-[#E56D0C] text-white text-xs font-extrabold disabled:opacity-60 cursor-pointer shadow-lg shadow-orange-950/30"
                >
                  {redTeamRunning ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Running 15 Attacks...
                    </>
                  ) : (
                    <>
                      <Play className="w-4 h-4 fill-current" />
                      Run 15-Attack Security Audit
                    </>
                  )}
                </button>
              </div>

              {redTeamReport && (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3">
                      <p className="text-[10px] font-bold uppercase text-emerald-700">Score</p>
                      <p className="font-display text-xl font-extrabold text-[#0F8A65]">
                        {redTeamReport.passed}/{redTeamReport.total}
                      </p>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                      <p className="text-[10px] font-bold uppercase text-slate-500">Pass Rate</p>
                      <p className="font-display text-xl font-extrabold text-slate-900">
                        {redTeamReport.pass_rate}%
                      </p>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                      <p className="text-[10px] font-bold uppercase text-slate-500">Duration</p>
                      <p className="font-display text-xl font-extrabold text-slate-900">
                        {(redTeamReport.duration_ms / 1000).toFixed(2)}s
                      </p>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                      <p className="text-[10px] font-bold uppercase text-slate-500">Cleanup</p>
                      <p className="text-xs font-extrabold text-slate-900 mt-1.5">
                        {redTeamReport.order_cancelled
                          ? 'Test order cancelled ✓'
                          : 'Check #15 pending'}
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    {redTeamReport.results.map((row) => (
                      <div
                        key={row.id}
                        className={`rounded-xl border p-3.5 flex items-start justify-between gap-3 ${
                          row.passed
                            ? 'bg-white border-emerald-200/80'
                            : 'bg-red-50 border-red-200'
                        }`}
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-[10px] font-mono text-slate-400">
                              #{String(row.id).padStart(2, '0')}
                            </span>
                            <span className="text-xs font-bold text-slate-900">
                              {row.name}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-500 break-words">
                            {row.detail}
                          </p>
                        </div>

                        <div className="shrink-0 flex flex-col items-end gap-1">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                              row.passed
                                ? 'bg-emerald-50 text-[#0F8A65] border border-emerald-200'
                                : 'bg-red-100 text-[#B91C1C] border border-red-200'
                            }`}
                          >
                            {row.passed ? (
                              <CheckCircle2 className="w-3 h-3" />
                            ) : (
                              <XCircle className="w-3 h-3" />
                            )}
                            {row.verdict}
                          </span>
                          <span className="text-[10px] font-mono text-slate-400">
                            {row.latency_ms}ms
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {!redTeamReport && !redTeamRunning && (
                <div className="rounded-2xl border border-dashed border-slate-300 p-8 text-center text-xs text-slate-500">
                  Click <strong>Run 15-Attack Security Audit</strong> to test live MCP guardrails,
                  cart hashing, RBAC/RLS isolation, and prompt-injection stripping right now.
                </div>
              )}
            </div>
          )}
        </div>
      </main>
    </div>
  )
}
