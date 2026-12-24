import { useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'

const buildIn = text => text.match(/\/assets\/index-[\w-]+\.js/)?.[0]
const running = buildIn([...document.scripts].map(script => script.src).join(' '))

// The app can stay open for days. When a newer version is live, this offers a refresh and never forces it,
// so that a half-filled form is not lost.
export default function UpdateNotice() {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    if (!running || ready) return
    let last = 0
    const check = async () => {
      if (document.hidden || Date.now() - last < 60000) return
      last = Date.now()
      try {
        const response = await fetch('/', { cache: 'no-store' })
        const latest = response.ok && buildIn(await response.text())
        if (latest && latest !== running) setReady(true)
      } catch { /* offline: the next check tries again */ }
    }
    check()
    const timer = setInterval(check, 5 * 60000)
    document.addEventListener('visibilitychange', check)
    window.addEventListener('focus', check)
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', check); window.removeEventListener('focus', check) }
  }, [ready])
  if (!ready) return null
  return <div className="update-notice" role="status"><span>A new version is ready. Save your work first.</span>
    <button type="button" onClick={() => window.location.reload()}><RefreshCw size={16}/> Refresh</button></div>
}
