import { useEffect, useState } from 'react'
import Portal from './Portal'
import UpdateNotice from './UpdateNotice'
import LegalPage from './LegalPages'
import SetupPage from './SetupPage'

// Every address opens the software: the sign-in form, or the person's own screen when signed in.
// So #admin, which is in logins sent earlier, and the links in password emails open it too.
export default function App() {
  const [hash, setHash] = useState(window.location.hash)
  useEffect(() => {
    const syncRoute = () => { setHash(window.location.hash); window.scrollTo(0, 0) }
    window.addEventListener('hashchange', syncRoute)
    return () => window.removeEventListener('hashchange', syncRoute)
  }, [])

  if (hash === '#privacy') return <LegalPage kind="privacy"/>
  if (hash === '#terms') return <LegalPage kind="terms"/>
  if (hash.startsWith('#setup-')) return <SetupPage key={hash} token={hash.slice(7)} onDone={() => { window.history.replaceState(null, '', '/'); setHash('') }}/>
  return <><Portal/><UpdateNotice/></>
}
