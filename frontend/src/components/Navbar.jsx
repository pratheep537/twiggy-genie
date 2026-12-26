import {
  ChevronDown,
  ClipboardList,
  LogOut,
  MapPin,
  Search,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  UserRound,
  X,
} from 'lucide-react'
import { allergenLabel, dietLabel, formatRupees } from '../constants'

export default function Navbar({
  profile,
  user,
  searchQuery,
  onSearchChange,
  cartItemCount,
  hasActiveOrder,
  genieOpen,
  onOpenProfile,
  onOpenCart,
  onOpenOrders,
  onToggleGenie,
  onResetHome,
  onLogout,
}) {
  const allergenSummary =
    profile.allergens && profile.allergens.length > 0
      ? `No ${profile.allergens.slice(0, 2).map(allergenLabel).join(', ')}${
          profile.allergens.length > 2 ? ` +${profile.allergens.length - 2}` : ''
        }`
      : 'No allergens'

  const dietDotColor =
    profile.diet === 'nonveg'
      ? 'bg-[#E43B4F]'
      : profile.diet === 'jain'
        ? 'bg-[#D97706]'
        : profile.diet === 'eggetarian'
          ? 'bg-amber-500'
          : 'bg-[#0F8A65]'

  return (
    <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200/80 shadow-[0_2px_12px_rgba(15,23,42,0.04)]">
      <div className="max-w-[1440px] mx-auto px-4 sm:px-6">
        <div className="h-16 sm:h-[72px] flex items-center justify-between gap-3">
          {/* Brand + Profile Pill */}
          <div className="flex items-center gap-2.5 sm:gap-4 min-w-0">
            <button
              type="button"
              onClick={onResetHome}
              className="flex items-center gap-2 shrink-0 group cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FC8019] rounded-xl"
              aria-label="Twiggy Genie Home"
            >
              <span className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-gradient-to-br from-[#FC8019] to-[#FF9B42] flex items-center justify-center shadow-sm shadow-orange-200 group-hover:scale-105 transition-transform">
                <svg
                  viewBox="0 0 24 24"
                  className="w-5 h-5 sm:w-6 sm:h-6 text-white"
                  fill="currentColor"
                  aria-hidden="true"
                >
                  <path d="M12 2.2c-4.3 0-7.8 3.3-7.8 7.5 0 4.5 5.2 9.6 7.1 11.4a1 1 0 0 0 1.4 0c1.9-1.8 7.1-6.9 7.1-11.4 0-4.2-3.5-7.5-7.8-7.5Zm0 10.6a3.1 3.1 0 1 1 0-6.2 3.1 3.1 0 0 1 0 6.2Z" />
                </svg>
              </span>
              <span className="flex flex-col leading-none text-left">
                <span className="font-display text-lg sm:text-[21px] font-extrabold tracking-tight text-slate-900">
                  twiggy
                </span>
                <span className="text-[9px] font-bold uppercase tracking-[0.18em] text-[#FC8019] -mt-0.5">
                  Genie AI
                </span>
              </span>
            </button>

            <div className="hidden sm:block h-7 w-px bg-slate-200 shrink-0" />

            {/* City + Safety Profile Switcher */}
            <button
              type="button"
              onClick={onOpenProfile}
              className="flex items-center gap-2 px-2.5 sm:px-3 py-1.5 rounded-xl hover:bg-slate-50 border border-transparent hover:border-slate-200 transition-colors min-w-0 cursor-pointer text-left"
              title="Switch city, diet, allergens, or budget"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1 text-sm font-bold text-slate-900">
                  <MapPin className="w-3.5 h-3.5 text-[#FC8019] shrink-0" />
                  <span className="truncate">{profile.city}</span>
                  <ChevronDown className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                </div>
                <div className="hidden md:flex items-center gap-1.5 text-[11px] font-medium text-slate-500 truncate max-w-[260px]">
                  <span className={`w-2 h-2 rounded-full shrink-0 ${dietDotColor}`} />
                  <span className="text-slate-700 font-semibold">{dietLabel(profile.diet)}</span>
                  <span className="text-slate-300">•</span>
                  <span className="truncate">{allergenSummary}</span>
                  <span className="text-slate-300">•</span>
                  <span className="text-slate-700">{formatRupees(profile.budget)}</span>
                </div>
              </div>
              <span className="hidden xl:inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-[#0F8A65] border border-emerald-200/80 shrink-0">
                <ShieldCheck className="w-3 h-3" />
                Safe
              </span>
            </button>
          </div>

          {/* Desktop Search Bar */}
          <div className="hidden lg:flex flex-1 max-w-md mx-2">
            <label className="relative w-full">
              <span className="sr-only">Search restaurants and dishes</span>
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder="Search biryani, dosa, paneer, restaurants..."
                className="w-full h-10 pl-10 pr-9 rounded-xl bg-[#F5F6F8] border border-slate-200/80 text-sm text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-[#FC8019] focus:outline-none focus:ring-2 focus:ring-orange-100 transition-all"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => onSearchChange('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-full text-slate-400 hover:text-slate-600 hover:bg-slate-200/60 cursor-pointer"
                  aria-label="Clear search"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </label>
          </div>

          {/* Right Actions */}
          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onOpenOrders}
              className="relative inline-flex items-center gap-1.5 h-9 sm:h-10 px-2.5 sm:px-3 rounded-xl text-sm font-semibold text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
              title="Orders & Live Tracker"
            >
              <ClipboardList className="w-4 h-4 sm:w-[18px] sm:h-[18px]" />
              <span className="hidden sm:inline">Orders</span>
              {hasActiveOrder && (
                <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-[#0F8A65] ring-2 ring-white animate-pulse" />
              )}
            </button>

            <button
              type="button"
              onClick={onOpenCart}
              className="relative inline-flex items-center gap-1.5 h-9 sm:h-10 px-2.5 sm:px-3.5 rounded-xl text-sm font-semibold text-slate-800 hover:bg-slate-100 transition-colors cursor-pointer"
              title="Open Cart"
            >
              <ShoppingBag className="w-4 h-4 sm:w-[18px] sm:h-[18px]" />
              <span className="hidden sm:inline">Cart</span>
              {cartItemCount > 0 && (
                <span className="inline-flex items-center justify-center min-w-5 h-5 px-1.5 rounded-full text-[11px] font-bold bg-[#0F8A65] text-white shadow-xs">
                  {cartItemCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={onToggleGenie}
              className={`inline-flex items-center gap-1.5 h-9 sm:h-10 px-3 sm:px-4 rounded-xl text-xs sm:text-sm font-bold transition-all cursor-pointer shadow-sm ${
                genieOpen
                  ? 'bg-slate-900 text-white hover:bg-slate-800'
                  : 'bg-[#FC8019] text-white hover:bg-[#E56D0C] shadow-orange-200'
              }`}
              aria-pressed={genieOpen}
            >
              <Sparkles className="w-4 h-4" />
              <span className="hidden xs:inline sm:inline">Ask Genie</span>
              <span className="hidden md:inline text-[11px] opacity-90">✨</span>
            </button>

            <button
              type="button"
              onClick={onLogout}
              className="inline-flex items-center gap-1.5 h-9 sm:h-10 px-2.5 sm:px-3 rounded-xl text-xs font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer"
              title={
                user?.email
                  ? `Sign out (${user.email})`
                  : 'Exit guest demo / Switch to login'
              }
              aria-label={user?.email ? `Sign out ${user.email}` : 'Sign in or switch account'}
            >
              {user?.email ? (
                <>
                  <LogOut className="w-4 h-4" />
                  <span className="hidden xl:inline max-w-[110px] truncate">{user.email}</span>
                </>
              ) : (
                <>
                  <UserRound className="w-4 h-4" />
                  <span className="hidden xl:inline">Sign In</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Mobile/Tablet Search + Compact Profile Strip */}
        <div className="lg:hidden pb-3 flex items-center gap-2">
          <label className="relative flex-1">
            <span className="sr-only">Search restaurants and dishes</span>
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Search dishes or restaurants..."
              className="w-full h-9 pl-9 pr-8 rounded-xl bg-[#F5F6F8] border border-slate-200/80 text-sm text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-[#FC8019] focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => onSearchChange('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600"
                aria-label="Clear search"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </label>
          <button
            type="button"
            onClick={onOpenProfile}
            className="md:hidden shrink-0 inline-flex items-center gap-1.5 h-9 px-2.5 rounded-xl bg-emerald-50 text-[#0F8A65] border border-emerald-200/80 text-[11px] font-bold"
          >
            <span className={`w-1.5 h-1.5 rounded-full ${dietDotColor}`} />
            {dietLabel(profile.diet)}
          </button>
        </div>
      </div>
    </header>
  )
}
