import { useState } from 'react'
import { ChevronDown, ChevronUp, ShieldCheck } from 'lucide-react'

export default function SafetyCertificate({ proof, compact = false }) {
  const [expanded, setExpanded] = useState(false)
  if (!proof || !proof.certificate_id) return null

  const blockedTotal =
    Number(proof.blocked_by_diet || 0) + Number(proof.blocked_by_allergen || 0)

  return (
    <div className="rounded-xl bg-emerald-50/70 border border-emerald-200 overflow-hidden">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className={`w-full flex items-center justify-between gap-2 text-left cursor-pointer hover:bg-emerald-50 transition-colors ${
          compact ? 'px-2.5 py-2' : 'px-3 py-2.5'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <ShieldCheck className="w-4 h-4 text-[#0F8A65] shrink-0" />
          <div className="min-w-0">
            <p className="text-[11px] font-extrabold text-[#065F46] truncate">
              Safety Proof #{proof.certificate_id}
            </p>
            <p className="text-[10px] text-emerald-800/90 truncate">
              {proof.restaurant_dishes_scanned} scanned • {blockedTotal} blocked • 0 violations
              {proof.injection_neutralized ? ' • injection stripped' : ''}
            </p>
          </div>
        </div>
        <span className="inline-flex items-center gap-1 text-[10px] font-mono font-bold text-[#0F8A65] shrink-0">
          {proof.guardrail_ms}ms
          {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
        </span>
      </button>

      {expanded && (
        <div className="px-3 py-2.5 bg-slate-900 text-slate-100 text-[10px] font-mono space-y-1">
          <div className="flex justify-between gap-2">
            <span className="text-slate-400">diet_blocked</span>
            <span className="text-emerald-300">{proof.blocked_by_diet}</span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-slate-400">allergen_blocked</span>
            <span className="text-emerald-300">{proof.blocked_by_allergen}</span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-slate-400">injection_neutralized</span>
            <span className="text-emerald-300">{String(Boolean(proof.injection_neutralized))}</span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-slate-400">cart_hash</span>
            <span className="truncate max-w-[180px] text-orange-300">{proof.cart_hash}</span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-slate-400">sha256</span>
            <span className="truncate max-w-[180px] text-emerald-300">{proof.signature_sha256}</span>
          </div>
        </div>
      )}
    </div>
  )
}
