import {loadHomeSalesTargets} from '../lib/homeSalesTargets'
import {useEffect,useState} from 'react'
import {DesignSection} from './DesignSection'
import {supabase} from '../lib/supabase'
import {serviceDay} from '../lib/serviceDay'
import {salesMoney} from '../lib/salesTargets'
import {salesProgressPlan} from '../lib/salesProgressPlan'
import {menuServices,pricedMenuChoices,type MenuService,type SalesMenuItem} from '../lib/menuCatalog'
import {menuPlanScripts,type ScriptMoment,type ScriptTone} from '../lib/menuPlanScripts'
import {MenuSalesPlanner} from './MenuSalesPlanner'
import './ProfileSalesTargets.css'
import './HomeSalesQuick.css'
type Targets={ready:boolean;team_target?:number|null;individual_target?:number|null}
export function HomeSalesQuick({location,defaultScope='individual'}:{location:string;defaultScope?:'individual'|'team'}){
 const [guestCount,setGuestCount]=useState({individual:'',team:''})
 const [spend,setSpend]=useState({individual:'35',team:'35'})
 const [scriptMoment,setScriptMoment]=useState<ScriptMoment>('best'),[scriptTone,setScriptTone]=useState<ScriptTone>('warm')
 const [targets,setTargets]=useState<Targets|null>(null),[items,setItems]=useState<SalesMenuItem[]>([]),[scope,setScope]=useState<'individual'|'team'>(defaultScope),[sales,setSales]=useState({individual:'',team:''}),[choice,setChoice]=useState(''),[script,setScript]=useState(''),[error,setError]=useState(''),[menuError,setMenuError]=useState(''),[loading,setLoading]=useState(true),[menuLoading,setMenuLoading]=useState(true),[refresh,setRefresh]=useState(0),[notice,setNotice]=useState(''),[day,setDay]=useState(serviceDay)
 useEffect(()=>{const update=()=>{setDay(serviceDay());setRefresh(v=>v+1)};for(const name of ['focus','sales-targets-changed','menu-catalog-changed'])window.addEventListener(name,update);const timer=setInterval(()=>{if(document.visibilityState==='visible')update()},60000);return()=>{clearInterval(timer);for(const name of ['focus','sales-targets-changed','menu-catalog-changed'])window.removeEventListener(name,update)}},[])
 useEffect(()=>{setSales({individual:'',team:''});setSpend({individual:'35',team:'35'});setChoice('');setScript('');setGuestCount({individual:'',team:''})},[location,day])
 useEffect(()=>{let live=true;const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),20000);setLoading(true);setMenuLoading(true);setError('');setMenuError('');void loadHomeSalesTargets(location,day,controller.signal,defaultScope==='team').then(value=>{if(live)setTargets(value)}).catch(e=>{if(live){setTargets(null);setError(String(e.message??e))}}).finally(()=>{if(live)setLoading(false)});void supabase.rpc('menu_sales_items',{p_location_id:location}).abortSignal(controller.signal).then(r=>{if(!live)return;if(r.error){setItems([]);setMenuError(r.error.message)}else setItems(r.data??[]);setMenuLoading(false)});return()=>{live=false;clearTimeout(timer);controller.abort()}},[location,day,refresh,defaultScope])
 const raw=scope==='team'?targets?.team_target:targets?.individual_target,goal=(scope==='team'||targets?.ready)&&raw!=null&&Number.isFinite(Number(raw))?Number(raw):null,plan=salesProgressPlan(goal,spend[scope],sales[scope])
 const services=(Object.keys(menuServices) as MenuService[]).map(service=>({service,choices:pricedMenuChoices(items,service)}))
 const choices=services.flatMap(menu=>menu.choices)
 const planService=services.find(menu=>menu.choices.length)?.service??'regular'
 const selected=choices.find(option=>option.key===choice)
 const selectedItem=items.find(item=>selected?.key.startsWith(item.id+':'))
 const remaining=plan?.remaining,guests=Number(guestCount[scope]),pricePerGuest=remaining!=null&&remaining>0&&Number.isSafeInteger(guests)&&guests>0?Math.ceil(Math.round(remaining*100)/guests)/100:null
 const quantity=selected&&remaining!=null&&remaining>0?Math.max(selected.price.minimum,Math.ceil(Math.round(remaining*100)/selected.price.cents!)):null
 useEffect(()=>{setScript('');setNotice('')},[choice,selectedItem?.description,selected?.name,selected?.price.label])
 async function copy(){try{await navigator.clipboard.writeText(script);setNotice('Script copied.')}catch{setNotice('Select the script text to copy it.')}}
 return <DesignSection as="section" id="home-sales-targets" data-design-block="home.targets" data-layout-item="true"
  data-layout-label="Sales target calculator" className="home-sales-simple" aria-label="Sales target calculator">
  <header><h2>Sales target calculator</h2></header>
  <div className="home-sales-simple-fields">
   <label>Calculate for
    <select value={scope} onChange={e=>setScope(e.target.value as typeof scope)}>
     <option value="individual">My goal</option><option value="team">Team goal</option>
    </select>
   </label>
   <label>Current net sales ($)
    <input type="number" inputMode="decimal" min="0" step="0.01" placeholder="Enter sales or 0"
     value={sales[scope]} onChange={event=>setSales(previous=>({...previous,[scope]:event.target.value}))}/>
   </label>
  </div>
  {loading?<p role="status">Loading goal…</p>:error?<p role="alert">{error} <button type="button" onClick={()=>setRefresh(v=>v+1)}>Retry</button></p>:
   <dl className="home-sales-simple-total" aria-live="polite">
    <div><dt>Sales target</dt><dd>{goal===null?'Not assigned':salesMoney(goal)}</dd></div>
    <div><dt>Still to go</dt><dd>{remaining==null?'—':salesMoney(remaining)}</dd></div>
   </dl>}
  {plan?.stage==='reached'&&<p role="status">Goal reached!{plan.over? ' '+salesMoney(plan.over)+' above target.':''}</p>}
  <small>Use net sales before tax and tips.</small>
  <section className="home-sales-tool" aria-labelledby="sales-guest-estimate">
   <h3 id="sales-guest-estimate">Guests and spend per head</h3>
   <div className="home-sales-simple-fields">
    <div>
     <label>Estimated spend per guest ($)
      <input type="number" inputMode="decimal" min="0.01" step="0.01" value={spend[scope]}
       onChange={event=>setSpend(previous=>({...previous,[scope]:event.target.value}))}/>
     </label>
     {plan?.guests!=null&&plan.guests>0&&<p aria-live="polite">
      <strong>{plan.guests} more {plan.guests===1?'guest':'guests'}</strong> at {salesMoney(plan.spend!)} per head.
     </p>}
    </div>
    <div>
     <label>Expected remaining guests
      <input type="number" inputMode="numeric" min="1" step="1" value={guestCount[scope]}
       onChange={event=>setGuestCount(previous=>({...previous,[scope]:event.target.value}))}/>
     </label>
     {pricePerGuest!=null&&<p aria-live="polite">Aim for <strong>{salesMoney(pricePerGuest)} per head</strong> across {guests} {guests===1?'guest':'guests'}.</p>}
    </div>
   </div>
  </section>
  <section className="home-sales-tool" aria-labelledby="sales-menu-plan">
   <h3 id="sales-menu-plan">Menu sales plan</h3>
   {remaining==null?<p>Enter current net sales to build a plan for the remaining target.</p>:
    remaining===0?<p>You’ve reached the target.</p>:
    menuLoading&&!items.length?<p role="status">Loading menu prices…</p>:
    menuError?<p role="alert">Menu unavailable. <button type="button" onClick={()=>setRefresh(v=>v+1)}>Retry</button></p>:
    choices.length===0?<p>No priced, available menu items.</p>:
    <MenuSalesPlanner key={location+day+scope} items={items}
     service={planService}
     remaining={remaining} autoPlan/>}
  </section>
  <section className="home-sales-tool" aria-labelledby="sales-script-generator">
  <h3 id="sales-script-generator">Sales script generator</h3>
 <div className="home-sales-script-row"><label>Choose a menu item to sell<select disabled={menuLoading} value={choice} onChange={e=>setChoice(e.target.value)}><option value="">{menuLoading?'Loading menu…':'Choose an item'}</option>{services.filter(menu=>menu.choices.length).map(menu=><optgroup key={menu.service} label={menuServices[menu.service]}>{menu.choices.map(c=><option key={c.key} value={c.key}>{c.name} · {c.price.label} · {salesMoney(c.price.cents!/100)}</option>)}</optgroup>)}</select></label>{menuError&&<p role="alert">Menu unavailable: {menuError} <button type="button" onClick={()=>setRefresh(v=>v+1)}>Retry</button></p>}{!menuLoading&&!menuError&&!choices.length&&<p>No priced, available menu items.</p>}{selected&&<p>{salesMoney(selected.price.cents!/100)} per {selected.price.unit}{quantity!==null?` · About ${quantity} ${selected.price.unit}${quantity===1?'':'s'} to cover the gap`:''}</p>}<label>Approach<select value={scriptMoment} onChange={e=>setScriptMoment(e.target.value as ScriptMoment)}><option value="best">Best fit</option><option value="intro">Introduce an item</option><option value="addon">Add to an order</option><option value="dessert">Offer dessert</option></select></label><label>Style<select value={scriptTone} onChange={e=>setScriptTone(e.target.value as ScriptTone)}><option value="warm">Descriptive</option><option value="brief">Quick conversation</option></select></label><button type="button" disabled={!selected} onClick={()=>{if(selected){setScript(menuPlanScripts([selected],items,scriptMoment,scriptTone)[0]?.text??'');setNotice('')}}}>{script?'Try another script':'Generate sales script'}</button></div>{script&&selected&&<div><label>Sales script<textarea rows={6} value={script} onChange={e=>setScript(e.target.value)}/></label><button type="button" onClick={()=>void copy()}>Copy script</button><small>Uses the saved description to build a full recommendation. Try another script changes the approach, description and closing question. Confirm availability with the kitchen.</small></div>}{notice&&<p role="status">{notice}</p>}</section></DesignSection>
}
