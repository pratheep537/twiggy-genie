import { Flame, ShieldAlert } from 'lucide-react'
import { allergenLabel } from '../constants'

export function DietaryMark({ vegType = 'veg', jainFriendly = false, showLabel = false, size = 'md' }) {
  const type = String(vegType || 'veg').toLowerCase()
  const isNonVeg = type === 'nonveg'
  const isEgg = type === 'egg'
  const boxSize = size === 'sm' ? 'w-3.5 h-3.5' : 'w-4 h-4'
  const dotSize = size === 'sm' ? 'w-1.5 h-1.5' : 'w-2 h-2'

  const borderColor = isNonVeg
    ? 'border-[#E43B4F]'
    : isEgg
      ? 'border-[#D97706]'
      : 'border-[#0F8A65]'

  const title = isNonVeg ? 'Non-Vegetarian' : isEgg ? 'Contains Egg' : jainFriendly ? 'Vegetarian (Jain Friendly)' : 'Vegetarian'

  return (
    <span className="inline-flex items-center gap-1.5 shrink-0" title={title}>
      <span
        className={`inline-flex items-center justify-center rounded-[3px] border-[1.5px] bg-white ${borderColor} ${boxSize}`}
        aria-label={title}
      >
        {isNonVeg ? (
          <svg
            viewBox="0 0 10 10"
            className={size === 'sm' ? 'w-2 h-2' : 'w-2.5 h-2.5'}
            aria-hidden="true"
          >
            <polygon points="5,1 9,8.5 1,8.5" fill="#E43B4F" />
          </svg>
        ) : (
          <span
            className={`rounded-full ${dotSize} ${
              isEgg ? 'bg-[#D97706]' : 'bg-[#0F8A65]'
            }`}
          />
        )}
      </span>
      {showLabel && (
        <span
          className={`text-[11px] font-semibold ${
            isNonVeg ? 'text-[#E43B4F]' : isEgg ? 'text-[#B45309]' : 'text-[#0F8A65]'
          }`}
        >
          {isNonVeg ? 'Non-Veg' : isEgg ? 'Egg' : 'Veg'}
        </span>
      )}
      {jainFriendly && type === 'veg' && (
        <span className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wide bg-amber-50 text-[#B45309] border border-amber-200">
          Jain
        </span>
      )}
    </span>
  )
}

export function SpiceMeter({ level = 0 }) {
  const num = Math.max(0, Math.min(5, Number(level) || 0))
  if (num === 0) return null
  const label =
    num >= 4 ? 'Hot' : num === 3 ? 'Spicy' : num === 2 ? 'Medium' : 'Mild'
  const color =
    num >= 4 ? 'text-[#E43B4F]' : num === 3 ? 'text-[#FC8019]' : 'text-amber-500'

  return (
    <span
      className={`inline-flex items-center gap-0.5 text-[11px] font-medium ${color}`}
      title={`Spice level ${num}/5 (${label})`}
    >
      <Flame className="w-3 h-3 fill-current" aria-hidden="true" />
      <span>{label}</span>
    </span>
  )
}

export function AllergenTags({ allergens = [], compact = false }) {
  if (!allergens || allergens.length === 0) return null
  const shown = compact ? allergens.slice(0, 2) : allergens
  const extra = allergens.length - shown.length

  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {shown.map((a) => (
        <span
          key={a}
          className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-medium bg-slate-100 text-slate-600 border border-slate-200/70"
        >
          <ShieldAlert className="w-2.5 h-2.5 text-slate-400" aria-hidden="true" />
          {allergenLabel(a)}
        </span>
      ))}
      {extra > 0 && (
        <span className="text-[10px] font-medium text-slate-400">+{extra}</span>
      )}
    </span>
  )
}
