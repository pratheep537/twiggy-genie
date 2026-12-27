import {
  Clock,
  Flame,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Star,
  Store,
  UtensilsCrossed,
} from 'lucide-react'
import {
  CUISINE_CATEGORIES,
  QUICK_FILTER_CHIPS,
  allergenLabel,
  dietLabel,
  formatRupees,
  getIstMealWindow,
  getRestaurantImage,
  priceBandLabel,
} from '../constants'
import { DietaryMark } from './FoodBadges'

function RestaurantCardSkeleton() {
  return (
    <div className="bg-white rounded-2xl border border-slate-200/70 overflow-hidden">
      <div className="h-36 skeleton" />
      <div className="p-4 space-y-3">
        <div className="flex justify-between gap-2">
          <div className="h-5 w-2/3 rounded skeleton" />
          <div className="h-5 w-12 rounded skeleton" />
        </div>
        <div className="h-4 w-1/2 rounded skeleton" />
        <div className="pt-2 border-t border-slate-100 space-y-2">
          <div className="h-4 w-full rounded skeleton" />
          <div className="h-4 w-5/6 rounded skeleton" />
        </div>
      </div>
    </div>
  )
}

export default function RestaurantGrid({
  profile,
  health,
  restaurants,
  loading,
  error,
  searchQuery,
  filters,
  onToggleCuisine,
  onToggleQuickFilter,
  onClearFilters,
  onSelectRestaurant,
  onOpenGenie,
  onOpenProfile,
  onQuickSearch,
  onRetry,
}) {
  const mealWindow = getIstMealWindow()
  const hasAnyFilter = Boolean(
    searchQuery?.trim() ||
      filters.cuisine ||
      filters.max_price ||
      filters.min_rating ||
      filters.max_eta_minutes ||
      filters.min_spice_level
  )

  const isQuickChipActive = (chip) =>
    Object.entries(chip.patch).every(([k, v]) => filters[k] === v)

  return (
    <div className="space-y-6 sm:space-y-8">
      {/* Hero Banner */}
      <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#FC8019] via-[#FA6F0F] to-[#E8520D] text-white p-6 sm:p-8 shadow-lg shadow-orange-200/60">
        <div
          className="absolute -right-12 -top-12 w-56 h-56 rounded-full bg-white/10 blur-2xl pointer-events-none"
          aria-hidden="true"
        />
        <div
          className="absolute right-10 -bottom-16 w-48 h-48 rounded-full bg-amber-300/20 blur-2xl pointer-events-none"
          aria-hidden="true"
        />
        <div className="relative flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="max-w-xl space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/20 backdrop-blur text-xs font-semibold">
                <ShieldCheck className="w-3.5 h-3.5" />
                Deterministic Safety Guardrails
              </span>
              {health?.status === 'ok' && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-950/25 text-emerald-50 text-xs font-medium">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-300" />
                  {health.restaurants} restaurants • {health.dishes?.toLocaleString('en-IN')} dishes
                </span>
              )}
            </div>

            <h1 className="font-display text-2xl sm:text-4xl font-extrabold tracking-tight leading-tight">
              Crave freely in {profile.city}.<br className="hidden sm:block" /> We guard every bite.
            </h1>

            <p className="text-sm sm:text-[15px] text-orange-50/95 leading-relaxed">
              Every dish shown is automatically filtered for{' '}
              <strong className="font-bold text-white">{dietLabel(profile.diet)}</strong>
              {profile.allergens?.length > 0 ? (
                <>
                  {' '}
                  and dual-scanned to block{' '}
                  <strong className="font-bold text-white">
                    {profile.allergens.map(allergenLabel).join(', ')}
                  </strong>
                </>
              ) : (
                ' preferences'
              )}
              . Filter by price anytime or ask Genie in chat.
            </p>

            <div className="pt-1 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={onOpenGenie}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-white text-[#E56D0C] font-bold text-sm shadow-sm hover:bg-orange-50 active:scale-[0.99] transition-all cursor-pointer"
              >
                <Sparkles className="w-4 h-4" />
                Ask Twiggy Genie
              </button>
              <button
                type="button"
                onClick={onOpenProfile}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-white/15 hover:bg-white/25 border border-white/25 text-white font-semibold text-sm transition-colors cursor-pointer"
              >
                Switch Safety Profile
              </button>
            </div>
          </div>

          {/* Real Food Photo Cluster */}
          <div className="hidden md:grid grid-cols-2 gap-3 shrink-0 w-[236px]" aria-hidden="true">
            {[
              { img: '/images/cuisine-biryani.jpg', title: 'Biryani', sub: 'Verified safe' },
              { img: '/images/cuisine-south-indian.jpg', title: 'South Indian', sub: 'Fast ETA' },
              { img: '/images/cuisine-street-food.jpg', title: 'Street Food', sub: 'Under ₹300' },
              { img: '/images/cuisine-desserts.jpg', title: 'Desserts', sub: 'Fresh daily' },
            ].map((card) => (
              <div
                key={card.title}
                className="relative rounded-2xl overflow-hidden border border-white/30 shadow-md h-24"
              >
                <img
                  src={card.img}
                  alt=""
                  className="w-full h-full object-cover"
                  decoding="async"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-slate-950/75 via-slate-950/15 to-transparent p-2 flex flex-col justify-end">
                  <div className="text-[11px] font-bold leading-tight text-white">{card.title}</div>
                  <div className="text-[9px] text-orange-100">{card.sub}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Cuisine Visual Category Rail */}
      <section aria-labelledby="categories-heading" className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 id="categories-heading" className="font-display text-lg sm:text-xl font-extrabold text-slate-900">
            What&apos;s on your mind?
          </h2>
          {filters.cuisine && (
            <button
              type="button"
              onClick={() => onToggleCuisine(filters.cuisine)}
              className="text-xs font-semibold text-[#FC8019] hover:text-[#E56D0C] cursor-pointer"
            >
              Show all cuisines
            </button>
          )}
        </div>
        <div className="flex gap-3 sm:gap-4 overflow-x-auto no-scrollbar pb-1 -mx-1 px-1">
          {CUISINE_CATEGORIES.map((cat) => {
            const active = filters.cuisine === cat.name
            return (
              <button
                key={cat.name}
                type="button"
                onClick={() => onToggleCuisine(cat.name)}
                className={`group flex flex-col items-center gap-2 shrink-0 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FC8019] rounded-2xl p-1`}
              >
                <div
                  className={`relative w-[76px] h-[76px] sm:w-[86px] sm:h-[86px] rounded-2xl overflow-hidden bg-gradient-to-br ${cat.gradient} border-2 transition-colors duration-150 ${
                    active
                      ? 'border-[#FC8019] shadow-sm shadow-orange-200'
                      : 'border-white shadow-xs group-hover:border-orange-200'
                  }`}
                >
                  <img
                    src={cat.image}
                    alt={cat.label}
                    className="w-full h-full object-cover"
                    decoding="async"
                  />
                </div>
                <span
                  className={`text-xs font-semibold whitespace-nowrap ${
                    active ? 'text-[#FC8019] font-bold' : 'text-slate-700'
                  }`}
                >
                  {cat.label}
                </span>
              </button>
            )
          })}
        </div>
      </section>

      {/* Quick Filter Chips */}
      <section className="space-y-4">
        {/* IST Time-of-Day Smart Suggestions */}
        <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-orange-50/70 border border-orange-200/70 px-3.5 py-2.5 text-xs">
          <span className="font-bold text-slate-800">
            {mealWindow.emoji} {mealWindow.label} in {profile.city} · Quick picks:
          </span>
          {mealWindow.picks.map((pick) => (
            <button
              key={pick}
              type="button"
              onClick={() => onQuickSearch?.(pick)}
              className="px-2.5 py-1 rounded-full bg-white border border-orange-200 text-[#C2410C] font-semibold hover:bg-orange-100 transition-colors cursor-pointer"
            >
              {pick}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {QUICK_FILTER_CHIPS.map((chip) => {
              const active = isQuickChipActive(chip)
              return (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => onToggleQuickFilter(chip)}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs sm:text-[13px] font-semibold border transition-all cursor-pointer ${
                    active
                      ? 'bg-[#FC8019] border-[#FC8019] text-white shadow-sm shadow-orange-200'
                      : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  {chip.id === 'spicy' && <Flame className="w-3.5 h-3.5" />}
                  {chip.id === 'topRated' && <Star className="w-3.5 h-3.5" />}
                  {chip.id === 'fast' && <Clock className="w-3.5 h-3.5" />}
                  {chip.label}
                </button>
              )
            })}
            {hasAnyFilter && (
              <button
                type="button"
                onClick={onClearFilters}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-full text-xs sm:text-[13px] font-semibold text-[#E43B4F] bg-red-50 border border-red-200/80 hover:bg-red-100 transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Clear filters
              </button>
            )}
          </div>

          {!loading && !error && (
            <div className="text-xs font-medium text-slate-500">
              Showing <strong className="text-slate-900">{restaurants.length}</strong> safe{' '}
              {restaurants.length === 1 ? 'restaurant' : 'restaurants'} in {profile.city}
            </div>
          )}
        </div>

        {/* Error State */}
        {error && (
          <div className="rounded-2xl bg-red-50 border border-red-200 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h3 className="font-bold text-red-900 text-sm">Could not load restaurants</h3>
              <p className="text-xs text-red-700 mt-0.5">{error}</p>
            </div>
            <button
              type="button"
              onClick={onRetry}
              className="shrink-0 px-4 py-2 rounded-xl bg-red-600 text-white text-xs font-bold hover:bg-red-700 cursor-pointer"
            >
              Retry
            </button>
          </div>
        )}

        {/* Loading Skeleton Grid */}
        {loading && (
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-5">
            {Array.from({ length: 6 }).map((_, idx) => (
              <RestaurantCardSkeleton key={idx} />
            ))}
          </div>
        )}

        {/* Empty State */}
        {!loading && !error && restaurants.length === 0 && (
          <div className="rounded-3xl bg-white border border-slate-200/80 p-10 text-center space-y-3">
            <div className="w-14 h-14 mx-auto rounded-2xl bg-orange-50 text-[#FC8019] flex items-center justify-center">
              <UtensilsCrossed className="w-7 h-7" />
            </div>
            <h3 className="font-display text-lg font-extrabold text-slate-900">
              No safe matching restaurants found
            </h3>
            <p className="text-sm text-slate-500 max-w-md mx-auto">
              Your active safety filters ({dietLabel(profile.diet)}
              {profile.allergens?.length ? `, no ${profile.allergens.map(allergenLabel).join(', ')}` : ''})
              filtered out conflicting options. Try clearing filters or ask Genie for alternatives.
            </p>
            <div className="pt-2 flex flex-wrap justify-center gap-2.5">
              {hasAnyFilter && (
                <button
                  type="button"
                  onClick={onClearFilters}
                  className="px-4 py-2 rounded-xl bg-slate-100 text-slate-800 text-sm font-semibold hover:bg-slate-200 cursor-pointer"
                >
                  Clear filters
                </button>
              )}
              <button
                type="button"
                onClick={onOpenGenie}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#FC8019] text-white text-sm font-bold hover:bg-[#E56D0C] cursor-pointer"
              >
                <Sparkles className="w-4 h-4" />
                Ask Genie for alternatives
              </button>
            </div>
          </div>
        )}

        {/* Restaurant Cards Grid */}
        {!loading && !error && restaurants.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-5">
            {restaurants.map((rest, idx) => {
              const photo = getRestaurantImage(rest)
              const topDishes = (rest.matching_dishes || []).slice(0, 3)

              return (
                <button
                  key={rest.restaurant_id}
                  type="button"
                  onClick={() => onSelectRestaurant(rest)}
                  className="group text-left bg-white rounded-2xl border border-slate-200/80 overflow-hidden shadow-[0_1px_3px_rgba(15,23,42,0.04)] hover:shadow-[0_6px_18px_rgba(15,23,42,0.08)] hover:border-orange-200 transition-shadow duration-150 flex flex-col cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FC8019]"
                >
                  {/* Real Restaurant Food Photo Header */}
                  <div className="relative h-40 bg-slate-100 p-3.5 flex flex-col justify-between overflow-hidden">
                    <img
                      src={photo}
                      alt={`${rest.name} — ${rest.cuisine}`}
                      className="absolute inset-0 w-full h-full object-cover"
                      loading={idx < 6 ? 'eager' : 'lazy'}
                      decoding="async"
                    />
                    <div
                      className="absolute inset-0 bg-gradient-to-t from-slate-950/70 via-slate-950/10 to-slate-950/35 pointer-events-none"
                      aria-hidden="true"
                    />

                    <div className="flex items-center justify-between gap-2 relative z-10">
                      <span
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold shadow-xs ${
                          rest.is_open
                            ? 'bg-white/95 text-[#0F8A65]'
                            : 'bg-slate-900/85 text-white'
                        }`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            rest.is_open ? 'bg-[#0F8A65]' : 'bg-red-400'
                          }`}
                        />
                        {rest.is_open ? 'Open now' : 'Closed'}
                      </span>

                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white/95 text-slate-800 text-[11px] font-bold shadow-xs">
                        <Clock className="w-3 h-3 text-[#FC8019]" />
                        {rest.min_eta_minutes} mins
                      </span>
                    </div>

                    <div className="flex items-end justify-between relative z-10">
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-900/75 backdrop-blur text-white text-[11px] font-semibold">
                        <Store className="w-3 h-3" />
                        {rest.cuisine}
                      </span>
                      <span className="text-[11px] font-bold text-slate-800 bg-white/95 px-2 py-0.5 rounded-md shadow-xs">
                        {priceBandLabel(rest.price_band)}
                      </span>
                    </div>
                  </div>

                  {/* Body */}
                  <div className="p-4 flex-1 flex flex-col gap-3">
                    <div className="space-y-1">
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="font-display font-extrabold text-[17px] text-slate-900 group-hover:text-[#FC8019] transition-colors leading-snug line-clamp-1">
                          {rest.name}
                        </h3>
                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-[#0F8A65] text-white text-xs font-bold shrink-0">
                          <Star className="w-3 h-3 fill-current" />
                          {Number(rest.rating).toFixed(1)}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 flex items-center gap-1.5">
                        <span>{rest.city}</span>
                        <span className="text-slate-300">•</span>
                        <span>{rest.open_hours}</span>
                        <span className="text-slate-300">•</span>
                        <span>{rest.travel_minutes}m away</span>
                      </p>
                    </div>

                    {/* Top Safe Matching Dishes */}
                    {topDishes.length > 0 && (
                      <div className="pt-2.5 mt-auto border-t border-slate-100 space-y-1.5">
                        <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 flex items-center gap-1">
                          <ShieldCheck className="w-3 h-3" />
                          Top Safe Dishes
                        </div>
                        {topDishes.map((dish) => (
                          <div
                            key={dish.dish_id}
                            className="flex items-center justify-between gap-2 text-xs"
                          >
                            <div className="flex items-center gap-1.5 min-w-0">
                              <DietaryMark
                                vegType={dish.veg_type}
                                jainFriendly={dish.jain_friendly}
                                size="sm"
                              />
                              <span className="text-slate-700 font-medium truncate">
                                {dish.name}
                              </span>
                            </div>
                            <span className="font-semibold text-slate-900 shrink-0">
                              {formatRupees(dish.price_rupees)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </button>
              )
            })}
          </div>
        )}
      </section>
    </div>
  )
}
