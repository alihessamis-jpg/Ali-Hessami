import { useMemo, useState } from 'react'
import { addLabEntry } from '../../lib/api/labs'
import { transcribeAudio } from '../../lib/api/assistant'
import { COMMON_LAB_TESTS } from '../../lib/labPresets'
import { useVoiceInput } from '../../lib/speech'
import { localIsoDate } from '../../lib/dailyVerse'
import { labCategory, parseVoiceLabs } from '../../lib/voiceLabs'
import { toPersianDigits } from '../../lib/shamsi'
import type { LabEntry } from '../../types/domain'

interface Row {
  key: number
  include: boolean
  test: string
  value: string
  unit: string
}

let seq = 0

/**
 * «ثبت آزمایش با صدا»: say (or type / paste) several results at once —
 * «کراتینین یک و دو دهم، پتاسیم پنج و نیم» — check them in a table, then
 * save. Nothing is saved before the table is confirmed. Units are only
 * pre-filled from this patient's own earlier entries of the same test.
 * Saving goes through addLabEntry, so it also works offline (queued).
 */
export function VoiceLabEntry({ patientId, entries, onSaved }: { patientId: string; entries: LabEntry[]; onSaved: (saved: LabEntry[]) => void }) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [rows, setRows] = useState<Row[]>([])
  const [date, setDate] = useState(localIsoDate())
  const [saving, setSaving] = useState(false)
  const [note, setNote] = useState<string | null>(null)

  // unit this patient's results of a test were last recorded in
  const lastUnit = useMemo(() => {
    const m = new Map<string, string>()
    for (const e of [...entries].sort((a, b) => a.date.localeCompare(b.date))) if (e.unit) m.set(e.test, e.unit)
    return m
  }, [entries])

  function analyse(t: string) {
    const { rows: parsed } = parseVoiceLabs(t)
    setRows(parsed.map((r) => ({ key: ++seq, include: true, test: r.test, value: r.value == null ? '' : String(r.value), unit: lastUnit.get(r.test) ?? '' })))
    setNote(parsed.length ? null : 'آزمایشی شناخته نشد؛ نام آزمایش و بعد عدد را بگو، مثل «پتاسیم چهار و نیم».')
  }

  const voice = useVoiceInput(transcribeAudio, (spoken) => {
    const next = text.trim() ? `${text.trim()} ${spoken}` : spoken
    setText(next)
    analyse(next)
  })

  function patch(key: number, p: Partial<Row>) {
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...p } : r)))
  }

  const ready = rows.filter((r) => r.include && r.test.trim() && r.value.trim() !== '' && Number.isFinite(Number(r.value)))
  const missing = rows.filter((r) => r.include && (r.value.trim() === '' || !Number.isFinite(Number(r.value)))).length

  async function save() {
    if (!ready.length) return
    setSaving(true)
    setNote(null)
    const saved: LabEntry[] = []
    const savedKeys = new Set<number>()
    try {
      for (const r of ready) {
        savedKeys.add(r.key)
        saved.push(
          await addLabEntry({
            patientId,
            date,
            category: labCategory(r.test.trim()),
            test: r.test.trim(),
            value: Number(r.value),
            valueText: null,
            microDetails: null,
            unit: r.unit.trim() || null,
            ref: null,
            comment: null,
          }),
        )
      }
      onSaved(saved)
      setText('')
      setRows([])
      setNote(`${toPersianDigits(saved.length)} آزمایش ثبت شد ✓`)
    } catch (e) {
      if (saved.length) onSaved(saved)
      setNote(`${toPersianDigits(saved.length)} مورد ثبت شد؛ بقیه خطا داد: ${(e as Error).message}`)
      // keep only the rows that were not saved, so a retry can't duplicate
      const done = new Set([...savedKeys].slice(0, saved.length))
      setRows((rs) => rs.filter((r) => !done.has(r.key)))
    } finally {
      setSaving(false)
    }
  }

  if (!open)
    return (
      <button type="button" className="vl-open np-fa" onClick={() => setOpen(true)}>
        🎙️ ثبت آزمایش با صدا
      </button>
    )

  const recording = voice.state === 'recording'
  return (
    <section className="vl np-fa" dir="rtl" aria-label="ثبت آزمایش با صدا">
      <div className="vl-head">
        <b>🎙️ ثبت آزمایش با صدا</b>
        <button type="button" className="vl-x" onClick={() => setOpen(false)} aria-label="بستن">
          ✕
        </button>
      </div>
      <p className="vl-hint">
        نام آزمایش و بعد عدد را بگو، مثلاً «کراتینین یک و دو دهم، پتاسیم پنج و نیم، سدیم صد و سی و هشت». نام بیمار را نگو. قبل از ثبت، همه را در جدول چک کن.
      </p>
      <div className="vl-row">
        {voice.supported && (
          <button
            type="button"
            className={recording ? 'vl-mic live' : 'vl-mic'}
            onClick={() => (recording ? void voice.stop() : void voice.start())}
            disabled={voice.state === 'transcribing'}
            aria-pressed={recording}
          >
            {voice.state === 'transcribing' ? 'در حال تبدیل…' : recording ? `■ پایان (${toPersianDigits(voice.seconds)} ث)` : '● شروع ضبط'}
          </button>
        )}
        <label className="vl-date">
          تاریخ
          <input type="date" value={date} onChange={(e) => setDate(e.target.value || localIsoDate())} />
        </label>
      </div>
      {voice.error && <p className="vl-note err">{voice.errorDetail ?? 'ضبط یا تبدیل صدا ناموفق بود؛ دوباره امتحان کن یا تایپ کن.'}</p>}
      <textarea
        data-no-dictation
        className="vl-text"
        dir="auto"
        rows={2}
        value={text}
        placeholder="…یا اینجا بنویس / paste کن"
        onChange={(e) => setText(e.target.value)}
      />
      <button type="button" className="vl-parse" onClick={() => analyse(text)} disabled={!text.trim()}>
        تحلیل متن
      </button>

      {rows.length > 0 && (
        <div className="vl-table-wrap">
          <table className="vl-table" dir="ltr">
            <thead>
              <tr>
                <th aria-label="ثبت شود" />
                <th>Test</th>
                <th>Value</th>
                <th>Unit</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const bad = r.include && (r.value.trim() === '' || !Number.isFinite(Number(r.value)))
                return (
                  <tr key={r.key} className={r.include ? '' : 'off'}>
                    <td>
                      <input type="checkbox" checked={r.include} onChange={(e) => patch(r.key, { include: e.target.checked })} aria-label={`ثبت ${r.test}`} />
                    </td>
                    <td>
                      <input list="vl-tests" value={r.test} onChange={(e) => patch(r.key, { test: e.target.value })} aria-label="Test" />
                    </td>
                    <td>
                      <input
                        className={bad ? 'bad' : ''}
                        inputMode="decimal"
                        value={r.value}
                        onChange={(e) => patch(r.key, { value: e.target.value.replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d))).replace(/[٫,]/g, '.') })}
                        placeholder="?"
                        aria-label="Value"
                      />
                    </td>
                    <td>
                      <input value={r.unit} onChange={(e) => patch(r.key, { unit: e.target.value })} placeholder="unit" aria-label="Unit" />
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          <datalist id="vl-tests">
            {COMMON_LAB_TESTS.map((t) => (
              <option key={t} value={t} />
            ))}
          </datalist>
        </div>
      )}
      {missing > 0 && <p className="vl-note err">برای {toPersianDigits(missing)} ردیف عدد پیدا نشد؛ عدد را وارد کن یا تیکش را بردار.</p>}
      {note && <p className={note.includes('✓') ? 'vl-note ok' : 'vl-note'}>{note}</p>}
      {rows.length > 0 && (
        <button type="button" className="vl-save" onClick={() => void save()} disabled={saving || !ready.length || missing > 0}>
          {saving ? 'در حال ثبت…' : `ثبت ${toPersianDigits(ready.length)} آزمایش`}
        </button>
      )}
    </section>
  )
}
