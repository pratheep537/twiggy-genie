import { useEffect, useState } from 'react'
import { AlertCircle, CheckCircle2, LogOut, ShieldCheck } from 'lucide-react'
import { authClient, isNeonAuthConfigured } from '../lib/neonAuth'

export default function NeonAuthPanel() {
  const [mode, setMode] = useState('signup') // signup | signin
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [currentUser, setCurrentUser] = useState(null)
  const [checking, setChecking] = useState(isNeonAuthConfigured)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  useEffect(() => {
    if (!authClient) return undefined
    let active = true
    authClient
      .getSession()
      .then(({ data }) => {
        if (active && data?.user) {
          setCurrentUser(data.user)
        }
      })
      .catch(() => {
        // Signed out or unreachable
      })
      .finally(() => {
        if (active) setChecking(false)
      })
    return () => {
      active = false
    }
  }, [])

  if (!isNeonAuthConfigured) {
    return (
      <div className="rounded-2xl bg-amber-50 border border-amber-200 p-4 text-xs text-amber-900">
        Set <code className="font-mono font-bold">VITE_NEON_AUTH_URL</code> in{' '}
        <code className="font-mono">frontend/.env.local</code> to enable Neon Managed Better Auth.
      </div>
    )
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    setError('')
    setNotice('')
    setBusy(true)
    try {
      const result =
        mode === 'signup'
          ? await authClient.signUp.email({
              email: email.trim(),
              password,
              name: name.trim() || email.split('@')[0],
            })
          : await authClient.signIn.email({
              email: email.trim(),
              password,
            })

      if (result.error) {
        setError(result.error.message || 'Authentication failed.')
        return
      }

      // Read current user back via getSession() to confirm active session
      const sessionRes = await authClient.getSession()
      const user = sessionRes.data?.user || result.data?.user || null
      if (user) {
        setCurrentUser(user)
        setPassword('')
        setNotice(
          mode === 'signup'
            ? 'Account created and session verified via Neon Auth.'
            : 'Signed in and session verified via Neon Auth.'
        )
      } else {
        setNotice('Request succeeded. Check your email if verification is required.')
      }
    } catch (err) {
      setError(err?.message || 'Unexpected error calling Neon Auth.')
    } finally {
      setBusy(false)
    }
  }

  const handleSignOut = async () => {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await authClient.signOut()
      setCurrentUser(null)
      setNotice('Signed out from Neon Auth.')
    } catch (err) {
      setError(err?.message || 'Failed to sign out.')
    } finally {
      setBusy(false)
    }
  }

  if (checking) {
    return (
      <div className="rounded-2xl bg-slate-50 border border-slate-200 p-4 text-xs text-slate-500">
        Checking Neon Auth session...
      </div>
    )
  }

  if (currentUser) {
    return (
      <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-4 space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div className="space-y-1 min-w-0">
            <p className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0F8A65]">
              <ShieldCheck className="w-4 h-4" />
              Neon Auth Session Active
            </p>
            <p className="text-sm font-extrabold text-slate-900 truncate">
              {currentUser.name || currentUser.email}
            </p>
            <p className="text-xs text-slate-600 truncate">{currentUser.email}</p>
            <p className="text-[10px] font-mono text-slate-500 truncate">
              id: {currentUser.id}
            </p>
          </div>
          <button
            type="button"
            onClick={handleSignOut}
            disabled={busy}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-emerald-200 text-[#0F8A65] hover:bg-emerald-100 text-[11px] font-bold shrink-0 cursor-pointer disabled:opacity-50"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
        {notice && (
          <p className="text-[11px] font-medium text-emerald-800 flex items-center gap-1">
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            {notice}
          </p>
        )}
      </div>
    )
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-3">
      <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-100 border border-slate-200/80">
        <button
          type="button"
          onClick={() => {
            setMode('signup')
            setError('')
            setNotice('')
          }}
          className={`flex-1 h-8 rounded-lg text-[11px] font-bold cursor-pointer transition-colors ${
            mode === 'signup' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500'
          }`}
        >
          Email Sign Up
        </button>
        <button
          type="button"
          onClick={() => {
            setMode('signin')
            setError('')
            setNotice('')
          }}
          className={`flex-1 h-8 rounded-lg text-[11px] font-bold cursor-pointer transition-colors ${
            mode === 'signin' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500'
          }`}
        >
          Email Sign In
        </button>
      </div>

      {error && (
        <div className="rounded-xl bg-red-50 border border-red-200 p-2.5 text-xs text-red-800 flex items-start gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {notice && (
        <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-2.5 text-xs text-emerald-800 flex items-start gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{notice}</span>
        </div>
      )}

      {mode === 'signup' && (
        <label className="block space-y-1">
          <span className="text-xs font-bold text-slate-700">Name</span>
          <input
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Aarav Sharma"
            className="w-full h-10 rounded-xl border border-slate-200 bg-[#F5F6F8] px-3 text-sm text-slate-900 focus:bg-white focus:border-[#0F8A65] focus:outline-none"
          />
        </label>
      )}

      <label className="block space-y-1">
        <span className="text-xs font-bold text-slate-700">Email</span>
        <input
          type="email"
          required
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="you@example.com"
          className="w-full h-10 rounded-xl border border-slate-200 bg-[#F5F6F8] px-3 text-sm text-slate-900 focus:bg-white focus:border-[#0F8A65] focus:outline-none"
        />
      </label>

      <label className="block space-y-1">
        <span className="text-xs font-bold text-slate-700">Password</span>
        <input
          type="password"
          required
          minLength={8}
          autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="Min 8 characters"
          className="w-full h-10 rounded-xl border border-slate-200 bg-[#F5F6F8] px-3 text-sm text-slate-900 focus:bg-white focus:border-[#0F8A65] focus:outline-none"
        />
      </label>

      <button
        type="submit"
        disabled={busy}
        className="w-full h-11 rounded-xl bg-[#0F8A65] text-white font-extrabold text-xs hover:bg-[#0c7253] transition-colors cursor-pointer disabled:opacity-60"
      >
        {busy
          ? 'Please wait...'
          : mode === 'signup'
            ? 'Sign Up with Neon Auth'
            : 'Sign In with Neon Auth'}
      </button>
    </form>
  )
}
