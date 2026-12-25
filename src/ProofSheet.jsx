import { useEffect, useRef, useState } from 'react'
import { AlertCircle, Camera, CheckCircle2, LoaderCircle, MapPin, RotateCcw, SwitchCamera, X } from 'lucide-react'
import { supabase } from './lib/supabase'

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
const FIND_MS = 20000
// Follows the phone's place only while the sheet is open, so the place belongs to the moment of the photo.
function usePlace() {
  const [place, setPlace] = useState({ state: 'waiting' })
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (!navigator.geolocation) { setPlace({ state: 'problem', problem: 'unsupported' }); return }
    let found = false
    setPlace({ state: 'waiting' })
    const problem = name => { if (!found) setPlace({ state: 'problem', problem: name }) }
    // Some phones never answer when the permission question is left open.
    const timer = setTimeout(() => problem('timeout'), FIND_MS + 2000)
    const watch = navigator.geolocation.watchPosition(
      ({ coords }) => { found = true; setPlace({ state: 'ok', latitude: coords.latitude, longitude: coords.longitude, accuracy: coords.accuracy }) },
      error => problem(error.code === 1 ? 'denied' : error.code === 3 ? 'timeout' : 'unavailable'),
      { enableHighAccuracy: true, timeout: FIND_MS, maximumAge: 0 })
    return () => { clearTimeout(timer); navigator.geolocation.clearWatch(watch) }
  }, [attempt])
  return [place, () => setAttempt(n => n + 1)]
}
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

// One sheet for the home check-in, Time In and Time Out: a live photo and the place, taken together.
// Without `camera` it asks only for the place. `onSend` gets the photo's path and the place, and throws if it fails.
export default function ProofSheet({ title, intro, camera, cameraAdvice, folder, sendLabel, onSend, onClose }) {
  const video = useRef(null)
  const [facing, setFacing] = useState(camera)
  const [attempt, setAttempt] = useState(0)
  const [ready, setReady] = useState(false)
  const [cameraError, setCameraError] = useState('')
  const [photo, setPhoto] = useState(null)
  const [here, findAgain] = usePlace()
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  // The camera runs only while the live picture is on screen.
  const live = !!camera && !photo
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
    setError(''); setPhoto({ blob, url: URL.createObjectURL(blob), path: `${folder}/${crypto.randomUUID()}.jpg`, sent: false, place: here.state === 'ok' ? here : null })
  }

  // The place at the press of the photo button. If the phone had not found it yet, the first one after it.
  const place = photo?.place || here
  const waiting = place.state === 'waiting'

  async function send() {
    if (place.state === 'problem' && reason.trim().length < 3) { setError('Write why the location is missing.'); return }
    setBusy(true); setError('')
    try {
      if (photo && !photo.sent) {
        const { error: failed } = await supabase.storage.from(BUCKET).upload(photo.path, photo.blob, { contentType: 'image/jpeg' })
        // After a lost connection the file may already be there. The next step checks that it is.
        if (failed && String(failed.statusCode) !== '409') throw new Error('The photo was not sent. Check your internet and press the button again.')
        photo.sent = true
      }
      await onSend(photo?.path, { p_latitude: place.latitude ?? null, p_longitude: place.longitude ?? null, p_accuracy: place.accuracy ?? null,
        p_location_problem: place.problem ?? null, p_location_reason: place.state === 'problem' ? reason.trim() : null })
    } catch (failed) { setError(failed.message); setBusy(false) }
  }

  return <div className="pf-backdrop"><div className="pf-modal check-in" role="dialog" aria-modal="true" aria-labelledby="proof-title">
    <button type="button" className="pf-close" onClick={onClose} disabled={busy} aria-label="Close"><X size={18}/></button>
    <h2 id="proof-title">{title}</h2>
    <p className="pf-sub">{intro}</p>

    {camera && <div className="check-in-view">
      {photo ? <img src={photo.url} alt="Your photo"/> : cameraError ? <div className="check-in-problem" role="alert"><AlertCircle size={22}/><p>{cameraError}</p>
        <button type="button" className="admin-mini" onClick={() => setAttempt(n => n + 1)}>Try again</button><p>{cameraAdvice}</p></div>
      : <video ref={video} playsInline muted onLoadedData={() => setReady(true)} aria-label="Camera"/>}
      {live && !ready && !cameraError && <p className="check-in-wait">Opening the camera. If your phone asks, press Allow.</p>}
      {live && ready && !cameraError && <button type="button" className="check-in-flip" aria-label="Switch camera" onClick={() => setFacing(f => f === 'user' ? 'environment' : 'user')}><SwitchCamera size={20}/></button>}
    </div>}

    <div className={`check-in-place is-${place.state}`} role="status">
      {waiting ? <LoaderCircle size={18} className="spin"/> : place.state === 'ok' ? <MapPin size={18}/> : <AlertCircle size={18}/>}
      <span>{waiting ? 'Finding your location…' : place.state === 'ok' ? `Location ${photo?.place ? 'taken with the photo' : 'found'}, within about ${Math.max(1, Math.round(place.accuracy))} m.` : locationHelp[place.problem]}</span>
      {place.state === 'problem' && <button type="button" className="admin-mini" disabled={busy} onClick={findAgain}>Try again</button>}
    </div>
    {place.state === 'problem' && <label className="proof-reason">Why is there no location? The owner reads this.
      <input value={reason} maxLength={200} disabled={busy} onChange={e => { setReason(e.target.value); setError('') }} placeholder="For example: GPS is not working in this building"/></label>}
    {error && <div className="admin-error" role="alert"><AlertCircle size={16}/>{error}</div>}

    {live ? <div className="check-in-buttons"><button type="button" className="admin-primary" disabled={!ready || !!cameraError} onClick={capture}><Camera size={20}/> Take photo</button></div>
    : <div className="check-in-buttons">
      {photo && <button type="button" className="admin-mini" disabled={busy} onClick={() => { setError(''); setPhoto(null) }}><RotateCcw size={17}/> Take again</button>}
      <button type="button" className="admin-primary" disabled={busy || waiting} onClick={send}><CheckCircle2 size={19}/> {busy ? 'Sending…' : waiting ? 'Waiting for location…' : sendLabel}</button>
    </div>}
    <p className="check-in-note">The clinic owner sees {camera ? 'the photo and location. Both are' : 'the location. It is'} deleted after 30 days. Your location is read only now, not during the day.</p>
  </div></div>
}
