import { useCallback, useEffect, useState } from 'react'
import { AlertCircle, X } from 'lucide-react'
import { supabase } from './lib/supabase'
import { fmtDate, toDateInput } from './lib/dates'

// The owner's backup: one Excel file with every record. The database decides when it is due, see last_backup_day.
const laterKey = 'moveup-backup-later'
const saidLater = () => { try { return localStorage.getItem(laterKey) === toDateInput(new Date()) } catch { return false } }

export function useBackup() {
  const [state, setState] = useState(null) // { due, due_since, last_at }
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [file, setFile] = useState('')
  const check = useCallback(async () => {
    const { data } = await supabase.rpc('backup_state')
    if (!data) return // No connection for a moment. The next look tries again.
    setState(data)
    if (data.due && !saidLater() && !document.querySelector('.pf-backdrop')) setOpen(true)
  }, [])
  useEffect(() => {
    check()
    // An app that stays open for days asks again when somebody comes back to it.
    let last = Date.now()
    const back = () => { if (document.visibilityState === 'visible' && Date.now() - last > 36e5) { last = Date.now(); check() } }
    document.addEventListener('visibilitychange', back)
    return () => document.removeEventListener('visibilitychange', back)
  }, [check])

  async function download() {
    setBusy(true); setError('')
    try {
      const [{ data, error: failed }, { backupCounts, backupSheets }, { xlsxFile }] = await Promise.all([supabase.rpc('clinic_backup'), import('./lib/backup'), import('./lib/xlsx')])
      if (failed) throw failed
      const url = URL.createObjectURL(await xlsxFile(backupSheets(data))), link = document.createElement('a')
      link.href = url; link.download = `${data.clinic.name.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'clinic'}-backup-${toDateInput(new Date())}.xlsx`
      document.body.append(link); link.click(); link.remove()
      setTimeout(() => URL.revokeObjectURL(url), 60000)
      setFile(link.download)
      const { data: now, error: unsaved } = await supabase.rpc('backup_downloaded', { p_counts: backupCounts(data) })
      if (unsaved) setError('The file is downloaded, but the app could not note it. It will remind you again.'); else setState(now)
    } catch (problem) { setError(`Could not make the backup: ${problem.message || 'please try again.'}`) }
    finally { setBusy(false) }
  }
  function close() {
    if (state?.due) try { localStorage.setItem(laterKey, toDateInput(new Date())) } catch { /* It asks again on the next visit. */ }
    setOpen(false); setFile(''); setError('')
  }
  return { state, open, busy, error, file, download, close, show: () => { setFile(''); setError(''); setOpen(true) } }
}

export function BackupWindow({ backup: { state, open, busy, error, file, download, close } }) {
  if (!open) return null
  return <div className="pf-backdrop"><div className="pf-modal" role="dialog" aria-modal="true" aria-label="Backup">
    <button type="button" className="pf-close" disabled={busy} onClick={close} aria-label="Close"><X size={18}/></button>
    {file ? <><h2>Backup downloaded</h2>
      <p className="pf-sub"><strong>{file}</strong> is in the Downloads of this device. Copy it to a second safe place too, such as a pen drive.</p></>
      : <><h2>{state?.due ? 'Time for the monthly backup' : 'Download a backup'}</h2>
        <p className="pf-sub">One Excel file with a sheet each for patients, reception, therapists, visits, payments and all other records. It has private patient details, so save it only on your own device.</p>
        <p className="pf-sub">Last backup: <strong>{state?.last_at ? fmtDate(state.last_at) : 'none yet'}</strong></p></>}
    {error && <div className="admin-error" role="alert"><AlertCircle size={16}/>{error}</div>}
    <div className="pf-actions">{file ? <button type="button" className="admin-primary" onClick={close}>Done</button>
      : <><button type="button" className="pf-cancel" disabled={busy} onClick={close}>{state?.due ? 'Remind tomorrow' : 'Close'}</button>
        <button type="button" className="admin-primary" disabled={busy} onClick={download}>{busy ? 'Making the file…' : 'Download backup'}</button></>}</div>
  </div></div>
}
