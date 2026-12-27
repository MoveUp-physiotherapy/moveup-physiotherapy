import { useLayoutEffect, useReducer, useRef, useState, useEffect } from 'react'

// Draws again when the window changes its size, for everything that fits itself to the window.
export function useWindowSize() {
  const [, again] = useReducer(n => n + 1, 0)
  useEffect(() => { window.addEventListener('resize', again); return () => window.removeEventListener('resize', again) }, [])
}
export const topOf = element => element.getBoundingClientRect().top + window.scrollY

// The height left in the window below the top of an element, so a board can be drawn exactly that high.
export function useRoom() {
  const ref = useRef(null), [room, setRoom] = useState(0)
  useWindowSize()
  useLayoutEffect(() => { if (ref.current) { const next = Math.round(window.innerHeight - topOf(ref.current)); if (next !== room) setRoom(next) } })
  return [ref, room]
}
