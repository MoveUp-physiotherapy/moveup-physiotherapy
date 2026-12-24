import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertCircle, Camera, CheckCircle2, LoaderCircle, MapPin, RotateCcw, SwitchCamera, X } from 'lucide-react'
import { supabase } from './lib/supabase'
import { fmtClock } from './lib/dates'

const BUCKET = 'visit-check-ins'
const MAX_BYTES = 1048576 // the limit of the storage bucket

const cameraHelp = error => {
  if (error?.name === 'NotAllowedError' || error?.name === 'SecurityError') return 'The camera is blocked. Open the browser’s site settings for this page, allow the camera, then try again.'
  if (error?.name === 'NotFoundError' || error?.name === 'OverconstrainedError') return 'No camera was found on this device.'
  if (error?.name === 'NotReadableError') return 'Another app is using the camera. Close it, then try again.'
  return 'The camera did not open. Open this page in Chrome or Safari, not inside another app, then try again.'
}
const locationHelp = {
  denied: 'Location is blocked. Allow it in the browser’s site settings for this page and try again.',
  timeout: 'Your phone could not find the location in time. Go near a window or outside and try again.',
  unavailable: 'Your phone could not find the location. Turn on location (GPS) and try again.',
  unsupported: 'This browser cannot give a location.'
}
const readLocation = () => new Promise(resolve => {
  if (!navigator.geolocation) { resolve({ state: 'problem', problem: 'unsupported' }); return }
  navigator.geolocation.getCurrentPosition(
    ({ coords }) => resolve({ state: 'ok', latitude: coords.latitude, longitude: coords.longitude, accuracy: coords.accuracy }),
    error => resolve({ state: 'problem', problem: error.code === 1 ? 'denied' : error.code === 3 ? 'timeout' : 'unavailable' }),
    { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 })
})
const toJpeg = (canvas, quality) => new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality))

// A small JPEG drawn from the live camera. It carries no hidden data such as the phone's own GPS tag.
async function takeFrame(video) {
  const scale = Math.min(1, 1280 / Math.max(video.videoWidth, video.videoHeight))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(video.videoWidth * scale); canvas.height = Math.round(video.videoHeight * scale)
  canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height)
  let blob = null
  for (const quality of [0.72, 0.5, 0.3]) { blob = await toJpeg(canvas, quality); if (blob && blob.size <= MAX_BYTES) break }
  return blob
}

export default function CheckIn({ visit, onClose, onDone }) {
  const video = useRef(null)
  const alive = useRef(true)
  const [facing, setFacing] = useState('environment')
  const [attempt, setAttempt] = useState(0)
  const [ready, setReady] = useState(false)
  const [cameraError, setCameraError] = useState('')
  const [photo, setPhoto] = useState(null)
  const [location, setLocation] = useState({ state: 'waiting' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const findLocation = useCallback(async () => {
    setLocation({ state: 'waiting' })
    const found = await readLocation()
    if (alive.current) setLocation(found)
  }, [])
  useEffect(() => { alive.current = true; findLocation(); return () => { alive.current = false } }, [findLocation])

  // The camera runs only while the live picture is on screen.
  const live = !photo
  useEffect(() => {
    if (!live) return
    let stream = null, stopped = false
    const stop = () => stream?.getTracks().forEach(track => track.stop())
    setReady(false); setCameraError('')
    ;(async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('unsupported')
        stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 960 } } })
        if (stopped) { stop(); return }
        video.current.srcObject = stream
        await video.current.play()
      } catch (failed) { if (!stopped) setCameraError(cameraHelp(failed)) }
    })()
    return () => { stopped = true; stop() }
  }, [live, facing, attempt])
  useEffect(() => () => { if (photo) URL.revokeObjectURL(photo.url) }, [photo])

  async function capture() {
    const blob = await takeFrame(video.current)
    if (!blob || blob.size > MAX_BYTES) { setError('The photo could not be taken. Please try again.'); return }
    setError(''); setPhoto({ blob, url: URL.createObjectURL(blob), path: `${visit.id}/${crypto.randomUUID()}.jpg`, sent: false })
  }

  async function send() {
    setBusy(true); setError('')
    try {
      if (!photo.sent) {
        const { error: failed } = await supabase.storage.from(BUCKET).upload(photo.path, photo.blob, { contentType: 'image/jpeg' })
        // After a lost connection the file may already be there. The next step checks that it is.
        if (failed && String(failed.statusCode) !== '409') throw new Error('The photo was not sent. Check your internet and press Send again.')
        photo.sent = true
      }
      const { data, error: failed } = await supabase.rpc('therapist_check_in', {
        p_appointment_id: visit.id, p_photo_path: photo.path,
        p_latitude: location.latitude ?? null, p_longitude: location.longitude ?? null, p_accuracy: location.accuracy ?? null, p_location_problem: location.problem ?? null
      })
      if (failed) throw new Error(failed.message)
      onDone(data)
    } catch (failed) { setError(failed.message); setBusy(false) }
  }

  const waiting = location.state === 'waiting'
  return <div className="pf-backdrop"><div className="pf-modal check-in" role="dialog" aria-modal="true" aria-labelledby="check-in-title">
    <button type="button" className="pf-close" onClick={onClose} disabled={busy} aria-label="Close"><X size={18}/></button>
    <h2 id="check-in-title">Check in: {visit.patient_name}</h2>
    <p className="pf-sub">{fmtClock(visit.scheduled_start)} visit. Photograph the entrance or yourself, not the patient.</p>

    <div className="check-in-view">
      {photo ? <img src={photo.url} alt="Your photo"/> : cameraError ? <div className="check-in-problem" role="alert"><AlertCircle size={22}/><p>{cameraError}</p>
        <button type="button" className="admin-mini" onClick={() => setAttempt(n => n + 1)}>Try again</button><p>If it still does not open, call the clinic. The owner can complete this visit.</p></div>
      : <video ref={video} playsInline muted onLoadedData={() => setReady(true)} aria-label="Camera"/>}
      {live && !ready && !cameraError && <p className="check-in-wait">Opening the camera. If your phone asks, press Allow.</p>}
      {live && ready && !cameraError && <button type="button" className="check-in-flip" aria-label="Switch camera" onClick={() => setFacing(f => f === 'user' ? 'environment' : 'user')}><SwitchCamera size={20}/></button>}
    </div>

    <div className={`check-in-place is-${location.state}`} role="status">
      {waiting ? <LoaderCircle size={18} className="spin"/> : location.state === 'ok' ? <MapPin size={18}/> : <AlertCircle size={18}/>}
      <span>{waiting ? 'Finding your location…' : location.state === 'ok' ? `Location found, within about ${Math.max(1, Math.round(location.accuracy))} m.` : <>{locationHelp[location.problem]} You can still check in. It will be marked “No GPS location”.</>}</span>
      {location.state === 'problem' && <button type="button" className="admin-mini" disabled={busy} onClick={findLocation}>Try again</button>}
    </div>
    {error && <div className="admin-error" role="alert"><AlertCircle size={16}/>{error}</div>}

    {photo ? <div className="check-in-buttons">
      <button type="button" className="admin-mini" disabled={busy} onClick={() => { setError(''); setPhoto(null) }}><RotateCcw size={17}/> Take again</button>
      <button type="button" className="admin-primary" disabled={busy || waiting} onClick={send}><CheckCircle2 size={19}/> {busy ? 'Sending…' : waiting ? 'Waiting for location…' : 'Send check-in'}</button>
    </div> : <div className="check-in-buttons"><button type="button" className="admin-primary" disabled={!ready || !!cameraError} onClick={capture}><Camera size={20}/> Take photo</button></div>}
    <p className="check-in-note">The clinic owner sees the photo and location. Both are deleted after 30 days.</p>
  </div></div>
}
