import { Palette } from 'lucide-react'
import { setLook, useLook } from './lib/look'

// In the menu of every role. Only the design changes: screens, data and permissions stay the same.
export default function LookSwitch() {
  const other = useLook() === 'blue' ? 'green' : 'blue'
  return <button type="button" className="look-switch" onClick={() => setLook(other)}><Palette size={18}/> {other === 'green' ? 'Use the green design' : 'Use the blue design'}</button>
}
