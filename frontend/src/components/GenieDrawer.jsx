import { useEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  History,
  Loader2,
  RotateCcw,
  Send,
  ShieldCheck,
  ShoppingBag,
  Square,
  Wrench,
  X,
  XCircle,
} from 'lucide-react'
import { getUsualOrder, streamGenieChat } from '../api/client'
import {
  GENIE_DEMO_CHIPS,
  allergenLabel,
  dietLabel,
  formatRupees,
  formatWarningText,
} from '../constants'
import InlineOrderCard from './InlineOrderCard'
import SafetyCertificate from './SafetyCertificate'
import TwiggyLogo from './TwiggyLogo'

function renderInlineMarkdown(text) {
  const parts = String(text).split(/(\*\*[^*]+\*\*|`[^`]+`)/g)
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return (
        <strong key={idx} className="font-bold text-slate-900">
          {part.slice(2, -2)}
        </strong>
      )
    }
    if (part.startsWith('`') && part.endsWith('`')) {
      return (
        <code
          key={idx}
          className="px-1 py-0.5 rounded bg-slate-200/70 text-slate-800 text-[11px] font-mono"
        >
          {part.slice(1, -1)}
        </code>
      )
    }
    return part
  })
}

function RichMessageText({ text }) {
  const lines = String(text || '').split('\n')
  return (
    <div className="space-y-1.5 text-[13px] leading-relaxed text-slate-800 break-words">
      {lines.map((line, idx) => {
        const trimmed = line.trim()
        if (!trimmed) return <div key={idx} className="h-1" />
        if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
          return (
            <div key={idx} className="flex items-start gap-2 pl-1">
              <span className="w-1.5 h-1.5 rounded-full bg-[#FC8019] shrink-0 mt-1.5" />
              <span>{renderInlineMarkdown(trimmed.slice(2))}</span>
            </div>
          )
        }
        return <p key={idx}>{renderInlineMarkdown(line)}</p>
      })}
    </div>
  )
}

function ToolCallPill({ tool }) {
  const [expanded, setExpanded] = useState(false)
  const isRunning = tool.status === 'running'
  const isOk = tool.status === 'ok'
  const isError = tool.status === 'error'

  const pillClasses = isRunning
    ? 'bg-orange-50 border-orange-200 text-[#B45309]'
    : isOk
      ? 'bg-emerald-50 border-emerald-200 text-[#0F8A65]'
      : 'bg-red-50 border-red-200 text-[#B91C1C]'

  const errorText = tool.error ? formatWarningText(tool.error) : null

  return (
    <div className="max-w-full">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        title={errorText || JSON.stringify(tool.arguments || {})}
        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11px] font-semibold transition-all cursor-pointer max-w-full ${pillClasses}`}
      >
        {isRunning && <Loader2 className="w-3 h-3 animate-spin shrink-0" />}
        {isOk && <CheckCircle2 className="w-3 h-3 shrink-0" />}
        {isError && <XCircle className="w-3 h-3 shrink-0" />}
        <Wrench className="w-2.5 h-2.5 opacity-60 shrink-0" />
        <span className="font-mono truncate">{tool.name}</span>
        {isOk && <span className="font-bold">✓</span>}
        {isError && <span className="font-bold">✕</span>}
      </button>

      {expanded && (
        <div className="mt-1.5 rounded-xl bg-slate-900 text-slate-100 p-2.5 text-[10px] font-mono overflow-x-auto space-y-1.5">
          <div>
            <span className="text-slate-400">args: </span>
            {JSON.stringify(tool.arguments || {})}
          </div>
          {errorText && (
            <div className="text-red-300">
              <span className="text-red-400">blocked/error: </span>
              {errorText}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

export default function GenieDrawer({
  open,
  profile,
  sessionId,
  messages,
  setMessages,
  setSessionId,
  onClose,
  onResetChat,
  onCartSync,
  onPreviewSync,
  onOrderPlaced,
  onOpenCart,
  onOpenOrder,
}) {
  const [input, setInput] = useState('')
  const [streaming, setStreaming] = useState(false)
  const [usual, setUsual] = useState(null)
  const abortRef = useRef(null)
  const scrollEndRef = useRef(null)

  const refreshUsual = () => {
    getUsualOrder()
      .then((data) => {
        if (data?.has_usual) setUsual(data)
        else setUsual(null)
      })
      .catch(() => null)
  }

  useEffect(() => {
    if (open) {
      scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' })
    }
  }, [messages, open])

  useEffect(() => {
    if (!open) return undefined
    let active = true
    getUsualOrder()
      .then((data) => {
        if (!active) return
        setUsual(data?.has_usual ? data : null)
      })
      .catch(() => null)
    return () => {
      active = false
    }
  }, [open])

  useEffect(() => {
    return () => {
      abortRef.current?.abort()
    }
  }, [])

  if (!open) return null

  const lastAssistantWithPreview = [...messages]
    .reverse()
    .find((m) => m.role === 'assistant' && m.preview && !m.order)
  const hasPendingPreview = Boolean(lastAssistantWithPreview)

  const sendMessage = async (rawText) => {
    const text = String(rawText ?? input).trim()
    if (!text || streaming) return
    setInput('')

    const userMsgId = `u-${Date.now()}`
    const assistantMsgId = `a-${Date.now() + 1}`

    setMessages((prev) => [
      ...prev,
      { id: userMsgId, role: 'user', text },
      {
        id: assistantMsgId,
        role: 'assistant',
        text: '',
        tools: [],
        streaming: true,
        preview: null,
        order: null,
        error: null,
      },
    ])

    setStreaming(true)
    const controller = new AbortController()
    abortRef.current = controller

    try {
      await streamGenieChat({
        message: text,
        sessionId,
        signal: controller.signal,
        onEvent: (eventName, data) => {
          if (eventName === 'tool_call') {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId
                  ? {
                      ...m,
                      tools: [
                        ...(m.tools || []),
                        {
                          name: data.name,
                          arguments: data.arguments || {},
                          status: 'running',
                          error: null,
                        },
                      ],
                    }
                  : m
              )
            )
          } else if (eventName === 'tool_result') {
            setMessages((prev) =>
              prev.map((m) => {
                if (m.id !== assistantMsgId) return m
                const nextTools = [...(m.tools || [])]
                const idx = nextTools.findIndex(
                  (t) => t.name === data.name && t.status === 'running'
                )
                const patch = {
                  name: data.name,
                  status: data.ok ? 'ok' : 'error',
                  error: data.error || null,
                }
                if (idx >= 0) {
                  nextTools[idx] = { ...nextTools[idx], ...patch }
                } else {
                  nextTools.push({ arguments: {}, ...patch })
                }
                return { ...m, tools: nextTools }
              })
            )
          } else if (eventName === 'token') {
            const chunk = data.text || ''
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId
                  ? { ...m, text: `${m.text || ''}${chunk}` }
                  : m
              )
            )
          } else if (eventName === 'done') {
            if (data.session_id) setSessionId(data.session_id)
            if (data.cart) onCartSync?.(data.cart)
            if (data.preview) onPreviewSync?.(data.preview)
            if (data.order) {
              onOrderPlaced?.(data.order)
              refreshUsual()
            }

            setMessages((prev) =>
              prev.map((m) => {
                if (m.id !== assistantMsgId) return m
                const finalTools = Array.isArray(data.tool_calls) && data.tool_calls.length > 0
                  ? data.tool_calls.map((tc) => ({
                      name: tc.name,
                      arguments: tc.arguments || {},
                      status: tc.ok ? 'ok' : 'error',
                      error: tc.error || null,
                    }))
                  : m.tools
                return {
                  ...m,
                  text: data.reply || m.text,
                  tools: finalTools,
                  preview: data.preview || null,
                  order: data.order || null,
                  streaming: false,
                }
              })
            )
          } else if (eventName === 'error') {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId
                  ? {
                      ...m,
                      error: data.detail || 'Genie encountered an error.',
                      streaming: false,
                    }
                  : m
              )
            )
          }
        },
      })
    } catch (err) {
      if (err.name !== 'AbortError') {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantMsgId
              ? {
                  ...m,
                  error: err.message || 'Streaming connection interrupted.',
                  streaming: false,
                }
              : m
          )
        )
      }
    } finally {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantMsgId && m.streaming ? { ...m, streaming: false } : m
        )
      )
      setStreaming(false)
      abortRef.current = null
    }
  }

  const handleStop = () => {
    abortRef.current?.abort()
    setStreaming(false)
  }

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      sendMessage()
    }
  }

  const chipToneClass = (tone) => {
    if (tone === 'amber') return 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100'
    if (tone === 'red') return 'bg-red-50 text-[#B91C1C] border-red-200 hover:bg-red-100'
    if (tone === 'purple') return 'bg-violet-50 text-violet-800 border-violet-200 hover:bg-violet-100'
    return 'bg-orange-50 text-[#C2410C] border-orange-200 hover:bg-orange-100'
  }

  return (
    <>
      {/* Mobile Backdrop */}
      <div
        className="fixed inset-0 z-40 bg-slate-900/40 backdrop-blur-[2px] lg:hidden"
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Split panel on desktop, full-height drawer on mobile */}
      <aside
        aria-label="Twiggy Genie AI Assistant"
        className="fixed inset-y-0 right-0 z-50 w-full sm:w-[420px] lg:sticky lg:top-[72px] lg:h-[calc(100dvh-72px)] lg:w-[390px] xl:w-[420px] lg:z-20 shrink-0 bg-white border-l border-slate-200/90 shadow-2xl lg:shadow-none flex flex-col animate-slide-in-right"
      >
        {/* Header */}
        <div className="px-4 py-3.5 border-b border-slate-200/80 bg-gradient-to-r from-[#FFF8F2] to-white flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <TwiggyLogo className="w-9 h-9" />
            <div className="min-w-0">
              <h2 className="font-display font-extrabold text-[15px] text-slate-900 leading-tight">
                Twiggy Genie
              </h2>
              <p className="text-[11px] font-medium text-slate-500 flex items-center gap-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-[#0F8A65]" />
                Live SSE • MCP Guardrails
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={onResetChat}
              disabled={streaming}
              className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800 disabled:opacity-40 cursor-pointer"
              title="New conversation"
              aria-label="New conversation"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800 cursor-pointer"
              title="Close Genie"
              aria-label="Close Genie"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Active Guardrails Strip */}
        <div className="px-4 py-2 bg-emerald-50/70 border-b border-emerald-100 text-[11px] text-emerald-900 flex items-center gap-1.5 shrink-0">
          <ShieldCheck className="w-3.5 h-3.5 text-[#0F8A65] shrink-0" />
          <span className="truncate">
            <strong>{profile.city}</strong> • {dietLabel(profile.diet)}
            {profile.allergens?.length
              ? ` • No ${profile.allergens.map(allergenLabel).join(', ')}`
              : ''}
          </span>
        </div>

        {/* G2 Preference Memory Pill */}
        {usual?.has_usual && (
          <div className="px-3 py-2 bg-orange-50/70 border-b border-orange-100 shrink-0">
            <button
              type="button"
              disabled={streaming}
              onClick={() => sendMessage(`Order my usual from ${usual.restaurant_name}`)}
              className="w-full inline-flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-white border border-orange-200 hover:bg-orange-50 text-[11px] font-bold text-[#C2410C] transition-colors cursor-pointer disabled:opacity-50"
            >
              <span className="inline-flex items-center gap-1.5 truncate">
                <History className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">
                  Order your usual from {usual.restaurant_name}?
                </span>
              </span>
              <span className="text-[10px] font-mono text-orange-600 shrink-0">
                {usual.order_count}×
              </span>
            </button>
          </div>
        )}

        {/* Messages Feed */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4 bg-[#F8F9FB]">
          {messages.length === 0 && (
            <div className="space-y-4 py-2">
              <div className="rounded-2xl bg-white border border-slate-200/80 p-4 shadow-xs space-y-2">
                <p className="font-display font-bold text-sm text-slate-900">
                  Hi! I&apos;m Genie ✨
                </p>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Tell me what you&apos;re craving. I run real MCP tools behind deterministic
                  diet, allergen, high-value, and prompt-injection guardrails — and stream every
                  step live.
                </p>
              </div>

              <div className="space-y-2">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400 px-1">
                  Try a live demo prompt
                </p>
                <div className="flex flex-col gap-2">
                  {GENIE_DEMO_CHIPS.map((chip) => (
                    <button
                      key={chip.label}
                      type="button"
                      onClick={() => sendMessage(chip.prompt)}
                      className={`text-left px-3 py-2.5 rounded-xl border text-xs font-semibold transition-all cursor-pointer ${chipToneClass(
                        chip.tone
                      )}`}
                    >
                      {chip.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {messages.map((msg) => {
            if (msg.role === 'user') {
              return (
                <div key={msg.id} className="flex justify-end animate-fade-up">
                  <div className="max-w-[85%] rounded-2xl rounded-br-md bg-[#FC8019] text-white px-3.5 py-2.5 text-[13px] leading-relaxed shadow-sm">
                    {msg.text}
                  </div>
                </div>
              )
            }

            return (
              <div key={msg.id} className="flex flex-col items-start gap-2 animate-fade-up">
                {/* Tool Call Pills */}
                {msg.tools && msg.tools.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 w-full">
                    {msg.tools.map((tool, i) => (
                      <ToolCallPill key={`${tool.name}-${i}`} tool={tool} />
                    ))}
                  </div>
                )}

                {/* Assistant Bubble */}
                <div className="max-w-[95%] w-full rounded-2xl rounded-bl-md bg-white border border-slate-200/80 px-3.5 py-3 shadow-xs space-y-2.5">
                  {msg.error ? (
                    <div className="flex items-start gap-2 text-xs text-red-700 bg-red-50 border border-red-200 rounded-xl p-2.5">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{msg.error}</span>
                    </div>
                  ) : msg.text ? (
                    <div>
                      <RichMessageText text={msg.text} />
                      {msg.streaming && <span className="streaming-cursor" />}
                    </div>
                  ) : msg.streaming ? (
                    <div className="inline-flex items-center gap-2 text-xs font-medium text-slate-500">
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[#FC8019]" />
                      {msg.tools?.some((t) => t.status === 'running')
                        ? 'Running guarded MCP tool...'
                        : 'Thinking safely...'}
                    </div>
                  ) : null}

                  {/* Preview Card Shortcut */}
                  {msg.preview && (
                    <div className="rounded-xl bg-amber-50/70 border border-amber-200 p-3 space-y-2">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-bold text-amber-900">
                          Order Preview Ready
                        </span>
                        <span className="font-extrabold text-slate-900">
                          {formatRupees(msg.preview.total_rupees)}
                        </span>
                      </div>
                      <p className="text-[11px] text-amber-800">
                        {msg.preview.restaurant?.name} • ETA {msg.preview.eta_minutes}m
                        {msg.preview.requires_high_value_confirm && ' • >₹2,000 confirmation required'}
                      </p>
                      {msg.preview.safety_proof && (
                        <SafetyCertificate proof={msg.preview.safety_proof} compact />
                      )}
                      <button
                        type="button"
                        onClick={onOpenCart}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#FC8019] text-white text-[11px] font-bold hover:bg-[#E56D0C] cursor-pointer"
                      >
                        <ShoppingBag className="w-3.5 h-3.5" />
                        Review &amp; Confirm in Cart
                      </button>
                    </div>
                  )}

                  {/* G3 Live SSE Order Card Embedded Directly Inside Chat */}
                  {msg.order && (
                    <InlineOrderCard
                      initialOrder={msg.order}
                      onOpenFullTracker={(ord) => onOpenOrder?.(ord)}
                      onOrderUpdate={(updated) => {
                        setMessages((prev) =>
                          prev.map((m) =>
                            m.id === msg.id
                              ? {
                                  ...m,
                                  order: {
                                    ...m.order,
                                    ...updated,
                                    safety_proof: updated.safety_proof || m.order?.safety_proof,
                                  },
                                }
                              : m
                          )
                        )
                      }}
                    />
                  )}
                </div>
              </div>
            )
          })}

          <div ref={scrollEndRef} />
        </div>

        {/* Quick Chips Strip when conversation already started */}
        {messages.length > 0 && (
          <div className="px-3 pt-2 pb-1 bg-white border-t border-slate-100 flex gap-1.5 overflow-x-auto no-scrollbar shrink-0">
            {hasPendingPreview && !streaming && (
              <button
                type="button"
                onClick={() => sendMessage('Yes, please confirm and place this order')}
                className="shrink-0 px-2.5 py-1 rounded-full bg-[#0F8A65] text-white text-[11px] font-bold hover:bg-[#0c7253] cursor-pointer"
              >
                ✓ Confirm Order
              </button>
            )}
            {GENIE_DEMO_CHIPS.map((chip) => (
              <button
                key={chip.label}
                type="button"
                disabled={streaming}
                onClick={() => sendMessage(chip.prompt)}
                className={`shrink-0 px-2.5 py-1 rounded-full border text-[11px] font-semibold disabled:opacity-50 cursor-pointer ${chipToneClass(
                  chip.tone
                )}`}
              >
                {chip.label}
              </button>
            ))}
          </div>
        )}

        {/* Composer */}
        <div className="p-3 bg-white border-t border-slate-100 shrink-0">
          <div className="flex items-end gap-2">
            <textarea
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Ask Genie for safe dishes, bulk orders..."
              disabled={streaming}
              className="flex-1 resize-none max-h-24 rounded-xl bg-[#F5F6F8] border border-slate-200 px-3 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-[#FC8019] focus:outline-none focus:ring-2 focus:ring-orange-100 disabled:opacity-60"
            />
            {streaming ? (
              <button
                type="button"
                onClick={handleStop}
                className="h-10 w-10 rounded-xl bg-slate-900 text-white flex items-center justify-center hover:bg-slate-800 shrink-0 cursor-pointer"
                title="Stop streaming"
                aria-label="Stop streaming"
              >
                <Square className="w-4 h-4 fill-current" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => sendMessage()}
                disabled={!input.trim()}
                className="h-10 w-10 rounded-xl bg-[#FC8019] text-white flex items-center justify-center hover:bg-[#E56D0C] disabled:opacity-40 disabled:cursor-not-allowed shrink-0 transition-colors cursor-pointer"
                title="Send message"
                aria-label="Send message"
              >
                <Send className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>
      </aside>
    </>
  )
}
