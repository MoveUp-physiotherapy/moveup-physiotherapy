import { useLayoutEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { topOf, useWindowSize } from './lib/useRoom'

const ON_A_PHONE = 6, AT_LEAST = 3, AT_MOST = 40

// How many rows go on one page. On a phone six cards. On a wide screen as many as fit in the window.
// Only the counted rows are shown while measuring, because hidden rows change the width of the columns and so the height of a row.
function pageSize(rows, room, barHeight) {
  if (window.innerWidth <= 1100) return ON_A_PHONE
  const height = size => {
    rows.forEach((row, i) => row.toggleAttribute('data-off', i >= size))
    return rows.slice(0, size).reduce((sum, row) => sum + row.getBoundingClientRect().height, 0)
  }
  let size = Math.min(AT_MOST, rows.length), used = height(size)
  if (size === rows.length && used <= room) return size
  while (size > AT_LEAST && used > room - barHeight) { size = Math.max(AT_LEAST, Math.min(size - 1, Math.ceil(size * (room - barHeight) / used))); used = height(size) }
  return size
}

// Put this directly after a list or a table. It shows the list page by page instead of one long scroll.
// All rows stay in the page and are only hidden on the screen, so a printed paper still has every row.
// count: number of rows. reset: when this text changes, the list starts at the first page again.
export default function Pager({ count, reset = '' }) {
  const bar = useRef(null), seen = useRef({ reset })
  const [page, setPage] = useState(0)
  const [size, setSize] = useState(ON_A_PHONE)
  useWindowSize()

  useLayoutEffect(() => {
    const list = bar.current.previousElementSibling
    const rows = [...list.querySelectorAll(list.matches('ol,ul') ? ':scope>li' : ':scope>table>tbody>tr')]
    rows.forEach(row => row.removeAttribute('data-off'))
    if (!rows.length) return
    // What stands below the rows also needs its place: a total row, a message, the edge of the card.
    let below = list.querySelector('tfoot')?.offsetHeight || 0
    for (let next = bar.current.nextElementSibling; next; next = next.nextElementSibling) below += next.offsetHeight
    const next = pageSize(rows, window.innerHeight - topOf(rows[0]) - below - 24, 50)
    if (next !== size) setSize(next)

    let now = seen.current.reset === reset ? page : 0
    // The chosen or next row is always on the open page.
    const chosen = rows.findIndex(row => row.matches('.is-picked,.is-shown,.is-next')), key = chosen < 0 ? '' : `${chosen} ${rows[chosen].id}`
    if (chosen >= 0 && (key !== seen.current.key || seen.current.reset !== reset)) now = Math.floor(chosen / next)
    seen.current = { reset, key }
    now = Math.min(now, Math.ceil(rows.length / next) - 1)
    if (now !== page) setPage(now)
    rows.forEach((row, i) => row.toggleAttribute('data-off', Math.floor(i / next) !== now))
  })

  const go = to => {
    setPage(to)
    const top = topOf(bar.current.previousElementSibling) - 130
    if (window.scrollY > top) window.scrollTo(0, Math.max(0, top))
  }
  return <nav ref={bar} className="pager no-print" aria-label="Pages of this list" hidden={count <= size}>
    <span role="status">{page * size + 1} to {Math.min(count, (page + 1) * size)} of {count}</span>
    <button type="button" className="admin-mini" disabled={!page} onClick={() => go(page - 1)}><ChevronLeft size={17}/> Back</button>
    <button type="button" className="admin-mini" disabled={(page + 1) * size >= count} onClick={() => go(page + 1)}>Next <ChevronRight size={17}/></button>
  </nav>
}
