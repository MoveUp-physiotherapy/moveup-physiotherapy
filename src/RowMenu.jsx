import { useEffect, useRef, useState } from 'react'
import { MoreHorizontal } from 'lucide-react'

// Keeps the less common actions of a row, such as Cancel and No-show, one tap away from the daily ones.
export default function RowMenu({ label, items }) {
  const [place, setPlace] = useState(null)
  const button = useRef(null), list = useRef(null)
  useEffect(() => {
    if (!place) return
    list.current?.querySelector('button')?.focus({ preventScroll: true })
    const close = event => {
      if (event.type === 'mousedown' && (list.current?.contains(event.target) || button.current?.contains(event.target))) return
      setPlace(null)
    }
    // A scroll that began before the press can still arrive late, so only a button that really moved closes the list.
    const moved = () => { if (Math.abs(button.current.getBoundingClientRect().top - place.from) > 4) setPlace(null) }
    const keys = event => {
      if (event.key === 'Escape') { setPlace(null); button.current?.focus() }
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
      event.preventDefault()
      const all = [...list.current.querySelectorAll('button')], step = event.key === 'ArrowDown' ? 1 : -1
      all[(all.indexOf(document.activeElement) + step + all.length) % all.length].focus()
    }
    document.addEventListener('mousedown', close); document.addEventListener('keydown', keys)
    window.addEventListener('scroll', moved, true); window.addEventListener('resize', close)
    return () => {
      document.removeEventListener('mousedown', close); document.removeEventListener('keydown', keys)
      window.removeEventListener('scroll', moved, true); window.removeEventListener('resize', close)
    }
  }, [place])
  const shown = items.filter(Boolean)
  if (!shown.length) return null
  function toggle() {
    if (place) { setPlace(null); return }
    const box = button.current.getBoundingClientRect(), height = shown.length * 46 + 14
    setPlace({ from: box.top, right: Math.max(8, document.documentElement.clientWidth - box.right), top: box.bottom + height + 8 > window.innerHeight ? box.top - height - 4 : box.bottom + 6 })
  }
  // The list sits above the table, so a table that scrolls sideways cannot cut it off.
  return <>
    <button ref={button} type="button" className="admin-mini row-menu-button" aria-haspopup="menu" aria-expanded={!!place} aria-label={`More actions for ${label}`} onClick={toggle}><MoreHorizontal size={19}/><span>More</span></button>
    {place && <div ref={list} className="row-menu" role="menu" style={{ top: place.top, right: place.right }}>{shown.map(item => <button key={item.label} type="button" role="menuitem" className={item.danger ? 'danger' : ''} onClick={() => { setPlace(null); item.onClick() }}>{item.label}</button>)}</div>}
  </>
}
