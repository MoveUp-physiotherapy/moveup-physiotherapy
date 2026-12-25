import { useCallback, useEffect, useState } from 'react'
import { AlertCircle, LogIn, LogOut } from 'lucide-react'
import ProofSheet from './ProofSheet'
import { supabase } from './lib/supabase'
import { fmtClock, fmtDay } from './lib/dates'
import { hoursText, totalMinutes } from './lib/attendance'

const words = {
  clinical_therapist: { on: 'At the clinic', start: 'Press Time In when you reach the clinic.', stop: 'Press Time Out when you leave.', photo: 'Photograph yourself at the clinic.' },
  visiting_therapist: { on: 'On duty', start: 'Press Time In when you start your home visits.', stop: 'Press Time Out after your last visit.', photo: 'Photograph yourself where you start your day.' }
}

// Time In and Time Out of the signed-in therapist. The database takes the time, so the phone's clock does not matter.
export default function TimeClock({ userId, role, reloadKey, onChange }) {
  const word = words[role]
  const [recent, setRecent] = useState(null)
  const [asking, setAsking] = useState(null)
  const [error, setError] = useState('')
  const [now, setNow] = useState(() => new Date())

  const load = useCallback(async () => {
    const today = Date.now()
    const { data, error: failed } = await supabase.rpc('my_attendance', { p_from: new Date(today - 7 * 864e5).toISOString(), p_to: new Date(today + 864e5).toISOString() })
    setError(failed ? `Could not load your hours: ${failed.message}` : '')
    if (!failed) setRecent(data)
  }, [])
  useEffect(() => { load() }, [load, reloadKey])
  useEffect(() => { const timer = setInterval(() => setNow(new Date()), 30000); return () => clearInterval(timer) }, [])

  async function send(photo, place) {
    const { error: failed } = asking === 'in'
      ? await supabase.rpc('attendance_time_in', { p_role: role, p_photo_path: photo, ...place })
      : await supabase.rpc('attendance_time_out', place)
    if (failed) throw new Error(failed.message)
    setAsking(null); await load(); setNow(new Date()); onChange?.()
  }

  const open = recent?.find(x => x.state === 'open')
  const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const today = (recent || []).filter(x => new Date(x.time_in) >= dayStart && x.state === 'closed')
  const missed = recent?.find(x => x.state === 'missed')
  return <>
    <section className={open ? 'clock is-in' : 'clock'} aria-label="Time In and Time Out">
      <div role="status"><strong>{!recent ? 'Loading…' : open ? `${words[open.role].on} since ${fmtClock(open.time_in)}` : today.length ? `Worked ${hoursText(totalMinutes(today))} today` : 'You are not timed in'}</strong>
        <p>{open ? `${hoursText(Math.max(0, Math.floor((now - new Date(open.time_in)) / 60000)))} so far. ${words[open.role].stop}` : word.start}</p></div>
      <button type="button" className="admin-primary" disabled={!recent} onClick={() => setAsking(open ? 'out' : 'in')}>{open ? <LogOut size={20}/> : <LogIn size={20}/>} {open ? 'Time Out' : 'Time In'}</button>
    </section>
    {error && <div className="admin-notice" role="alert"><AlertCircle size={16}/>{error}</div>}
    {missed && <div className="admin-notice"><AlertCircle size={16}/>Time Out was not pressed on {fmtDay(missed.time_in)}. Tell the clinic owner when you left, so that the hours can be added.</div>}

    {asking === 'in' && <ProofSheet title="Time In" intro={word.photo} camera="user" cameraAdvice="If it still does not open, call the clinic. The owner can enter your hours."
      folder={`attendance/${userId}`} sendLabel="Send Time In" onSend={send} onClose={() => setAsking(null)}/>}
    {asking === 'out' && <ProofSheet title="Time Out" intro="No photo is needed. Only the location is saved with the time." sendLabel="Send Time Out" onSend={send} onClose={() => setAsking(null)}/>}
  </>
}
