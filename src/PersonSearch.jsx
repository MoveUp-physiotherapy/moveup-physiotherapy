import { useId, useRef, useState } from 'react'
import { Plus, Search, X } from 'lucide-react'
import { matchesSearch } from './lib/search'

const SHOWN = 8

// The search in the page head, the same on every tab. people: { key, name, phone, find, detail, where, tone, onOpen }.
// value is the typed text. The page also filters its own list with it.
export default function PersonSearch({ people, value, onChange, onNew, busy, label = 'Search any patient or caller', nobody = 'Nobody has this name or number.' }) {
  const [open, setOpen] = useState(false)
  const [at, setAt] = useState(0)
  const id = useId()
  const text = value.trim()
  const found = open && text ? people.filter(x => matchesSearch(value, x.name, x.phone, ...x.find)) : []
  const starts = x => String(x.name || '').toLowerCase().split(/\s+/).some(word => word.startsWith(text.toLowerCase().split(/\s+/)[0]))
  found.sort((a, b) => starts(b) - starts(a))
  const shown = found.slice(0, SHOWN), current = Math.min(at, shown.length - 1)
  const input = useRef(null)
  const choose = person => { input.current.blur(); setOpen(false); onChange(''); person.onOpen() }
  const type = next => { onChange(next); setAt(0); setOpen(true) }
  function press(event) {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Escape') { if (open && text) setOpen(false); else onChange('') }
    else if (event.key === 'Enter' && shown[current]) { event.preventDefault(); choose(shown[current]) }
    else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && text) {
      event.preventDefault()
      if (!open) setOpen(true)
      else if (shown.length) setAt((current + (event.key === 'ArrowDown' ? 1 : -1) + shown.length) % shown.length)
    }
  }
  return <div className="person-search" onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false) }}>
    <div className="admin-search"><Search size={17} aria-hidden="true"/>
      <input ref={input} value={value} onChange={e => type(e.target.value)} onFocus={() => setOpen(true)} onClick={() => setOpen(true)} onKeyDown={press} placeholder={label} autoComplete="off" enterKeyHint="search"
        role="combobox" aria-label={`${label} by name or phone`} aria-autocomplete="list" aria-expanded={open && !!text} aria-controls={`${id}list`} aria-activedescendant={shown.length ? `${id}${current}` : undefined}/>
      {value && <button type="button" className="search-clear" aria-label="Clear search" onClick={() => { type(''); input.current.focus() }}><X size={17}/></button>}</div>
    {open && text && <div className="person-results">
      <ul id={`${id}list`} role="listbox" aria-label="People">{shown.map((x, index) => <li key={x.key} id={`${id}${index}`} role="option" aria-selected={index === current} onMouseDown={e => e.preventDefault()} onMouseMove={() => setAt(index)} onClick={() => choose(x)}>
        <div><strong>{x.name}</strong><small>{[x.phone, x.detail].filter(Boolean).join(' · ')}</small></div><span className={`admin-status ${x.tone}`}>{x.where}</span></li>)}</ul>
      {found.length > SHOWN && <p>{found.length - SHOWN} more. Type more letters or the phone number.</p>}
      {!found.length && <p role="status">{busy && !people.length ? 'Loading…' : nobody}</p>}
      {!found.length && onNew && !busy && <button type="button" className="admin-mini" onClick={() => { setOpen(false); onNew() }}><Plus size={16}/> New booking</button>}
    </div>}
  </div>
}
