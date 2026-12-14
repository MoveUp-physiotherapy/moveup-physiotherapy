import { useEffect, useMemo, useState } from 'react'
import { supabase } from './lib/supabase'
import { calculateInvoiceTotals, getPackageUsage, summarizeCashflow, DEFAULT_STAFF_PERMISSIONS, getPeriodBounds, isWithinPeriod, clinicDateKey } from './lib/clinicCrm.js'
import { Plus, RefreshCw, Search, Printer, Wallet, FileText, Dumbbell, Users, Package, TrendingUp, CheckCircle2, XCircle, CalendarDays } from 'lucide-react'

const money = value => '₹' + Number(value || 0).toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2})
const today = () => new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'})
const dateText = value => value ? new Date(value + (String(value).length===10?'T12:00:00':'')).toLocaleDateString('en-IN') : '—'
const staffCapabilities = [
  ['manage_patients','Manage patients'],['manage_appointments','Manage appointments'],['manage_billing','Billing and packages'],
  ['manage_clinical','Clinical records'],['manage_exercises','Exercise prescriptions'],['view_reports','View reports']
]
const blankExercise = {exercise_name:'',category:'Strengthening',body_region:'',equipment:'Body weight',setup_instructions:'',exercise_instructions:'',dosage_guidance:'',precautions:'',demonstration_url:''}
const defaultPermissions = DEFAULT_STAFF_PERMISSIONS

function PrintDocument({kind,record,patient,clinic,staffName,invoice}) {
  if (!record) return null
  const brand = clinic?.clinic_name || 'MoveUp Physiotherapy'
  const address = clinic?.address || ''
  const phone = clinic?.phone || ''
  const items = record.line_items || record.exercise_items || []
  return <div className="crm-print-document">
    <header className="crm-print-head"><div><h1>{brand}</h1>{address&&<p>{address}</p>}{phone&&<p>{phone}</p>}{clinic?.registration_number&&<p>Registration No.: {clinic.registration_number}</p>}</div><div className="crm-print-kind">{kind==='invoice'?'SERVICE INVOICE':kind==='receipt'?'PAYMENT RECEIPT':'HOME EXERCISE PROGRAM'}</div></header>
    {kind==='invoice'&&<><div className="crm-print-meta"><div><small>Invoice number</small><strong>{record.invoice_number}</strong><small>Invoice date</small><strong>{dateText(record.invoice_date)}</strong>{record.due_date&&<><small>Due date</small><strong>{dateText(record.due_date)}</strong></>}</div><div><small>Bill to</small><strong>{patient?.full_name||'Patient'}</strong><span>{patient?.phone||''}</span><span>{patient?.address||''}</span></div></div><table><thead><tr><th>Description</th><th>Qty</th><th>Rate</th><th>Amount</th></tr></thead><tbody>{items.map((x,i)=><tr key={i}><td>{x.description||x.exercise_name}</td><td>{x.quantity||1}</td><td>{money(x.rate||0)}</td><td>{money((Number(x.quantity||1)*Number(x.rate||0)))}</td></tr>)}</tbody></table><div className="crm-print-total"><p>Subtotal <strong>{money(record.subtotal)}</strong></p>{Number(record.tax_rate)>0&&<p>Tax ({record.tax_rate}%) <strong>{money(record.tax_amount)}</strong></p>}<p className="grand">Total <strong>{money(record.total)}</strong></p></div>{record.notes&&<p>{record.notes}</p>}</>}
    {kind==='receipt'&&<div className="crm-print-meta"><div><small>Receipt reference</small><strong>{String(record.id).slice(0,8).toUpperCase()}</strong><small>Date received</small><strong>{new Date(record.payment_date).toLocaleString('en-IN')}</strong></div><div><small>Received from</small><strong>{patient?.full_name||'Patient'}</strong><span>{patient?.phone||''}</span></div><div><small>Amount received</small><strong className="crm-print-receipt-amount">{money(record.amount)}</strong><small>Payment method</small><strong>{String(record.payment_method||'').replace('_',' ').toUpperCase()}</strong>{record.transaction_reference&&<><small>Transaction reference</small><strong>{record.transaction_reference}</strong></>}{invoice&&<><small>Invoice number</small><strong>{invoice.invoice_number}</strong></>}</div></div>}
    {kind==='exercise'&&<><div className="crm-print-meta"><div><small>Patient</small><strong>{patient?.full_name||'Patient'}</strong><small>Program</small><strong>{record.title}</strong><small>Start date</small><strong>{dateText(record.start_date)}</strong>{record.review_date&&<><small>Review date</small><strong>{dateText(record.review_date)}</strong></>}</div><div><small>Prescribed by</small><strong>{staffName||'MoveUp Physiotherapist'}</strong><small>Frequency</small><strong>{record.frequency||'As advised'}</strong></div></div><div className="crm-print-exercises">{items.map((x,i)=><article key={i}><h3>{i+1}. {x.exercise_name}</h3>{x.setup_instructions&&<p><b>Set-up:</b> {x.setup_instructions}</p>}<p>{x.exercise_instructions||x.instructions}</p>{x.dosage_guidance&&<p><b>Dosage guidance:</b> {x.dosage_guidance}</p>}<div className="crm-print-dosage">{[['Sets',x.sets],['Repetitions',x.repetitions],['Hold',x.hold],['Tempo',x.tempo],['Frequency',x.frequency],['Equipment',x.equipment]].filter(y=>y[1]).map(y=><span key={y[0]}><b>{y[0]}:</b> {y[1]}</span>)}</div>{x.precautions&&<p><b>Precautions:</b> {x.precautions}</p>}{x.demonstration_url&&<p>Demonstration: {x.demonstration_url}</p>}</article>)}</div>{record.patient_instructions&&<p><b>Patient instructions:</b> {record.patient_instructions}</p>}</>}
    <footer className="crm-print-footer"><span>Prepared by {staffName||'MoveUp Physiotherapy'}</span><span>MoveUp · Professional care, closer to home</span></footer>
  </div>
}

export default function ClinicCrmModules({workspaceId,userId,role,clinicSettings}) {
  const [tab,setTab]=useState('packages')
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [notice,setNotice]=useState('')
  const [query,setQuery]=useState('')
  const [period,setPeriod]=useState('month')
  const [patients,setPatients]=useState([])
  const [staff,setStaff]=useState([])
  const [permissions,setPermissions]=useState([])
  const [packages,setPackages]=useState([])
  const [allocations,setAllocations]=useState([])
  const [sessions,setSessions]=useState([])
  const [payments,setPayments]=useState([])
  const [invoices,setInvoices]=useState([])
  const [library,setLibrary]=useState([])
  const [prescriptions,setPrescriptions]=useState([])
  const [payouts,setPayouts]=useState([])
  const [expenses,setExpenses]=useState([])
  const [packageForm,setPackageForm]=useState({patient_id:'',package_name:'10-session physiotherapy package',total_sessions:'10',package_price:'',valid_until:'',amount_received:'',payment_method:'upi',transaction_reference:'',notes:''})
  const [invoiceForm,setInvoiceForm]=useState({patient_id:'',invoice_date:today(),due_date:'',tax_rate:'0',notes:'',line_items:[{description:'Physiotherapy service',quantity:'1',rate:''}]})
  const [exerciseForm,setExerciseForm]=useState(blankExercise)
  const [prescriptionForm,setPrescriptionForm]=useState({patient_id:'',title:'Home exercise program',frequency:'As prescribed by treating physiotherapist',start_date:today(),review_date:'',patient_instructions:'',items:[]})
  const [selectedExercise,setSelectedExercise]=useState('')
  const [payoutForm,setPayoutForm]=useState({provider_profile_id:'',provider_name:'',session_record_id:'',payout_date:today(),amount:'',notes:''})
  const [editingPermissions,setEditingPermissions]=useState({})
  const [printRecord,setPrintRecord]=useState(null)

  const isAdmin=role==='admin'
  const currentPermission=permissions.find(x=>x.user_id===userId)?.permissions||defaultPermissions
  const canBilling=isAdmin||(currentPermission.manage_billing===true&&currentPermission.manage_patients===true)
  const canExercises=isAdmin||(currentPermission.manage_exercises===true&&currentPermission.manage_patients===true)
  const canReports=isAdmin||(currentPermission.view_reports===true&&['manage_patients','manage_appointments','manage_clinical','manage_billing'].every(key=>currentPermission[key]===true))
  const canStaff=isAdmin
  const allowedTabs=[
    ...(canBilling?['packages','invoices']:[]),
    ...(canExercises?['exercises']:[]),
    ...(canStaff?['staff','payouts']:[]),
    ...(canReports?['analytics']:[])
  ]
  useEffect(()=>{if(allowedTabs.length&&!allowedTabs.includes(tab))setTab(allowedTabs[0])},[allowedTabs.join('|'),tab])

  async function load() {
    if(!workspaceId)return
    setBusy(true);setError('')
    const empty=()=>Promise.resolve({data:[],error:null})
    const canLoadPatients=isAdmin||canBilling||canExercises||canReports
    const canLoadProfiles=isAdmin||canExercises||canReports
    const canLoadCollections=canBilling||canReports
    const canLoadAnalytics=isAdmin||canReports
    const results=await Promise.all([
      canLoadPatients?supabase.from('patients').select('id,full_name,phone,address,assigned_therapist').eq('workspace_id',workspaceId).order('full_name').limit(2000):empty(),
      canLoadProfiles?supabase.from('profiles').select('id,full_name,phone,role,is_active,workspace_id').eq('workspace_id',workspaceId).in('role',['admin','physiotherapist']).order('full_name'):empty(),
      supabase.from('staff_permissions').select('*').eq('workspace_id',workspaceId),
      canBilling?supabase.from('patient_packages').select('*').eq('workspace_id',workspaceId).order('purchased_at',{ascending:false}).limit(2000):empty(),
      canBilling?supabase.from('payment_allocations').select('*').eq('workspace_id',workspaceId).limit(5000):empty(),
      canLoadAnalytics?supabase.from('session_records').select('id,patient_id,therapist_id,session_date,session_charge,billing_status,patient_package_id').eq('workspace_id',workspaceId).order('session_date',{ascending:false}).limit(5000):empty(),
      canLoadCollections?supabase.from('payments').select('*').eq('workspace_id',workspaceId).order('payment_date',{ascending:false}).limit(5000):empty(),
      canBilling?supabase.from('invoice_records').select('*').eq('workspace_id',workspaceId).order('invoice_date',{ascending:false}).limit(2000):empty(),
      canExercises?supabase.from('exercise_library').select('*').eq('workspace_id',workspaceId).order('exercise_name').limit(1000):empty(),
      canExercises?supabase.from('exercise_prescriptions').select('*').eq('workspace_id',workspaceId).order('created_at',{ascending:false}).limit(3000):empty(),
      canLoadAnalytics?supabase.from('provider_payouts').select('*').eq('workspace_id',workspaceId).order('payout_date',{ascending:false}).limit(3000):empty(),
      canLoadAnalytics?supabase.from('expense_records').select('*').eq('workspace_id',workspaceId).order('expense_date',{ascending:false}).limit(3000):empty()
    ])
    const names=['patients','staff','staff permissions','packages','payment allocations','sessions','payments','invoices','exercise library','exercise prescriptions','provider payouts','expenses']
    const failed=results.map((r,i)=>r.error?names[i]+': '+r.error.message:null).filter(Boolean)
    if(failed.length) setError(failed.join(' · '))
    if(results[0].data)setPatients(results[0].data)
    if(results[1].data)setStaff(results[1].data)
    if(results[2].data)setPermissions(results[2].data)
    if(results[3].data)setPackages(results[3].data)
    if(results[4].data)setAllocations(results[4].data)
    if(results[5].data)setSessions(results[5].data)
    if(results[6].data)setPayments(results[6].data)
    if(results[7].data)setInvoices(results[7].data)
    if(results[8].data)setLibrary(results[8].data)
    if(results[9].data)setPrescriptions(results[9].data)
    if(results[10].data)setPayouts(results[10].data)
    if(results[11].data)setExpenses(results[11].data)
    setBusy(false)
  }
  useEffect(()=>{load()},[workspaceId])

  const patientById=useMemo(()=>new Map(patients.map(x=>[x.id,x])),[patients])
  const staffById=useMemo(()=>new Map(staff.map(x=>[x.id,x])),[staff])
  const packagesWithBalance=useMemo(()=>packages.map(p=>({...p,...getPackageUsage(p,sessions,today()),paid:allocations.filter(a=>a.patient_package_id===p.id).reduce((sum,a)=>sum+(payments.find(pay=>pay.id===a.payment_id&&pay.status==='completed')?Number(a.allocated_amount):0),0)})),[packages,sessions,allocations,payments])
  const filteredPackages=packagesWithBalance.filter(p=>{const pt=patientById.get(p.patient_id);return !query||[p.package_name,pt?.full_name,pt?.phone].some(v=>String(v||'').toLowerCase().includes(query.toLowerCase()))})
  const filteredInvoices=invoices.filter(i=>{const p=patientById.get(i.patient_id);return !query||[i.invoice_number,p?.full_name,p?.phone].some(v=>String(v||'').toLowerCase().includes(query.toLowerCase()))})
  const filteredLibrary=library.filter(x=>!query||[x.exercise_name,x.body_region,x.category].some(v=>String(v||'').toLowerCase().includes(query.toLowerCase())))
  const filteredPayouts=payouts.filter(x=>!query||[x.provider_name,x.notes,x.status].some(v=>String(v||'').toLowerCase().includes(query.toLowerCase())))
  const activePackages=packagesWithBalance.filter(x=>x.status==='active'&&x.remaining>0&&(!x.valid_until||x.valid_until>=today()))


  function print(kind,record) {setPrintRecord({kind,record});window.setTimeout(()=>window.print(),250)}
  function addInvoiceLine(){setInvoiceForm(f=>({...f,line_items:[...f.line_items,{description:'',quantity:'1',rate:''}]}))}
  function updateInvoiceLine(index,key,value){setInvoiceForm(f=>({...f,line_items:f.line_items.map((x,i)=>i===index?{...x,[key]:value}:x)}))}
  const invoiceCalculation=calculateInvoiceTotals(invoiceForm.line_items,invoiceForm.tax_rate)
  const invoiceSubtotal=invoiceCalculation.subtotal
  const invoiceTax=invoiceCalculation.taxAmount
  const invoiceTotal=invoiceCalculation.total

  async function createPackage(event){
    event.preventDefault();setBusy(true);setError('');setNotice('')
    const count=Number(packageForm.total_sessions),price=Number(packageForm.package_price),received=Number(packageForm.amount_received||0)
    if(!packageForm.patient_id||!packageForm.package_name.trim()||!Number.isInteger(count)||count<1||!Number.isFinite(price)||price<=0||!Number.isFinite(received)||received<0||received>price){setError('Check patient, package name, session count, package price and amount received.');setBusy(false);return}
    if(packageForm.valid_until&&packageForm.valid_until<today()){setError('Package validity date cannot be in the past.');setBusy(false);return}
    const result=await supabase.rpc('create_patient_package_purchase',{
      p_patient_id:packageForm.patient_id,
      p_package_name:packageForm.package_name.trim(),
      p_total_sessions:count,
      p_package_price:price,
      p_valid_until:packageForm.valid_until||null,
      p_amount_received:received,
      p_payment_method:packageForm.payment_method,
      p_transaction_reference:packageForm.transaction_reference.trim()||null,
      p_notes:packageForm.notes.trim()||null
    })
    if(result.error){setError(result.error.message);setBusy(false);return}
    setPackageForm({patient_id:'',package_name:'10-session physiotherapy package',total_sessions:'10',package_price:'',valid_until:'',amount_received:'',payment_method:'upi',transaction_reference:'',notes:''})
    await load()
    setNotice('Package and any payment allocation were saved atomically. Completed visits will consume the oldest valid active package.')
    setBusy(false)
  }

  async function createInvoice(event){
    event.preventDefault();setBusy(true);setError('')
    const validLines=invoiceCalculation.items
    if(!invoiceForm.patient_id||!validLines.length){setError('Select a patient and add at least one valid invoice item with a quantity and rate.');setBusy(false);return}
    const taxRate=invoiceCalculation.taxRate,subtotal=invoiceCalculation.subtotal,taxAmount=invoiceCalculation.taxAmount
    const suffix=window.crypto?.randomUUID?.().replace(/-/g,'').slice(0,8).toUpperCase()||Math.random().toString(36).slice(2,10).toUpperCase()
    const invoiceNumber='MU-'+today().replace(/-/g,'')+'-'+suffix
    const result=await supabase.from('invoice_records').insert({workspace_id:workspaceId,patient_id:invoiceForm.patient_id,invoice_number:invoiceNumber,invoice_date:invoiceForm.invoice_date,due_date:invoiceForm.due_date||null,status:'issued',line_items:validLines,subtotal,tax_rate:taxRate,tax_amount:taxAmount,total:subtotal+taxAmount,notes:invoiceForm.notes.trim()||null,created_by:userId}).select('*').single()
    if(result.error)setError(result.error.message)
    else{setInvoices(v=>[result.data,...v]);setNotice('Invoice '+invoiceNumber+' issued. Print to PDF or paper from the invoice list.');setInvoiceForm({patient_id:'',invoice_date:today(),due_date:'',tax_rate:'0',notes:'',line_items:[{description:'Physiotherapy service',quantity:'1',rate:''}]})}
    setBusy(false)
  }

  async function updateInvoiceStatus(row,status){
    const result=await supabase.from('invoice_records').update({status,updated_at:new Date().toISOString()}).eq('id',row.id)
    if(result.error)setError(result.error.message);else{setInvoices(v=>v.map(x=>x.id===row.id?{...x,status}:x));setNotice('Invoice status updated to '+status+'.')}
  }
  async function recordInvoicePayment(row){
    const method=window.prompt('Payment method: cash, upi, bank_transfer, card or other','upi')
    if(method===null)return
    if(!['cash','upi','bank_transfer','card','other'].includes(method.trim())){setError('Choose a supported payment method.');return}
    const reference=window.prompt('Transaction reference (optional):','')
    setBusy(true);setError('')
    const result=await supabase.rpc('record_invoice_payment',{p_invoice_id:row.id,p_payment_method:method.trim(),p_reference:reference?.trim()||null})
    if(result.error)setError(result.error.message)
    else{setNotice('Invoice '+row.invoice_number+' settled. The full payment has been added to patient collections and the receipt register.');await load()}
    setBusy(false)
  }

  async function createExercise(event){
    event.preventDefault();setBusy(true);setError('')
    if(!exerciseForm.exercise_name.trim()||!exerciseForm.exercise_instructions.trim()){setError('Exercise name and instructions are required.');setBusy(false);return}
    const result=await supabase.from('exercise_library').insert({...exerciseForm,workspace_id:workspaceId,created_by:userId,demonstration_url:exerciseForm.demonstration_url.trim()||null}).select('*').single()
    if(result.error)setError(result.error.message);else{setLibrary(v=>[...v,result.data].sort((a,b)=>a.exercise_name.localeCompare(b.exercise_name)));setExerciseForm(blankExercise);setNotice('Exercise added to the MoveUp library.')}
    setBusy(false)
  }

  function addPrescriptionExercise(){
    const exercise=library.find(x=>x.id===selectedExercise)
    if(!exercise)return
    setPrescriptionForm(f=>({...f,items:[...f.items,{library_id:exercise.id,exercise_name:exercise.exercise_name,body_region:exercise.body_region,equipment:exercise.equipment,exercise_instructions:exercise.exercise_instructions,setup_instructions:exercise.setup_instructions,dosage_guidance:exercise.dosage_guidance,precautions:exercise.precautions,demonstration_url:exercise.demonstration_url,sets:'',repetitions:'',hold:'',tempo:'',frequency:''}]}))
    setSelectedExercise('')
  }
  function editPrescriptionItem(index,key,value){setPrescriptionForm(f=>({...f,items:f.items.map((x,i)=>i===index?{...x,[key]:value}:x)}))}
  async function createPrescription(event){
    event.preventDefault();setBusy(true);setError('')
    if(!prescriptionForm.patient_id||!prescriptionForm.title.trim()||!prescriptionForm.items.length){setError('Select a patient, title and at least one exercise.');setBusy(false);return}
    const result=await supabase.from('exercise_prescriptions').insert({workspace_id:workspaceId,patient_id:prescriptionForm.patient_id,therapist_id:userId,title:prescriptionForm.title.trim(),exercise_items:prescriptionForm.items,frequency:prescriptionForm.frequency,start_date:prescriptionForm.start_date,review_date:prescriptionForm.review_date||null,patient_instructions:prescriptionForm.patient_instructions.trim()||null,status:'active'}).select('*').single()
    if(result.error)setError(result.error.message);else{setPrescriptions(v=>[result.data,...v]);setNotice('Home exercise program saved. Use Print / Save as PDF to share it with the patient.');setPrescriptionForm({patient_id:'',title:'Home exercise program',frequency:'As prescribed by treating physiotherapist',start_date:today(),review_date:'',patient_instructions:'',items:[]})}
    setBusy(false)
  }

  async function saveStaffPermissions(member){
    const value=editingPermissions[member.id]||permissions.find(x=>x.user_id===member.id)?.permissions||defaultPermissions
    const result=await supabase.from('staff_permissions').upsert({workspace_id:workspaceId,user_id:member.id,permissions:value,updated_by:userId,updated_at:new Date().toISOString()},{onConflict:'workspace_id,user_id'})
    if(result.error)setError(result.error.message);else{setPermissions(v=>[...v.filter(x=>x.user_id!==member.id),{workspace_id:workspaceId,user_id:member.id,permissions:value}]);setNotice('Permissions updated for '+member.full_name+'.')}
  }
  async function setStaffActive(member,isActive){
    if(member.id===userId&&!isActive){setError('You cannot deactivate your own signed-in account.');return}
    if(!window.confirm((isActive?'Activate ':'Deactivate ')+member.full_name+'?'))return
    const result=await supabase.from('profiles').update({is_active:isActive,updated_at:new Date().toISOString()}).eq('id',member.id).eq('workspace_id',workspaceId)
    if(result.error)setError(result.error.message);else{setStaff(v=>v.map(x=>x.id===member.id?{...x,is_active:isActive}:x));setNotice(member.full_name+' '+(isActive?'activated':'deactivated')+'.')}
  }

  async function createPayout(event){
    event.preventDefault();setBusy(true);setError('')
    const amount=Number(payoutForm.amount),provider=staff.find(x=>x.id===payoutForm.provider_profile_id)
    const name=(provider?.full_name||payoutForm.provider_name).trim()
    if(!name||!Number.isFinite(amount)||amount<=0){setError('Enter a provider name and payout amount above zero.');setBusy(false);return}
    const result=await supabase.from('provider_payouts').insert({workspace_id:workspaceId,provider_profile_id:provider?.id||null,provider_name:name,session_record_id:payoutForm.session_record_id||null,payout_date:payoutForm.payout_date,amount,status:'pending',notes:payoutForm.notes.trim()||null,created_by:userId}).select('*').single()
    if(result.error)setError(result.error.message);else{setPayouts(v=>[result.data,...v]);setPayoutForm({provider_profile_id:'',provider_name:'',session_record_id:'',payout_date:today(),amount:'',notes:''});setNotice('Provider fee added to the payout ledger.')}
    setBusy(false)
  }
  async function markPayoutPaid(row){
    const method=window.prompt('Payment method: cash, upi, bank_transfer, card or other','upi')
    if(method===null)return
    if(!['cash','upi','bank_transfer','card','other'].includes(method.trim())){setError('Choose a supported payment method.');return}
    const reference=window.prompt('Transaction reference (optional):','')
    const result=await supabase.from('provider_payouts').update({status:'paid',payment_method:method.trim(),transaction_reference:reference?.trim()||null,paid_at:new Date().toISOString(),paid_by:userId,updated_at:new Date().toISOString()}).eq('id',row.id)
    if(result.error)setError(result.error.message);else{setPayouts(v=>v.map(x=>x.id===row.id?{...x,status:'paid',payment_method:method.trim(),transaction_reference:reference?.trim()||null,paid_at:new Date().toISOString()}:x));setNotice('Provider payout marked as paid.')}
  }

  const financeBounds=getPeriodBounds(period,new Date(),clinicSettings?.timezone||'Asia/Kolkata')
  const inFinancePeriod=value=>isWithinPeriod(value,financeBounds,clinicSettings?.timezone||'Asia/Kolkata')
  const periodPayments=payments.filter(x=>x.status==='completed'&&inFinancePeriod(x.payment_date))
  const periodSessions=sessions.filter(x=>inFinancePeriod(x.session_date))
  const periodExpenses=expenses.filter(x=>inFinancePeriod(x.expense_date)&&!['Therapist fee','Consultant fee','Staff salary'].includes(x.category))
  const periodPayouts=payouts.filter(x=>inFinancePeriod(x.payout_date))
  const financialSummary=summarizeCashflow({payments:periodPayments,expenses:periodExpenses,payouts:periodPayouts,sessions:periodSessions})
  const collected=financialSummary.collected
  const charged=financialSummary.sessionCharges
  const expenseTotal=financialSummary.operatingExpenses
  const paidPayouts=financialSummary.paidPayouts
  const pendingPayouts=financialSummary.pendingPayouts
  const netCash=financialSummary.netCashMovement
  const monthlyRows=useMemo(()=>{
    const m=new Map()
    const add=(date,key,value)=>{const month=clinicDateKey(date,clinicSettings?.timezone||'Asia/Kolkata').slice(0,7);if(!month)return;const x=m.get(month)||{month,revenue:0,expenses:0,payouts:0};x[key]+=value;m.set(month,x)}
    const currentMonthKey=clinicDateKey(new Date(),clinicSettings?.timezone||'Asia/Kolkata').slice(0,7)
    const [currentYear,currentMonth]=currentMonthKey.split('-').map(Number)
    const cutoffKey=new Date(Date.UTC(currentYear,currentMonth-12,1)).toISOString().slice(0,7)
    payments.filter(x=>x.status==='completed').forEach(x=>add(x.payment_date,'revenue',Number(x.amount||0)))
    expenses.filter(x=>!['Therapist fee','Consultant fee','Staff salary'].includes(x.category)).forEach(x=>add(x.expense_date,'expenses',Number(x.amount||0)))
    payouts.filter(x=>x.status==='paid').forEach(x=>add(x.payout_date,'payouts',Number(x.amount||0)))
    return [...m.values()].filter(x=>x.month>=cutoffKey).sort((a,b)=>b.month.localeCompare(a.month))
  },[payments,expenses,payouts,clinicSettings?.timezone])

  const printedPatient=printRecord?patientById.get(printRecord.record.patient_id):null
  const printedInvoice=printRecord?.kind==='receipt'&&printRecord.record.invoice_id?invoices.find(x=>x.id===printRecord.record.invoice_id):null
  const printedStaffName=printRecord?.kind==='exercise'?staffById.get(printRecord.record.therapist_id)?.full_name:''
  return <section className="clinic-crm-modules">
    <div className="crm-modules-heading"><div><span className="admin-eyebrow">MOVEUP PRACTICE MANAGEMENT</span><h2>Clinic management</h2><p>Packages, billing, home exercise programs, team access and financial performance.</p></div><button type="button" className="admin-mini" onClick={load} disabled={busy}><RefreshCw size={15}/> Refresh data</button></div>
    <nav className="crm-module-tabs" aria-label="Clinic management modules">
      {allowedTabs.map(key=><button type="button" key={key} className={tab===key?'active':''} onClick={()=>{setTab(key);setQuery('');setError('');setNotice('')}}>{({packages:'Packages',invoices:'Invoices & receipts',exercises:'Exercise programs',staff:'Team & permissions',payouts:'Provider payouts',analytics:'Business analytics'})[key]}</button>)}
    </nav>
    {error&&<div className="admin-notice" role="alert">{error}</div>}
    {notice&&<div className="admin-notice ok" role="status">{notice}</div>}
    {!allowedTabs.length&&<div className="admin-card"><h3>No clinic-management permissions</h3><p>Ask a MoveUp administrator to grant the modules required for your role.</p></div>}

    {tab==='packages'&&canBilling&&<section className="crm-module-panel">
      <div className="crm-panel-heading"><div><h3>Patient packages</h3><p>Package purchases, collected amounts and automatically consumed visit credits.</p></div><span>{packages.length} packages</span></div>
      <form className="crm-form" onSubmit={createPackage}>
        <label>Patient<select required value={packageForm.patient_id} onChange={e=>setPackageForm({...packageForm,patient_id:e.target.value})}><option value="">Select patient</option>{patients.map(p=><option key={p.id} value={p.id}>{p.full_name} · {p.phone}</option>)}</select></label>
        <label>Package name<input required value={packageForm.package_name} onChange={e=>setPackageForm({...packageForm,package_name:e.target.value})}/></label>
        <label>Total sessions<input type="number" required min="1" step="1" value={packageForm.total_sessions} onChange={e=>setPackageForm({...packageForm,total_sessions:e.target.value})}/></label>
        <label>Package price (₹)<input type="number" required min="0.01" step="0.01" value={packageForm.package_price} onChange={e=>setPackageForm({...packageForm,package_price:e.target.value})}/></label>
        <label>Amount received now (₹)<input type="number" min="0" step="0.01" value={packageForm.amount_received} onChange={e=>setPackageForm({...packageForm,amount_received:e.target.value})}/></label>
        <label>Payment method<select value={packageForm.payment_method} onChange={e=>setPackageForm({...packageForm,payment_method:e.target.value})}><option value="upi">UPI</option><option value="cash">Cash</option><option value="card">Card</option><option value="bank_transfer">Bank transfer</option><option value="other">Other</option></select></label>
        <label>Valid until<input type="date" value={packageForm.valid_until} onChange={e=>setPackageForm({...packageForm,valid_until:e.target.value})}/></label>
        <label>Transaction reference<input value={packageForm.transaction_reference} onChange={e=>setPackageForm({...packageForm,transaction_reference:e.target.value})}/></label>
        <label className="crm-wide">Notes<input value={packageForm.notes} onChange={e=>setPackageForm({...packageForm,notes:e.target.value})}/></label>
        <div className="crm-form-actions"><button className="admin-primary" disabled={busy}><Plus size={15}/> Create package</button></div>
      </form>
      <div className="crm-list-tools"><div className="admin-search"><Search size={15}/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search patient or package"/></div></div>
      <div className="crm-table-wrap"><table className="admin-table"><thead><tr><th>Patient</th><th>Package</th><th>Purchased</th><th>Sessions</th><th>Collected</th><th>Status</th></tr></thead><tbody>
        {filteredPackages.map(p=><tr key={p.id}><td>{patientById.get(p.patient_id)?.full_name||'Patient'}<small>{patientById.get(p.patient_id)?.phone||''}</small></td><td>{p.package_name}<small>{p.valid_until?'Valid to '+dateText(p.valid_until):'No expiry date'}</small></td><td>{dateText(String(p.purchased_at||'').slice(0,10))}</td><td><b>{p.remaining}</b> / {p.total_sessions} remaining<small>{p.used} consumed</small></td><td>{money(p.paid)} / {money(p.package_price)}</td><td><span className={'crm-status '+(p.status==='active'&&p.remaining>0?'good':'muted')}>{p.valid_until&&p.valid_until<today()?'Expired':p.status}</span></td></tr>)}
        {!filteredPackages.length&&<tr><td colSpan="6" className="crm-empty">No packages yet. Create the first package above.</td></tr>}
      </tbody></table></div>
      <p className="crm-footnote">When a completed visit is saved, the database consumes one session from the oldest valid active package for that patient. Undoing a completed visit restores that session credit. Expired, exhausted and inactive packages cannot be consumed.</p>
    </section>}

    {tab==='invoices'&&canBilling&&<section className="crm-module-panel">
      <div className="crm-panel-heading"><div><h3>Invoices & receipts</h3><p>Create branded service invoices and print payment receipts from recorded collections.</p></div><span>{invoices.length} invoices</span></div>
      <form className="crm-form" onSubmit={createInvoice}>
        <label>Patient<select required value={invoiceForm.patient_id} onChange={e=>setInvoiceForm({...invoiceForm,patient_id:e.target.value})}><option value="">Select patient</option>{patients.map(p=><option key={p.id} value={p.id}>{p.full_name} · {p.phone}</option>)}</select></label>
        <label>Invoice date<input type="date" required value={invoiceForm.invoice_date} onChange={e=>setInvoiceForm({...invoiceForm,invoice_date:e.target.value})}/></label>
        <label>Due date<input type="date" value={invoiceForm.due_date} onChange={e=>setInvoiceForm({...invoiceForm,due_date:e.target.value})}/></label>
        <label>Tax rate (%)<input type="number" min="0" max="100" step="0.01" value={invoiceForm.tax_rate} onChange={e=>setInvoiceForm({...invoiceForm,tax_rate:e.target.value})}/></label>
        <div className="crm-wide crm-invoice-lines"><div className="crm-line-head"><strong>Invoice items</strong><button type="button" className="admin-mini" onClick={addInvoiceLine}><Plus size={14}/> Add line</button></div>{invoiceForm.line_items.map((line,index)=><div className="crm-invoice-line" key={index}><input aria-label="Item description" placeholder="Service or item" value={line.description} onChange={e=>updateInvoiceLine(index,'description',e.target.value)}/><input aria-label="Quantity" type="number" min="0.01" step="0.01" value={line.quantity} onChange={e=>updateInvoiceLine(index,'quantity',e.target.value)}/><input aria-label="Rate" type="number" min="0" step="0.01" placeholder="Rate ₹" value={line.rate} onChange={e=>updateInvoiceLine(index,'rate',e.target.value)}/><strong>{money(Number(line.quantity||0)*Number(line.rate||0))}</strong>{invoiceForm.line_items.length>1&&<button type="button" className="crm-remove-line" onClick={()=>setInvoiceForm(f=>({...f,line_items:f.line_items.filter((_,i)=>i!==index)}))}>×</button>}</div>)}</div>
        <label className="crm-wide">Notes<input value={invoiceForm.notes} onChange={e=>setInvoiceForm({...invoiceForm,notes:e.target.value})} placeholder="Payment terms or service note"/></label>
        <div className="crm-invoice-total"><span>Subtotal {money(invoiceSubtotal)}</span><span>Tax {money(invoiceTax)}</span><strong>Total {money(invoiceTotal)}</strong></div>
        <div className="crm-form-actions"><button className="admin-primary" disabled={busy}><FileText size={15}/> Issue invoice</button></div>
      </form>
      <div className="crm-list-tools"><div className="admin-search"><Search size={15}/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search invoice or patient"/></div></div>
      <div className="crm-table-wrap"><table className="admin-table"><thead><tr><th>Invoice</th><th>Patient</th><th>Date</th><th>Total</th><th>Status</th><th>Actions</th></tr></thead><tbody>{filteredInvoices.map(row=><tr key={row.id}><td>{row.invoice_number}</td><td>{patientById.get(row.patient_id)?.full_name||'Patient'}</td><td>{dateText(row.invoice_date)}</td><td>{money(row.total)}</td><td><span className="crm-status">{row.status}</span></td><td className="crm-table-actions"><button type="button" className="admin-mini" onClick={()=>print('invoice',row)}><Printer size={14}/> PDF / Print</button>{row.status==='issued'&&<button type="button" className="admin-mini" onClick={()=>recordInvoicePayment(row)} disabled={busy}>Record full payment</button>}{row.status==='draft'&&<button type="button" className="admin-mini" onClick={()=>updateInvoiceStatus(row,'issued')}>Issue</button>}</td></tr>)}{!filteredInvoices.length&&<tr><td colSpan="6" className="crm-empty">No invoices created yet.</td></tr>}</tbody></table></div>
      <h4 className="crm-subheading">Recent payment receipts</h4>
      <div className="crm-table-wrap"><table className="admin-table"><thead><tr><th>Date</th><th>Patient</th><th>Method</th><th>Reference</th><th>Amount</th><th>Receipt</th></tr></thead><tbody>{payments.filter(x=>x.status==='completed').slice(0,40).map(row=><tr key={row.id}><td>{new Date(row.payment_date).toLocaleDateString('en-IN')}</td><td>{patientById.get(row.patient_id)?.full_name||'Patient'}</td><td>{row.payment_method}</td><td>{row.transaction_reference||'—'}</td><td>{money(row.amount)}</td><td><button type="button" className="admin-mini" onClick={()=>print('receipt',row)}><Printer size={14}/> Print receipt</button></td></tr>)}</tbody></table></div>
      <p className="crm-footnote">Tax is set to zero by default and is configurable per invoice. This tool does not determine GST registration, tax classification or statutory invoice requirements; confirm those settings with your accountant before using invoices as tax invoices.</p>
    </section>}

    {tab==='exercises'&&canExercises&&<section className="crm-module-panel">
      <div className="crm-panel-heading"><div><h3>Exercise library & home programs</h3><p>Build a reusable exercise library and issue patient-specific home exercise programs.</p></div><span>{library.length} exercises</span></div>
      <form className="crm-form" onSubmit={createExercise}>
        <h4 className="crm-subheading crm-wide">Add exercise to library</h4>
        <label>Exercise name<input required value={exerciseForm.exercise_name} onChange={e=>setExerciseForm({...exerciseForm,exercise_name:e.target.value})}/></label>
        <label>Category<input value={exerciseForm.category} onChange={e=>setExerciseForm({...exerciseForm,category:e.target.value})}/></label>
        <label>Body region<input value={exerciseForm.body_region} onChange={e=>setExerciseForm({...exerciseForm,body_region:e.target.value})}/></label>
        <label>Equipment<input value={exerciseForm.equipment} onChange={e=>setExerciseForm({...exerciseForm,equipment:e.target.value})}/></label>
        <label className="crm-wide">Set-up<input value={exerciseForm.setup_instructions} onChange={e=>setExerciseForm({...exerciseForm,setup_instructions:e.target.value})}/></label>
        <label className="crm-wide">Instructions<textarea required rows="2" value={exerciseForm.exercise_instructions} onChange={e=>setExerciseForm({...exerciseForm,exercise_instructions:e.target.value})}/></label>
        <label>Dosage guidance<input value={exerciseForm.dosage_guidance} onChange={e=>setExerciseForm({...exerciseForm,dosage_guidance:e.target.value})} placeholder="e.g. 2–3 sets; clinician to individualise"/></label>
        <label>Precautions<input value={exerciseForm.precautions} onChange={e=>setExerciseForm({...exerciseForm,precautions:e.target.value})}/></label>
        <label className="crm-wide">Demonstration URL<input type="url" value={exerciseForm.demonstration_url} onChange={e=>setExerciseForm({...exerciseForm,demonstration_url:e.target.value})} placeholder="Optional video link"/></label>
        <div className="crm-form-actions"><button className="admin-primary" disabled={busy}><Plus size={15}/> Save library exercise</button></div>
      </form>
      <form className="crm-form crm-prescription-form" onSubmit={createPrescription}>
        <h4 className="crm-subheading crm-wide">Create patient home exercise program</h4>
        <p className="crm-wide crm-footnote">No generic sets or repetitions are prefilled. Enter the dosage, progression and precautions according to the patient’s assessment and response.</p>
        <label>Patient<select required value={prescriptionForm.patient_id} onChange={e=>setPrescriptionForm({...prescriptionForm,patient_id:e.target.value})}><option value="">Select assigned patient</option>{patients.filter(p=>isAdmin||p.assigned_therapist===userId||sessions.some(s=>s.patient_id===p.id&&s.therapist_id===userId)).map(p=><option key={p.id} value={p.id}>{p.full_name}</option>)}</select></label>
        <label>Program title<input required value={prescriptionForm.title} onChange={e=>setPrescriptionForm({...prescriptionForm,title:e.target.value})}/></label>
        <label>Frequency<input value={prescriptionForm.frequency} onChange={e=>setPrescriptionForm({...prescriptionForm,frequency:e.target.value})}/></label>
        <label>Start date<input type="date" value={prescriptionForm.start_date} onChange={e=>setPrescriptionForm({...prescriptionForm,start_date:e.target.value})}/></label>
        <label>Review date<input type="date" value={prescriptionForm.review_date} onChange={e=>setPrescriptionForm({...prescriptionForm,review_date:e.target.value})}/></label>
        <div className="crm-wide crm-add-exercise"><select value={selectedExercise} onChange={e=>setSelectedExercise(e.target.value)}><option value="">Choose exercise from library</option>{library.map(x=><option key={x.id} value={x.id}>{x.exercise_name} · {x.body_region||'General'}</option>)}</select><button type="button" className="admin-mini" onClick={addPrescriptionExercise} disabled={!selectedExercise}><Plus size={14}/> Add exercise</button></div>
        {prescriptionForm.items.map((item,index)=><div className="crm-prescribed-item crm-wide" key={index}><div><b>{index+1}. {item.exercise_name}</b><p>{item.exercise_instructions}</p></div><div className="crm-dose-grid">{[['sets','Sets'],['repetitions','Reps'],['hold','Hold'],['tempo','Tempo'],['frequency','Frequency']].map(([key,label])=><label key={key}>{label}<input value={item[key]||''} onChange={e=>editPrescriptionItem(index,key,e.target.value)}/></label>)}</div><button type="button" className="crm-remove-line" onClick={()=>setPrescriptionForm(f=>({...f,items:f.items.filter((_,i)=>i!==index)}))}>Remove</button></div>)}
        <label className="crm-wide">Patient instructions<textarea rows="2" value={prescriptionForm.patient_instructions} onChange={e=>setPrescriptionForm({...prescriptionForm,patient_instructions:e.target.value})} placeholder="Precautions, symptom response and progression instructions"/></label>
        <div className="crm-form-actions"><button className="admin-primary" disabled={busy||!prescriptionForm.items.length}><Dumbbell size={15}/> Save home program</button></div>
      </form>
      <div className="crm-list-tools"><div className="admin-search"><Search size={15}/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search exercise library"/></div></div>
      <div className="crm-exercise-grid">{filteredLibrary.map(x=><article key={x.id}><span>{x.category||'Exercise'}</span><h4>{x.exercise_name}</h4><small>{x.body_region||'General'} · {x.equipment||'No equipment'}</small><p>{x.exercise_instructions}</p>{x.precautions&&<p><b>Precautions:</b> {x.precautions}</p>}{x.demonstration_url&&<a href={x.demonstration_url} target="_blank" rel="noreferrer">View demonstration ↗</a>}</article>)}</div>
      <h4 className="crm-subheading">Saved patient programs</h4>
      <div className="crm-table-wrap"><table className="admin-table"><thead><tr><th>Patient</th><th>Program</th><th>Start</th><th>Review</th><th>Exercises</th><th>Print</th></tr></thead><tbody>{prescriptions.map(row=><tr key={row.id}><td>{patientById.get(row.patient_id)?.full_name||'Patient'}</td><td>{row.title}<small>{row.status}</small></td><td>{dateText(row.start_date)}</td><td>{dateText(row.review_date)}</td><td>{row.exercise_items?.length||0}</td><td><button type="button" className="admin-mini" onClick={()=>print('exercise',row)}><Printer size={14}/> PDF / Print</button></td></tr>)}{!prescriptions.length&&<tr><td colSpan="6" className="crm-empty">No home programs saved yet.</td></tr>}</tbody></table></div>
      <p className="crm-footnote">Exercise library content is a clinician-managed reference. The treating physiotherapist must individualise dosage, progression, contraindications and precautions before issuing a program.</p>
    </section>}

    {tab==='staff'&&canStaff&&<section className="crm-module-panel">
      <div className="crm-panel-heading"><div><h3>Team & permissions</h3><p>Manage existing staff accounts and control which MoveUp modules each team member can access.</p></div><span>{staff.length} staff accounts</span></div>
      <div className="crm-staff-note">New user invitations are handled by Supabase Authentication, not by storing passwords in this dashboard. Once a login has been created and its profile is assigned to this workspace, it appears here for access management.</div>
      <div className="crm-table-wrap"><table className="admin-table"><thead><tr><th>Team member</th><th>Role</th><th>Account</th><th>Module permissions</th><th>Save</th></tr></thead><tbody>{staff.map(member=>{const saved=permissions.find(x=>x.user_id===member.id)?.permissions||defaultPermissions;const current=editingPermissions[member.id]||saved;return <tr key={member.id}><td><b>{member.full_name}</b><small>{member.phone||'No phone recorded'}</small></td><td>{member.role}</td><td><button type="button" className="admin-mini" onClick={()=>setStaffActive(member,!member.is_active)}>{member.is_active?'Deactivate':'Activate'}</button><small>{member.is_active?'Active':'Inactive'}</small></td><td><div className="crm-permission-list">{staffCapabilities.map(([key,label])=><label key={key}><input type="checkbox" checked={current[key]===true} onChange={e=>setEditingPermissions(v=>({...v,[member.id]:{...current,[key]:e.target.checked}}))}/>{label}</label>)}</div></td><td><button type="button" className="admin-mini" onClick={()=>saveStaffPermissions(member)}>Save permissions</button></td></tr>})}{!staff.length&&<tr><td colSpan="5" className="crm-empty">No staff accounts found.</td></tr>}</tbody></table></div>
      <a className="crm-auth-link" href="https://supabase.com/dashboard/project/hiqvknqtqgbneqoitdtz/auth/users" target="_blank" rel="noreferrer">Open Supabase Auth user management ↗</a>
      <p className="crm-footnote">Administrator access cannot be granted by a staff permission checkbox. Only an existing workspace administrator can change another staff member’s capabilities or activate/deactivate the profile. Business reports require the report switch plus patient, appointment, clinical and billing access because the current reports calculate from those records.</p>
    </section>}

    {tab==='payouts'&&canStaff&&<section className="crm-module-panel">
      <div className="crm-panel-heading"><div><h3>Therapist & consultant payouts</h3><p>Maintain a separate payable ledger for therapist fees, visiting consultants and external providers.</p></div><span>{payouts.length} entries</span></div>
      <form className="crm-form" onSubmit={createPayout}>
        <label>Team member (optional)<select value={payoutForm.provider_profile_id} onChange={e=>{const person=staff.find(x=>x.id===e.target.value);setPayoutForm({...payoutForm,provider_profile_id:e.target.value,provider_name:person?.full_name||payoutForm.provider_name})}}><option value="">External consultant / other</option>{staff.filter(x=>x.role==='physiotherapist').map(x=><option key={x.id} value={x.id}>{x.full_name}</option>)}</select></label>
        <label>External provider name<input value={payoutForm.provider_name} onChange={e=>setPayoutForm({...payoutForm,provider_name:e.target.value})} placeholder="Consultant or provider"/></label>
        <label>Linked completed visit<select value={payoutForm.session_record_id} onChange={e=>setPayoutForm({...payoutForm,session_record_id:e.target.value})}><option value="">Not linked to a visit</option>{sessions.filter(x=>!payouts.some(p=>p.session_record_id===x.id)).map(x=><option key={x.id} value={x.id}>{patientById.get(x.patient_id)?.full_name||'Patient'} · {dateText(String(x.session_date).slice(0,10))} · {staffById.get(x.therapist_id)?.full_name||'Therapist'}</option>)}</select></label>
        <label>Payout date<input type="date" required value={payoutForm.payout_date} onChange={e=>setPayoutForm({...payoutForm,payout_date:e.target.value})}/></label>
        <label>Amount (₹)<input type="number" required min="0.01" step="0.01" value={payoutForm.amount} onChange={e=>setPayoutForm({...payoutForm,amount:e.target.value})}/></label>
        <label className="crm-wide">Notes<input value={payoutForm.notes} onChange={e=>setPayoutForm({...payoutForm,notes:e.target.value})}/></label>
        <div className="crm-form-actions"><button className="admin-primary" disabled={busy}><Plus size={15}/> Add payable</button></div>
      </form>
      <div className="crm-kpis"><article><small>Pending</small><strong>{money(payouts.filter(x=>x.status==='pending').reduce((s,x)=>s+Number(x.amount),0))}</strong></article><article><small>Paid</small><strong>{money(payouts.filter(x=>x.status==='paid').reduce((s,x)=>s+Number(x.amount),0))}</strong></article><article><small>Void</small><strong>{payouts.filter(x=>x.status==='void').length}</strong></article></div>
      <div className="crm-list-tools"><div className="admin-search"><Search size={15}/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search provider or payout"/></div></div>
      <div className="crm-table-wrap"><table className="admin-table"><thead><tr><th>Provider</th><th>Date</th><th>Linked visit</th><th>Amount</th><th>Status</th><th>Action</th></tr></thead><tbody>{filteredPayouts.map(row=><tr key={row.id}><td>{row.provider_name}</td><td>{dateText(row.payout_date)}</td><td>{row.session_record_id?'Visit linked':'Manual / consultant'}</td><td>{money(row.amount)}</td><td><span className="crm-status">{row.status}</span></td><td>{row.status==='pending'&&<button type="button" className="admin-mini" onClick={()=>markPayoutPaid(row)}><CheckCircle2 size={14}/> Mark paid</button>}</td></tr>)}{!filteredPayouts.length&&<tr><td colSpan="6" className="crm-empty">No provider payouts recorded.</td></tr>}</tbody></table></div>
      <p className="crm-footnote">Payout amounts are entered and approved by an administrator. The system does not invent a commission rate or automatically calculate professional fees. A linked completed visit is unique, preventing duplicate session payouts.</p>
    </section>}

    {tab==='analytics'&&canReports&&<section className="crm-module-panel">
      <div className="crm-panel-heading"><div><h3>Business analytics</h3><p>View collections, service charges, operating expenses, provider payouts and net cash movement.</p></div><select className="appt-filter" value={period} onChange={e=>setPeriod(e.target.value)}><option value="month">This month</option><option value="last">Last month</option><option value="year">This year</option><option value="all">All time</option></select></div>
      <div className="crm-kpis crm-kpis-wide"><article><small>Cash collected</small><strong>{money(collected)}</strong><span>Completed payments</span></article><article><small>Session charges</small><strong>{money(charged)}</strong><span>Excludes package-covered / waived visits</span></article><article><small>Operating expenses</small><strong>{money(expenseTotal)}</strong><span>Expense register</span></article><article><small>Provider payouts paid</small><strong>{money(paidPayouts)}</strong><span>Pending: {money(pendingPayouts)}</span></article><article><small>Net cash movement</small><strong className={netCash<0?'negative':''}>{money(netCash)}</strong><span>Collections − expenses − paid provider fees</span></article><article><small>Completed visits</small><strong>{periodSessions.length}</strong><span>Records in selected period</span></article></div>
      <h4 className="crm-subheading">Monthly cash movement · last 12 months</h4>
      <div className="crm-table-wrap"><table className="admin-table"><thead><tr><th>Month</th><th>Collections</th><th>Expenses</th><th>Paid payouts</th><th>Net</th></tr></thead><tbody>{monthlyRows.map(row=><tr key={row.month}><td>{new Date(row.month+'-01T12:00:00').toLocaleDateString('en-IN',{month:'long',year:'numeric'})}</td><td>{money(row.revenue)}</td><td>{money(row.expenses)}</td><td>{money(row.payouts)}</td><td>{money(row.revenue-row.expenses-row.payouts)}</td></tr>)}{!monthlyRows.length&&<tr><td colSpan="5" className="crm-empty">No financial activity for this period.</td></tr>}</tbody></table></div>
      <h4 className="crm-subheading">Therapist activity</h4>
      <div className="crm-table-wrap"><table className="admin-table"><thead><tr><th>Physiotherapist</th><th>Completed visits</th><th>Session charges</th><th>Pending payouts</th><th>Paid payouts</th></tr></thead><tbody>{staff.filter(x=>x.role==='physiotherapist').map(member=>{const rows=periodSessions.filter(x=>x.therapist_id===member.id);const pay=payouts.filter(x=>x.provider_profile_id===member.id&&(!financeStart||x.payout_date>=financeStart));return <tr key={member.id}><td>{member.full_name}</td><td>{rows.length}</td><td>{money(rows.filter(x=>x.billing_status==='billed'||x.billing_status==='unbilled').reduce((s,x)=>s+Number(x.session_charge||0),0))}</td><td>{money(pay.filter(x=>x.status==='pending').reduce((s,x)=>s+Number(x.amount),0))}</td><td>{money(pay.filter(x=>x.status==='paid').reduce((s,x)=>s+Number(x.amount),0))}</td></tr>})}</tbody></table></div>
      <p className="crm-footnote">These are operational cash and activity indicators, not audited accounts or tax returns. Package sales are tracked through their allocated payments and package balances; avoid adding package value a second time as session revenue.</p>
    </section>}

    {printRecord&&<PrintDocument kind={printRecord.kind} record={printRecord.record} patient={printedPatient} clinic={clinicSettings} staffName={printedStaffName} invoice={printedInvoice}/>}
  </section>
}
