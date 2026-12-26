import { useState } from 'react'
import {
  AlertCircle,
  Lock,
  ShieldCheck,
  Sparkles,
  Store,
  UserRound,
} from 'lucide-react'
import {
  adminLogin,
  createProfileSession,
  customerLogin,
  customerSignup,
} from '../api/client'
import {
  ALLERGENS,
  CITIES,
  DIETS,
  PROFILE_PRESETS,
  allergenLabel,
} from '../constants'
import { authClient, isNeonAuthConfigured } from '../lib/neonAuth'
import NeonAuthPanel from './NeonAuthPanel'

function GoogleIcon({ className = 'w-4 h-4' }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.5 12.27c0-.85-.08-1.68-.22-2.48H12v4.69h6.46a5.52 5.52 0 0 1-2.4 3.62v3.01h3.88c2.27-2.09 3.56-5.17 3.56-8.84Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.07 7.94-2.9l-3.88-3.01c-1.07.72-2.44 1.15-4.06 1.15-3.12 0-5.77-2.11-6.71-4.95H1.28v3.1A12 12 0 0 0 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.29 14.29a7.17 7.17 0 0 1 0-4.58v-3.1H1.28a12 12 0 0 0 0 10.78l4.01-3.1Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.76c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.28 6.61l4.01 3.1C6.23 6.87 8.88 4.76 12 4.76Z"
      />
    </svg>
  )
}

function getInitialPortal() {
  if (typeof window === 'undefined') return 'customer'
  const hash = window.location.hash.toLowerCase()
  const path = window.location.pathname.toLowerCase()
  return hash.includes('admin') || path.includes('/admin') ? 'admin' : 'customer'
}

export default function AuthScreen({ onAuthenticated }) {
  const [portal, setPortal] = useState(getInitialPortal) // 'customer' | 'admin'
  const [customerMode, setCustomerMode] = useState('login') // 'login' | 'signup'

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [city, setCity] = useState('Bengaluru')
  const [diet, setDiet] = useState('veg')
  const [allergens, setAllergens] = useState(['peanut'])
  const [budget, setBudget] = useState(500)
  const [address, setAddress] = useState('Indiranagar 100ft Rd, Bengaluru')

  const [selectedPreset, setSelectedPreset] = useState(PROFILE_PRESETS[0].id)
  const [showNeonAuth, setShowNeonAuth] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const isAdmin = portal === 'admin'

  const switchPortal = (next) => {
    setPortal(next)
    setError('')
    setPassword('')
    if (typeof window !== 'undefined') {
      window.location.hash = next === 'admin' ? '#admin' : ''
    }
  }

  const toggleAllergen = (id) => {
    setAllergens((prev) =>
      prev.includes(id) ? prev.filter((a) => a !== id) : [...prev, id]
    )
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    setError('')
    setBusy(true)
    try {
      let session
      if (isAdmin) {
        session = await adminLogin(email, password)
      } else if (customerMode === 'signup') {
        session = await customerSignup({
          email,
          password,
          city,
          diet,
          allergens,
          budget: Number(budget) || 500,
          address: address.trim() || `Central ${city}`,
        })
      } else {
        session = await customerLogin(email, password)
      }
      onAuthenticated?.(session)
    } catch (err) {
      setError(err.message || 'Authentication failed.')
    } finally {
      setBusy(false)
    }
  }

  const handleGoogleSignIn = async () => {
    if (!authClient) {
      setError('Google Sign-In requires VITE_NEON_AUTH_URL in frontend/.env.local.')
      return
    }
    setError('')
    setBusy(true)
    try {
      const res = await authClient.signIn.social({
        provider: 'google',
        callbackURL: window.location.origin,
      })
      if (res?.error) {
        setError(res.error.message || 'Could not start Google Sign-In.')
        setBusy(false)
      }
    } catch (err) {
      setError(err?.message || 'Google Sign-In failed.')
      setBusy(false)
    }
  }

  const handleGuestDemo = async () => {
    const preset =
      PROFILE_PRESETS.find((p) => p.id === selectedPreset) || PROFILE_PRESETS[0]
    setError('')
    setBusy(true)
    try {
      const session = await createProfileSession(preset)
      onAuthenticated?.(session)
    } catch (err) {
      setError(err.message || 'Could not start guest demo session.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      className={`min-h-dvh flex flex-col lg:flex-row transition-colors duration-300 ${
        isAdmin ? 'bg-slate-950 text-slate-100' : 'bg-[#F5F6F8] text-[#1F242D]'
      }`}
    >
      {/* Left Brand / Context Showcase */}
      <div
        className={`relative overflow-hidden lg:w-[46%] p-8 sm:p-12 flex flex-col justify-between gap-10 ${
          isAdmin
            ? 'bg-gradient-to-br from-slate-900 via-slate-900 to-slate-800 border-b lg:border-b-0 lg:border-r border-slate-800'
            : 'bg-gradient-to-br from-[#FC8019] via-[#FA6F0F] to-[#E8520D] text-white'
        }`}
      >
        <div
          className={`absolute -right-20 -top-20 w-72 h-72 rounded-full blur-3xl pointer-events-none ${
            isAdmin ? 'bg-orange-500/15' : 'bg-white/15'
          }`}
          aria-hidden="true"
        />
        <div
          className={`absolute -left-16 bottom-10 w-64 h-64 rounded-full blur-3xl pointer-events-none ${
            isAdmin ? 'bg-emerald-500/10' : 'bg-amber-300/25'
          }`}
          aria-hidden="true"
        />

        <div className="relative flex items-center gap-3">
          <span
            className={`w-11 h-11 rounded-2xl flex items-center justify-center shadow-lg ${
              isAdmin
                ? 'bg-[#FC8019] text-white'
                : 'bg-white text-[#FC8019]'
            }`}
          >
            <svg viewBox="0 0 24 24" className="w-6 h-6" fill="currentColor" aria-hidden="true">
              <path d="M12 2.2c-4.3 0-7.8 3.3-7.8 7.5 0 4.5 5.2 9.6 7.1 11.4a1 1 0 0 0 1.4 0c1.9-1.8 7.1-6.9 7.1-11.4 0-4.2-3.5-7.5-7.8-7.5Zm0 10.6a3.1 3.1 0 1 1 0-6.2 3.1 3.1 0 0 1 0 6.2Z" />
            </svg>
          </span>
          <div className="leading-none">
            <div className="font-display text-2xl font-extrabold tracking-tight">twiggy</div>
            <div
              className={`text-[10px] font-bold uppercase tracking-[0.2em] mt-0.5 ${
                isAdmin ? 'text-[#FC8019]' : 'text-orange-100'
              }`}
            >
              {isAdmin ? 'Operations & Safety Admin' : 'Genie AI Delivery'}
            </div>
          </div>
        </div>

        <div className="relative space-y-5 max-w-md">
          <span
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold ${
              isAdmin
                ? 'bg-slate-800 border border-slate-700 text-emerald-400'
                : 'bg-white/20 backdrop-blur text-white'
            }`}
          >
            {isAdmin ? <Lock className="w-3.5 h-3.5" /> : <ShieldCheck className="w-3.5 h-3.5" />}
            {isAdmin ? 'Role-Gated RBAC + PostgreSQL Verification' : 'Deterministic Food Safety Guardrails'}
          </span>

          <h1 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight leading-tight">
            {isAdmin
              ? 'Monitor every order, restaurant & guardrail block.'
              : 'Food delivery that never forgets your allergies.'}
          </h1>

          <p
            className={`text-sm sm:text-[15px] leading-relaxed ${
              isAdmin ? 'text-slate-300' : 'text-orange-50/95'
            }`}
          >
            {isAdmin
              ? 'Sign in with an administrator account to inspect platform revenue, cross-user order lifecycles, prompt-injection flags, and live guardrail audit logs.'
              : 'Create a customer account with your saved diet, allergen rules, and budget—or jump straight into a guest demo with Twiggy Genie AI.'}
          </p>

          <div className="grid grid-cols-2 gap-3 pt-2">
            {(isAdmin
              ? [
                  { icon: ShieldCheck, title: 'DB-Level RBAC', desc: 'SECURITY DEFINER checks' },
                  { icon: Store, title: 'Live Controls', desc: 'Toggle restaurants open/closed' },
                ]
              : [
                  { icon: Sparkles, title: 'Genie SSE AI', desc: 'Live MCP tool streaming' },
                  { icon: ShieldCheck, title: 'Dual Allergen Scan', desc: 'Strict diet lattice in code' },
                ]
            ).map(({ icon: Icon, title, desc }) => (
              <div
                key={title}
                className={`rounded-2xl p-3.5 border ${
                  isAdmin
                    ? 'bg-slate-800/70 border-slate-700'
                    : 'bg-white/15 backdrop-blur border-white/20'
                }`}
              >
                <Icon className={`w-5 h-5 mb-2 ${isAdmin ? 'text-[#FC8019]' : 'text-white'}`} />
                <div className="text-xs font-bold">{title}</div>
                <div className={`text-[11px] ${isAdmin ? 'text-slate-400' : 'text-orange-100'}`}>
                  {desc}
                </div>
              </div>
            ))}
          </div>
        </div>

        <p className={`relative text-xs ${isAdmin ? 'text-slate-500' : 'text-orange-100/80'}`}>
          Separate portals strictly enforce <code className="font-mono">customer</code> vs{' '}
          <code className="font-mono">admin</code> access tokens.
        </p>
      </div>

      {/* Right Portal Card */}
      <div className="flex-1 flex items-center justify-center p-5 sm:p-10">
        <div
          className={`w-full max-w-[460px] rounded-3xl p-6 sm:p-8 shadow-xl border space-y-6 ${
            isAdmin
              ? 'bg-slate-900 border-slate-800 text-slate-100'
              : 'bg-white border-slate-200/80 text-slate-900'
          }`}
        >
          {/* Portal Switcher */}
          <div
            className={`grid grid-cols-2 p-1 rounded-2xl border ${
              isAdmin
                ? 'bg-slate-950 border-slate-800'
                : 'bg-[#F5F6F8] border-slate-200/80'
            }`}
            role="tablist"
            aria-label="Login portal selection"
          >
            <button
              type="button"
              role="tab"
              aria-selected={!isAdmin}
              onClick={() => switchPortal('customer')}
              className={`h-10 rounded-xl inline-flex items-center justify-center gap-1.5 text-xs font-bold transition-all cursor-pointer ${
                !isAdmin
                  ? 'bg-[#FC8019] text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <UserRound className="w-4 h-4" />
              Customer Login
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={isAdmin}
              onClick={() => switchPortal('admin')}
              className={`h-10 rounded-xl inline-flex items-center justify-center gap-1.5 text-xs font-bold transition-all cursor-pointer ${
                isAdmin
                  ? 'bg-slate-800 text-white shadow-sm ring-1 ring-slate-700'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Lock className="w-4 h-4" />
              Admin Portal
            </button>
          </div>

          <div className="space-y-1">
            <h2 className="font-display text-2xl font-extrabold tracking-tight">
              {isAdmin
                ? 'Administrator Sign In'
                : customerMode === 'signup'
                  ? 'Create Customer Account'
                  : 'Welcome back'}
            </h2>
            <p className={`text-xs ${isAdmin ? 'text-slate-400' : 'text-slate-500'}`}>
              {isAdmin
                ? 'Restricted area. Only accounts provisioned with role=admin may enter.'
                : customerMode === 'signup'
                  ? 'Save your safety profile for personalized ordering across devices.'
                  : 'Sign in to access your saved allergies, cart, and order history.'}
            </p>
          </div>

          {error && (
            <div
              className={`rounded-xl p-3 text-xs flex items-start gap-2 border ${
                isAdmin
                  ? 'bg-red-950/60 border-red-800 text-red-200'
                  : 'bg-red-50 border-red-200 text-red-800'
              }`}
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {!isAdmin && isNeonAuthConfigured && (
            <div className="space-y-4">
              <button
                type="button"
                disabled={busy}
                onClick={handleGoogleSignIn}
                className="w-full h-12 rounded-xl bg-white border border-slate-300 hover:bg-slate-50 hover:border-slate-400 text-slate-800 font-bold text-sm inline-flex items-center justify-center gap-2.5 shadow-xs transition-all cursor-pointer disabled:opacity-60"
              >
                <GoogleIcon className="w-5 h-5" />
                <span>Continue with Google</span>
              </button>

              <div className="relative">
                <div className="absolute inset-0 flex items-center">
                  <div className="w-full border-t border-slate-200" />
                </div>
                <div className="relative flex justify-center text-[10px] font-bold uppercase tracking-wider">
                  <span className="bg-white px-2.5 text-slate-400">or with email</span>
                </div>
              </div>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <label className="block space-y-1">
              <span className={`text-xs font-bold ${isAdmin ? 'text-slate-300' : 'text-slate-700'}`}>
                Email address
              </span>
              <input
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={isAdmin ? 'admin@twiggy.app' : 'you@example.com'}
                className={`w-full h-11 rounded-xl px-3.5 text-sm border focus:outline-none focus:ring-2 transition-all ${
                  isAdmin
                    ? 'bg-slate-950 border-slate-700 text-white placeholder:text-slate-500 focus:border-[#FC8019] focus:ring-orange-500/20'
                    : 'bg-[#F5F6F8] border-slate-200 text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-[#FC8019] focus:ring-orange-100'
                }`}
              />
            </label>

            <label className="block space-y-1">
              <span className={`text-xs font-bold ${isAdmin ? 'text-slate-300' : 'text-slate-700'}`}>
                Password
              </span>
              <input
                type="password"
                required
                minLength={customerMode === 'signup' && !isAdmin ? 6 : 1}
                autoComplete={customerMode === 'signup' && !isAdmin ? 'new-password' : 'current-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className={`w-full h-11 rounded-xl px-3.5 text-sm border focus:outline-none focus:ring-2 transition-all ${
                  isAdmin
                    ? 'bg-slate-950 border-slate-700 text-white placeholder:text-slate-500 focus:border-[#FC8019] focus:ring-orange-500/20'
                    : 'bg-[#F5F6F8] border-slate-200 text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-[#FC8019] focus:ring-orange-100'
                }`}
              />
            </label>

            {/* Extra Safety Profile Fields on Customer Signup */}
            {!isAdmin && customerMode === 'signup' && (
              <div className="space-y-3 pt-1">
                <div className="grid grid-cols-2 gap-3">
                  <label className="block space-y-1">
                    <span className="text-xs font-bold text-slate-700">City</span>
                    <select
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      className="w-full h-10 rounded-xl border border-slate-200 bg-[#F5F6F8] px-3 text-xs font-semibold text-slate-900 focus:bg-white focus:border-[#FC8019] focus:outline-none"
                    >
                      {CITIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="block space-y-1">
                    <span className="text-xs font-bold text-slate-700">Budget (₹)</span>
                    <input
                      type="number"
                      min={100}
                      max={50000}
                      step={50}
                      value={budget}
                      onChange={(e) => setBudget(e.target.value)}
                      className="w-full h-10 rounded-xl border border-slate-200 bg-[#F5F6F8] px-3 text-xs font-semibold text-slate-900 focus:bg-white focus:border-[#FC8019] focus:outline-none"
                    />
                  </label>
                </div>

                <div className="space-y-1">
                  <span className="text-xs font-bold text-slate-700">Diet Rule</span>
                  <div className="grid grid-cols-4 gap-1.5">
                    {DIETS.map((d) => (
                      <button
                        key={d.id}
                        type="button"
                        onClick={() => setDiet(d.id)}
                        className={`h-9 rounded-lg border text-[11px] font-bold transition-colors cursor-pointer ${
                          diet === d.id
                            ? 'bg-[#0F8A65] border-[#0F8A65] text-white'
                            : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        {d.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1">
                  <span className="text-xs font-bold text-slate-700">Allergens to Block</span>
                  <div className="flex flex-wrap gap-1.5">
                    {ALLERGENS.map((alg) => {
                      const active = allergens.includes(alg.id)
                      return (
                        <button
                          key={alg.id}
                          type="button"
                          onClick={() => toggleAllergen(alg.id)}
                          className={`px-2.5 py-1 rounded-full border text-[11px] font-semibold cursor-pointer ${
                            active
                              ? 'bg-red-50 border-[#E43B4F] text-[#B91C1C]'
                              : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                          }`}
                        >
                          {allergenLabel(alg.id)}
                        </button>
                      )
                    })}
                  </div>
                </div>

                <label className="block space-y-1">
                  <span className="text-xs font-bold text-slate-700">Delivery Address</span>
                  <input
                    type="text"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="Street, area, city"
                    className="w-full h-10 rounded-xl border border-slate-200 bg-[#F5F6F8] px-3 text-xs text-slate-900 focus:bg-white focus:border-[#FC8019] focus:outline-none"
                  />
                </label>
              </div>
            )}

            <button
              type="submit"
              disabled={busy}
              className={`w-full h-12 rounded-xl font-extrabold text-sm transition-all cursor-pointer disabled:opacity-60 shadow-sm ${
                isAdmin
                  ? 'bg-[#FC8019] text-white hover:bg-[#E56D0C]'
                  : 'bg-[#FC8019] text-white hover:bg-[#E56D0C] shadow-orange-200'
              }`}
            >
              {busy
                ? 'Please wait...'
                : isAdmin
                  ? 'Sign In to Admin Console'
                  : customerMode === 'signup'
                    ? 'Create Customer Account'
                    : 'Sign In as Customer'}
            </button>
          </form>

          {!isAdmin && (
            <>
              <div className="text-center text-xs text-slate-500">
                {customerMode === 'signup' ? (
                  <>
                    Already have an account?{' '}
                    <button
                      type="button"
                      onClick={() => {
                        setCustomerMode('login')
                        setError('')
                      }}
                      className="font-bold text-[#FC8019] hover:underline cursor-pointer"
                    >
                      Sign In
                    </button>
                  </>
                ) : (
                  <>
                    New to Twiggy Genie?{' '}
                    <button
                      type="button"
                      onClick={() => {
                        setCustomerMode('signup')
                        setError('')
                      }}
                      className="font-bold text-[#FC8019] hover:underline cursor-pointer"
                    >
                      Create Account
                    </button>
                  </>
                )}
              </div>

              <div className="relative">
                <div className="absolute inset-0 flex items-center">
                  <div className="w-full border-t border-slate-200" />
                </div>
                <div className="relative flex justify-center text-[10px] font-bold uppercase tracking-wider">
                  <span className="bg-white px-2.5 text-slate-400">or try instantly</span>
                </div>
              </div>

              <div className="space-y-2.5">
                <select
                  aria-label="Choose guest demo profile preset"
                  value={selectedPreset}
                  onChange={(e) => setSelectedPreset(e.target.value)}
                  className="w-full h-10 rounded-xl border border-slate-200 bg-[#F5F6F8] px-3 text-xs font-semibold text-slate-700 focus:bg-white focus:border-[#FC8019] focus:outline-none"
                >
                  {PROFILE_PRESETS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} — {p.city} ({p.diet})
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleGuestDemo}
                  className="w-full h-11 rounded-xl bg-emerald-50 text-[#0F8A65] border border-emerald-200 hover:bg-emerald-100 font-bold text-xs inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60"
                >
                  <Sparkles className="w-4 h-4" />
                  Try Guest Demo (No Signup)
                </button>
              </div>

              <div className="pt-2 border-t border-slate-100 space-y-2.5">
                <button
                  type="button"
                  onClick={() => setShowNeonAuth((v) => !v)}
                  className="w-full text-center text-[11px] font-bold text-slate-600 hover:text-[#0F8A65] cursor-pointer"
                >
                  {showNeonAuth ? 'Hide' : 'Or test'} Neon Managed Better Auth (Email Sign-Up)
                </button>
                {showNeonAuth && <NeonAuthPanel />}
              </div>
            </>
          )}

          {isAdmin && (
            <div className="rounded-xl bg-slate-950 border border-slate-800 p-3.5 text-[11px] text-slate-400 space-y-1">
              <p className="font-bold text-slate-200">Public admin signup is disabled</p>
              <p>
                Provision admins locally via:{' '}
                <code className="font-mono text-[#FC8019]">
                  uv run python -m scripts.create_admin --email ... --password ...
                </code>
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
