import {PostMedia,type MediaAsset} from '../components/PostMedia'
import {AIReservationPostNotes} from '../components/AIReservationPostNotes'
import {mergeReservationNotes} from '../components/ReservationShiftNotes'
import {ReservationCapacityPlanner} from '../components/ReservationCapacityPlanner'
import {PrepareDayAssistant} from '../components/PrepareDayAssistant'
import {clearPostTargets,mergePostTargets} from '../lib/postTargets'
import {PrepareReleaseProvider,PrepareReleaseReview,PrepareReleaseOutcome,usePrepareRelease} from '../components/PrepareRelease'
import {PrepareWorkProvider,usePrepareWork,workBlockers} from '../components/PrepareWorkStatus'
import {PrepareModule} from '../components/PrepareModule'
import {PreparePostStyle,PreparePostPreview,defaultPreparePresentation,type PreparePresentation} from '../components/PreparePostStyle'
import {TaskDialog} from '../components/TaskDialog'
import {TrainingDocumentView} from '../components/TrainingDocumentView'
import type {TrainingDocument} from '../lib/trainingContent'
import {PrepareMenuDialog} from '../components/PrepareMenuDialog'
import {menuServices,type MenuRow} from '../lib/menuCatalog'
import {PrepareRecipeDialog,type PrepareRecipe} from '../components/PrepareRecipeDialog'
import {useEffect,useRef,useState} from 'react'
import {Link} from 'react-router-dom'
import {supabase} from '../lib/supabase'
import {loadTenantData} from '../lib/tenant'
import {serviceDay,serviceDateLabel} from '../lib/serviceDay'
import {useWorkspaceRecovery} from '../lib/workspaceRecovery'
import {useAppAccess,AccessSection} from '../components/AppAccess'
import {CrewScheduleTools} from '../components/CrewScheduleTools'
import {PreshiftPostGenerator} from '../components/PreshiftPostGenerator'
import {GeneratePreshiftQuiz} from '../components/GeneratePreshiftQuiz'
import {PreshiftSections,type SectionChanges} from '../components/PreshiftSections'
import {TasksPage} from './TasksPage'
import {SalesTargetsPage} from './SalesTargetsPage'
import './PrepareDayPage.css'
type Recipe=PrepareRecipe
type Draft={media:MediaAsset[];targetSignature?:string;sourceCheck?:string;briefingSource?:{notes:string;text:string};pinLatest?:boolean;workflowStep?:string;presentation:PreparePresentation;title:string;body:string;notes:string;chosen:string[];postRecipes:boolean;quizRecipes:boolean;postId:string|null;postVersion:number|null;published:boolean;savedContent:string;sections:SectionChanges|null;quizUsePost:boolean}
const empty=():Draft=>({media:[],presentation:{...defaultPreparePresentation},title:'Daily pre-shift',body:'',notes:'',chosen:[],postRecipes:true,quizRecipes:true,postId:null,postVersion:null,published:false,savedContent:"",sections:null,quizUsePost:false})
const message=(e:unknown)=>String((e as {message?:string})?.message??e)
export function PrepareDayPage(){
 const access=useAppAccess(),[location,setLocation]=useState(''),[day,setDay]=useState(serviceDay),[tab,setTab]=useState(()=>new URLSearchParams(window.location.search).get('step')||'crew'),[loading,setLoading]=useState(true),[error,setError]=useState('')
 const dayRecovery=useWorkspaceRecovery(location?'prepare-day-selection:'+location:'',day,saved=>{
  if(/^\d{4}-\d{2}-\d{2}$/.test(saved)&&Number.isFinite(Date.parse(saved)))setDay(saved)
 })
 useEffect(()=>{let live=true;void loadTenantData().then(t=>{if(!t.locations[0])throw Error('No active location.');if(live)setLocation(t.locations[0].id)}).catch(e=>{if(live)setError(message(e))}).finally(()=>{if(live)setLoading(false)});return()=>{live=false}},[])
 return <section className="page prepare-day"><h1>Prepare day</h1><p>Confirm the crew, set up service, then prepare and publish the pre-shift. Continue through one step at a time.</p><label>Service day<input type="date" value={day} onChange={e=>{if(e.target.value&&window.confirm('Switch service day? Your saved preparation stays with its date.')){setDay(e.target.value);setTab('crew')}}}/></label>{(loading||location&&!dayRecovery.ready)&&<p role="status">Restoring preparation…</p>}{error&&<p role="alert">{error}</p>}{location&&dayRecovery.ready&&access.manager&&<PrepareReleaseProvider key={location+day} location={location} day={day}><PrepareWorkProvider key={location+day}><DayWorkspace key={location+day} location={location} day={day} tab={tab} setTab={setTab}/></PrepareWorkProvider></PrepareReleaseProvider>}</section>
}
function DayWorkspace({location,day,tab,setTab}:{location:string;day:string;tab:string;setTab:(tab:string)=>void}){
 const work=usePrepareWork(),release=usePrepareRelease()
 const pendingWork=(phase?:string)=>workBlockers(work?.rows??[],phase).filter(row=>row.busy||!release?.hasPrepared(row.id))
 const [guides,setGuides]=useState<TrainingDocument[]>([]),[guideError,setGuideError]=useState(''),[guideCategory,setGuideCategory]=useState(''),[guideView,setGuideView]=useState<TrainingDocument|null>(null)
 const importedGuides=useRef(false)
 const [sourceKind,setSourceKind]=useState('menu')
 const [openRecipe,setOpenRecipe]=useState<Recipe|null>(null)
 const [menu,setMenu]=useState<MenuRow[]>([]),[menuError,setMenuError]=useState(''),[menuLoading,setMenuLoading]=useState(true),[openMenu,setOpenMenu]=useState<MenuRow|null>(null),[menuRefresh,setMenuRefresh]=useState(0)
 const access=useAppAccess(),[draft,setDraft]=useState<Draft>(empty),[recipes,setRecipes]=useState<Recipe[]>([]),[recipeErrors,setRecipeErrors]=useState<string[]>([]),[search,setSearch]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[sectionsBusy,setSectionsBusy]=useState(false),[review,setReview]=useState(false),[preview,setPreview]=useState<{id:string;version:number;content:{title:string;body:string;media?:MediaAsset[];presentation:PreparePresentation;sections:null|{name?:string;employee_name?:string;table_names?:string[]}[]}}|null>(null),[previewBusy,setPreviewBusy]=useState(false)
 const setupRoot=useRef<HTMLFieldSetElement>(null),[setupRequest,setSetupRequest]=useState<{target:string;serial:number}|null>(null),[reservationReview,setReservationReview]=useState(0)
 const reviewLock=useRef(false),mediaUploadLock=useRef(false)
 const [uploadingPostMedia,setUploadingPostMedia]=useState(false)
 const recovery=useWorkspaceRecovery('prepare-day:'+location+':'+day,draft,saved=>{if(typeof saved.body==='string'&&typeof saved.notes==='string'&&Array.isArray(saved.chosen)){setDraft({...empty(),...saved,presentation:{...defaultPreparePresentation,...saved.presentation}});if(saved.workflowStep)setTab(saved.workflowStep)}})
 const patch=(change:Partial<Draft>)=>{setDraft(d=>({...d,...change}));setNotice('');setReview(false)}
 useEffect(()=>{if(!access.ready)return;let live=true;const kinds=['food','cocktails'].filter(kind=>access.can('training',kind));void Promise.all(kinds.map(async kind=>{try{const r=await supabase.rpc(kind==='food'?'training_food_load':'training_cocktails_load',{p_location_id:location});if(r.error)throw r.error;return {rows:(r.data??[]).map((r:Recipe)=>({...r,kind})),error:''}}catch(e){return {rows:[],error:kind+': '+message(e)}}})).then(results=>{if(live){setRecipes(results.flatMap(r=>r.rows));setRecipeErrors(results.filter(r=>r.error).map(r=>r.error))}});return()=>{live=false}},[location,access.ready])
 useEffect(()=>{if(!access.ready)return;let live=true;setMenuError('');setMenuLoading(true);void supabase.rpc('menu_catalog_load',{p_location_id:location}).then(r=>{if(!live)return;if(r.error)setMenuError(r.error.message);else setMenu((r.data?.items??[]).filter((x:MenuRow)=>!x.archived));setMenuLoading(false)});return()=>{live=false}},[location,access.ready,menuRefresh])
 useEffect(()=>{let live=true;if(!access.ready||!access.can('training','service'))return;void supabase.rpc('training_content_load',{p_location_id:location,p_shelf:'service'}).then(r=>{if(!live)return;if(r.error)setGuideError(r.error.message);else{setGuideError('');setGuides(r.data??[])}});return()=>{live=false}},[location,access.ready])
 useEffect(()=>{if(!recovery.ready||importedGuides.current)return;importedGuides.current=true;const ids=new URLSearchParams(window.location.search).getAll('guide');if(ids.length)setDraft(d=>({...d,chosen:[...new Set([...d.chosen,...ids.map(id=>'guide:'+id)])]}))},[recovery.ready])
 const selectedGuides=guides.filter(g=>draft.chosen.includes('guide:'+g.id))
 const guideText=selectedGuides.map(g=>'SERVICE GUIDE: '+g.title+'\n'+g.body).join('\n\n')
 const selectedMenu=menu.filter(r=>draft.chosen.includes('menu:'+r.id))
 const menuText=selectedMenu.map(r=>[r.data.name+' · '+menuServices[r.data.service]+' · '+r.data.category,'Menu description: '+r.data.description,r.data.notes?'Notes: '+r.data.notes:'',!r.data.available?'Currently unavailable.':''].filter(Boolean).join('\n')).join('\n\n')
 const selected=recipes.filter(r=>draft.chosen.includes(r.kind+':'+r.id))
 const recipeText=[guideText,menuText,selected.map(r=>[r.data.name+' · '+r.data.category,'Ingredients: '+r.data.build,'Preparation: '+r.data.method,'Finish: '+r.data.finish,'Notes: '+r.data.notes].join('\n')).join('\n\n')].filter(Boolean).join('\n\n')
 const source=draft.postRecipes?recipeText:''
 const sourceCheck=JSON.stringify([draft.notes,source])
 const sourceChanged=!!draft.sourceCheck&&draft.sourceCheck!==sourceCheck
 const sourceSnapshot={notes:draft.notes,text:source}
 const quizSource=[draft.notes,draft.quizRecipes?recipeText:'',draft.quizUsePost?draft.body:''].filter(Boolean).join('\n\n')
 const missingSelections=draft.chosen.length>selected.length+selectedMenu.length+selectedGuides.length
 const targetSignature=JSON.stringify((release?.entries??[]).filter(e=>e.selected&&['crew_schedule_save','sales_target_roster_save','sales_target_save_weekday_totals','personal_sales_target_save'].includes(e.operation)).map(e=>[e.operation,e.args]))
 const sections=draft.sections,published=draft.published
 const contentSignature=JSON.stringify({sourceCheck:draft.sourceCheck,briefingSource:draft.briefingSource,pinLatest:!!draft.pinLatest,title:draft.title,body:draft.body,sections,presentation:draft.presentation,media:draft.media})
 async function uploadPostMedia(files:File[]){
  if(mediaUploadLock.current||busy||published||!files.length)return
  mediaUploadLock.current=true;setUploadingPostMedia(true);setBusy(true);setError('')
  try{
   if(draft.media.length+files.length>6)throw Error('Use up to 6 photos or videos.')
   const types:Record<string,string>={'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/gif':'gif','video/mp4':'mp4','video/quicktime':'mov','video/webm':'webm'}
   if(files.some(file=>!types[file.type]||file.size>50*1024*1024))throw Error('Use JPG, PNG, WebP, GIF, MP4, MOV or WebM files up to 50 MB each.')
   const {data,error}=await supabase.auth.getUser()
   if(error||!data.user)throw Error('Sign in again before uploading.')
   for(const file of files){
    const path=location+'/'+data.user.id+'/'+crypto.randomUUID()+'.'+types[file.type]
    const result=await supabase.storage.from('preshift-media').upload(path,file,{contentType:file.type,upsert:false})
    if(result.error)throw result.error
    const asset:MediaAsset={path,kind:file.type.startsWith('image/')?'image':'video',name:file.name.slice(0,255)||'Pasted image',caption:''}
    setDraft(current=>({...current,media:[...current.media,asset]}))
    setReview(false)
   }
  }catch(e){setError(String((e as Error).message??e))}
  finally{mediaUploadLock.current=false;setUploadingPostMedia(false);setBusy(false)}
 }
 async function savePost(){if(draft.body.length>12000){setError('The pre-shift is '+draft.body.length.toLocaleString()+' characters. Shorten it to 12,000 before saving.');return null}if(busy||sectionsBusy||!draft.title.trim()||!draft.body.trim())return null;setBusy(true);setError('');try{const r=await supabase.rpc('preshift_draft_save',{p_location_id:location,p_id:draft.postId,p_version:draft.postVersion,p_content:{briefing_source:draft.briefingSource??null,title:draft.title,body:draft.body,shift_date:day,pinned:!!draft.pinLatest,replace_pins:!!draft.pinLatest,presentation:draft.presentation,media:draft.media,source:sections?.source??null,sections:sections?.rows??null},p_publish_local:null});if(r.error)throw r.error;const next={...draft,postId:r.data as string,postVersion:(draft.postVersion??0)+1,savedContent:contentSignature};setDraft(next);recovery.save(next);setReview(false);setNotice('Pre-shift draft saved.');return next}catch(e){setError(message(e));return null}finally{setBusy(false)}}
 async function reviewPost(){
  if(sourceChanged){setError('Prepare Day notes or selected source details changed. Regenerate the briefing or explicitly keep the existing draft before review.');return}
  if(busy||previewBusy||sectionsBusy||reviewLock.current)return
  reviewLock.current=true;setPreview(null);setReview(false);setError('')
  try{
   const current=draft.savedContent===contentSignature&&draft.postId?draft:await savePost()
   if(!current?.postId)return
   setPreviewBusy(true);setTab('review')
   const r=await supabase.rpc('preshift_drafts_list',{p_location_id:location});if(r.error)throw r.error
   const saved=Array.isArray(r.data)?r.data.find((x:{id:string})=>x.id===current.postId):null
   if(!saved||saved.version!==current.postVersion)throw Error('Saved draft changed or is unavailable. Reload drafts before publishing.')
   setPreview(saved);setReview(true)
  }catch(e){setError(message(e))}finally{setPreviewBusy(false);reviewLock.current=false}
 }

 const staleTargets=!!draft.targetSignature&&draft.targetSignature!==targetSignature
 function addPostTargets(text:string){
  patch({body:mergePostTargets(draft.body,text),targetSignature})
  setError('')
  setNotice('Sales targets added to the pre-shift draft. Save and review it before release.')
 }
 async function publish(){if(staleTargets){setError('Queued hours or targets changed after adding the sales targets. Refresh and add the calculated targets again, then save the post.');return}if(sourceChanged){setError('Resolve the source-change warning before publishing.');return}if(pendingWork().length){setError('Finish or discard changes in: '+pendingWork().map(row=>row.label).join(', '));return}if(busy||previewBusy||!draft.postId||!review||published||preview?.id!==draft.postId||preview?.version!==draft.postVersion)return;if(draft.savedContent!==contentSignature){setError('Save the latest draft before publishing.');return;}setBusy(true);setError('');try{if(!release)throw Error('Release coordinator is unavailable.');await release.releasePost(draft.postId,draft.postVersion!);setReview(false);setNotice('The pre-shift was published. Review the release summary for your queued work.');const next={...draft,published:true};setDraft(next);recovery.save(next)}catch(e){setError(message(e))}finally{setBusy(false)}}
 const allowed:{key:string;label:string;yes:boolean}[]=[{key:'crew',label:'Crew & sales targets',yes:access.can('schedule','manage')},{key:'sections',label:'Sections',yes:access.can('floor','sections')&&access.can('posts','builder')},{key:'tasks',label:'Tasks',yes:access.can('tasks','assign')},{key:'targets',label:'Targets',yes:access.can('settings','sales')&&!access.can('schedule','manage')},{key:'recipes',label:'Recipes & notes',yes:access.can('posts','builder')||access.can('quizzes','builder')},{key:'preshift',label:'Pre-shift',yes:access.can('posts','builder')},{key:'quizzes',label:'Quizzes',yes:access.can('quizzes','builder')},{key:'review',label:'Review & publish',yes:access.can('posts','builder')}]
 const tabs=allowed.filter(t=>t.yes)
 const [visited,setVisited]=useState<string[]>([tab,'crew'])
 const [targetsReload,setTargetsReload]=useState(0)
 const [crewDirty,setCrewDirty]=useState(false)
 const [checked,setChecked]=useState<string[]>([])
 const [advancing,setAdvancing]=useState(false)
 const sourceNotesField=useRef<HTMLTextAreaElement>(null),preShiftDraftField=useRef<HTMLTextAreaElement>(null)
 const flowLock=useRef(false),stepHeading=useRef<HTMLHeadingElement>(null)
 const phaseFor=(key:string)=>['crew','sections','tasks','targets'].includes(key)?'service':['recipes','preshift'].includes(key)?'briefing':key
 const phases=[{key:'service',label:'Confirm service & plan'},{key:'briefing',label:'Build the briefing'},{key:'quizzes',label:'Prepare quizzes'},{key:'review',label:'Review & release'}].filter(p=>tabs.some(t=>phaseFor(t.key)===p.key))
 const phase=phaseFor(tab),stepIndex=phases.findIndex(p=>p.key===phase),step=phases[stepIndex],nextStep=phases[stepIndex+1]
 const phaseTab=(key:string)=>tabs.find(t=>phaseFor(t.key)===key)?.key??tab
 const locked=busy||sectionsBusy||previewBusy||advancing||!recovery.ready||!release?.ready||release.locked
 useEffect(()=>{if(tabs.length&&!tabs.some(t=>t.key===tab))setTab(tabs[0].key)},[access.ready,tab])
 useEffect(()=>{stepHeading.current?.focus();stepHeading.current?.scrollIntoView({block:'start',behavior:'auto'})},[tab])
 useEffect(()=>{if(recovery.ready&&draft.published)setTab('review')},[recovery.ready,draft.published])
 async function advance(){
  if(locked||flowLock.current||!nextStep)return
  const pending=pendingWork(phase);if(pending.length){setError('Finish or discard changes in: '+pending.map(r=>r.label).join(', '));return}
  if(crewDirty&&!release?.hasPrepared('crew')){setError('Save or discard your crew changes before continuing.');return}
  if(phase==='briefing'&&access.can('posts','builder')&&(!draft.title.trim()||!draft.body.trim())){setError('Write or generate the pre-shift before continuing.');return}
  flowLock.current=true;setAdvancing(true);setError('')
  try{
   if((phase==='briefing'||phase==='service')&&draft.body.trim()&&!published&&draft.savedContent!==contentSignature){if(!await savePost())return}
   if(phase==='briefing')patch({quizUsePost:true})
   if(nextStep.key==='review'&&draft.body.trim()&&!published){await reviewPost();return}
   setChecked(v=>v.includes(tab)?v:[...v,tab]);setTab(phaseTab(nextStep.key))
  }finally{flowLock.current=false;setAdvancing(false)}
 }
 function back(){if(locked||crewDirty&&!release?.hasPrepared('crew'))return;if(pendingWork(phase).length){setError('Save or discard pending changes in this phase before going back.');return;}setError('');setTab(phaseTab(phases[Math.max(0,stepIndex-1)].key))}
 function openReleaseEditor(workId:string){
  if(workId==='crew'||workId.startsWith('task-')||workId==='quiz-editor'){
   const key=workId==='crew'?'crew':workId.startsWith('task-')?'tasks':'quizzes';
   if(!tabs.some(t=>t.key===key))return;
   setError('');
   setVisited(v=>v.includes(key)?v:[...v,key]);
   setTab(key);
   setSetupRequest(v=>({target:key,serial:(v?.serial??0)+1}));
   return;
  }
  setError('');
  openAISetup('Sales targets');
 }
 function openAISetup(area:string){
  if(area==='Reservations'){
   if(!access.can('floor','reservations')){setError('Reservation access is required to review service capacity.');return}
   setReservationReview(n=>n+1);return
  }
  const target=area==='Sales targets'?'sales-allocation':area==='Menu'?'recipes':'crew';
  const key=target==='sales-allocation'?(tabs.some(t=>t.key==='crew')?'crew':'targets'):target;
  if(!tabs.some(t=>t.key===key)){setError('Your account cannot open this setup tool.');return}
  setVisited(v=>v.includes(key)?v:[...v,key]);setTab(key);
  setSetupRequest(v=>({target,serial:(v?.serial??0)+1}));
 }
 useEffect(()=>{
  if(!setupRequest)return;
  const frame=requestAnimationFrame(()=>{
   const target=setupRoot.current?.querySelector<HTMLElement>('[data-prepare-setup="'+setupRequest.target+'"]');
   if(!target)return;
   for(let node:HTMLElement|null=target;node&&node!==setupRoot.current;node=node.parentElement){if(node instanceof HTMLDetailsElement)node.open=true}
   const focus=target.querySelector<HTMLElement>('summary')??target;
   focus.focus({preventScroll:true});target.scrollIntoView({block:'start',behavior:'smooth'});
  });return()=>cancelAnimationFrame(frame);
 },[setupRequest,tab]);
 useEffect(()=>{setVisited(v=>v.includes(tab)?v:[...v,tab]);if(recovery.ready)setDraft(d=>d.workflowStep===tab?d:{...d,workflowStep:tab})},[tab,recovery.ready])
 function reviewCurrentTargets(){
  setError('')
  setReview(false)
  setTargetsReload(value=>value+1)
  openAISetup('Sales targets')
 }
 const releaseAttempt=!!release?.attempt
 const releaseBlock=useRef<HTMLDivElement>(null)
 const releaseError=release?.error
 useEffect(()=>{if(releaseAttempt&&(releaseError||release?.result))releaseBlock.current?.focus()},[releaseAttempt,releaseError,release?.result])
 return <>{releaseAttempt&&<div ref={releaseBlock} tabIndex={-1}><PrepareReleaseOutcome onReviewTargets={reviewCurrentTargets} postPublished={published}/></div>}<fieldset ref={setupRoot} disabled={!recovery.ready||release?.locked} style={{border:0,padding:0,margin:0,minWidth:0}}>{guideView&&<TaskDialog title={guideView.title} onClose={()=>setGuideView(null)}><TrainingDocumentView document={guideView}/></TaskDialog>}{openMenu&&<PrepareMenuDialog key={openMenu.id} location={location} item={openMenu} onClose={()=>setOpenMenu(null)} onSaved={next=>{setMenu(rows=>rows.map(r=>r.id===next.id?next:r));setReview(false)}}/>}{openRecipe&&<PrepareRecipeDialog key={openRecipe.kind+openRecipe.id} location={location} recipe={openRecipe} onClose={()=>setOpenRecipe(null)} onSaved={next=>{setRecipes(rows=>rows.map(r=>r.id===next.id&&r.kind===next.kind?next:r));setReview(false)}}/>}<p className="prepare-recovery">{serviceDateLabel(day)} · {recovery.ready?'Draft notes and selections save on this device.':'Restoring your preparation…'}</p>{recovery.failed&&<p role="alert">Device recovery is unavailable. Save the pre-shift draft before leaving.</p>}{access.can('schedule','manage')&&<details hidden={phase!=='briefing'} className="prepare-module"><summary>Review service records with AI</summary><PrepareDayAssistant location={location} day={day} notes={draft.notes} disabled={locked||published} unsavedRoster={crewDirty&&!release?.hasPrepared('crew')} onOpen={openAISetup} onUse={d=>{if(draft.body.trim()&&!window.confirm('Replace the current editable pre-shift with this reviewed draft?'))return;const snapshot=[source,d.contextText].filter(Boolean).join('\n\n');if(snapshot.length+draft.notes.length>32000){setError('The AI source snapshot is too long to save. Review a smaller roster or fewer source selections.');return}patch({title:d.title,body:d.body,sourceCheck,briefingSource:{notes:draft.notes,text:snapshot}});setTab('preshift');setNotice('AI briefing copied into your editable draft. Save, review and release when ready.')}}/></details>}{reservationReview>0&&access.can('floor','reservations')&&<ReservationCapacityPlanner location={location} initialDate={day} openRequest={reservationReview}/>}<nav className="prepare-phase-nav" aria-label="Prepare day steps">{phases.map(item=><button type="button" key={item.key} aria-current={phase===item.key?'step':undefined} disabled={locked||published&&item.key!=='review'} onClick={()=>{if(pendingWork(phase).length||crewDirty&&!release?.hasPrepared('crew')){setError('Queue or discard your open edits before switching steps.');return}setError('');setTab(phaseTab(item.key))}}>{item.label}</button>)}</nav><header className="prepare-flow-header"><p>Step {stepIndex+1} of {phases.length}</p><progress aria-label="Preparation progress" value={Math.max(0,stepIndex)} max={Math.max(1,phases.length-1)}/><h2 ref={stepHeading} tabIndex={-1}>{step?.label??'Preparing…'}</h2><p>{phase==='service'?'Confirm your crew. Open sections, tasks or targets only when they need attention.':phase==='briefing'?'Add notes once, select source content if needed, and write or generate the pre-shift below.':phase==='quizzes'?'Review and publish the quiz for your crew.':'Preview the saved post and included sections before releasing them.'}</p></header>{error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}{sourceChanged&&!published&&<section role="alert"><strong>Source details changed since this draft was prepared.</strong><p>Your current post has not been rewritten. Review the changed notes or selections before publishing.</p><button type="button" disabled={locked} onClick={()=>setTab('recipes')}>Review notes & source</button><button type="button" disabled={locked} onClick={()=>{patch({sourceCheck});setNotice('You chose to keep the current post. Its original Prepare Day source snapshot is retained.')}}>Keep existing draft after review</button></section>}
 {phase==='service'&&<div className="feed-actions" aria-label="Service setup shortcuts">
  {tabs.some(t=>t.key==='tasks')&&<button type="button" onClick={()=>openReleaseEditor('task-distribution')}>Distribute tasks</button>}
  {(tabs.some(t=>t.key==='targets')||access.can('settings','sales')&&tabs.some(t=>t.key==='crew'))&&<button type="button" onClick={()=>openAISetup('Sales targets')}>Review sales targets</button>}
 </div>}
 {tabs.filter(t=>phaseFor(t.key)===phase||visited.includes(t.key)).map(t=><div key={t.key} className="prepare-step" data-prepare-setup={t.key} tabIndex={-1} style={{scrollMarginTop:160}} aria-label={t.label} hidden={phaseFor(t.key)!==phase}><PrepareModule title={t.label} collapsible={phaseFor(t.key)==='service'} initiallyOpen={t.key==='crew'} onOpen={()=>setVisited(v=>v.includes(t.key)?v:[...v,t.key])}>
 {t.key==='crew'&&visited.includes('crew')&&<><p>Review this service date in one place. Keep the scheduled times unless a change is needed. Save the roster and required work now or queue them for final release. Then review each person’s share of the team target below.</p><CrewScheduleTools inlineReview location={location} date={day} active={phase==='service'&&!release?.locked} disabled={busy} onChanged={()=>{window.dispatchEvent(new Event('prepare-roster-saved'));setNotice('Roster saved. Review the sales allocation below.')}} onDirty={setCrewDirty} onBusy={setBusy}/>{access.can('settings','sales')&&<section data-prepare-setup="sales-allocation" tabIndex={-1} style={{scrollMarginTop:160}} aria-label="Sales targets for the reviewed roster"><h2>Sales target allocation · {day}</h2>{crewDirty&&<p role="status">Confirm or queue the roster edits above before changing targets. The selected queued hours feed the target preview.</p>}<fieldset disabled={busy||(crewDirty&&!release?.hasPrepared('crew'))||!!release?.locked} style={{border:0,padding:0,minWidth:0}}><p>Review the team goal and each person’s dollar amount and percentage. Target settings and edited targets still need their own queue/save action before final release. New employee allocations must be verified after the roster is saved.</p><SalesTargetsPage key={targetsReload} initialDate={day} onAddToPost={published?undefined:addPostTargets}/></fieldset></section>}</>}
 {t.key==='recipes'&&<><h2>Choose source content once</h2><label>Updates and notes<textarea ref={sourceNotesField} rows={7} maxLength={16000} value={draft.notes} onChange={e=>patch({notes:e.target.value})}/></label><details className="prepare-source-library"><summary>Add guides, menu items or recipes · {draft.chosen.length} selected</summary><label>Search guides, food descriptions or recipes<input type="search" value={search} onChange={e=>setSearch(e.target.value)}/></label>{menuLoading&&<p role="status">Loading food menu descriptions…</p>}{menuError&&<p role="alert">Food menu: {menuError} <button type="button" onClick={()=>setMenuRefresh(v=>v+1)}>Retry menu</button></p>}{recipeErrors.map(e=><p role="alert" key={e}>{e}</p>)}<label>Source library<select value={sourceKind} onChange={e=>setSourceKind(e.target.value)}><option value="menu">Menu descriptions</option><option value="cocktails">Drink recipes</option><option value="food">Food recipes</option><option value="guides">Service guides</option></select></label><section hidden={sourceKind!=='guides'}><h3>Service guides & video notes</h3>{guideError&&<p role="alert">Service guides: {guideError}</p>}<label>Guide category<select value={guideCategory} onChange={e=>setGuideCategory(e.target.value)}><option value="">All categories</option>{[...new Set(guides.map(g=>g.category).filter(Boolean))].sort().map(c=><option key={c}>{c}</option>)}</select></label><div className="prepare-recipes">{guides.filter(g=>(!guideCategory||g.category===guideCategory)&&[g.title,g.body,g.category,...(g.tags??[])].join(' ').toLowerCase().includes(search.toLowerCase())).map(g=><article className="prepare-recipe-choice" key={g.id}><label><input type="checkbox" checked={draft.chosen.includes('guide:'+g.id)} onChange={e=>patch({chosen:e.target.checked?[...draft.chosen,'guide:'+g.id]:draft.chosen.filter(id=>id!=='guide:'+g.id)})}/>{g.presentation?.icon??'📖'} {g.title}</label><small>{g.category||'Uncategorized'}{g.video_path||g.video_url?' · Video + saved notes':''}</small><button type="button" onClick={async()=>{const r=await supabase.rpc('training_content_get',{p_location_id:location,p_id:g.id});if(r.error)setGuideError(r.error.message);else setGuideView(r.data)}}>View guide / video</button></article>)}</div><p>Selected guides contribute their saved text or transcript to both generators. Video footage itself is not transcribed.</p></section><section hidden={sourceKind!=='menu'}><h3>Menu descriptions</h3><div className="prepare-recipes">{menu.filter(r=>[r.data.name,r.data.description,r.data.category,menuServices[r.data.service]].join(' ').toLowerCase().includes(search.toLowerCase())).map(r=><article className="prepare-recipe-choice" key={'menu:'+r.id}><label><input type="checkbox" checked={draft.chosen.includes('menu:'+r.id)} onChange={e=>patch({chosen:e.target.checked?[...draft.chosen,'menu:'+r.id]:draft.chosen.filter(id=>id!=='menu:'+r.id)})}/>{r.data.name}</label><small>{menuServices[r.data.service]} · {r.data.category}{!r.data.available?' · Currently unavailable':''}</small><p className="prepare-recipe-text">{r.data.description||'Description not entered yet.'}</p><button type="button" onClick={()=>setOpenMenu(r)}>View / edit description</button></article>)}</div>{!menuLoading&&!menuError&&!menu.length&&<p>No saved food menu items. Add them in Training → Food → Restaurant & full menu.</p>}</section><section hidden={!['food','cocktails'].includes(sourceKind)}><h3>{sourceKind==='cocktails'?'Drink recipes':'Food recipes'}</h3>{!access.can('training',sourceKind)&&<p role="alert">Your account cannot load this recipe library. Ask management to enable access.</p>}<div className="prepare-recipes">{recipes.filter(r=>r.kind===sourceKind&&(r.data.name+' '+r.data.category).toLowerCase().includes(search.toLowerCase())).map(r=><article className="prepare-recipe-choice" key={r.kind+r.id}><label><input type="checkbox" checked={draft.chosen.includes(r.kind+':'+r.id)} onChange={e=>patch({chosen:e.target.checked?[...draft.chosen,r.kind+':'+r.id]:draft.chosen.filter(id=>id!==r.kind+':'+r.id)})}/>{r.data.name} · {r.kind==='food'?'Food':'Drink'}</label><button type="button" onClick={()=>setOpenRecipe(r)}>View / edit recipe</button></article>)}</div></section><p>{selected.length+selectedMenu.length+selectedGuides.length} selected. {draft.chosen.length-selected.length-selectedMenu.length-selectedGuides.length>0?'Some saved selections are unavailable; review before generating.':''}</p><label><input type="checkbox" checked={draft.postRecipes} onChange={e=>patch({postRecipes:e.target.checked})}/> Include selected guides, food descriptions & recipes in pre-shift source</label><label><input type="checkbox" checked={draft.quizRecipes} onChange={e=>patch({quizRecipes:e.target.checked})}/> Include selected guides, food descriptions & recipes in quiz source</label><details><summary>Content included in generation · {recipeText.length.toLocaleString()} characters</summary><pre className="prepare-recipe-text">{recipeText||'Choose a menu description or recipe above.'}</pre></details><button type="button" disabled={!recipeText||missingSelections||busy||published} onClick={()=>{const body=[draft.body,recipeText].filter(Boolean).join('\n\n');if(body.length>12000){setError('These selections exceed the post limit. Choose fewer items or generate a shorter briefing.');return}if(sourceCheck.length>32000){setError('Choose less source material before inserting.');return}patch({body,sourceCheck,briefingSource:sourceSnapshot});setNotice('Selected descriptions and recipes added to the editable pre-shift.')}}>Insert selected content into draft</button></details></>}
 {t.key==='preshift'&&<><AIReservationPostNotes location={location} date={day} disabled={busy||published} onAdd={notes=>patch({body:mergeReservationNotes(draft.body,notes)})}/><PreshiftPostGenerator media={draft.media} uploading={uploadingPostMedia} onAttachImages={files=>void uploadPostMedia(files)} onRemoveImage={path=>patch({media:draft.media.filter(asset=>asset.path!==path)})} onWriteManually={()=>preShiftDraftField.current?.focus()} location={location} date={day} disabled={busy||published||missingSelections} onBusy={setBusy} sourceText={source} sharedDetails={draft.notes} onDetailsChange={notes=>patch({notes})} postText={draft.body} onUse={d=>{if(d.body.length>12000){setError('Generated text exceeds the 12,000-character post limit. Shorten it before using it.');return false}if(sourceCheck.length>32000){setError('Choose less source material before using this generated draft.');return false}patch({title:d.title,body:d.body,sourceCheck,briefingSource:sourceSnapshot});return true}}/><label>Post title<input maxLength={160} value={draft.title} disabled={published} onChange={e=>patch({title:e.target.value})}/></label><label>Pre-shift draft<textarea ref={preShiftDraftField} rows={14} maxLength={12000} value={draft.body} disabled={published} onChange={e=>patch({body:e.target.value})}/></label><label>Photos & videos<input type="file" multiple accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/quicktime,video/webm" disabled={busy||published||draft.media.length>=6} onChange={e=>{void uploadPostMedia(Array.from(e.currentTarget.files??[]));e.currentTarget.value=''}}/></label>
 {draft.media.map(asset=><div key={asset.path}><span>{asset.name}</span><button type="button" disabled={busy||published} onClick={()=>patch({media:draft.media.filter(item=>item.path!==asset.path)})}>Remove attachment</button></div>)}
 <PreparePostStyle value={draft.presentation} disabled={busy||published} onChange={presentation=>patch({presentation})}/><details><summary>Live preview while editing</summary><PreparePostPreview title={draft.title} body={draft.body} presentation={draft.presentation}/><PostMedia assets={draft.media}/></details></>}
 {t.key==='quizzes'&&<><h2>Quizzes for {day}</h2><p>Review the answers, then queue each quiz to publish with the pre-shift. Choose Save & release selected work to publish the queued quizzes.</p>{release?.entries.filter(entry=>entry.operation==='quiz_manager_save_v2').map(entry=><p key={entry.id} role="status">{entry.label} · {entry.selected&&entry.args.p_publish===true?'Queued to publish':'Check selection in Review & release'}</p>)}<p>Using the notes and source content selected earlier.</p><label><input type="checkbox" checked={draft.quizUsePost} onChange={e=>patch({quizUsePost:e.target.checked})}/>Also use the current pre-shift draft</label><details><summary>Review exact quiz source · {quizSource.length.toLocaleString()}/30,000 characters</summary><p className="prepare-recipe-text">{quizSource||'Add notes or choose recipes first.'}</p></details>{missingSelections&&<p role="alert">Some selected guides, recipes or menu items have not loaded. Review selections before generating.</p>}<GeneratePreshiftQuiz location={location} date={day} title={draft.title+' quiz'} body={quizSource} disabled={busy||missingSelections||quizSource.length>30000} onBusy={setBusy}/><Link to={'/quizzes/manage?date='+day}>Review existing quizzes →</Link></>}
 {t.key==='sections'&&visited.includes('sections')&&recovery.ready&&<><div className="feed-actions"><Link target="_blank" rel="noopener noreferrer" to={'/floor?'+new URLSearchParams({date:day,tool:'smart-sections'})}>Open Smart Sections →</Link><Link target="_blank" rel="noopener noreferrer" to={'/floor?date='+day}>Assign or arrange sections on Floor →</Link></div><p>Smart Sections opens the floor map for this service date in a separate tab. Select tables, then choose Smart section to compare staff. Saving a section on Floor applies it there; return here and reload included sections before publishing.</p><PreshiftSections initial={draft.sections} location={location} date={day} disabled={busy||published} onChange={value=>patch({sections:value})} onLoading={setSectionsBusy}/></>}
 {t.key==='tasks'&&visited.includes('tasks')&&<AccessSection page="tasks" section="assign"><TasksPage initialDay={day} assignmentMode/></AccessSection>}
 {t.key==='targets'&&visited.includes('targets')&&<><SalesTargetsPage key={targetsReload} initialDate={day} onAddToPost={published?undefined:addPostTargets}/></>}
 {t.key==='review'&&<><h3>Review & release selected work</h3><label><input type="checkbox" checked={!!draft.pinLatest} disabled={locked||published} onChange={e=>patch({pinLatest:e.target.checked})}/> Pin this pre-shift to the top and unpin the other posts</label><p>Leave unchecked to publish without changing other pins. Posts within each group appear by service date, newest first.</p>{staleTargets&&<section role="alert"><p>The sales targets in this draft are out of date.</p><button type="button" onClick={()=>openReleaseEditor('target-settings')}>Open sales target setup</button><button type="button" onClick={()=>{patch({body:clearPostTargets(draft.body),targetSignature:undefined});setError('')}}>Remove sales targets from this post</button></section>}<PrepareReleaseReview onOpenEditor={openReleaseEditor}/>{pendingWork().length>0&&<section role="status" aria-label="Work blocking release"><h3>Finish before release</h3>{pendingWork().map(row=><p key={row.id}>{row.label}: {row.busy?'Still working':row.error||'Unsaved changes'} <button type="button" disabled={row.busy} onClick={()=>setTab(row.phase==='quizzes'?'quizzes':row.id.includes('target')?(tabs.some(t=>t.key==='crew')?'crew':'targets'):row.id==='crew'?'crew':'tasks')}>Open {row.label}</button></p>)}</section>}<details><summary>Editor save status</summary><section aria-label="Preparation save status"><p>These statuses reflect records loaded and actions confirmed during this preparation. Unopened tools have not been verified.</p><ul>{(work?.rows??[]).map(row=><li key={row.id}><strong>{row.label}: </strong>{row.busy?'Working…':release?.hasPrepared(row.id)?'Queued for final release':row.dirty?'Unsaved changes':row.detail}{row.error&&<span role="alert"> · {row.error}</span>}<button type="button" onClick={()=>setTab(row.phase==='quizzes'?'quizzes':row.id.includes('target')?(tabs.some(t=>t.key==='crew')?'crew':'targets'):row.id==='crew'?'crew':'tasks')}>Open</button></li>)}</ul>{!work?.rows.length&&<p>No task, target or quiz records inspected in this session.</p>}</section></details><p>Publishing sends the saved pre-shift and its included sections to the crew. Queued crew, task, target and quiz changes are applied together with this saved pre-shift and its sections. Existing saved records and unchecked items are left as they are.</p><ul><li>Service day: {day}</li><li>Pre-shift: {published?'Published':draft.postId?'Draft saved':'Not yet saved'}</li><li>Selected descriptions & recipes: {[...selectedGuides.map(g=>g.title),...[...selectedMenu,...selected].map(r=>r.data.name)].join(', ')||'None'}</li><li>Sections in this session: {sections?.rows.length??0}</li></ul><details><summary>Review earlier steps</summary><p>These links reopen your preparation. Visiting a step does not confirm that its changes were saved.</p>{tabs.filter(item=>item.key!=='review').map(item=><button type="button" key={item.key} disabled={locked||published} onClick={()=>setTab(item.key)}>{item.label}</button>)}</details>{!review&&!published&&<button disabled={locked||!draft.body.trim()} onClick={()=>void reviewPost()}>Load saved preview</button>}{!review&&<PreparePostPreview title={draft.title} body={draft.body} presentation={draft.presentation}/>}{review&&preview&&<div role="group" aria-label="Confirm day publication"><h3>Saved draft preview · version {preview.version}</h3><PreparePostPreview title={preview.content.title} body={preview.content.body} presentation={preview.content.presentation} sections={preview.content.sections}/><PostMedia assets={preview.content.media??[]}/><p>Publish this saved preview for {day}?</p><button disabled={busy||previewBusy||sectionsBusy||published} onClick={()=>void publish()}>Save & release selected work</button><button disabled={busy} onClick={()=>setTab('preshift')}>Edit pre-shift</button></div>}</>}
 </PrepareModule></div>)}<footer className="prepare-flow-actions">{stepIndex>0&&<button type="button" disabled={locked||crewDirty&&!release?.hasPrepared('crew')} onClick={back}>Back</button>}{nextStep&&<button type="button" className="primary-button" disabled={locked||crewDirty&&!release?.hasPrepared('crew')||published} onClick={()=>void advance()}>{advancing?'Saving…':phase==='briefing'?'Save & continue to '+nextStep.label.toLowerCase():'Continue to '+nextStep.label.toLowerCase()}</button>}{crewDirty&&!release?.hasPrepared('crew')&&<p role="status">Queue or discard crew changes above to continue.</p>}{published&&<p role="status">Pre-shift published for {serviceDateLabel(day)}.</p>}</footer></fieldset>{!releaseAttempt&&<PrepareReleaseOutcome postPublished={published}/>}</>
}
