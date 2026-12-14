import { useEffect, useMemo, useState } from 'react'
import { supabase } from './lib/supabase'
import { Plus, Search, RefreshCw, Printer, Wallet } from 'lucide-react'

const categories = ['Rent / workspace','Travel and fuel','Equipment','Supplies','Software and subscriptions','Marketing','Utilities','Professional services','Other']
const money = value => '₹' + Number(value || 0).toLocaleString('en-IN',{maximumFractionDigits:2})
const today = () => new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'})

export default function ClinicFinance({ workspaceId, currentUserId, onRefresh }) {
  const [rows,setRows] = useState([])
  const [loading,setLoading] = useState(true)
  const [error,setError] = useState('')
  const [query,setQuery] = useState('')
  const [period,setPeriod] = useState('month')
  const [showForm,setShowForm] = useState(false)
  const [saving,setSaving] = useState(false)
  const [form,setForm] = useState({expense_date:today(),category:'Travel and fuel',description:'',payee:'',amount:'',payment_method:'upi',reference:'',notes:''})

  async function load() {
    if (!workspaceId) return
    setLoading(true)
    const result = await supabase.from('expense_records').select('*').eq('workspace_id',workspaceId).order('expense_date',{ascending:false}).limit(2000)
    if (result.error) setError(result.error.message)
    else { setRows(result.data || []); setError('') }
    setLoading(false)
  }
  useEffect(() => { load() },[workspaceId])

  const visible = useMemo(() => {
    const now = new Date()
    const start = period === 'month' ? new Date(now.getFullYear(),now.getMonth(),1) : period === 'last' ? new Date(now.getFullYear(),now.getMonth()-1,1) : period === 'year' ? new Date(now.getFullYear(),0,1) : null
    const end = period === 'last' ? new Date(now.getFullYear(),now.getMonth(),1) : null
    const term = query.trim().toLowerCase()
    return rows.filter(row => {
      const date = new Date(row.expense_date + 'T12:00:00')
      return (!start || date >= start) && (!end || date < end) && (!term || [row.category,row.description,row.payee,row.reference,row.notes].some(value => String(value || '').toLowerCase().includes(term)))
    })
  },[rows,period,query])

  const total = visible.reduce((sum,row) => sum + Number(row.amount || 0),0)

  async function save(event) {
    event.preventDefault()
    const amount = Number(form.amount)
    if (!workspaceId || !form.description.trim() || !Number.isFinite(amount) || amount <= 0) {
      setError('Enter a description and a valid amount greater than zero.')
      return
    }
    setSaving(true)
    setError('')
    const payload = {...form,workspace_id:workspaceId,amount,created_by:currentUserId || null,payee:form.payee.trim() || null,reference:form.reference.trim() || null,notes:form.notes.trim() || null}
    const result = await supabase.from('expense_records').insert(payload)
    if (result.error) setError(result.error.message)
    else {
      setShowForm(false)
      setForm({expense_date:today(),category:'Travel and fuel',description:'',payee:'',amount:'',payment_method:'upi',reference:'',notes:''})
      await load()
      onRefresh?.()
    }
    setSaving(false)
  }

  return <section className="finance-screen">
    <header className="finance-heading">
      <div><span className="admin-eyebrow">FINANCE & OPERATIONS</span><h2>Expense management</h2><p>Track operating costs, therapist fees and consultant payments separately from patient collections.</p></div>
      <div className="finance-heading-actions"><button type="button" className="admin-mini" onClick={load} disabled={loading}><RefreshCw size={15}/> Refresh</button><button type="button" className="admin-primary" onClick={() => setShowForm(value => !value)}><Plus size={16}/> Record expense</button></div>
    </header>

    <div className="finance-total"><Wallet/><div><small>Expenses in selected period</small><strong>{money(total)}</strong><span>{visible.length} transactions</span></div></div>
    {error && <div className="admin-notice" role="alert">{error}</div>}

    {showForm && <form className="finance-form" onSubmit={save}>
      <h3>New expense</h3>
      <div className="finance-fields">
        <label>Date<input type="date" required value={form.expense_date} onChange={event => setForm({...form,expense_date:event.target.value})}/></label>
        <label>Category<select value={form.category} onChange={event => setForm({...form,category:event.target.value})}>{categories.map(category => <option key={category}>{category}</option>)}</select></label>
        <label>Description<input required maxLength="180" value={form.description} onChange={event => setForm({...form,description:event.target.value})} placeholder="e.g. Fuel for home visits"/></label>
        <label>Amount (₹)<input type="number" min="0.01" step="0.01" required value={form.amount} onChange={event => setForm({...form,amount:event.target.value})}/></label>
        <label>Paid to / provider<input maxLength="120" value={form.payee} onChange={event => setForm({...form,payee:event.target.value})} placeholder="Name or vendor"/></label>
        <label>Payment method<select value={form.payment_method} onChange={event => setForm({...form,payment_method:event.target.value})}>{['cash','upi','bank_transfer','card','other'].map(method => <option key={method} value={method}>{method.replace('_',' ')}</option>)}</select></label>
        <label>Reference / transaction ID<input maxLength="120" value={form.reference} onChange={event => setForm({...form,reference:event.target.value})}/></label>
        <label className="finance-wide">Notes<textarea rows="2" maxLength="1000" value={form.notes} onChange={event => setForm({...form,notes:event.target.value})}/></label>
      </div>
      <div className="finance-footer"><button type="button" className="admin-mini" onClick={() => setShowForm(false)}>Cancel</button><button className="admin-primary" disabled={saving}>{saving ? 'Saving…' : 'Save expense'}</button></div>
    </form>}

    <div className="finance-toolbar">
      <div className="admin-search"><Search size={16}/><input value={query} onChange={event => setQuery(event.target.value)} placeholder="Search category, payee or description"/></div>
      <select className="appt-filter" value={period} onChange={event => setPeriod(event.target.value)}><option value="month">This month</option><option value="last">Last month</option><option value="year">This year</option><option value="all">All time</option></select>
      <button type="button" className="admin-mini" onClick={() => window.print()}><Printer size={15}/> Print</button>
    </div>

    <div className="finance-table"><table className="admin-table">
      <thead><tr><th>Date</th><th>Category</th><th>Description</th><th>Paid to</th><th>Method</th><th>Amount</th></tr></thead>
      <tbody>
        {visible.map(row => <tr key={row.id}><td>{new Date(row.expense_date + 'T12:00:00').toLocaleDateString('en-IN')}</td><td>{row.category}</td><td>{row.description}{row.notes && <small>{row.notes}</small>}</td><td>{row.payee || '—'}</td><td>{String(row.payment_method || '').replace('_',' ')}</td><td>{money(row.amount)}</td></tr>)}
        {!loading && !visible.length && <tr><td colSpan="6" className="finance-empty">No expenses recorded for this period.</td></tr>}
        {loading && <tr><td colSpan="6">Loading expense register…</td></tr>}
      </tbody>
    </table></div>
    <p className="finance-note">Use this register for operating expenses. Record physiotherapist and consultant compensation in Clinic management → Provider payouts; do not enter the same payout in both modules. Expenses remain separate from patient collections and session charges.</p>
  </section>
}
