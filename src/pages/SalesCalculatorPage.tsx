import {lazy,Suspense,useEffect,useState} from 'react'
import {Link} from 'react-router-dom'
import {HomeSalesQuick} from '../components/HomeSalesQuick'
import {TrainingSalesScripts} from '../components/TrainingSalesScripts'
import {OperationsAssistant} from '../components/OperationsAssistant'
import {MonthlyGoalPlanner} from '../components/MonthlyGoalPlanner'
import {DetailedSalesTargets} from '../components/ProfileSalesTargets'
import {useAppAccess} from '../components/AppAccess'
import {serviceDay} from '../lib/serviceDay'
import {loadTenantData} from '../lib/tenant'

const SalesTargetSetup=lazy(()=>import('./SalesTargetsPage').then(module=>({default:module.SalesTargetsPage})))

export function SalesCalculatorPage(){
 const access=useAppAccess()
 const [location,setLocation]=useState('')
 const [error,setError]=useState('')
 const [opened,setOpened]=useState({setup:false,advanced:false})
 const [setupDate,setSetupDate]=useState(serviceDay)
 const canCalculate=access.can('home','targets')
 const canManage=(access.manager||access.admin)&&access.can('settings','sales')

 useEffect(()=>{
  if(!canCalculate&&!canManage)return
  let live=true
  void loadTenantData().then(tenant=>{
   const id=tenant.locations[0]?.id
   if(!id)throw Error('No active location.')
   if(live)setLocation(id)
  }).catch(e=>{if(live)setError(String(e.message??e))})
  return()=>{live=false}
 },[canCalculate,canManage])

 return <section className="page">
  <Link className="workspace-back" to="/">← Home</Link>
  <h1>Sales targets & plan</h1>
  {!canCalculate&&!canManage&&<p>Sales tools are restricted for your account.</p>}
  {error&&<p role="alert">{error}</p>}
  {(canCalculate||canManage)&&!location&&!error&&<p role="status">Loading sales tools…</p>}
  {location&&canCalculate&&<HomeSalesQuick key={location} location={location} defaultScope={access.manager||access.admin?'team':'individual'}/>}
  {location&&canManage&&<details onToggle={event=>{
   if(!event.currentTarget.open||opened.setup)return
   setSetupDate(serviceDay())
   setOpened(previous=>({...previous,setup:true}))
  }}>
   <summary>Adjust team and employee sales targets</summary>
   {opened.setup&&<Suspense fallback={<p role="status">Loading sales target setup…</p>}>
    <SalesTargetSetup key={location+setupDate} initialDate={setupDate} locationId={location}/>
   </Suspense>}
  </details>}
  {location&&(canCalculate||canManage)&&<details onToggle={event=>{
   if(event.currentTarget.open&&!opened.advanced)setOpened(previous=>({...previous,advanced:true}))
  }}>
   <summary>Detailed calculator, coaching & monthly progress</summary>
   {opened.advanced&&<>
    {canCalculate&&<>
     <DetailedSalesTargets location={location}/>
     <TrainingSalesScripts key={location} location={location}/>
     <OperationsAssistant location={location} day={serviceDay()} kind="sales"/>
    </>}
    {canManage&&<MonthlyGoalPlanner location={location}/>}
   </>}
  </details>}
 </section>
}
