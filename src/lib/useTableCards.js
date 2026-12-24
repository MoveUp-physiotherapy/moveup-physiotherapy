import { useLayoutEffect } from 'react'

const setAttr = (element, name, value) => {
  if (value === null) element.removeAttribute(name)
  else if (element.getAttribute(name) !== value) element.setAttribute(name, value)
}

// Copies each column heading onto its cells so refine.css can show rows as cards on small screens.
// Runs after every render because the rows change with filters, search and saved data.
export function useTableCards() {
  useLayoutEffect(() => {
    document.querySelectorAll('.admin-table').forEach(table => {
      const headings = [...table.querySelectorAll('thead th')].map(th => th.textContent.trim())
      table.classList.toggle('is-compact', headings.length <= 4)
      // Cards change the CSS display type, which drops table semantics for screen readers.
      setAttr(table, 'role', 'table')
      table.querySelectorAll('thead,tbody').forEach(group => setAttr(group, 'role', 'rowgroup'))
      table.querySelectorAll('tr').forEach(row => setAttr(row, 'role', 'row'))
      table.querySelectorAll('thead th').forEach(th => setAttr(th, 'role', 'columnheader'))
      table.querySelectorAll('tbody tr').forEach(row => [...row.cells].forEach((cell, index) => {
        setAttr(cell, 'role', 'cell')
        if (cell.colSpan > 1) return
        const heading = headings[index] || ''
        setAttr(cell, 'data-label', heading)
        setAttr(cell, 'data-action', /^actions?$/i.test(heading) ? 'true' : null)
        setAttr(cell, 'data-blank', cell.textContent.trim() === '—' ? 'true' : null)
      }))
    })
  })
}
