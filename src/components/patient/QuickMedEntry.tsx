import { useState } from 'react'
import { addMedication } from '../../lib/api/medications'
import { transcribeAudio } from '../../lib/api/assistant'
import { useVoiceInput } from '../../lib/speech'
import { localIsoDate } from '../../lib/dailyVerse'
import { parseQuickMeds } from '../../lib/quickMeds'
import { toPersianDigits } from '../../lib/shamsi'
import type { Medication } from '../../types/domain'

interface Row {
  key: number
  include: boolean
  name: string
  dose: string
  route: string
  freq: string
  notes: string
}

let seq = 0

/**
 * «ثبت سریع داروها»: say or type several medications at once —
 * «Prednisolone 40 mg PO daily، Enalapril 2.5 mg PO BID» — check them in a
 * table, then save. Only what was said is filled in: no dose is suggested,
 * completed or corrected. Nothing is saved before the table is confirmed.
 */
export function QuickMedEntry({ patientId, knownNames, onSaved }: { patientId: string; knownNames: string[]; onSaved: (saved: Medication[]) => void }) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [rows, setRows] = useState<Row[]>([])
  const [saving, setSaving] = useState(false)
  const [note, setNote] = useState<string | null>(null)

  function analyse(t: string) {
    const parsed = parseQuickMeds(t)
    setRows(parsed.map((r) => ({ key: ++seq, include: true, ...r })))
    setNote(parsed.length ? null : 'دارویی شناخته نشد؛ مثلاً بگو «Prednisolone 40 mg PO daily».')
  }

  const voice = useVoiceInput(transcribeAudio, (spoken) => {
    const next = text.trim() ? `${text.trim()}، ${spoken}` : spoken
    setText(next)
    analyse(next)
  })

  function patch(key: number, p: Partial<Row>) {
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...p } : r)))
  }

  const ready = rows.filter((r) => r.include && r.name.trim())
  const missingName = rows.filter((r) => r.include && !r.name.trim()).length

  async function save() {
    if (!ready.length) return
    setSaving(true)
    setNote(null)
    const saved: Medication[] = []
    const savedKeys = new Set<number>()
    try {
      for (const r of ready) {
        saved.push(
          await addMedication({
            patientId,
            name: r.name.trim(),
            dose: r.dose.trim() || null,
            doseKg: null,
            route: r.route.trim() || null,
            freq: r.freq.trim() || null,
            start: localIsoDate(),
            stop: null,
            indication: null,
            renalAdj: null,
            notes: r.notes.trim() || null,
            active: true,
          }),
        )
        savedKeys.add(r.key)
      }
      onSaved(saved)
      setText('')
      setRows([])
      setNote(`${toPersianDigits(saved.length)} دارو ثبت شد ✓`)
    } catch (e) {
      if (saved.length) onSaved(saved)
      setNote(`${toPersianDigits(saved.length)} مورد ثبت شد؛ بقیه خطا داد: ${(e as Error).message}`)
      // keep only the rows that were not saved, so a retry can't duplicate
      setRows((rs) => rs.filter((r) => !savedKeys.has(r.key)))
    } finally {
      setSaving(false)
    }
  }

  if (!open)
    return (
      <button type="button" className="vl-open np-fa" onClick={() => setOpen(true)}>
        🎙️ ثبت سریع داروها
      </button>
    )

  const recording = voice.state === 'recording'
  return (
    <section className="vl np-fa" dir="rtl" aria-label="ثبت سریع داروها">
      <div className="vl-head">
        <b>🎙️ ثبت سریع داروها</b>
        <button type="button" className="vl-x" onClick={() => setOpen(false)} aria-label="بستن">
          ✕
        </button>
      </div>
      <p className="vl-hint">
        هر دارو را با دوز، راه مصرف و دفعات بگو یا بنویس. نام بیمار را نگو. فقط همان چیزی که گفته‌ای پر می‌شود؛ قبل از ثبت، همه را چک کن. مثلاً:
      </p>
      <p className="qm-example" dir="ltr">
        Prednisolone 40 mg PO daily, Enalapril 2.5 mg PO BID
      </p>
      {voice.supported && (
        <div className="vl-row">
          <button
            type="button"
            className={recording ? 'vl-mic live' : 'vl-mic'}
            onClick={() => (recording ? void voice.stop() : void voice.start())}
            disabled={voice.state === 'transcribing'}
            aria-pressed={recording}
          >
            {voice.state === 'transcribing' ? 'در حال تبدیل…' : recording ? `■ پایان (${toPersianDigits(voice.seconds)} ث)` : '● شروع ضبط'}
          </button>
        </div>
      )}
      {voice.error && <p className="vl-note err">{voice.errorDetail ?? 'ضبط یا تبدیل صدا ناموفق بود؛ دوباره امتحان کن یا تایپ کن.'}</p>}
      <textarea
        data-no-dictation
        className="vl-text"
        dir="auto"
        rows={3}
        value={text}
        placeholder="…یا اینجا بنویس / paste کن (هر دارو در یک خط یا با «،» جدا)"
        onChange={(e) => setText(e.target.value)}
      />
      <button type="button" className="vl-parse" onClick={() => analyse(text)} disabled={!text.trim()}>
        تحلیل متن
      </button>

      {rows.length > 0 && (
        <div className="qm-list" dir="ltr">
          {rows.map((r) => (
            <div key={r.key} className={r.include ? 'qm-card' : 'qm-card off'}>
              <div className="qm-name">
                <input type="checkbox" checked={r.include} onChange={(e) => patch(r.key, { include: e.target.checked })} aria-label={`ثبت ${r.name}`} />
                <input
                  list="qm-names"
                  className={r.include && !r.name.trim() ? 'bad' : ''}
                  value={r.name}
                  onChange={(e) => patch(r.key, { name: e.target.value })}
                  placeholder="Medication"
                  aria-label="Medication"
                />
              </div>
              <div className="qm-grid">
                <label>
                  Dose
                  <input value={r.dose} onChange={(e) => patch(r.key, { dose: e.target.value })} />
                </label>
                <label>
                  Route
                  <input value={r.route} onChange={(e) => patch(r.key, { route: e.target.value })} />
                </label>
                <label>
                  Freq
                  <input value={r.freq} onChange={(e) => patch(r.key, { freq: e.target.value })} />
                </label>
              </div>
              {(r.notes || r.include) && (
                <label className="qm-notes">
                  Notes
                  <input value={r.notes} onChange={(e) => patch(r.key, { notes: e.target.value })} />
                </label>
              )}
            </div>
          ))}
          <datalist id="qm-names">
            {knownNames.map((n) => (
              <option key={n} value={n} />
            ))}
          </datalist>
        </div>
      )}
      {missingName > 0 && <p className="vl-note err">برای {toPersianDigits(missingName)} ردیف اسم دارو پیدا نشد؛ اسم را وارد کن یا تیکش را بردار.</p>}
      {note && <p className={note.includes('✓') ? 'vl-note ok' : 'vl-note'}>{note}</p>}
      {rows.length > 0 && (
        <button type="button" className="vl-save" onClick={() => void save()} disabled={saving || !ready.length || missingName > 0}>
          {saving ? 'در حال ثبت…' : `ثبت ${toPersianDigits(ready.length)} دارو`}
        </button>
      )}
    </section>
  )
}
