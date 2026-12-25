import { useSyncExternalStore } from 'react'

// The app has two designs over the same screens and the same data.
// blue: the Figma design of 25 December 2026. green: the design before it.
// To bring one design back for everybody who has not chosen by hand, change this one word.
const DEFAULT_LOOK = 'blue'
const KEY = 'moveup-look'
const barColour = { blue: '#ffffff', green: '#0f2b25' }

const listeners = new Set()
const stored = () => { try { return localStorage.getItem(KEY) } catch { return null } }
let look = stored() in barColour ? stored() : DEFAULT_LOOK

function show() {
  document.documentElement.dataset.look = look
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', barColour[look])
}
show()

// The choice is kept on this device only.
export function setLook(next) {
  look = next
  try { localStorage.setItem(KEY, next) } catch { /* storage blocked: the choice lasts until the page is closed */ }
  show()
  listeners.forEach(tell => tell())
}
export const useLook = () => useSyncExternalStore(tell => { listeners.add(tell); return () => listeners.delete(tell) }, () => look)
