import {usePrepareRelease} from './PrepareRelease'
import {DesignSection} from './DesignSection'
import {PageWord} from './PageDesign'
import { useEffect,useRef,useState } from 'react'
import { createPortal } from 'react-dom'
import { supabase } from '../lib/supabase'
import { quizToday } from '../pages/QuizzesPage'
import { QuizBuilderPage } from '../pages/QuizBuilderPage'
import {useWorkspaceRecovery} from '../lib/workspaceRecovery'
import { validGeneratedQuiz } from '../lib/generatedQuiz'
import type { GeneratedQuiz } from '../lib/generatedQuiz'
import './GeneratedQuizModal.css'
import { WorkflowTabs } from './WorkflowTabs'
export function QuizDraftModal({draft,onClose,requestedCount}:{draft:GeneratedQuiz;onClose:()=>void;requestedCount?:number}) {
 const release=usePrepareRelease()
 const dialog=useRef<HTMLDialogElement>(null)
 const state=useRef({dirty:false,busy:true})
 function close(){
  if(state.current.busy)return
  if(state.current.dirty&&!release?.hasPrepared('quiz-editor')&&!window.confirm('Discard unsaved quiz changes? Your saved bank questions will remain available.'))return
  onClose()
 }
 const closeRef=useRef(close);closeRef.current=close
 useEffect(()=>{
  const d=dialog.current;if(!d)return
  d.showModal()
  const cancel=(e:Event)=>{e.preventDefault();closeRef.current()}
  d.addEventListener('cancel',cancel)
  return()=>{d.removeEventListener('cancel',cancel);d.close()}
 },[])
 return createPortal(<dialog ref={dialog} className="generated-quiz-modal" aria-label="Quiz editor">
  <button type="button" className="generated-quiz-close" onClick={close}><PageWord id="sectioncopy.d6258ce5a3f0b5d7ca6d">{"Close quiz editor"}</PageWord></button>
  {requestedCount!==undefined&&<p className="generated-quiz-count" role="status">
   <strong>{draft.questions.length} of {requestedCount} questions generated</strong>
   {draft.questions.length<requestedCount&&<>. Only questions that passed the source and duplicate checks are included.</>}
  </p>}
  {draft.warnings.map((w,i)=><p role="status" key={i}>{w}</p>)}
  <QuizBuilderPage publishedView={draft.date<=quizToday()} initialDate={draft.date} generatedDraft={draft}
   onStateChange={s=>{state.current=s}}/>
 </dialog>,document.body)
}
export function GeneratePreshiftQuiz({location,date,title,body,disabled,allowPaste=false,onSaved,heading,countOptions,onBusy}:{
 location:string;date:string;title:string;body:string;disabled:boolean;allowPaste?:boolean;onSaved?:()=>void;heading?:string;countOptions?:number[];onBusy?:(v:boolean)=>void
}) {
 const [busy,setBusy]=useState(false),[count,setCount]=useState(10),[error,setError]=useState('')
 const [draft,setDraft]=useState<GeneratedQuiz|null>(null)
 const [generatorTab,setGeneratorTab]=useState('content')
 const [content,setContent]=useState(''),[quizDate,setQuizDate]=useState(date),[topic,setTopic]=useState('')
 const activity=useRef(onBusy);activity.current=onBusy
 const request=useRef<{source:string;id:string}|null>(null)
 const active=useRef<AbortController|null>(null)
 const actualBody=(allowPaste?content:body).trim()
 const actualDate=allowPaste?quizDate:date
 const actualTitle=allowPaste?(topic.trim()||'Daily Pre-Shift Quiz'):title
 const source=JSON.stringify([location,actualDate,actualTitle,actualBody,count])
 const latestSource=useRef(source);latestSource.current=source
 useWorkspaceRecovery(allowPaste&&location?'quiz-pasted-source:'+location:'',{content,topic,quizDate},saved=>{
  setContent(saved.content);setTopic(saved.topic);setQuizDate(saved.quizDate)
 })
 useEffect(()=>{
  setError('')
  return()=>{active.current?.abort()}
 },[source])
 useEffect(()=>()=>{activity.current?.(false)},[])
 async function generate(){
  if(active.current||!actualBody)return
  const operation=new AbortController()
  active.current=operation
  setBusy(true);activity.current?.(true);setError('')
  if(request.current?.source!==source)request.current={source,id:crypto.randomUUID()}
  let timer:ReturnType<typeof setTimeout>|undefined
  try{
   const deadline=new Promise<never>((_,reject)=>{
    operation.signal.addEventListener('abort',()=>reject(operation.signal.reason),{once:true})
    timer=setTimeout(()=>operation.abort(new Error('Quiz generation timed out. Your source is still here. Try fewer questions or generate again.')),115000)
   })
   const r=await Promise.race([deadline,supabase.functions.invoke('preshift-quiz-generate',{signal:operation.signal,body:{
    location_id:location,date:actualDate,title:actualTitle,body:actualBody,count,request_id:request.current.id,generator_version:'2026-12-04-source-v4'
   }})])
   if(r.error){
    let detail=''
    try{const context=(r.error as {context?:Response}).context;if(context)detail=(await Promise.race([deadline,context.json()])).error??''}catch(e){if(operation.signal.aborted)throw e}
    throw Error(detail||r.error.message)
   }
   if(r.data?.generator_version!=='2026-12-04-source-v4')throw Error('The updated quiz generator is unavailable. Your source is still here.')
   const result={...r.data,location,date:actualDate}
   if(!validGeneratedQuiz(result))throw Error('No usable questions were generated. Add more specific source information.')
   if(!operation.signal.aborted&&latestSource.current===source){setDraft(result);request.current=null}
  }catch(e){if(latestSource.current===source&&(!operation.signal.aborted||operation.signal.reason instanceof Error))setError(String((e as {message?:string}).message??e))}
  finally{clearTimeout(timer);active.current=null;setBusy(false);activity.current?.(false)}
 }
 return <DesignSection as="article" data-design-block="section.18490ee77f1ddb9b4a85" className="feed-card quiz-source-workflow">
  <h3>{heading??(allowPaste?'Create a quiz from any content':'Generate a quiz from this pre-shift')}</h3>
  <p><PageWord id="sectioncopy.f7f5c11ec4fbb95094f3">{"Use daily notes, recipes and menu details to test realistic guest situations, recipe mistakes and service decisions. Questions must be supported by your source. Review the generated editor, then save or publish for the chosen day."}</PageWord></p>
  {allowPaste&&<WorkflowTabs id="quiz-source" label="Generate quiz steps" tabs={[{key:'content',label:'1 · Content'},{key:'generate',label:'2 · Generate'}]} active={generatorTab} disabled={busy} onChange={setGeneratorTab}/>}
  <div role="tabpanel" id="quiz-source-content-panel" aria-labelledby="quiz-source-content-tab" hidden={allowPaste&&generatorTab!=='content'}>
  {allowPaste&&<fieldset data-design-block="section.1b2ff3be7fbcc375755e" disabled={busy||disabled}>
   {/* quiz-source-settings-moved */}
   <label><PageWord id="sectioncopy.b5a99f3c7de6b5225e24">{"Content to turn into questions"}</PageWord><textarea rows={9} maxLength={30000} value={content} onChange={e=>setContent(e.target.value)} placeholder="Paste any content here. Only the facts in this box will be used."/></label>
  </fieldset>}
  {allowPaste&&<button type="button" disabled={busy||disabled||actualBody.trim().length<30} onClick={()=>setGeneratorTab('generate')}><PageWord id="sectioncopy.78a70e027489f575131c">{"Continue to quiz setup →"}</PageWord></button>}
  </div>
  <div role="tabpanel" id="quiz-source-generate-panel" aria-labelledby="quiz-source-generate-tab" hidden={allowPaste&&generatorTab!=='generate'}>
  {allowPaste&&<fieldset data-design-block="section.92df1374013015ca4674" disabled={busy||disabled}>
   <label><PageWord id="sectioncopy.3ab309ca6f7f1bd66653">{"Quiz date"}</PageWord><input type="date" value={quizDate} onChange={e=>setQuizDate(e.target.value)}/></label>
   <label><PageWord id="sectioncopy.0f2d273e67ee421e5156">{"Topic / title"}</PageWord><input maxLength={160} value={topic} placeholder="Cocktail recipes, Tuesday specials, guest service…" onChange={e=>setTopic(e.target.value)}/></label>
  </fieldset>}
  <label><PageWord id="sectioncopy.4cdd68c082fac18c0b59">{"How many questions?"}</PageWord>{countOptions?<select aria-label="How many questions?" value={count} disabled={disabled||busy} onChange={e=>setCount(Number(e.target.value))}>{countOptions.map(n=><option key={n} value={n}>{n}</option>)}</select>:<input type="number" min={1} max={30} step={1} value={count}
   disabled={disabled||busy} onChange={e=>setCount(Number(e.target.value))}/>}</label>
  <details>
   <summary>Review quiz source · {actualBody.length.toLocaleString()} characters</summary>
   <p style={{whiteSpace:'pre-wrap'}}>{actualBody||'Add source content to generate questions.'}</p>
  </details>
  {actualBody.length>30000&&<p role="alert">Shorten the quiz source to 30,000 characters or fewer.</p>}
  <button type="button" className="primary-button"
   disabled={disabled||busy||!location||!actualDate||actualBody.length<30||actualBody.length>30000||!Number.isInteger(count)||count<1||count>30}
   onClick={()=>void generate()}>{busy?'Generating quiz…':'Generate quiz'}</button>
  {busy&&<button type="button" onClick={()=>active.current?.abort()}>Cancel generation</button>}
  <p><PageWord id="sectioncopy.ecb0e61eb781235f59d9">{"Generated answers are checked against the source before questions are saved to the question bank by subject and source date. The quiz itself remains a draft until you save or publish. The generator avoids the last 30 days of saved questions and checks extra candidates before returning your requested count. Limited or repetitive source material may produce fewer questions."}</PageWord></p>
  </div>
  {error&&<p role="alert">{error}</p>}
  {draft&&<QuizDraftModal draft={draft} requestedCount={count} onClose={()=>{setDraft(null);onSaved?.()}}/>}
 </DesignSection>
}
