import { useState } from 'react'
import { Check, MapPin, ShieldCheck, UserCheck, X } from 'lucide-react'
import {
  ALLERGENS,
  CITIES,
  DIETS,
  PROFILE_PRESETS,
  allergenLabel,
  dietLabel,
  formatRupees,
} from '../constants'
import ModalShell from './ModalShell'

export default function ProfileModal({ open, profile, onClose, onSave }) {
  const [form, setForm] = useState(() => ({
    city: profile.city,
    diet: profile.diet,
    allergens: [...(profile.allergens || [])],
    budget: profile.budget,
    address: profile.address || `Central ${profile.city}`,
  }))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const applyPreset = (preset) => {
    setForm({
      city: preset.city,
      diet: preset.diet,
      allergens: [...preset.allergens],
      budget: preset.budget,
      address: preset.address,
    })
  }

  const toggleAllergen = (id) => {
    setForm((prev) => {
      const exists = prev.allergens.includes(id)
      return {
        ...prev,
        allergens: exists
          ? prev.allergens.filter((a) => a !== id)
          : [...prev.allergens, id],
      }
    })
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    const numericBudget = Number(form.budget)
    if (!numericBudget || numericBudget < 100) {
      setError('Budget must be at least ₹100.')
      return
    }
    setSaving(true)
    setError('')
    try {
      await onSave({
        city: form.city,
        diet: form.diet,
        allergens: form.allergens,
        budget: Math.round(numericBudget),
        address: form.address?.trim() || `Central ${form.city}`,
      })
      onClose()
    } catch (err) {
      setError(err.message || 'Could not switch profile.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      ariaLabelledBy="profile-modal-title"
      variant="modal-sm"
    >
      <div className="bg-white rounded-3xl overflow-hidden shadow-2xl border border-slate-200 flex flex-col max-h-[90dvh] animate-fade-up">
        <div className="px-5 sm:px-6 py-4 border-b border-slate-200/80 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-orange-50 text-[#FC8019] flex items-center justify-center">
              <UserCheck className="w-5 h-5" />
            </div>
            <div>
              <h1
                id="profile-modal-title"
                className="font-display font-extrabold text-lg text-slate-900"
              >
                Switch Safety Profile
              </h1>
              <p className="text-xs text-slate-500">
                Issues a fresh isolated Bearer token with DB-enforced guardrails
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
            aria-label="Close profile modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-5">
          {error && (
            <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-xs text-red-800">
              {error}
            </div>
          )}

          {/* Presets */}
          <div className="space-y-2.5">
            <p className="text-xs font-bold uppercase tracking-wider text-slate-400">
              Quick Demo Presets
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {PROFILE_PRESETS.map((preset) => {
                const selected =
                  form.city === preset.city &&
                  form.diet === preset.diet &&
                  Number(form.budget) === preset.budget &&
                  form.allergens.slice().sort().join(',') ===
                    preset.allergens.slice().sort().join(',')

                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => applyPreset(preset)}
                    className={`text-left rounded-2xl p-3.5 border transition-all cursor-pointer ${
                      selected
                        ? 'bg-orange-50/70 border-[#FC8019] ring-1 ring-[#FC8019]/30'
                        : 'bg-slate-50/70 border-slate-200 hover:border-slate-300 hover:bg-white'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-bold text-xs text-slate-900">{preset.name}</span>
                      {selected && (
                        <span className="w-4 h-4 rounded-full bg-[#FC8019] text-white flex items-center justify-center shrink-0">
                          <Check className="w-3 h-3 stroke-[3]" />
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-500 mt-1 flex items-center gap-1">
                      <MapPin className="w-3 h-3 text-[#FC8019]" />
                      {preset.city} • {dietLabel(preset.diet)} • {formatRupees(preset.budget)}
                    </p>
                    <p className="text-[10px] text-slate-500 mt-1">{preset.tagline}</p>
                  </button>
                )
              })}
            </div>
          </div>

          <hr className="border-slate-200/80" />

          {/* Custom Form */}
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="block space-y-1.5">
                <span className="text-xs font-bold text-slate-700">City</span>
                <select
                  value={form.city}
                  onChange={(e) => setForm((prev) => ({ ...prev, city: e.target.value }))}
                  className="w-full h-10 rounded-xl border border-slate-200 bg-[#F5F6F8] px-3 text-sm font-medium text-slate-900 focus:bg-white focus:border-[#FC8019] focus:outline-none"
                >
                  {CITIES.map((city) => (
                    <option key={city} value={city}>
                      {city}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-bold text-slate-700">Budget Target (₹)</span>
                <input
                  type="number"
                  min={100}
                  max={50000}
                  step={50}
                  value={form.budget}
                  onChange={(e) => setForm((prev) => ({ ...prev, budget: e.target.value }))}
                  className="w-full h-10 rounded-xl border border-slate-200 bg-[#F5F6F8] px-3 text-sm font-semibold text-slate-900 focus:bg-white focus:border-[#FC8019] focus:outline-none"
                />
              </label>
            </div>

            <div className="space-y-1.5">
              <span className="text-xs font-bold text-slate-700">Dietary Rule</span>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {DIETS.map((diet) => {
                  const active = form.diet === diet.id
                  return (
                    <button
                      key={diet.id}
                      type="button"
                      onClick={() => setForm((prev) => ({ ...prev, diet: diet.id }))}
                      className={`px-3 py-2.5 rounded-xl border text-center transition-all cursor-pointer ${
                        active
                          ? 'bg-[#0F8A65] border-[#0F8A65] text-white shadow-sm'
                          : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <div className="text-xs font-bold">{diet.label}</div>
                    </button>
                  )
                })}
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-700">Restricted Allergens</span>
                {form.allergens.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setForm((prev) => ({ ...prev, allergens: [] }))}
                    className="text-[11px] font-semibold text-[#FC8019] hover:underline cursor-pointer"
                  >
                    Clear all
                  </button>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                {ALLERGENS.map((alg) => {
                  const active = form.allergens.includes(alg.id)
                  return (
                    <button
                      key={alg.id}
                      type="button"
                      onClick={() => toggleAllergen(alg.id)}
                      className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-full border text-xs font-semibold transition-all cursor-pointer ${
                        active
                          ? 'bg-red-50 border-[#E43B4F] text-[#B91C1C]'
                          : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {active && <ShieldCheck className="w-3 h-3" />}
                      {allergenLabel(alg.id)}
                    </button>
                  )
                })}
              </div>
            </div>

            <label className="block space-y-1.5">
              <span className="text-xs font-bold text-slate-700">Saved Delivery Address</span>
              <input
                type="text"
                value={form.address}
                onChange={(e) => setForm((prev) => ({ ...prev, address: e.target.value }))}
                placeholder="e.g., Indiranagar 100ft Rd, Bengaluru"
                className="w-full h-10 rounded-xl border border-slate-200 bg-[#F5F6F8] px-3 text-sm text-slate-900 focus:bg-white focus:border-[#FC8019] focus:outline-none"
              />
            </label>
          </div>

          {/* Actions */}
          <div className="pt-2 flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="h-11 px-4 rounded-xl bg-slate-100 text-slate-700 text-sm font-semibold hover:bg-slate-200 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="h-11 px-5 rounded-xl bg-[#FC8019] text-white text-sm font-extrabold hover:bg-[#E56D0C] disabled:opacity-60 transition-colors cursor-pointer shadow-sm shadow-orange-200"
            >
              {saving ? 'Switching Profile...' : 'Apply Profile'}
            </button>
          </div>
        </form>
      </div>
    </ModalShell>
  )
}
