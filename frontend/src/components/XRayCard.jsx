import { Activity, ShieldCheck } from 'lucide-react'

export default function XRayCard({ telemetry }) {
  if (!telemetry || !Array.isArray(telemetry.spans) || telemetry.spans.length === 0) {
    return null
  }
  const maxMs = Math.max(
    1,
    Number(telemetry.total_ms || 0),
    ...telemetry.spans.map((s) => Number(s.ms || 0))
  )
  const safety = telemetry.safety_summary || {}
  const tokens =
    Number(telemetry.prompt_tokens || 0) + Number(telemetry.completion_tokens || 0)

  return (
    <div className="w-full rounded-xl bg-slate-900 text-slate-100 p-3 space-y-2 border border-slate-700/80">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[10px]">
        <span className="inline-flex items-center gap-1 font-extrabold uppercase tracking-wider text-orange-400">
          <Activity className="w-3 h-3" />
          AI X-Ray • {telemetry.total_ms}ms
        </span>
        <span className="font-mono text-slate-300">
          {telemetry.model_used} • {tokens.toLocaleString('en-IN')} tok • $
          {Number(telemetry.estimated_cost_usd || 0).toFixed(5)}
        </span>
      </div>

      <div className="space-y-1.5">
        {telemetry.spans.map((span, idx) => {
          const pct = Math.max(6, Math.min(100, Math.round((Number(span.ms || 0) / maxMs) * 100)))
          const isLlm = span.kind === 'llm'
          return (
            <div key={`${span.name}-${idx}`} className="space-y-0.5">
              <div className="flex items-center justify-between gap-2 text-[10px] font-mono">
                <span className="truncate text-slate-200">
                  <span className={isLlm ? 'text-amber-300' : span.ok ? 'text-emerald-300' : 'text-red-300'}>
                    {isLlm ? 'LLM' : 'MCP'}
                  </span>{' '}
                  {span.name}
                </span>
                <span className="text-slate-400 shrink-0">{span.ms}ms</span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
                <div
                  className={`h-full rounded-full ${
                    isLlm
                      ? 'bg-amber-400'
                      : span.ok
                        ? 'bg-emerald-400'
                        : 'bg-red-400'
                  }`}
                  style={{ width: `${pct}%` }}
                />
              </div>
            </div>
          )
        })}
      </div>

      <div className="pt-1.5 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-300">
        <span className="inline-flex items-center gap-1 text-emerald-400 font-bold">
          <ShieldCheck className="w-3 h-3" />
          0 violations
          {safety.blocked_by_diet != null && ` • ${safety.blocked_by_diet} diet`}
          {safety.blocked_by_allergen != null && ` • ${safety.blocked_by_allergen} allergen`}
          {safety.injection_neutralized ? ' • injection stripped' : ''}
        </span>
        {safety.cart_hash && (
          <span className="font-mono text-slate-400">
            hash:{String(safety.cart_hash).slice(0, 8)}
          </span>
        )}
      </div>
    </div>
  )
}
