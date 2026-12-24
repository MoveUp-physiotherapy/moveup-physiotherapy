import { useState } from 'react'
import { Search, X } from 'lucide-react'
import { matchesSearch } from './lib/search'

export default function PatientSearchSelect({ patients, value, onChange, disabled = false, placeholder = 'Search patient name or phone' }) {
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const selected = patients.find(patient => patient.id === value)
  const options = patients
    .filter(patient => matchesSearch(query, patient.full_name, patient.phone, patient.address))
    .slice(0, 40)

  function choose(patient) {
    onChange(patient.id)
    setQuery('')
    setOpen(false)
  }

  return (
    <div
      className="patient-picker"
      onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          setOpen(false)
          setQuery('')
        }
      }}
    >
      <div className="patient-picker-control">
        <Search size={17} aria-hidden="true" />
        <input
          type="text"
          value={open ? query : (selected ? `${selected.full_name}${selected.phone ? ` · ${selected.phone}` : ''}` : query)}
          onFocus={() => { if (!disabled) { setQuery(''); setOpen(true) } }}
          onChange={event => {
            setQuery(event.target.value)
            setOpen(true)
            if (value) onChange('')
          }}
          onKeyDown={event => {
            if (event.key === 'Escape') { setOpen(false); setQuery('') }
            if (event.key === 'Enter' && open && options[0]) {
              event.preventDefault()
              choose(options[0])
            }
          }}
          placeholder={placeholder}
          autoComplete="off"
          aria-label="Search patient"
          aria-expanded={open}
          aria-autocomplete="list"
          disabled={disabled}
        />
        {value && !disabled && (
          <button
            type="button"
            className="patient-picker-clear"
            aria-label="Clear selected patient"
            onClick={() => { onChange(''); setQuery(''); setOpen(true) }}
          ><X size={16}/></button>
        )}
      </div>
      {open && !disabled && (
        <div className="patient-picker-results" role="listbox">
          {options.length ? options.map(patient => (
            <button
              type="button"
              role="option"
              aria-selected={patient.id === value}
              className="patient-picker-option"
              key={patient.id}
              onMouseDown={event => event.preventDefault()}
              onClick={() => choose(patient)}
            >
              <strong>{patient.full_name}</strong>
              <small>{patient.phone}{patient.address ? ` · ${patient.address}` : ''}</small>
            </button>
          )) : (
            <div className="patient-picker-empty">No matching patient found.</div>
          )}
          {options.length === 40 && <div className="patient-picker-hint">Showing the first 40 matches. Refine your search to narrow the list.</div>}
        </div>
      )}
    </div>
  )
}
