import { useCallback, useEffect, useRef, useState } from 'react'
import { Bell } from 'lucide-react'
import { supabase } from './lib/supabase'
import { fmtClock, fmtDay } from './lib/dates'

// Asks for new messages every 45 seconds while the app is on screen.
export default function NotificationBell({ userId, onOpen }) {
  const [rows, setRows] = useState([])
  const [open, setOpen] = useState(false)
  const box = useRef(null)
  const load = useCallback(async () => {
    const { data } = await supabase.from('notifications').select('id, title, message, notification_type, is_read, created_at').eq('user_id', userId).order('created_at', { ascending: false }).limit(20)
    if (data) setRows(data)
  }, [userId])
  useEffect(() => {
    load()
    const check = () => { if (!document.hidden) load() }
    const timer = setInterval(check, 45000)
    document.addEventListener('visibilitychange', check)
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', check) }
  }, [load])
  useEffect(() => {
    if (!open) return
    const close = e => { if (e.type === 'keydown' ? e.key === 'Escape' : !box.current?.contains(e.target)) setOpen(false) }
    document.addEventListener('mousedown', close); document.addEventListener('keydown', close)
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', close) }
  }, [open])

  const unread = rows.filter(x => !x.is_read).length
  async function markRead(ids) {
    if (!ids.length) return
    setRows(current => current.map(x => ids.includes(x.id) ? { ...x, is_read: true } : x))
    await supabase.from('notifications').update({ is_read: true }).eq('user_id', userId).in('id', ids)
  }
  return <div className="bell" ref={box}>
    <button type="button" className="bell-button" aria-expanded={open} aria-label={unread ? `Notifications, ${unread} new` : 'Notifications'} onClick={() => { if (!open) load(); setOpen(v => !v) }}><Bell size={20}/>{unread > 0 && <b>{unread}</b>}</button>
    {open && <div className="bell-list"><header><strong>Notifications</strong>{unread > 0 && <button type="button" className="linklike" onClick={() => markRead(rows.filter(x => !x.is_read).map(x => x.id))}>Mark all as read</button>}</header>
      {rows.length ? <ul>{rows.map(x => <li key={x.id}><button type="button" className={x.is_read ? '' : 'is-new'} onClick={() => { markRead(x.is_read ? [] : [x.id]); setOpen(false); onOpen(x) }}>{x.message}<small>{fmtDay(x.created_at)}, {fmtClock(x.created_at)}{!x.is_read && ' · New'}</small></button></li>)}</ul> : <p>Nothing yet. You get a message here when a therapist reaches a patient’s home.</p>}</div>}
  </div>
}
