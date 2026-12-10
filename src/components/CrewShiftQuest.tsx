import {useMissionRefresh} from './useMissionRefresh'
import {missionBadgeStudio,type MissionBadgeData} from '../lib/missionBadges'
import {ProfileNextShift} from './ProfileNextShift'
import {LayoutSection} from './PageLayout'
import {QuestBadgeMark} from './QuestBadgeDesigner'
import {safeQuestBadge,type QuestBadgeDesign} from '../lib/questBadgeDesign'
import { useEffect, useState } from 'react'
import { BookOpen, ClipboardCheck, Flag, Gamepad2, ReceiptText, Target, Trash2, Trophy } from 'lucide-react'
import { Link } from 'react-router-dom'
import { AccessSection, useAppAccess } from './AppAccess'
import { TaskDialog } from './TaskDialog'
import { RestaurantGamesPage } from '../pages/RestaurantGamesPage'
import { gameCatalog, type GameId } from '../lib/extraRestaurantGames'
import { loadHomeFeed } from '../lib/homeFeed'
import { loadHomeSalesTargets } from '../lib/homeSalesTargets'
import { salesMoney } from '../lib/salesTargets'
import { nextServiceBoundary, serviceDateLabel, serviceDay } from '../lib/serviceDay'
import { missionProgress, questProgress, taskMission, shiftQuestBadgeMessage, type MissionProgress } from '../lib/shiftQuest'
import { supabase } from '../lib/supabase'
import './CrewShiftQuest.css'

export const shiftQuestMissions = [
  { key: 'preshift', label: 'Pre-shift', icon: BookOpen, path: '/preshift/feed', action: 'Read posts' },
  { key: 'quiz', label: 'Daily quiz', icon: Flag, path: '/quizzes', action: 'Open quizzes' },
  { key: 'tasks', label: 'Task lists', icon: ClipboardCheck, path: '/tasks', action: 'Open my lists' },
  { key: 'sales', label: 'Sales target', icon: Target, path: '/sales-targets', action: 'Open sales target calculator' },
  { key: 'challenge', label: 'Daily challenge', icon: Gamepad2, path: null, action: 'Play challenge' },
] as const

type MissionKey = (typeof shiftQuestMissions)[number]['key']
type Challenge = { id: string; game_id: GameId; focus?: string; ends_at: string }
type QuestMission = MissionProgress & {destination?:string}
type QuestData = Partial<Record<MissionKey, QuestMission>>
type RequiredForm = {required:boolean;done:boolean}
type QuestContext = {
  scheduled:boolean;quiz_required?:boolean;own_posts:string[];own_quizzes:string[];
  start_work_due?:string|null;tasks_due?:string|null;service_cutoff?:string|null;
  ended_challenge?:Pick<Challenge,'game_id'|'ends_at'>|null;
  staff_closeout?:RequiredForm;manager_closeout?:RequiredForm;disposal?:RequiredForm;
}
const deadlineClock=new Intl.DateTimeFormat('en-US',{timeZone:'America/Chicago',hour:'numeric',minute:'2-digit',timeZoneName:'short'})
const deadlineDay=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Chicago',year:'numeric',month:'2-digit',day:'2-digit'})
function Deadline({value,day}:{value?:string|null;day:string}){
  if(!value)return null
  const date=new Date(value)
  if(!Number.isFinite(date.getTime()))return null
  const dateLabel=deadlineDay.format(date)!==day
    ? new Intl.DateTimeFormat('en-US',{timeZone:'America/Chicago',month:'short',day:'numeric'}).format(date)+' '
    : ''
  return <small className="shift-mission-deadline">Due <time dateTime={value}>{dateLabel}{deadlineClock.format(date)}</time></small>
}
type SalesGoal = {ready:boolean;team_target?:number|null;individual_target?:number|null}
const unavailable: MissionProgress = { state: 'unavailable', detail: 'Couldn’t check progress' }

export function CrewShiftQuest({ location, user, canShare, onShare, badge, compact = false }: {
  location: string
  user: string
  badge?: QuestBadgeDesign
  compact?: boolean
  canShare: boolean
  onShare: (message: string) => void
}) {
  const access = useAppAccess()
  const [day, setDay] = useState(serviceDay)
  const [eligibility,setEligibility]=useState<'checking'|'scheduled'|'off'|'unavailable'>('checking')
  const [context,setContext]=useState<QuestContext|null>(null)
  const [data, setData] = useState<QuestData | null>(null)
  const [challenge, setChallenge] = useState<Challenge | null>(null)
  const [displayTarget,setDisplayTarget]=useState<number|null>(null)
  const [game, setGame] = useState<GameId | null>(null)
  const [manualRefresh, setRefresh] = useState(0)
  const refresh = manualRefresh + useMissionRefresh(location,day)
  const [loading, setLoading] = useState(true)
  const posts = access.can('posts', 'feed') && access.can('home','posts')
  const quizzes = access.can('quizzes', 'published') && access.can('home','quiz')
  const tasks = access.can('tasks', 'mine') && access.can('home','tasks')
  const salesTools = access.can('home', 'targets')
  const teamTarget = access.manager || access.admin
  const salesSetup = teamTarget && access.can('settings','sales')
  const sales = salesTools && access.can('closeout', 'staff')
  const allowedGames = gameCatalog.filter(g => g[3] === 'floor'
    ? access.can('floor', 'sections')
    : access.can('training', g[3])).map(g => g[0]).join(',')
  const allowed = { preshift: posts, quiz: quizzes, tasks, sales, challenge: !!allowedGames }

  useEffect(() => {
    const updateDay = () => {
      if (document.visibilityState === 'visible') setDay(serviceDay())
    }
    const rollover = setTimeout(updateDay, Math.max(0, nextServiceBoundary() - Date.now()) + 100)
    window.addEventListener('focus', updateDay)
    document.addEventListener('visibilitychange', updateDay)
    return () => {
      clearTimeout(rollover)
      window.removeEventListener('focus', updateDay)
      document.removeEventListener('visibilitychange', updateDay)
    }
  }, [day])

  useEffect(() => {
    setData(null)
    setContext(null)
    setChallenge(null)
    setGame(null)
    setEligibility('checking')
    setDisplayTarget(null)
  }, [location, user, day])

  useEffect(() => {
    if (!user) return
    let live = true
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 20000)
    const locationArg = { p_location_id: location }
    const dateArg = { ...locationArg, p_date: day }
    setLoading(true)
    async function read<T>(name: string, args: Record<string, unknown>): Promise<T> {
      const { data, error } = await supabase.rpc(name, args).abortSignal(controller.signal)
      if (error) throw error
      return data as T
    }
    const jobs: Promise<[MissionKey, QuestMission]>[] = []
    function check(key: MissionKey, load: () => Promise<QuestMission>) {
      jobs.push(load().then(value => [key, value], () => [key, unavailable]))
    }

    const salesGoal = (salesTools||salesSetup)&&!compact
      ? loadHomeSalesTargets(location,day,controller.signal,teamTarget).then(goal=>{
        const amount=teamTarget?goal.team_target:goal.individual_target
        if(live)setDisplayTarget((teamTarget||goal.ready)&&amount!=null&&Number.isFinite(Number(amount))?Number(amount):null)
        return {target:goal.ready&&goal.individual_target!=null?Number(goal.individual_target):null,failed:false}
      }).catch(()=>{
        if(live)setDisplayTarget(null)
        return {target:null,failed:true}
      }) : null

    async function loadProgress(){
      const scope=await read<QuestContext>('shift_quest_context',{...locationArg,p_day:day})
      if(!live)return
      setContext(scope)
      setEligibility(scope.scheduled?'scheduled':'off')
      if(!scope.scheduled){setData(null);setChallenge(null);setGame(null);await salesGoal;return}
      if (posts) check('preshift', async () => {
        const result = await loadHomeFeed(location, refresh)
        if (result.error) throw result.error
        const feed = result.data?.posts as {id: string; shift_date: string}[]
        if (!Array.isArray(feed) || feed.length >= 1000) throw Error('Feed unavailable')
        const today = feed.filter(post => post.shift_date === day && !scope.own_posts.includes(post.id))
        if (today.length > 30) throw Error('Feed too large to check')
        const views = await Promise.all(today.map(post => read<{
          required: boolean; applies_to_me?: boolean; credited_ms?: number; visible_ms?: number
        }>('preshift_minute_status', { ...locationArg, p_post_id: post.id })))
        const counted = views.map(view => (view.required && view.applies_to_me !== false
          ? view.credited_ms ?? view.visible_ms ?? 0 : view.visible_ms ?? 0) >= 60000)
        const next=today[counted.findIndex(value=>!value)]??today[0]??feed.find(post=>post.shift_date===day)
        return {...missionProgress(counted.filter(Boolean).length, today.length, scope.own_posts.length?'You wrote today’s pre-shift':'No pre-shift posted', 'posts viewed for one minute'),
          destination:next?'/preshift/feed?post='+encodeURIComponent(next.id):undefined}
      })

      if (quizzes) check('quiz', async () => {
        if (scope.quiz_required === false) return {state:'unassigned',detail:'Quiz not required for your shift'}
        const result = await read<{quizzes: {quiz:{id:string};result:unknown;scheduled?:boolean}[]}>('quiz_staff_day_v2', dateArg)
        const assigned=result.quizzes.filter(row=>!row.scheduled&&!scope.own_quizzes.includes(row.quiz.id))
        const next=assigned.find(row=>row.result==null)??assigned[0]
        return {...missionProgress(assigned.filter(row => row.result != null).length, assigned.length,
          scope.own_quizzes.length?'You wrote today’s quiz':'No quiz published', 'quizzes submitted'),
          destination:'/quizzes?date='+day+(next?'&quiz='+encodeURIComponent(next.quiz.id):'')}
      })

      if (tasks) check('tasks', async () => taskMission(await read('staff_tasks_day', {
        ...locationArg, p_day: day, p_team: false,
      })))

      if (sales) check('sales', async () => {
        const goal = salesGoal?await salesGoal:await read<SalesGoal>('my_home_sales_targets', dateArg)
          .then(value=>({target:value.ready?Number(value.individual_target):null,failed:false}))
        if(goal.failed)return unavailable
        const target=goal.target
        if (target===null || !Number.isFinite(target) || target<=0) {
          return { state: 'unassigned', detail: 'No personal target assigned' }
        }
        const profile = await read<{closeouts: {sales: number | null}[]}>('team_employee_profile', {
          ...locationArg, p_user_id: user, p_start: day, p_end: day,
        }).catch(()=>null)
        if(!profile)return unavailable
        const recorded = profile.closeouts.reduce((sum, row) => sum + Math.round(Number(row.sales ?? 0) * 100), 0)
        const hit = recorded >= Math.round(target * 100)
        return { state: hit ? 'complete' : 'open', detail: profile.closeouts.length
          ? `${salesMoney(recorded / 100)} submitted net sales`
          : 'Awaiting closeout' }
      })

      if (allowedGames) check('challenge', async () => {
        const following = new Date(day + 'T12:00:00Z')
        following.setUTCDate(following.getUTCDate() + 1)
        const [assigned, history] = await Promise.all([
          read<{active: Challenge | null}>('restaurant_daily_challenge_load', locationArg),
          read<{rows: {source: string; completed_at: string}[]}>('restaurant_game_results_load', {
            ...locationArg, p_user_id: user, p_from: day, p_to: following.toISOString().slice(0, 10),
          }),
        ])
        const active = assigned.active && allowedGames.split(',').includes(assigned.active.game_id)
          ? assigned.active : null
        if (live) setChallenge(active)
        const played = history.rows.some(row => row.source === 'daily_challenge' && serviceDay(new Date(row.completed_at)) === day)
        if (played) return { state: 'complete', detail: 'Challenge round saved' }
        return active ? { state: 'open', detail: gameCatalog.find(g => g[0] === active.game_id)?.[2] ?? 'Challenge open' }
          : { state: 'unassigned', detail: 'No active challenge' }
      })

      const [entries]=await Promise.all([Promise.all(jobs),salesGoal])
      if(live)setData(Object.fromEntries(entries))
    }
    void loadProgress().catch(()=>{
      if(live){setEligibility('unavailable');setContext(null);setData(null);setChallenge(null);setGame(null)}
    }).finally(()=>{
      clearTimeout(timeout)
      if(live)setLoading(false)
    })
    return () => { live = false; clearTimeout(timeout); controller.abort() }
  }, [location, user, day, refresh, posts, quizzes, tasks, sales, salesTools, salesSetup, teamTarget, compact, allowedGames])

  const [badgeData,setBadgeData]=useState<MissionBadgeData|null>(null)
  useEffect(()=>{
    let live=true
    void missionBadgeStudio(location).then(result=>{if(live)setBadgeData(result)}).catch(()=>{if(live)setBadgeData(null)})
    return()=>{live=false}
  },[location,user,refresh])
  const awardKeys=new Set(badgeData?.awards.map(award=>award.mission_key))
  const scheduled=eligibility==='scheduled'
  const enabled = shiftQuestMissions.filter(mission => scheduled&&allowed[mission.key])
  const displayed=shiftQuestMissions.filter(mission=>
    mission.key==='sales'?salesTools||salesSetup:allowed[mission.key])
  const offShift=eligibility==='off'
  const practiceGames=offShift&&access.can('training')
  const forms=[
    {key:'staff-closeout',label:'Submit closeout',path:'/closeout/staff',icon:ReceiptText,form:context?.staff_closeout,allowed:access.can('closeout','staff')},
    {key:'manager-closeout',label:'Submit manager closeout',path:'/closeout/manager?date='+day,icon:ReceiptText,form:context?.manager_closeout,allowed:teamTarget&&access.can('closeout','manager')},
    {key:'disposal',label:'Submit disposal form',path:'/inventory?from=shift-challenge',icon:Trash2,form:context?.disposal,allowed:access.can('inventory','disposal')},
  ].filter(entry=>entry.allowed&&(scheduled&&entry.form?.required||offShift&&entry.key!=='manager-closeout'))
  const endedChallenge=context?.ended_challenge
  const endedDeadline=endedChallenge&&allowedGames.split(',').includes(endedChallenge.game_id)?endedChallenge.ends_at:null
  const deadlines={
    preshift:context?.start_work_due,quiz:context?.start_work_due,tasks:context?.tasks_due,
    sales:context?.service_cutoff,challenge:challenge?.ends_at??endedDeadline,
  }
  const { done, assigned, cleared } = questProgress(enabled.map(mission => data?.[mission.key] ?? unavailable))
  if (scheduled && !enabled.length && !badgeData?.awards.length && !badgeData?.missions.some(mission=>mission.mission_key.startsWith("custom:")) && !access.manager && compact) return null

  return <section className={compact?"crew-quest crew-quest-compact":"crew-quest"} aria-label={compact?"My challenge progress":"Shift Challenge"} data-cleared={cleared}>
    <header>
      <div><h3>{compact?'My challenge progress':'Shift Challenge'}</h3><small>{serviceDateLabel(day)}</small></div>
      <button type="button" disabled={loading} onClick={() => setRefresh(value => value + 1)}>Refresh progress</button>
    </header>
    {!compact&&<Link className="shift-mission-manager" to="/mission-manager">Mission Manager</Link>}
    {!compact&&<AccessSection page="home" section="schedule">
      <LayoutSection id="home.nextShift" label="My next shift"><ProfileNextShift location={location}/></LayoutSection>
    </AccessSection>}
    <div className="crew-quest-progress">
      {cleared?<QuestBadgeMark design={badge}/>:<Trophy aria-hidden="true" size={22}/>}
      <strong>{eligibility==='off'?'No shift scheduled today':eligibility==='unavailable'?'Couldn’t verify your schedule':eligibility==='checking'?'Checking your schedule…':cleared ? safeQuestBadge(badge).title : !data ? 'Checking your missions…'
        : assigned > 0 ? `${done} / ${assigned} missions complete`
        : enabled.some(mission => data[mission.key]?.state === 'unavailable') ? 'Progress unavailable'
        : 'No missions assigned yet'}</strong>
      {assigned > 0 && <progress aria-label="Missions completed" max={assigned} value={done}/>}
      {cleared && canShare && <button type="button" disabled={loading}
        onClick={() => onShare(shiftQuestBadgeMessage)}>Share badge</button>}
    </div>
    {scheduled&&(compact ? <>
      <ul className="crew-quest-milestones" aria-label="Mission milestones">
        {enabled.map(({key,label,icon:Icon}) => {
          const state = data?.[key]?.state
          const status = state==='complete'?'Complete':state==='open'?'In progress':state==='unassigned'?'Unassigned':state==='unavailable'?'Unavailable':'Checking'
          return <li key={key} data-state={state}>
            <Icon size={17} aria-hidden="true"/><span>{label}</span><small>{status}</small>
          </li>
        })}
      </ul>
      <Link to="/">Open Shift Challenge on Home →</Link>
    </> : null)}
    {!compact&&(displayed.length>0||forms.length>0)&&<ul className="shift-mission-tiles">
      {displayed.map(({key,label,icon:Icon,path})=>{
        const progress=key==='sales'&&teamTarget?undefined:data?.[key]
        const detail=key==='sales'&&teamTarget?'Open calculator':
          offShift&&key!=='sales'?(key==='challenge'?(practiceGames?'Practice games':'Available on a scheduled shift'):'Open '+label.toLowerCase()):
          progress?.detail??(key==='sales'?'Open calculator':eligibility==='unavailable'?'Progress unavailable':'Checking…')
        const missionDetail=key==='challenge'&&progress?.state==='unassigned'&&endedDeadline?'Challenge ended':detail
        const missionBadge=badgeData?.missions.find(mission=>mission.mission_key===key)
        const tile=<><Icon size={19} aria-hidden="true"/>
          <span><strong>{missionBadge?.label??label}</strong>
          {key==='sales'&&displayTarget!==null&&<small>{salesMoney(displayTarget)} {teamTarget?'team target':'assigned'}</small>}
          {key==='sales'&&teamTarget&&displayTarget===null&&!loading&&<small>Team target unavailable for this day</small>}
          <small>{missionDetail}</small>
          {(progress?.state==='open'||progress?.state==='complete'||key==='sales'&&displayTarget!==null||key==='challenge'&&!!endedDeadline)&&
            <Deadline value={deadlines[key]} day={day}/>}
          {key==='challenge'&&challenge?.focus&&<small>{challenge.focus}</small>}
          {progress?.state==='complete'&&<small>✓ Complete{missionBadge&&<> · <QuestBadgeMark design={missionBadge.badge}/> {missionBadge.badge.title}</>}</small>}</span>
        </>
        return <li key={key} data-state={progress?.state}>
          {key==='challenge'?practiceGames?<Link to="/training/games">{tile}</Link>:<button type="button" disabled={!challenge}
            onClick={()=>challenge&&setGame(challenge.game_id)}>{tile}</button>
          :path?<Link to={progress?.destination??(key==='quiz'?path+'?date='+day:path)}>{tile}</Link>:tile}
        </li>
      })}
      {forms.map(({key,label,path,icon:Icon,form})=><li key={key} data-state={form?.done?'complete':form?.required?'open':undefined}>
        <Link to={path}>
          <Icon size={19} aria-hidden="true"/>
          <span><strong>{label}</strong>{form?.required&&<Deadline value={context?.service_cutoff} day={day}/>}
            <small>{form?.done?'✓ Submitted':form?.required?'Required for this shift':'Open form'}</small></span>
        </Link>
      </li>)}
    </ul>}
    {scheduled&&!compact&&badgeData?.missions.some(mission=>mission.mission_key.startsWith('custom:'))&&<details>
      <summary>Custom missions</summary>
      <ul>{badgeData.missions.filter(mission=>mission.mission_key.startsWith('custom:')).map(mission=><li key={mission.mission_key}>
        <QuestBadgeMark design={mission.badge}/><div><strong>{mission.label}</strong><small>{mission.instructions}</small></div>
        <small>{awardKeys.has(mission.mission_key)?'Badge earned':'Manager review required'}</small>
      </li>)}</ul>
    </details>}
    {!!badgeData?.awards.length&&<details>
      <summary>My awarded badges · {badgeData.awards.length}</summary>
      <ul>{badgeData.awards.map(award=><li key={award.mission_key}><QuestBadgeMark design={award.badge}/>
        <div><strong>{award.badge.title}</strong><small>{award.reason}</small></div>
      </li>)}</ul>
    </details>}
    {scheduled&&game && <TaskDialog title="Daily Challenge" onClose={() => { setGame(null); setRefresh(value => value + 1) }}>
      <RestaurantGamesPage initialGame={game} embedded dailyChallenge/>
    </TaskDialog>}
  </section>
}
