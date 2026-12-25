import { supabase } from './supabase'

// Calls the app's own server. The server checks who is asking from the sign-in token.
export async function callServer(path, body) {
  const { data } = await supabase.auth.getSession()
  const token = data.session?.access_token
  const response = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) }, body: JSON.stringify(body) })
  const result = await response.json().catch(() => ({}))
  if (!response.ok) throw Object.assign(new Error(result.error || 'The server did not answer. Please try again.'), { code: result.code })
  return result
}

// Signs this browser in to another account of the same person.
export async function openAccount(userId) {
  const { token_hash } = await callServer('/api/places/open', { user_id: userId })
  const { error } = await supabase.auth.verifyOtp({ token_hash, type: 'magiclink' })
  if (error) throw error
}
