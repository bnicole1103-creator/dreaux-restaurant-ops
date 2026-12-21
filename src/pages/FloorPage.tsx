import {ReservationCardOnFileIcon} from '../components/ReservationCardOnFileIcon'
import {ReservationOccasionIcons} from '../components/ReservationOccasionIcons'
import { ReservationQrButton } from '../components/ReservationQrButton'
import { floorSeatingErrorMessage } from '../lib/floorSeatingError'
import {shiftClock} from '../lib/calendarDates'
import {TaskDialog} from '../components/TaskDialog'
import type { CSSProperties } from 'react'
import {ClearReservationButton} from '../components/ClearReservationButton'
import {watchReservations} from '../lib/reservationRefresh'
import {ServerWorkload} from '../components/ServerWorkload'
import {replanReservations} from '../lib/reservationPlanning'
import {type CapacityData,type CapacityBooking} from '../lib/reservationCapacity'
import {FloorGuestSidebar} from '../components/FloorGuestSidebar'
import {TableMapChoice} from '../components/TableMapChoice'
import {PartySizeInput} from '../components/PartySizeInput'
import './FloorPhone.css'
import {ReservationEntryHistory} from '../components/ReservationEntryHistory'
import {useLocation,useNavigate} from 'react-router-dom'
import {ReservationGuestInfo} from '../components/ReservationGuestInfo'
import {suggestTableGroups} from '../lib/seatingSuggestions'
import {ReservationCapacityPlanner} from '../components/ReservationCapacityPlanner'
// reservation-capacity-planner-v1
import './FloorCompactCards.css'
import '../components/FloorCompactStatus.css'
import {ReservationFileUpload} from '../components/ReservationFileUpload'
import {reservationFilesImport} from '../lib/reservationCsv'
import {ReservationGuestbook} from '../components/ReservationGuestbook'
import {notifyReservationsChanged} from '../lib/reservationSync'
import {activeReservations,isCanceledReservation,useReservationRevision} from '../lib/reservationSync'
import {FloorFloatingPanel} from '../components/FloorFloatingPanel'
import './FloorWorkspace.css'
import {orderRooms} from '../lib/roomOrder'
import {DesignSection} from '../components/DesignSection'
import { TeamProfileName } from '../components/TeamProfileName'
import {AccessSection,useAppAccess} from '../components/AppAccess'
// page-designer-instrumented
import { PageWord, PageInput, PageOption } from "../components/PageDesign"
import { ManualReservation, reservationToday } from '../components/ManualReservation'
import { ScreenText } from "../components/ScreenText"
import { WalkinPanel, type Walkin } from '../components/WalkinPanel'
import {LiveSeatingFinder} from '../components/LiveSeatingFinder'
import { FloorScheduleBox } from '../components/FloorScheduleBox'
import { ScheduledSectionEmployeePicker } from '../components/ScheduledSectionEmployeePicker'
import { SectionSchedule, type SectionPlan, type SectionEditRequest } from '../components/SectionSchedule'
import { floorRoomRatio, floorTableGeometry } from '../lib/floorPhotoLayout'
import './FloorMap.css'
import './ReservationTables.css'
import { serviceDay } from '../lib/serviceDay'
import './FloorSimpleControls.css'
import { recommendSections } from '../lib/smartSections'
import {FutureReservations} from '../components/FutureReservations'
import { ReservationEditor } from '../components/ReservationEditor'
import { useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { loadTenantData } from '../lib/tenant'
import {
  loadLocationTeam,
  type TeamMember,
} from '../lib/team'
import {
  type Shift,
} from '../lib/shifts'
import './FloorSelection.css'

type Room = {
  id: string
  location_id: string
  name: string
  display_order: number
}

type FloorTable = {
  id: string
  location_id: string
  room_id: string
  table_name: string
  seat_count: number
  shape: 'round' | 'square' | 'rectangle'
  position_x: number
  position_y: number
  width: number
  height: number
}

type ServerAssignment = {
  id: string
  table_id: string
  server_id: string | null
  guest_name?: string | null
}

type ShiftSectionCard = {
  id: string
  configurationId: string
  name: string
  employeeId: string | null
  guestName?: string | null
  tableIds: string[]
  totalSeats: number
}

type ActiveTableSession = {
  id: string
  reservationId?: string | null
  primaryTableId: string
  serverId: string | null
  guestName: string | null
  partySize: number
  status: string
  seatedAt: string
  tableIds: string[]
}


type ReservationRecord = {
  reservation_date: string
  placement_locked?: boolean
  cancellation_cleared_at?: string | null
  table_ids: string[]
  assigned_server_id: string | null
  edit_version: number
  id: string
  reservation_time: string | null
  guest_name: string
  party_size: number
  phone: string | null
  email: string | null
  table_id: string | null
  table_name: string | null
  status: string
  occasion: string | null
  is_birthday: boolean
  is_vip: boolean
  notes: string | null
}

type SmartRecommendation = {
  scheduled?:boolean;
  employeeId: string
  employeeName: string
  score: number
  avgSalesPerHour: number | null
  timedUses: number
  avgNetSales: number
  historicalUses: number
  lastCloseoutDate: string | null
  currentSeats: number
  exactHistory: boolean
  reason: string
}


type RotationCounter = {
  id: string
  user_id: string | null
  slot_number: number
  display_name: string
  cover_count: number
}


type RotationLogEntry = {
  id: string
  rotation_counter_id: string | null
  user_id: string | null
  display_name: string
  table_id: string | null
  table_name: string | null
  covers_delta: number
  action: string
  created_at: string
}

export function FloorPage() {
 const seatingRoute=useLocation()
 const navigate=useNavigate()
 const floorAccess=useAppAccess()
 const [floorView,setFloorView]=useState<'map'|'sections'|'overview'|'tools'|'rooms'>('map')
  const [seatReservationId,setSeatReservationId]=useState('')
  const [seatingHistory,setSeatingHistory]=useState<{session_id:string;server_id:string;server_name:string;table_names:string;party_size:number;source:string;seated_at:string;closed_at:string|null;status:string}[]>([])
  const [historyError,setHistoryError]=useState('')
  const seatingRequest=useRef<{key:string;id:string}|null>(null),seatingLock=useRef(false)
  const [pendingWalkin,setPendingWalkin]=useState<Walkin|null>(null)
  const [walkinRefresh,setWalkinRefresh]=useState(0)
  const [smartDay,setSmartDay]=useState(serviceDay)
  const [smartRole,setSmartRole]=useState('server')
  const [smartPotential,setSmartPotential]=useState(true)
  const [smartNotice,setSmartNotice]=useState('')
  const [smartError,setSmartError]=useState('')
  const [floorNotice,setFloorNotice]=useState('')
  const [seatServerId,setSeatServerId]=useState('')
  const [manualReservation,setManualReservation]=useState(false)
  const [organizationId, setOrganizationId] = useState('')
  const [locationId, setLocationId] = useState('')

  const swipeStart=useRef<{x:number;y:number}|null>(null)
  const suppressTableClick=useRef(false)
  const [rooms, setRooms] = useState<Room[]>([])
  function switchRoom(direction:number){
    if(arrangeMode||rooms.length<2)return
    const index=rooms.findIndex(r=>r.id===activeRoomId)
    const next=Math.max(0,Math.min(rooms.length-1,index+direction))
    setActiveRoomId(rooms[next].id)
  }
  const [tables, setTables] = useState<FloorTable[]>([])
  const [team, setTeam] = useState<TeamMember[]>([])
  const [shifts, setShifts] = useState<Shift[]>([])
  const [activeShiftId, setActiveShiftId] = useState('')

  const [baseAssignments, setAssignments] =
    useState<ServerAssignment[]>([])

  const [baseSectionCards, setSectionCards] =
    useState<ShiftSectionCard[]>([])

  const [activeSessions, setActiveSessions] =
    useState<ActiveTableSession[]>([])

  const [canceledBookings, setCanceledBookings] = useState<ReservationRecord[]>([])
  const [reservations, setReservations] =
    useState<ReservationRecord[]>([])

  const [editingBooking,setEditingBooking] = useState<ReservationRecord | null>(null)
  const [sidebarReservationId,setSidebarReservationId]=useState('')
  const [showReservationsPanel, setShowReservationsPanel] =
    useState(false)

  const [reservationUploadMessage, setReservationUploadMessage] =
    useState('')

  const [showSmartPanel, setShowSmartPanel] = useState(false)

  const [smartRecommendations, setSmartRecommendations] =
    useState<SmartRecommendation[]>([])

  const [smartLoading, setSmartLoading] = useState(false)

  const [showTableEditor, setShowTableEditor] = useState(false)
  const [editingTableId, setEditingTableId] = useState('')
  const [editTableName, setEditTableName] = useState('')
  const [editSeatCount, setEditSeatCount] = useState(2)

  const [addTableError,setAddTableError]=useState('')
  const [showAddTablePanel, setShowAddTablePanel] = useState(false)
  const [newTableName, setNewTableName] = useState('')
  const [newTableSeats, setNewTableSeats] = useState(2)
  const [newTableShape, setNewTableShape] =
    useState<'round' | 'square' | 'rectangle'>('round')


  const [showRotationPanel, setShowRotationPanel] = useState(false)
  const [rotationServers, setRotationServers] =
    useState<RotationCounter[]>([])
  const [rotationServerCount, setRotationServerCount] = useState(4)
  const [rotationSetupUserIds, setRotationSetupUserIds] =
    useState<string[]>(['', '', '', ''])
  const [rotationCustomNames, setRotationCustomNames] =
    useState<string[]>(['', '', '', ''])
  const [showRotationLogPanel, setShowRotationLogPanel] =
    useState(false)
  const [rotationLog, setRotationLog] =
    useState<RotationLogEntry[]>([])
  const [rotationTableByServer, setRotationTableByServer] =
    useState<Record<string, string>>({})
  const [rotationCoversByServer, setRotationCoversByServer] =
    useState<Record<string, number>>({})


  const [tableCheckSnoozes, setTableCheckSnoozes] = useState<Record<string, number>>({})
  const [clockTick, setClockTick] = useState(Date.now())
  const floorDay = serviceDay(new Date(clockTick))
  const shiftOpening = useRef(false)
  const shiftRevision = useRef(0)

  const [scheduleRefresh,setScheduleRefresh]=useState(0)
  const [sectionPlans,setSectionPlans]=useState<SectionPlan[]>([])
  const [serverClockOffset,setServerClockOffset]=useState(0)
  const activePlans=useMemo(()=>sectionPlans.filter(p=>p.published_at && p.assignable && new Date(p.starts_at).getTime()<=clockTick+serverClockOffset && clockTick+serverClockOffset<new Date(p.ends_at).getTime()),[sectionPlans,clockTick,serverClockOffset])
  const plannedTables=useMemo(()=>new Set(activePlans.flatMap(p=>p.table_ids)),[activePlans])
  const assignments=useMemo(()=>[
    ...baseAssignments.filter(a=>!plannedTables.has(a.table_id)),
    ...activePlans.flatMap(p=>p.table_ids.map(id=>({id:`${p.id}:${id}`,table_id:id,server_id:p.employee_id,guest_name:p.guest_name})))
  ],[baseAssignments,activePlans,plannedTables])
  const serverPalette=['#bce5ff','#f9cfaa','#c9edb5','#e0c9fa','#ffc4d7','#a9e8de','#f7e999','#c6d2ff','#e8d1b9','#d8ecce','#f4bedf','#bce0ed']
  const serverKeys=[...new Set(assignments.map(a=>a.server_id||'guest:'+a.guest_name))].sort()
  const serverSwatch=(key:string)=>{const i=Math.max(0,serverKeys.indexOf(key));return i<serverPalette.length?serverPalette[i]:`hsl(${(i*137.508)%360} 65% 80%)`}
  const sectionCards=useMemo(()=>[
    ...baseSectionCards.map(c=>({...c,tableIds:c.tableIds.filter(id=>!plannedTables.has(id)),totalSeats:c.tableIds.filter(id=>!plannedTables.has(id)).reduce((sum,id)=>sum+(tables.find(t=>t.id===id)?.seat_count??0),0)})).filter(c=>c.tableIds.length),
    ...activePlans.map(p=>({id:p.id,configurationId:p.id,name:`${p.name} (scheduled)`,employeeId:p.employee_id,guestName:p.guest_name,tableIds:p.table_ids,totalSeats:p.table_ids.reduce((sum,id)=>sum+(tables.find(t=>t.id===id)?.seat_count??0),0)}))
  ],[baseSectionCards,activePlans,plannedTables,tables])

  const [tableAssignmentDraft, setTableAssignmentDraft] = useState<{reservation: ReservationRecord; tableIds: string[]} | null>(null)
  const [tableAssignmentSaving, setTableAssignmentSaving] = useState(false)
  const [tableAssignmentError, setTableAssignmentError] = useState('')
  const assignmentMapRef = useRef<HTMLElement>(null)

  const [fitRoom, setFitRoom] = useState(true)
  const [activeRoomId, setActiveRoomId] = useState('')

  const [selectedTableIds, setSelectedTableIds] =
    useState<string[]>([])

const [showTablePanel, setShowTablePanel] = useState(false)
const [tableTransfer, setTableTransfer] = useState<{ sessionId: string; tableId: string }>({ sessionId: '', tableId: '' })
const [tableTransferError, setTableTransferError] = useState('')

  const [showShiftPanel, setShowShiftPanel] = useState(false)
const [showSeatPanel, setShowSeatPanel] = useState(false)
const [approvedSeatGroups,setApprovedSeatGroups]=useState<string[][]>([]),[seatGroupError,setSeatGroupError]=useState('')

const [guestName, setGuestName] = useState('')
const [guestPhone, setGuestPhone] = useState('')
const [guestEmail, setGuestEmail] = useState('')
const [partySize, setPartySize] = useState(1)
  const [newShiftName, setNewShiftName] = useState('Dinner')

  const [scheduleEditRequest,setScheduleEditRequest]=useState<SectionEditRequest|undefined>()

  const [loading, setLoading] = useState(true)
  const [loadAttempt,setLoadAttempt]=useState(0)
  const [floorLoadError,setFloorLoadError]=useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  // --- Floor arrangement (drag-to-position) ---
  const [arrangeMode, setArrangeMode] = useState(false)
  const [draggingTableId, setDraggingTableId] = useState('')
  const floorCanvasRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const controller=new AbortController()
    const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(15000)])
    setLoading(true)
    setFloorLoadError('')
    async function loadFloor() {
      try {
        const tenant = await loadTenantData()
        if(controller.signal.aborted)return
        const location = tenant.locations[0]

        if (!location) {
          throw new Error('No active location was found.')
        }

        const [
          roomResult,
          tableResult,
          teamResult,
          shiftResult,
        ] = await Promise.all([
          supabase
            .from('rooms')
            .select(
              'id, location_id, name, display_order',
            )
            .eq('location_id', location.id)
            .eq('is_active', true)
            .order('display_order').abortSignal(signal),

          supabase
            .from('floor_tables')
            .select(`
              id,
              location_id,
              room_id,
              table_name,
              seat_count,
              shape,
              position_x,
              position_y,
              width,
              height
            `)
            .eq('location_id', location.id)
            .eq('is_active', true).abortSignal(signal),

          loadLocationTeam(location.id,signal),

          loadFloorShifts(location.id,serviceDay(),signal),
        ])

        if(controller.signal.aborted)return
        if (roomResult.error) throw roomResult.error
        if (tableResult.error) throw tableResult.error

        const defaultRooms = orderRooms(roomResult.data ?? [])
        let savedOrder:string[]=[]
        try{savedOrder=JSON.parse(localStorage.getItem('floor-room-order:'+location.id)??'[]');if(!Array.isArray(savedOrder))savedOrder=[]}catch{savedOrder=[]}
        const nextRooms = [...defaultRooms].sort((a,b)=>{const ai=savedOrder.indexOf(a.id),bi=savedOrder.indexOf(b.id);return (ai<0?999:ai)-(bi<0?999:bi)})
        const nextShifts = shiftResult ?? []

        setOrganizationId(tenant.organization.id)
        setLocationId(location.id)
        setRooms(nextRooms)

        setTables(
          (tableResult.data ?? []) as FloorTable[],
        )

        setTeam(teamResult)
        setShifts(nextShifts)

        setActiveRoomId(nextRooms[0]?.id ?? '')
        setActiveShiftId(nextShifts[0]?.id ?? '')
      } catch (caughtError) {
        if(controller.signal.aborted)return
        setFloorLoadError(
          String(
            (signal.aborted?'The floor took too long to load.':(caughtError as {message?:string})?.message)
            || 'Unable to load the floor.'
          ),
        )
      } finally {
        if(!controller.signal.aborted)setLoading(false)
      }
    }

    void loadFloor()
    return ()=>controller.abort()
  }, [loadAttempt])

  useEffect(() => {
    const intervalId = window.setInterval(() => {
      setClockTick(Date.now())
    }, 30000)

    return () => window.clearInterval(intervalId)
  }, [])

  useEffect(() => {
    if (!activeShiftId) {
      setAssignments([])
      setSectionCards([])
      setActiveSessions([])
      setSessionCountShift('')
      sessionLoadSequence.current++
      return
    }

    loadAssignments(activeShiftId)
    loadSections(activeShiftId)
    loadRotation(activeShiftId)

    if (locationId) {
      loadReservations(locationId)
    }
  }, [activeShiftId, locationId])

  useEffect(() => {
    if (!locationId) return
    let request: AbortController | undefined
    async function refreshShifts() {
      if (shiftOpening.current || document.visibilityState !== 'visible') return
      request?.abort()
      const controller = new AbortController()
      request = controller
      const day = serviceDay()
      const revision = shiftRevision.current
      try {
        const next = await loadFloorShifts(locationId, day, AbortSignal.any([
          controller.signal, AbortSignal.timeout(12000),
        ]))
        if (controller.signal.aborted || shiftOpening.current || revision !== shiftRevision.current || day !== serviceDay()) return
        setShifts(next)
        setActiveShiftId(current => next.some(shift => shift.id === current) ? current : next[0]?.id ?? '')
      } catch {
        // Keep the current-day view available. Open Shift also checks the server before saving.
      }
    }
    function onForeground() {
      if (document.visibilityState !== 'visible') return
      setClockTick(Date.now())
      void refreshShifts()
    }
    void refreshShifts()
    window.addEventListener('focus', onForeground)
    document.addEventListener('visibilitychange', onForeground)
    return () => {
      request?.abort()
      window.removeEventListener('focus', onForeground)
      document.removeEventListener('visibilitychange', onForeground)
    }
  }, [locationId, floorDay])

  async function loadFloorShifts(loc: string, date: string, signal=AbortSignal.timeout(12000)): Promise<Shift[]> {
    const r=await supabase.rpc('floor_current_shifts',{p_location_id:loc}).abortSignal(signal)
    if (r.error?.code==='PGRST202') {
      const fallback=await supabase.from('shifts').select('id,organization_id,location_id,shift_date,shift_name,status')
        .eq('location_id',loc).eq('shift_date',date).in('status',['scheduled','open','closed']).order('created_at').abortSignal(signal)
      if(fallback.error)throw fallback.error
      return ((fallback.data??[]) as Shift[]).sort((a,b)=>Number(b.status==='open')-Number(a.status==='open')||
        Number(b.status==='scheduled')-Number(a.status==='scheduled'))
    }
    if(r.error)throw r.error
    return ((r.data ?? []) as Shift[]).sort((a,b)=>({open:0,scheduled:1,closed:2,cancelled:3}[a.status]-{open:0,scheduled:1,closed:2,cancelled:3}[b.status]))
  }
  function assignedTables(reservation: ReservationRecord) {
    if(reservation.table_ids?.length)return reservation.table_ids
    if(reservation.table_id)return [reservation.table_id]
    const matches=tables.filter(table=>table.table_name===reservation.table_name)
    return matches.length===1?[matches[0].id]:[]
  }

  function showReservationTables(reservation: ReservationRecord) {
    const ids=assignedTables(reservation)
    const first=tables.find(table=>ids.includes(table.id))
    if(first)setActiveRoomId(first.room_id)
    setSelectedTableIds(ids)
    setFloorView('map')
    setShowReservationsPanel(false)
    if(first)assignmentMapRef.current?.focus()
  }

  function beginReservationSeating(reservation: ReservationRecord) {
    if(activeShift?.status!=='open'){
      setError('')
      setShowShiftPanel(true)
      return
    }
    showReservationTables(reservation)
    setSeatReservationId(reservation.id)
    setPendingWalkin(null)
    setGuestName(reservation.guest_name)
    setGuestPhone(reservation.phone??'')
    setGuestEmail(reservation.email??'')
    setPartySize(reservation.party_size)
    setSeatServerId(reservation.assigned_server_id??'')
    setShowSeatPanel(true)
  }
  function openSeating() {
    if(activeShift?.status!=='open'){setError('Open the shift before seating guests. You can assign sections while it is scheduled or closed.');return}
    const servers=[...new Set(selectedTableIds.map(id=>assignments.find(a=>a.table_id===id)?.server_id).filter(Boolean))]
    setSeatServerId(servers.length===1?servers[0] ?? '':'')
    setShowSeatPanel(true)
  }
  async function loadAssignments(shiftId: string) {
    const { data, error: assignmentError } =
      await supabase
        .from('server_assignments')
        .select('id, table_id, server_id, guest_name')
        .eq('shift_id', shiftId)

    if (assignmentError) {
      setError(assignmentError.message)
      return
    }

    setAssignments(
      (data ?? []) as ServerAssignment[],
    )
  }

  async function loadSections(shiftId: string) {
    const {
      data: shiftSections,
      error: sectionError,
    } = await supabase
      .from('shift_sections')
      .select(`
        id,
        section_configuration_id,
        employee_id,
        guest_name,
        assignment_status
      `)
      .eq('shift_id', shiftId)
      .neq('assignment_status', 'cancelled')

    if (sectionError) {
      setError(sectionError.message)
      return
    }

    try {
      const cards = await Promise.all(
        (shiftSections ?? []).map(
          async (section) => {
            const [
              configurationResult,
              tableResult,
            ] = await Promise.all([
              supabase
                .from('section_configurations')
                .select(
                  'id, name, total_seats',
                )
                .eq(
                  'id',
                  section.section_configuration_id,
                )
                .single(),

              supabase
                .from('shift_section_tables')
                .select('table_id')
                .eq(
                  'shift_section_id',
                  section.id,
                ),
            ])

            if (configurationResult.error) {
              throw configurationResult.error
            }

            if (tableResult.error) {
              throw tableResult.error
            }

            return {
              id: section.id,

              configurationId:
                section.section_configuration_id,

              name:
                configurationResult.data.name ||
                'Section',

              employeeId: section.employee_id,
              guestName: section.guest_name,

              tableIds: (
                tableResult.data ?? []
              ).map((row) => row.table_id),

              totalSeats:
                (tableResult.data ?? []).reduce((sum,row)=>sum+(tables.find(t=>t.id===row.table_id)?.seat_count ?? 0),0),
            }
          },
        ),
      )

      setSectionCards(cards)
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : 'Unable to load sections.',
      )
    }
  }

  const [sessionCountShift,setSessionCountShift]=useState('')
  const sessionLoadSequence=useRef(0)
  const [seatingReadError,setSeatingReadError]=useState('')
  async function loadTableSessions(shiftId: string) {
    const request=++sessionLoadSequence.current
    const host = await supabase.rpc('floor_host_live_seating',{
      p_location_id:locationId,p_day:serviceDay(),
    })
    if(request!==sessionLoadSequence.current)return
    if(Array.isArray(host.data)){
      setActiveSessions(host.data as ActiveTableSession[])
      setSessionCountShift(shiftId)
      setSeatingReadError('')
      return
    }
    // Keep the existing floor read path for other roles and during migration rollout.
    if(!shiftId){
      setSeatingReadError(host.error?'Open or reload the current shift to check occupied tables.':'')
      return
    }

    const { data: sessions, error: sessionError } =
      await supabase
        .from('table_sessions')
        .select(`
          id,
          table_id,
          server_id,
          guest_name,
          party_size,
          status,
          seated_at,
          closed_at,
          reservation_id
        `)
        .eq('shift_id', shiftId)
        .is('closed_at', null)

    if(request!==sessionLoadSequence.current)return
    if (sessionError) {
      setSessionCountShift('')
      setSeatingReadError(sessionError.message)
      return
    }

    const sessionRows = sessions ?? []

    if (sessionRows.length === 0) {
      setActiveSessions([])
      setSessionCountShift(shiftId)
      setSeatingReadError('')
      return
    }

    const sessionIds = sessionRows.map((session) => session.id)

    const { data: links, error: linkError } =
      await supabase
        .from('table_session_tables')
        .select('table_session_id, table_id')
        .in('table_session_id', sessionIds)

    if(request!==sessionLoadSequence.current)return
    if (linkError) {
      setSessionCountShift('')
      setSeatingReadError(linkError.message)
      return
    }

    const linkedTables = links ?? []

    const nextSessions: ActiveTableSession[] =
      sessionRows.map((session) => {
        const tableIds = linkedTables
          .filter(
            (link) =>
              link.table_session_id === session.id,
          )
          .map((link) => link.table_id)

        if (
          session.table_id &&
          !tableIds.includes(session.table_id)
        ) {
          tableIds.unshift(session.table_id)
        }

        return {
          id: session.id,
          primaryTableId: session.table_id,
          reservationId: session.reservation_id,
          serverId: session.server_id,
          guestName: session.guest_name,
          partySize: session.party_size ?? 1,
          status: session.status ?? 'seated',
          seatedAt: session.seated_at,
          tableIds,
        }
      })

    setActiveSessions(nextSessions)
    setSessionCountShift(shiftId)
    setSeatingReadError('')
  }

  const reservationRevision=useReservationRevision(locationId)
  useEffect(()=>{if(locationId)void loadReservations(locationId);if(locationId)void loadTableSessions(activeShiftId);if(activeShiftId){void loadAssignments(activeShiftId);void loadSections(activeShiftId)}},[locationId,activeShiftId,reservationRevision])

  useEffect(() => {
    if (!locationId || !activeShiftId || shifts.find(shift => shift.id === activeShiftId)?.status !== 'open') return
    const refresh = () => {
      if (document.visibilityState === 'visible') void loadTableSessions(activeShiftId)
    }
    const timer = window.setInterval(refresh, 20000)
    window.addEventListener('focus', refresh)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', refresh)
    }
  }, [locationId, activeShiftId, shifts.find(shift => shift.id === activeShiftId)?.status])

  async function loadReservations(locationIdValue: string) {
    const reservationDate =
      serviceDay()

    const fields = 'id,reservation_date,reservation_time,guest_name,party_size,phone,email,table_id,table_name,table_ids,status,occasion,is_birthday,is_vip,notes,assigned_server_id,edit_version,cancellation_cleared_at'
    const selectBookings=(columns:string)=>supabase.from('reservations').select(columns)
      .eq('location_id',locationIdValue).eq('reservation_date',reservationDate).order('reservation_time')
    const initial=await selectBookings(fields+',placement_locked')
    // Older database releases continue to show the reservation list while the migration rolls out.
    const {data,error:reservationError}=initial.error?.code==='42703' ? await selectBookings(fields) : initial

    if (reservationError) {
      setError(reservationError.message)
      return
    }

    const bookings = (data ?? []) as unknown as ReservationRecord[]
    setCanceledBookings(bookings.filter(booking=>isCanceledReservation(booking.status)&&!booking.cancellation_cleared_at))
    setReservations(activeReservations(bookings))
  }

  async function handleReservationUpload(
    event: React.ChangeEvent<HTMLInputElement>,
  ) {
    const files = Array.from(event.target.files??[])

    if (!files.length || !locationId) {
      return
    }

    try {
      setSaving(true)
      setError('')
      setReservationUploadMessage('Reading reservation file…')

      const batch=await reservationFilesImport(files,locationId,organizationId,activeShift?.shift_date??reservationToday())
      const insertRows = batch.rows.map(row=>{
        const table=tables.find(t=>t.table_name.trim().toLowerCase()===row.table_name?.trim().toLowerCase())
        return {...row,table_id:table?.id??null}
      })
      const merge=await supabase.rpc('reservation_submit',{p_location_id:locationId,p_rows:insertRows})
      if(merge.error)throw merge.error

      notifyReservationsChanged()
      await loadReservations(locationId)

      setReservationUploadMessage(`${batch.files} files read · ${merge.data.added} new reservations added · ${merge.data.duplicates} duplicates skipped · ${merge.data.matched} new reservations matched to tables · ${merge.data.guests??0} guestbook profiles updated · Dates: ${batch.dates.join(', ')} (Central time)`)

      setShowReservationsPanel(true)
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : caughtError && typeof caughtError === 'object' && 'message' in caughtError
            ? String(caughtError.message)
            : 'Unable to upload reservations.',
      )
    } finally {
      setSaving(false)
      event.target.value = ''
    }
  }

  function formatReservationTime(timeValue: string | null) {
    if (!timeValue) return 'Time TBD'

    const match = timeValue.match(/^(\d{1,2}):(\d{2})/)

    if (!match) return timeValue

    const hour24 = Number(match[1])
    const minutes = match[2]

    if (
      Number.isNaN(hour24) ||
      hour24 < 0 ||
      hour24 > 23
    ) {
      return timeValue
    }

    const period = hour24 >= 12 ? 'PM' : 'AM'
    const hour12 = hour24 % 12 || 12

    return `${hour12}:${minutes} ${period}`
  }

  function reservationForTable(tableId: string) {
    return (
      reservations.find(
        (reservation) =>
          assignedTables(reservation).includes(tableId) &&
          !['cancelled', 'canceled', 'seated','no_show','completed'].includes(
            reservation.status.toLowerCase(),
          ),
      ) ?? null
    )
  }

   async function handleSmartSection() {
    if (!selectedTableIds.length || smartLoading || saving || arrangeMode) return
    setSmartLoading(true);setSmartNotice('');setSmartError('');setSmartRecommendations([]);setShowSmartPanel(true)
    const selected=[...selectedTableIds]
    const loads:Record<string,number>={}
    const planned:Record<string,Set<string>>={}
    const planDay=(value:string)=>new Date(Date.parse(value)-4*3600000).toLocaleDateString('en-CA',{timeZone:'America/Chicago'})
    sectionPlans.filter(a=>a.published_at&&planDay(a.starts_at)<=smartDay&&planDay(a.ends_at)>=smartDay).forEach(a=>{if(a.employee_id){planned[a.employee_id]??=new Set();a.table_ids.filter(id=>!selected.includes(id)).forEach(id=>planned[a.employee_id!].add(id))}})
    Object.entries(planned).forEach(([id,ids])=>{loads[id]=[...ids].reduce((sum,id)=>sum+(tables.find(t=>t.id===id)?.seat_count??0),0)})
    try {
      const history=await supabase.rpc('floor_smart_context',{p_location_id:locationId,p_table_ids:selected,p_day:smartDay,p_role:smartRole})
      if(history.error)throw history.error
      const context=history.data
      setSmartRecommendations(recommendSections(context.candidates,context.performance,context.loads??loads,context.seats))
      setSmartNotice(`${context.seats} selected seats · ${smartRole} · ${smartDay}. Scheduled people appear first. History uses up to 30 submitted closeouts per employee from 90 days. Section assignments fill gaps in closeout table records. Historical seat counts use today's table capacities. ${context.schedule_confirmed_at?'Reviewed schedule confirmed '+new Date(context.schedule_confirmed_at).toLocaleString('en-US',{timeZone:'America/Chicago',hour12:true})+' CT':context.schedule_error?'Schedule sync error: '+context.schedule_error:context.schedule_synced_at?'Schedule last synced '+new Date(context.schedule_synced_at).toLocaleString('en-US',{hour12:true}):'No imported schedule for this date; availability is unconfirmed.'}`)
    } catch (e) {
      setSmartError(`Closeout forms could not be read: ${String((e as {message?:string}).message??e)}`)
    } finally {
      setSmartLoading(false)
    }
  }

  const activeTables = useMemo(
    () =>
      tables.filter(
        (table) =>
          table.room_id === activeRoomId,
      ),
    [tables, activeRoomId],
  )

  const selectedTables = useMemo(
    () =>
      tables.filter((table) =>
        selectedTableIds.includes(table.id),
      ),
    [tables, selectedTableIds],
  )

  const selectedSeatCount = useMemo(
    () =>
      selectedTables.reduce(
        (total, table) =>
          total + table.seat_count,
        0,
      ),
    [selectedTables],
  )
  const selectedTable =
  selectedTableIds.length === 1
    ? tables.find(
        (table) =>
          table.id === selectedTableIds[0],
      ) ?? null
    : null

  const floorShifts = shifts.filter(shift => shift.shift_date === floorDay)
  const activeShift = floorShifts.find(shift => shift.id === activeShiftId)
  const rosterDay=activeShift?.shift_date??serviceDay()
  const rosterKey=locationId+':'+rosterDay
  const [legendRoster,setLegendRoster]=useState<{key:string;hours:Record<string,string[]>}>({key:'',hours:{}})
  useEffect(()=>{
    if(!locationId)return
    let live=true
    async function loadRoster(){
      const response=await supabase.rpc('crew_room_load',{p_location_id:locationId,p_date:rosterDay,p_before:null})
      if(!live)return
      const hours:Record<string,string[]>={}
      if(!response.error){
        for(const shift of response.data?.crew??[]){
          if(!shift.user_id||shift.assigned===false||!Number.isFinite(Date.parse(shift.start)))continue
          const end=shift.close?'Close':shift.business_decline?'Business decline':Number.isFinite(Date.parse(shift.end))?shiftClock(shift.end):''
          const window=[shiftClock(shift.start),end].filter(Boolean).join(' – ')
          const values=hours[shift.user_id]??=[]
          if(!values.includes(window))values.push(window)
        }
      }
      setLegendRoster({key:rosterKey,hours})
    }
    const refresh=()=>{if(document.visibilityState==='visible')void loadRoster()}
    void loadRoster()
    window.addEventListener('focus',refresh)
    window.addEventListener('crew-schedule-changed',refresh)
    return()=>{live=false;window.removeEventListener('focus',refresh);window.removeEventListener('crew-schedule-changed',refresh)}
  },[locationId,rosterDay,rosterKey])


  useEffect(()=>{let live=true;setApprovedSeatGroups([]);setSeatGroupError('');if(!showSeatPanel||!locationId||!activeShift?.shift_date)return;
    void Promise.resolve(supabase.rpc('reservation_capacity_load',{p_location_id:locationId,p_day:activeShift.shift_date})).then(r=>{if(!live)return;if(r.error){setSeatGroupError('Joined-table options could not load. Single-table suggestions remain available.');return}if(r.data?.configured&&Array.isArray(r.data.config?.joinGroups))setApprovedSeatGroups(r.data.config.joinGroups)}).catch(()=>{if(live)setSeatGroupError('Joined-table options could not load. Single-table suggestions remain available.')});return()=>{live=false}
  },[showSeatPanel,locationId,activeShift?.shift_date,reservationRevision])
  useEffect(()=>{const params=new URLSearchParams(seatingRoute.search),id=params.get('seatReservation');if(!id||!locationId||!shifts.length)return;const shift=shifts.find(s=>s.shift_date===floorDay&&s.status==='open');if(!shift){setError('Open today’s service on Floor before seating this reservation.');return}if(activeShiftId!==shift.id){setActiveShiftId(shift.id);return}const row=reservations.find(r=>r.id===id);if(!row)return;if(['cancelled','canceled','no_show','seated','completed'].includes(row.status)){setError('This reservation is not available for seating. Refresh or correct its status first.');return}beginReservationSeating(row);params.delete('seatReservation');navigate({pathname:seatingRoute.pathname,search:params.toString(),hash:seatingRoute.hash},{replace:true})},[locationId,shifts,activeShiftId,reservations,seatingRoute.search,seatingRoute.pathname,seatingRoute.hash,navigate,floorDay])
  function beginTableAssignment(reservation: ReservationRecord) {
    const tableIds = assignedTables(reservation)
    const firstTable = tables.find(table => table.id === tableIds[0])
    setTableAssignmentError('')
    setTableAssignmentDraft({reservation, tableIds})
    setFloorView('map')
    if (firstTable) setActiveRoomId(firstTable.room_id)
    assignmentMapRef.current?.focus()
  }

  const bookingAssignmentTables = tables.filter(table=>tableAssignmentDraft?.tableIds.includes(table.id))
  const bookingAssignmentSeats = bookingAssignmentTables.reduce((count, table)=>count+table.seat_count, 0)

  async function saveTableAssignment() {
    if (!tableAssignmentDraft?.tableIds.length || tableAssignmentSaving || !floorAccess.can('floor','reservations')) return
    const {reservation, tableIds} = tableAssignmentDraft
    setTableAssignmentSaving(true)
    setTableAssignmentError('')
    try {
      const {error} = await supabase.rpc('floor_reservation_move_tables', {
        p_location_id: locationId,
        p_id: reservation.id,
        p_version: reservation.edit_version,
        p_table_ids: tableIds,
      })
      if (error) throw error
      setTableAssignmentDraft(null)
      setFloorNotice('Tables saved for ' + reservation.guest_name + '.')
      notifyReservationsChanged()
    } catch (error) {
      setTableAssignmentError((error as Error).message)
      void loadReservations(locationId)
    } finally {
      setTableAssignmentSaving(false)
    }
  }

  function toggleTable(tableId: string) {
    if (arrangeMode) return

    setSelectedTableIds((current) =>
      current.includes(tableId)
        ? current.filter(
            (id) => id !== tableId,
          )
        : [...current, tableId],
    )
  }

  // --- Drag-to-position handlers (Arrange Floor mode) ---
  function handleTablePointerDown(
    event: React.PointerEvent<HTMLButtonElement>,
    tableId: string,
  ) {
    if (!arrangeMode) return

    event.currentTarget.setPointerCapture(event.pointerId)
    setDraggingTableId(tableId)
  }

  function handleTablePointerMove(
    event: React.PointerEvent<HTMLButtonElement>,
  ) {
    if (!arrangeMode || !draggingTableId) return

    const canvas = floorCanvasRef.current

    if (!canvas) return

    const rect = canvas.getBoundingClientRect()

    const table = tables.find(
      (item) => item.id === draggingTableId,
    )

    if (!table) return

    const rawX =
      ((event.clientX - rect.left) / rect.width) * 100 -
      table.width / 2

    const rawY =
      ((event.clientY - rect.top) / rect.height) * 100 -
      table.height / 2

    const clampedX = Math.max(
      0,
      Math.min(100 - table.width, rawX),
    )

    const clampedY = Math.max(
      0,
      Math.min(100 - table.height, rawY),
    )

    setTables((current) =>
      current.map((item) =>
        item.id === draggingTableId
          ? {
              ...item,
              position_x: clampedX,
              position_y: clampedY,
            }
          : item,
      ),
    )
  }

  async function handleTablePointerUp() {
    if (!arrangeMode || !draggingTableId) return

    const tableId = draggingTableId
    setDraggingTableId('')

    const table = tables.find(
      (item) => item.id === tableId,
    )

    if (!table) return

    const { error: positionError } = await supabase
      .from('floor_tables')
      .update({
        position_x: table.position_x,
        position_y: table.position_y,
      })
      .eq('id', tableId)

    if (positionError) {
      setError(positionError.message)
    }
  }

  function memberName(userId: string | null) {
    const member = team.find(
      (teamMember) =>
        teamMember.user_id === userId,
    )

    return (
      member?.profile?.preferred_name ||
      member?.profile?.full_name ||
      'Employee'
    )
  }

  function tableServer(tableId: string) {
    const seated=activeSessions.find(session=>session.tableIds.includes(tableId)||session.primaryTableId===tableId)
    if(seated?.serverId)return memberName(seated.serverId)

    const assignment = assignments.find(
      (item) =>
        item.table_id === tableId,
    )

    return assignment
      ? assignment.guest_name || memberName(assignment.server_id)
      : ''
  }

  const unavailableForSuggestion = new Set(tables.filter(table =>
    activeSessions.some(session => session.primaryTableId === table.id || session.tableIds.includes(table.id)) ||
    reservations.some(booking => booking.id !== seatReservationId && booking.placement_locked &&
      !['cancelled', 'canceled', 'seated', 'no_show', 'completed'].includes(booking.status.toLowerCase()) &&
      assignedTables(booking).includes(table.id))
  ).map(table => table.id))
  const seatingSuggestions=sessionCountShift===activeShiftId?suggestTableGroups(tables,approvedSeatGroups,partySize,activeRoomId,unavailableForSuggestion):[]
  function tableSession(tableId: string) {
    return (
      activeSessions.find((session) =>
        session.tableIds.includes(tableId),
      ) ?? null
    )
  }

  function elapsedMinutes(seatedAt: string) {
    const started = new Date(seatedAt).getTime()

    if (Number.isNaN(started)) {
      return 0
    }

    return Math.max(
      0,
      Math.floor((clockTick - started) / 60000),
    )
  }


  function statusLabel(status: string) {
    switch (status) {
      case 'drinks':
        return '🟡 Drinks'
      case 'food':
        return '🟠 Food'
      case 'check':
        return '🟣 Check'
      case 'dirty':
        return '⚫ Dirty'
      case 'manager':
        return '🔴 Manager'
      case 'seated':
        return '🔵 Seated'
      default:
        return '🟢 Ready'
    }
  }

  function expectedDiningMinutes(partySize: number) {
    return partySize >= 9 ? 150 : partySize >= 5 ? 120 : 90
  }

  function occupiedTone(session: ActiveTableSession) {
    const minutes = elapsedMinutes(session.seatedAt)
    if (Number.isFinite(Date.parse(session.seatedAt)) &&
        minutes >= expectedDiningMinutes(session.partySize) && session.status !== 'dirty') return 'overdue'
    return minutes >= 120 ? 'two-hours' : minutes >= 60 ? 'one-hour' : 'seated'
  }

  const overdueParties = activeShift?.status === 'open' && !seatingReadError
    ? activeSessions.filter(session => occupiedTone(session) === 'overdue' &&
        (tableCheckSnoozes[session.id] ?? 0) <= clockTick)
    : []

  const movingParty = activeSessions.find(party => party.id === tableTransfer.sessionId)
  const transferDestination = tables.find(table => table.id === tableTransfer.tableId)

  async function transferSeatedParty(session: ActiveTableSession, destination: FloorTable) {
    setSaving(true)
    setTableTransferError('')
    try {
      const { error } = await supabase.rpc('floor_transfer_seated_party', {
        p_location_id: locationId,
        p_session_id: session.id,
        p_from_table_id: session.primaryTableId,
        p_to_table_id: destination.id,
      })
      if (error) {
        setTableTransferError(error.message)
        return
      }
      setTableTransfer({ sessionId: '', tableId: '' })
      setShowTablePanel(false)
      setActiveRoomId(destination.room_id)
      setSelectedTableIds([destination.id])
      await Promise.all([loadTableSessions(activeShiftId), loadReservations(locationId)])
      notifyReservationsChanged()
      setFloorNotice(`Party moved to ${destination.table_name}.`)
    } finally {
      setSaving(false)
    }
  }

  async function unseatParty(sessionId: string) {
    const session = activeSessions.find(party => party.id === sessionId)
    if (!session || saving) return false
    const message = session.reservationId
      ? 'Return this party to Reservations and release its tables?'
      : 'Release these tables? A walk-in from the waitlist will return to Waiting.'
    if (!window.confirm(message)) return false
    setSaving(true)
    setError('')
    try {
      const { error: unseatError } = await supabase.rpc('floor_unseat_reservation', {
        p_location_id: locationId,
        p_session_id: sessionId,
      })
      if (unseatError) {
        setError(unseatError.message)
        return false
      }

      await Promise.all([
        loadReservations(locationId),
        loadTableSessions(activeShiftId),
        loadRotation(activeShiftId),
        loadRotationLog(activeShiftId),
        loadSeatingHistory(activeShiftId),
      ])
      notifyReservationsChanged()
      setShowTablePanel(false)
      setSelectedTableIds([])
      setFloorNotice(session.reservationId ? 'Party returned to Reservations. Tables released.' : 'Party unseated. Tables released.')
      return true
    } finally {
      setSaving(false)
    }
  }

  async function handleStatusChange(
    sessionId: string,
    nextStatus: string,
  ) {
    if (!activeShiftId) return

    try {
      setSaving(true)
      setError('')

      const updatePayload =
        nextStatus === 'ready'
          ? {
              status: 'ready',
              closed_at: new Date().toISOString(),
            }
          : {
              status: nextStatus,
              closed_at: null,
            }

      const { data: updated, error: statusError } = await supabase
        .from('table_sessions')
        .update(updatePayload)
        .eq('id', sessionId)
        .eq('shift_id', activeShiftId)
        .is('closed_at', null)
        .select('id')
        .maybeSingle()

      if (statusError) {
        throw statusError
      }

      await loadTableSessions(activeShiftId)
      if (!updated) throw new Error('This table changed or you do not have access to update it.')
      notifyReservationsChanged();setFloorNotice(nextStatus==='ready'?'Party cleared; tables are ready.':'Table status updated.')

      if (nextStatus === 'ready') {
        setShowTablePanel(false)
        setSelectedTableIds([])
      }
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : 'Unable to update table status.',
      )
    } finally {
      setSaving(false)
    }
  }

  async function loadRotation(shiftId: string) {
    const { data, error: rotationError } = await supabase
      .from('rotation_counters')
      .select(
        'id, user_id, slot_number, display_name, cover_count',
      )
      .eq('shift_id', shiftId)
      .order('slot_number')

    if (rotationError) {
      setError(rotationError.message)
      return
    }

    const nextRotation = (data ?? []) as RotationCounter[]
    setRotationServers(nextRotation)

    setRotationCoversByServer((current) => {
      const next = { ...current }
      nextRotation.forEach((server) => {
        if (!next[server.id]) next[server.id] = 2
      })
      return next
    })
  }

  async function loadRotationLog(shiftId: string) {
    const { data, error: logError } = await supabase
      .from('rotation_log')
      .select(
        'id, rotation_counter_id, user_id, display_name, table_id, table_name, covers_delta, action, created_at',
      )
      .eq('shift_id', shiftId)
      .order('created_at', { ascending: false })
      .limit(300)

    if (logError) {
      setError(logError.message)
      return
    }

    setRotationLog((data ?? []) as RotationLogEntry[])
  }

  async function loadSeatingHistory(shiftId:string){
    const r=await supabase.rpc('floor_seating_history_load_v1',{p_location_id:locationId,p_shift_id:shiftId})
    if(r.error){setHistoryError(r.error.message);return}
    setHistoryError('');setSeatingHistory(r.data??[])
  }
  useEffect(()=>{let live=true;setSeatingHistory([]);setHistoryError('');if(!locationId||!activeShiftId)return;
    const refresh=async()=>{const r=await supabase.rpc('floor_seating_history_load_v1',{p_location_id:locationId,p_shift_id:activeShiftId});if(!live)return;if(r.error)setHistoryError(r.error.message);else{setHistoryError('');setSeatingHistory(r.data??[])}}
    void refresh();const stop=watchReservations(locationId,()=>{void refresh();void loadRotation(activeShiftId)});return()=>{live=false;stop()}
  },[locationId,activeShiftId])
  async function recordFloorSeating(tableIds:string[],serverId:string,covers:number,reservationId=seatReservationId,walkin=pendingWalkin){
    const payload={p_location_id:locationId,p_shift_id:activeShiftId,p_table_ids:[...tableIds].sort(),p_server_id:serverId||null,p_guest_name:guestName,p_guest_phone:guestPhone,p_guest_email:guestEmail,p_party_size:covers,p_source:reservationId?'reservation':'walk_in',p_reservation_id:reservationId||null,p_walkin_id:walkin?.id??null,p_walkin_version:walkin?.version??null}
    const key=JSON.stringify(payload);if(seatingRequest.current?.key!==key)seatingRequest.current={key,id:crypto.randomUUID()}
    if (walkin && !floorAccess.can('floor','reservations')) {
      const result = await supabase.rpc('staff_seat_checked_in_walkin', {
        p_location_id: locationId, p_shift_id: activeShiftId, p_walkin_id: walkin.id,
        p_version: walkin.version, p_table_ids: tableIds, p_server_id: serverId,
        p_request_id: seatingRequest.current.id
      })
      if (result.error) throw result.error
      notifyReservationsChanged()
      setFloorNotice('Walk-in seated.')
      await Promise.all([loadRotation(activeShiftId),loadRotationLog(activeShiftId),loadTableSessions(activeShiftId),loadSeatingHistory(activeShiftId)])
      return
    }
    const loaded=await supabase.rpc('reservation_capacity_load',{p_location_id:locationId,p_day:activeShift?.shift_date??reservationToday()});if(loaded.error)throw loaded.error
    const capacity=loaded.data as CapacityData
    const remaining={...capacity,bookings:capacity.bookings.filter(row=>row.id!==reservationId)}
    const candidate:CapacityBooking={id:'seating-candidate',name:guestName||'Arriving party',party:covers,start:capacity.now,end:capacity.now+capacity.config.duration,tableIds,room:'',version:0,live:true}
    const plan=replanReservations(remaining,candidate)

    const r=await supabase.rpc('floor_seat_replanned',{p_payload:{...payload,p_request_id:seatingRequest.current.id},p_day:capacity.day,p_fingerprint:capacity.fingerprint,p_assignments:plan.ok?plan.assignments:null});if(r.error)throw r.error
    const changes=(r.data?.table_changes??[]) as {name:string;to:string[]}[]
    const changed=changes.map(row=>row.name+': '+(row.to.length?row.to.map(id=>tables.find(t=>t.id===id)?.table_name??id).join(' + '):'tables pending')).join('; ')
    notifyReservationsChanged();setFloorNotice('Guests seated.'+(changed?' Upcoming reservation updates — '+changed: ' Reservation, table and rotation lists updated.'))
    await Promise.all([loadRotation(activeShiftId),loadRotationLog(activeShiftId),loadTableSessions(activeShiftId),loadSeatingHistory(activeShiftId)])
  }
  function resizeRotationSetup(countValue: number) {
    const count = Math.max(1, Math.min(20, countValue))

    setRotationServerCount(count)

    setRotationSetupUserIds((current) =>
      Array.from({ length: count }, (_, index) => current[index] ?? ''),
    )

    setRotationCustomNames((current) =>
      Array.from({ length: count }, (_, index) => current[index] ?? ''),
    )
  }

  function eligibleRotationTeam() {
    const eligible = team.filter((member) => {
      const role = member.role.toLowerCase()

      return (
        role.includes('server') ||
        role.includes('bartender')
      )
    })

    return eligible.length > 0 ? eligible : team
  }

  async function handleBuildRotation() {
    if (!activeShiftId || !locationId || !organizationId) {
      setError('Open or select a shift first.')
      return
    }

    try {
      setSaving(true)
      setError('')

      const rows = Array.from(
        { length: rotationServerCount },
        (_, index) => {
          const selectedUserId =
            rotationSetupUserIds[index] ?? ''

          const selectedMember = team.find(
            (member) => member.user_id === selectedUserId,
          )

          const customName =
            (rotationCustomNames[index] ?? '').trim()

          const displayName =
            selectedMember
              ? memberName(selectedMember.user_id)
              : customName

          if (!displayName) {
            throw new Error(
              `Choose a name for server ${index + 1}.`,
            )
          }

          return {
            organization_id: organizationId,
            location_id: locationId,
            shift_id: activeShiftId,
            user_id: selectedMember?.user_id ?? null,
            slot_number: index + 1,
            display_name: displayName,
            cover_count: 0,
          }
        },
      )

      const { error: deleteError } = await supabase
        .from('rotation_counters')
        .delete()
        .eq('shift_id', activeShiftId)

      if (deleteError) throw deleteError

      const { error: insertError } = await supabase
        .from('rotation_counters')
        .insert(rows)

      if (insertError) throw insertError

      await loadRotation(activeShiftId)
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : 'Unable to build rotation.',
      )
    } finally {
      setSaving(false)
    }
  }

  async function updateRotationCounter(
    rotationId: string,
    amount: number,
  ) {
    const server = rotationServers.find(
      (item) => item.id === rotationId,
    )

    if (!server) return null

    const nextCount = Math.max(
      0,
      server.cover_count + amount,
    )

    const actualDelta = nextCount - server.cover_count

    setRotationServers((current) =>
      current.map((item) =>
        item.id === rotationId
          ? { ...item, cover_count: nextCount }
          : item,
      ),
    )

    const { error: updateError } = await supabase
      .from('rotation_counters')
      .update({ cover_count: nextCount })
      .eq('id', rotationId)

    if (updateError) {
      setError(updateError.message)
      await loadRotation(activeShiftId)
      return null
    }

    return actualDelta
  }

  async function submitRotationSeating(
    rotationId: string,
    coversOverride?: number,
  ) {
    if (!activeShiftId || !locationId || !organizationId) {
      setError('Open or select a shift first.')
      return
    }

    const server = rotationServers.find(
      (item) => item.id === rotationId,
    )

    if (!server) return

    const tableId = rotationTableByServer[rotationId] ?? ''
    const table = tables.find((item) => item.id === tableId)

    if (!table) {
      setError(`Choose a table for ${server.display_name}.`)
      return
    }

    const covers = Math.max(
      1,
      Math.round(
        coversOverride ??
          rotationCoversByServer[rotationId] ??
          table.seat_count ??
          1,
      ),
    )

    if(seatingLock.current)return
    seatingLock.current=true
    try {
      setSaving(true)
      setError('')

      if(!server.user_id)throw Error('Link this rotation server to an employee account before seating on the map.')
      const assigned=assignments.find(a=>a.table_id===table.id)?.server_id
      if(assigned&&assigned!==server.user_id&&!window.confirm(`This table belongs to ${memberName(assigned)}. Seat it with ${server.display_name} instead?`))return
      await recordFloorSeating([table.id],server.user_id,covers,seatReservationId,null)
      setRotationCoversByServer((current) => ({
        ...current,
        [rotationId]: table.seat_count,
      }))

      setSeatReservationId('');setGuestName('');setGuestPhone('');setGuestEmail('')
      await loadRotationLog(activeShiftId)
    } catch (caughtError) {
      setError(
        floorSeatingErrorMessage(caughtError, 'Unable to record the rotation seating.'),
      )
    } finally {
      seatingLock.current=false
      setSaving(false)
    }
  }

  async function correctRotationCover(rotationId: string) {
    if (!activeShiftId || !locationId || !organizationId) return

    const server = rotationServers.find(
      (item) => item.id === rotationId,
    )

    if (!server || server.cover_count <= 0) return

    try {
      setSaving(true)
      setError('')

      const actualDelta = await updateRotationCounter(
        rotationId,
        -1,
      )

      if (actualDelta === null || actualDelta === 0) return

      const {
        data: { user },
      } = await supabase.auth.getUser()

      const { error: logError } = await supabase
        .from('rotation_log')
        .insert({
          organization_id: organizationId,
          location_id: locationId,
          shift_id: activeShiftId,
          rotation_counter_id: rotationId,
          user_id: server.user_id,
          display_name: server.display_name,
          table_id: null,
          table_name: null,
          covers_delta: actualDelta,
          action: 'correction',
          created_by: user?.id ?? null,
        })

      if (logError) throw logError

      await loadRotationLog(activeShiftId)
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : 'Unable to correct the rotation count.',
      )
    } finally {
      setSaving(false)
    }
  }

  async function resetRotation() {
    if (!activeShiftId) return

    const { error: resetError } = await supabase
      .from('rotation_counters')
      .update({ cover_count: 0 })
      .eq('shift_id', activeShiftId)

    if (resetError) {
      setError(resetError.message)
      return
    }

    await loadRotation(activeShiftId)
  }

  async function clearRotation() {
    if (!activeShiftId) return

    const { error: clearError } = await supabase
      .from('rotation_counters')
      .delete()
      .eq('shift_id', activeShiftId)

    if (clearError) {
      setError(clearError.message)
      return
    }

    setRotationServers([])
    setRotationTableByServer({})
    setRotationCoversByServer({})
    resizeRotationSetup(rotationServerCount)
  }

  function nextRotationServer() {
    if (rotationServers.length === 0) return null

    return [...rotationServers].sort(
      (a, b) =>
        a.cover_count - b.cover_count ||
        a.slot_number - b.slot_number,
    )[0]
  }

  function openTableEditor(table: FloorTable) {
    setEditingTableId(table.id)
    setEditTableName(table.table_name)
    setEditSeatCount(table.seat_count)
    setShowTableEditor(true)
  }

  async function handleSaveTableEdits() {
    if (!editingTableId) return

    try {
      setSaving(true)
      setError('')

      const cleanName = editTableName.trim()

      if (!cleanName) {
        throw new Error('Table name is required.')
      }

      const seatCount = Math.max(1, Math.round(editSeatCount))

      const { error: updateError } = await supabase
        .from('floor_tables')
        .update({
          table_name: cleanName,
          seat_count: seatCount,
        })
        .eq('id', editingTableId)
        .eq('location_id', locationId)

      if (updateError) throw updateError

      setTables((current) =>
        current.map((table) =>
          table.id === editingTableId
            ? {
                ...table,
                table_name: cleanName,
                seat_count: seatCount,
              }
            : table,
        ),
      )

      setShowTableEditor(false)
      setEditingTableId('')
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : 'Unable to update the table.',
      )
    } finally {
      setSaving(false)
    }
  }

  async function handleAddTable() {
    if (!activeRoomId || !locationId) {
      setError('Choose a room before adding a table.')
      return
    }

    try {
      setSaving(true)
      setAddTableError('')

      const cleanName = newTableName.trim()

      if (!cleanName) {
        throw new Error('Enter a table name.')
      }

      const roomTables = tables.filter(
        (table) => table.room_id === activeRoomId,
      )

      const column = roomTables.length % 6
      const row = Math.floor(roomTables.length / 6)

      const { data: createdTable, error: insertError } =
        await supabase
          .from('floor_tables')
          .insert({
            location_id: locationId,
            room_id: activeRoomId,
            table_name: cleanName,
            seat_count: Math.max(
              1,
              Math.round(newTableSeats),
            ),
            shape: newTableShape,
            position_x: 8 + column * 15,
            position_y: Math.min(90,10 + row * 18),
            width:
              newTableShape === 'rectangle' ? 16 : 10,
            height: 10,
            is_active: true,
          })
          .select(`
            id,
            location_id,
            room_id,
            table_name,
            seat_count,
            shape,
            position_x,
            position_y,
            width,
            height
          `)
          .single()

      if (insertError) throw insertError

      setTables((current) => [
        ...current,
        createdTable as FloorTable,
      ])

      setNewTableName('')
      setNewTableSeats(2)
      setNewTableShape('round')
      setShowAddTablePanel(false)
    } catch (caughtError) {
      const failure=caughtError as {code?:string;message?:string}
      setAddTableError(failure.code==='23505'
        ? 'That table name is already in use. Choose a different name.'
        : failure.message||'Unable to add the table.')
    } finally {
      setSaving(false)
    }
  }

  async function handleCreateShift() {
    if (!locationId || saving || shiftOpening.current) return

    shiftOpening.current = true
    shiftRevision.current++

    try {
      setSaving(true)
      setError('')
      const day = serviceDay()
      const latest = await loadFloorShifts(locationId, day)
      const selected = latest.find(row => row.id === activeShiftId)
      if (activeShift?.status === 'scheduled' && activeShift.shift_date === day && !selected) {
        setShifts(latest)
        setActiveShiftId(latest[0]?.id ?? '')
        throw new Error('The selected shift changed. Choose the shift and try again.')
      }
      const alreadyOpen = selected?.status === 'open' ? selected :
        selected?.status === 'scheduled' ? undefined : latest.find(row => row.status === 'open')
      if (day !== serviceDay()) throw new Error('The service day changed. Choose the shift and try again.')
      let shift = alreadyOpen
      if (!shift) {
        const {data,error:openError}=await supabase.rpc('floor_open_shift',{
          p_location_id:locationId,
          p_shift_id:selected?.status==='scheduled'?selected.id:null,
          p_shift_name:newShiftName,
        }).abortSignal(AbortSignal.timeout(15000))
        if(openError)throw openError
        shift=data as Shift
      }
      if (!shift?.id) throw new Error('Could not confirm the open shift. Try again.')
      setShifts(latest.some(row=>row.id===shift.id)
        ?latest.map(row=>row.id===shift.id?shift:row)
        :[...latest,shift])
      setClockTick(Date.now())
      setActiveShiftId(shift.id)
      setFloorNotice(alreadyOpen ? `${shift.shift_name} is already open.` : `${shift.shift_name} is open.`)
      setShowShiftPanel(false)
    } catch (caughtError) {
      setError((caughtError as {message?:string})?.message||'Unable to open the shift.')
    } finally {
      shiftOpening.current = false
      setClockTick(Date.now())
      setSaving(false)
    }
  }

  async function clearSectionAssignments(all=false){
    if(saving)return
    if(!window.confirm(all?'Clear all section assignments for this shift and active timed sections? Seated parties keep their server. Future plans are kept.':'Clear section assignments for the selected tables? Seated parties keep their server.'))return
    setSaving(true);setError('')
    try{const r=await supabase.rpc('floor_clear_section_assignments',{p_location_id:locationId,p_shift_id:activeShiftId||null,p_table_ids:all?null:selectedTableIds});if(r.error)throw r.error
      const planned=await supabase.rpc('floor_schedule_list',{p_location_id:locationId});if(planned.error)throw planned.error;setSectionPlans(planned.data.plans??[]);setScheduleRefresh(v=>v+1)
      if(activeShiftId)await Promise.all([loadAssignments(activeShiftId),loadSections(activeShiftId)])
      setSelectedTableIds([]);setFloorNotice(all?'Section assignments cleared. Select tables to build new sections.':'Selected table assignments cleared.')
    }catch(e){setError(String((e as {message?:string}).message??e))}finally{setSaving(false)}
  }
  useEffect(()=>{const params=new URLSearchParams(window.location.search);if(params.get('tool')!=='smart-sections'||!locationId)return;setFloorView('sections');const day=params.get('date')??'';if(/^\d{4}-\d{2}-\d{2}$/.test(day))setSmartDay(day)},[locationId])
  function openSectionEditor(card?:typeof sectionCards[number],tableIds=selectedTableIds){
    setFloorView('sections')
    setError('');setShowTablePanel(false);setSelectedTableIds(tableIds)
    const plan=card?activePlans.find(p=>p.id===card.id):undefined
    if(plan){setScheduleEditRequest({id:plan.id,nonce:Date.now()});return}
    const original=card?baseSectionCards.find(c=>c.id===card.id):undefined
    setScheduleEditRequest({id:'',nonce:Date.now(),legacy:original?{id:original.id,name:original.name,employee_id:original.employeeId,guest_name:original.guestName??null,table_ids:original.tableIds}:undefined,...(!original&&activeShift?.shift_date&&activeShift.shift_date!==serviceDay()?{date:activeShift.shift_date}:{})})
  }
  if (loading) {
    return (
      <div data-design-block="copy.8a9a91a2792704af.1" className="empty-state"><ScreenText id="FloorPage.6bd3823f78ebe444">
        Loading floor plan…
      </ScreenText></div>
    )
  }
  if(floorLoadError)return <section className="page" role="alert">
    <h1>Couldn’t open the floor</h1><p>{floorLoadError}</p>
    <button type="button" onClick={()=>setLoadAttempt(value=>value+1)}>Retry floor</button>
  </section>
  async function loadFloorTablesForCorrection(){const r=await supabase.from('floor_tables').select('*').eq('location_id',locationId).eq('is_active',true);if(r.error){setError(r.error.message);return}setTables(r.data as typeof tables)}
  async function handleSeatGuests() {
    if (selectedTableIds.length === 0 || activeShift?.status!=='open') {
      setError('Select at least one table and open a shift first.')
      return
    }

    if(seatingLock.current)return
    seatingLock.current=true
    try {
      setSaving(true)
      setError('')

      await recordFloorSeating(selectedTableIds,seatServerId,partySize)
      setSeatReservationId('')
      setPendingWalkin(null)
      setWalkinRefresh(v=>v+1)
      await loadTableSessions(activeShiftId)

      setGuestName('')
      setGuestPhone('')
      setGuestEmail('')
      setPartySize(1)
      setShowSeatPanel(false)
      setSelectedTableIds([])
    } catch (caughtError) {
      setError(
        floorSeatingErrorMessage(caughtError, 'Unable to seat guests.'),
      )
    } finally {
      seatingLock.current=false
      setSaving(false)
    }
  }

  if (error && rooms.length === 0) {
    return (
      <div data-design-block="copy.8a9a91a2792704af.2" className="empty-state">
        <strong><ScreenText id="FloorPage.9affe661a5cddb9c">
          We could not load FloorFlow.
        </ScreenText></strong>

        <span>{error}</span>
      </div>
    )
  }

  const roomAspect = 1 / floorRoomRatio(rooms.find(room => room.id === activeRoomId)?.name ?? '')
  const canvasStyle: CSSProperties & { '--floor-room-aspect': number } = {
    position: 'relative',
    aspectRatio: String(roomAspect),
    '--floor-room-aspect': roomAspect,
  }

  return (
    <DesignSection as="section" data-design-block="copy.e0e08178068651dc.1" className="floor-workspace">
      <nav className="floor-workspace-nav" aria-label="Floor tools">
        <h1 className="floor-workspace-title"><ScreenText id="FloorPage.6cd9d194a59b8361">Live floor</ScreenText></h1>
        <AccessSection page="floor" section="reservations"><ReservationCapacityPlanner location={locationId} initialDate={activeShift?.shift_date??serviceDay()}/></AccessSection>
        {floorAccess.can('floor','sections')&&<button type="button" aria-expanded={floorView==='sections'} onClick={()=>setFloorView(floorView==='sections'?'map':'sections')}>Sections ▾</button>}
        <button type="button" disabled={saving||activeShift?.status==='open'} onClick={()=>{setError('');setShowShiftPanel(true)}}>{activeShift?.status==='open'?'Shift open':'Open shift'}</button>
        <ReservationQrButton />
        <WalkinPanel locationId={locationId} refreshKey={walkinRefresh} onSeat={row=>{setSeatReservationId('');setFloorView('map');setPendingWalkin(row);setGuestName(row.guest_name);setGuestPhone(row.phone);setGuestEmail(row.email);setPartySize(row.party_size);setSelectedTableIds([]);setShowSeatPanel(true)}} />
        <button type="button" aria-expanded={floorView==='overview'} onClick={()=>setFloorView(floorView==='overview'?'map':'overview')}>Schedule & covers</button>

        <button type="button" disabled={!activeShiftId} aria-expanded={showRotationPanel} onClick={()=>setShowRotationPanel(v=>!v)}>Rotation & seating ▾</button>
        <button type="button" aria-expanded={floorView==='rooms'} onClick={()=>setFloorView(floorView==='rooms'?'map':'rooms')}>Rooms & layout ▾</button>

        {arrangeMode&&<button type="button" onClick={()=>setArrangeMode(false)}>Done arranging</button>}
      </nav>
      <FloorFloatingPanel wide title="Schedule & covers" open={floorView==='overview'} onClose={()=>setFloorView('map')}>
      <div className="floor-top-status"><AccessSection page="floor" section="schedule"><FloorScheduleBox compact location={locationId} date={activeShift?.shift_date??serviceDay()}/></AccessSection><LiveSeatingFinder location={locationId} canSeat={!saving&&activeShift?.status==='open'&&activeShift.shift_date===floorDay} onShow={ids=>{setSelectedTableIds(ids);const table=tables.find(t=>t.id===ids[0]);if(table)setActiveRoomId(table.room_id);setFloorView('map')}} onSeat={(ids,party)=>{if(activeShift?.status!=='open'||activeShift.shift_date!==floorDay){setError('Open today’s shift before seating.');return}if((pendingWalkin||seatReservationId||guestName||guestPhone||guestEmail)&&!window.confirm('Replace the current seating draft with this new party?'))return;setPendingWalkin(null);setSeatReservationId('');setGuestName('');setGuestPhone('');setGuestEmail('');setPartySize(party);setSelectedTableIds(ids);const table=tables.find(t=>t.id===ids[0]);if(table)setActiveRoomId(table.room_id);const servers=[...new Set(ids.map(id=>assignments.find(a=>a.table_id===id)?.server_id).filter(Boolean))];setSeatServerId(servers.length===1?servers[0]??'':'');setFloorView('map');setShowReservationsPanel(false);setShowSeatPanel(true)}}/></div>
        <ServerWorkload servers={rotationServers} parties={activeSessions} name={memberName}/>
      </FloorFloatingPanel>
      <FloorFloatingPanel title="Rooms & layout" open={floorView==='rooms'} onClose={()=>setFloorView('map')}><button type="button" disabled={!activeRoomId} onClick={()=>{setAddTableError('');setShowAddTablePanel(true);setFloorView('map')}}>+ Add table</button>
        <button type="button" disabled={!!tableAssignmentDraft || !!tableTransfer.sessionId} onClick={()=>{setArrangeMode(v=>!v);setSelectedTableIds([]);setFloorView('map')}}>{arrangeMode?'Done arranging tables':'Arrange tables on map'}</button>
        <p>Room order on this device. Use the arrows to rearrange the room tabs.</p>
        {rooms.map((room,i)=><div className="floor-room-order-row" key={room.id}><button type="button" onClick={()=>setActiveRoomId(room.id)} aria-pressed={activeRoomId===room.id}>{room.name}</button>{[-1,1].map(direction=><button key={direction} type="button" aria-label={`Move ${room.name} ${direction<0?'earlier':'later'}`} disabled={i+direction<0||i+direction>=rooms.length} onClick={()=>{const next=[...rooms];[next[i],next[i+direction]]=[next[i+direction],next[i]];setRooms(next);try{localStorage.setItem('floor-room-order:'+locationId,JSON.stringify(next.map(r=>r.id)))}catch{setFloorNotice('Room order changed for this session; device storage is unavailable.')}}}>{direction<0?'↑':'↓'}</button>)}</div>)}
      </FloorFloatingPanel>
      {floorNotice&&<p role="status">{floorNotice}</p>}
      {seatReservationId&&!showSeatPanel&&<p role="status">Select tables for the chosen reservation, then tap Seat.</p>}
      {pendingWalkin&&!showSeatPanel&&<div data-design-block="copy.eb305b57f537aed6.1" className="wt-card" role="status"><strong><ScreenText id="FloorPage.72ad81f5e33ac981">Seating </ScreenText>{pendingWalkin.guest_name}<ScreenText id="FloorPage.0e1b1fe85997c7d1"> · party of </ScreenText>{pendingWalkin.party_size}</strong><p data-design-block="copy.0cae27057d8f304b.1"><ScreenText id="FloorPage.aaf48aa3abcc020d">Select their tables, then press Seat. Their check-in is marked seated when seating succeeds.</ScreenText></p><button data-design-block="copy.b1a3fd87f11bd6fb.1" type="button" disabled={saving} onClick={()=>{setPendingWalkin(null);setGuestName('');setGuestPhone('');setGuestEmail('');setPartySize(1)}}><ScreenText id="FloorPage.a3bf126804af00d4">Cancel walk-in selection</ScreenText></button></div>}
      <FloorFloatingPanel wide title="Sections" open={floorView==='sections'} onClose={()=>setFloorView('map')}>      <div className="floor-day-strip" aria-label="Day and section assignment">
        <label>Day / shift<select aria-label="Floor day and shift" value={activeShiftId} onChange={e=>{setActiveShiftId(e.target.value);setSelectedTableIds([])}}><option value="">Choose shift</option>{floorShifts.map(s=><option key={s.id} value={s.id}>{s.shift_date} · {s.shift_name} · {s.status}</option>)}</select></label>


      </div>
      <section className="floor-published-sections" aria-label="Published sections">
        <h2>Published sections · {activeShift?.shift_date??serviceDay()}</h2>
        <div className="floor-published-section-list">
          {sectionPlans.filter(p=>p.published_at&&new Intl.DateTimeFormat('en-CA',{timeZone:'America/Chicago',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(p.starts_at))<=(activeShift?.shift_date??serviceDay())&&new Intl.DateTimeFormat('en-CA',{timeZone:'America/Chicago',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(p.ends_at))>=(activeShift?.shift_date??serviceDay())).map(p=><article key={p.id}><strong>{p.name}</strong><span>{p.employee_id?memberName(p.employee_id):p.guest_name||'Unassigned'}</span><span>{p.table_ids.map(id=>tables.find(t=>t.id===id)?.table_name??'Unavailable table').join(', ')}</span><small>{new Date(p.starts_at).toLocaleTimeString('en-US',{timeZone:'America/Chicago',hour:'numeric',minute:'2-digit',hour12:true})} – {new Date(p.ends_at).toLocaleTimeString('en-US',{timeZone:'America/Chicago',hour:'numeric',minute:'2-digit',hour12:true})}{!p.assignable?' · Employee inactive':''}</small></article>)}
          {sectionCards.filter(c=>!sectionPlans.some(p=>p.id===c.id)).map(c=><article key={c.id}><strong>{c.name}</strong><span>{c.employeeId?memberName(c.employeeId):c.guestName||'Unassigned'}</span><span>{c.tableIds.map(id=>tables.find(t=>t.id===id)?.table_name??'Unavailable table').join(', ')}</span><small>Current shift · no scheduled end time</small></article>)}
        </div>
        <p className="muted">Saved section details. Active assignments remain color-coded on the floor map.</p>
      </section>
<div hidden={!floorAccess.can('floor','sections')}><div className="floor-section-edit-actions"><button type="button" disabled={smartLoading||!selectedTableIds.length} onClick={handleSmartSection}>{smartLoading?'Analyzing…':'Smart section'}</button><button type="button" disabled={saving||arrangeMode||!selectedTableIds.length} onClick={()=>void clearSectionAssignments()}>Clear selected assignments</button></div>
      {/* FLOOR SECTIONS */}
      <SectionSchedule onShowTables={ids=>{setSelectedTableIds(ids);const first=tables.find(t=>ids.includes(t.id));if(first)setActiveRoomId(first.room_id);setFloorView('map')}} editRequest={scheduleEditRequest} refreshKey={scheduleRefresh} locationId={locationId} selectedTableIds={selectedTableIds} tables={tables} employees={team.map(m=>({id:m.user_id,name:memberName(m.user_id)}))} onLoaded={(plans,offset)=>{setSectionPlans(plans);setServerClockOffset(offset);if(activeShiftId)void Promise.all([loadAssignments(activeShiftId),loadSections(activeShiftId)]).catch(e=>setError(String((e as Error).message??e)))}} onSelect={setSelectedTableIds}>
      {baseSectionCards.length>0 && <AccessSection page="floor" section="sections"><DesignSection as="section" data-design-block="copy.12756fa73e4e31ea.1" className="floor-section-summary"><p data-design-block="copy.b78f32efa3eeed28.2" className="eyebrow"><ScreenText id="FloorPage.2e081cd59ce390e4">Current Floor</ScreenText></p><h2 data-design-block="copy.2e495f44a1c1f630.1"><ScreenText id="FloorPage.773db4a763e3d6a3">Untimed sections · set an end time</ScreenText></h2><button data-design-block="copy.dbe356ad805f296d.1" type="button" disabled={saving||arrangeMode} onClick={()=>void clearSectionAssignments(true)}><ScreenText id="FloorPage.abe16c2c033d7292">Clear all sections</ScreenText></button><div data-design-block="copy.542b94986fcaef05.1">{baseSectionCards.map(c=><div data-design-block="copy.e57c5b6f760b6b51.1" key={c.id} onClick={()=>openSectionEditor(c,c.tableIds)}><strong>{c.name}</strong><span className="section-server">{c.employeeId?<TeamProfileName locationId={locationId} userId={c.employeeId} name={memberName(c.employeeId)}/>:c.guestName||'Unlinked team member'}</span><span>{tables.filter(t=>c.tableIds.includes(t.id)).map(t=>t.table_name).join(', ')}</span><span>{c.tableIds.length}<ScreenText id="FloorPage.7b01d68c1fbd4367"> tables · </ScreenText>{c.totalSeats}<ScreenText id="FloorPage.5a8f27d4d02c6b32"> seats</ScreenText></span><button type="button">Edit section</button></div>)}</div></DesignSection></AccessSection>}
      </SectionSchedule></div></FloorFloatingPanel>

      {error && (
        <div data-design-block="copy.4bbaffa62d8f3dc5.1" className="inline-error">
          {error}
        </div>
      )}

      <div className="floor-map-and-guests">
      {floorAccess.can('floor','reservations')&&<FloorGuestSidebar onEdit={id=>setEditingBooking(reservations.find(row=>row.id===id)??null)} location={locationId} day={floorDay} reservations={reservations} canceledBookings={canceledBookings} parties={activeSessions} seatingError={seatingReadError} tableName={id=>tables.find(t=>t.id===id)?.table_name??'Table unavailable'} serverName={memberName} busy={saving||!!tableAssignmentDraft||!!tableTransfer.sessionId} assignDisabled={arrangeMode||!!tableAssignmentDraft||!!tableTransfer.sessionId} assigningId={tableAssignmentDraft?.reservation.id} onAssign={id=>{const row=reservations.find(r=>r.id===id);if(row)beginTableAssignment(row)}}
      onViewTable={id=>{const row=reservations.find(r=>r.id===id);if(row){showReservationTables(row);setShowTablePanel(assignedTables(row).length===1)}}}
      onLock={async(id,locked)=>{const row=reservations.find(r=>r.id===id);if(!row||saving)return;setSaving(true);setError('');try{
        const result=await supabase.rpc('floor_reservation_placement_lock',{p_location_id:locationId,p_id:id,p_version:row.edit_version,p_locked:locked})
        if(result.error)throw result.error
        notifyReservationsChanged();await loadReservations(locationId);setFloorNotice(locked?'Table placement locked.':'Table placement unlocked.')
      }catch(error){const failure=error as {code?:string;message?:string};setError(failure.code==='PGRST202'?'Placement locking is waiting for the database update.':failure.message||'Could not update the placement lock.')}finally{setSaving(false)}}}
      canSeat={activeShift?.status==='open'&&activeShift.shift_date===floorDay} onAdd={()=>setManualReservation(true)} onManage={()=>{setSidebarReservationId('');setShowReservationsPanel(true)}} onDetails={id=>{setSidebarReservationId(id);setShowReservationsPanel(true)}} onSeat={id=>{const r=reservations.find(r=>r.id===id);if(r)beginReservationSeating(r)}} onUnseat={unseatParty} onParty={id=>{const p=activeSessions.find(p=>p.id===id);if(!p)return;const ids=p.tableIds.length?p.tableIds:[p.primaryTableId];const t=tables.find(t=>t.id===p.primaryTableId)??tables.find(t=>t.id===ids[0]);if(t){setSelectedTableIds([t.id]);setActiveRoomId(t.room_id);setTableTransfer({sessionId:"",tableId:""});setShowTablePanel(true)}}}/>}
      <section className="floor-workspace-panel floor-map-workspace" aria-label="Floor map" tabIndex={-1} ref={assignmentMapRef}>
        {tableTransfer.sessionId && <div className="floor-booking-assignment">
          <strong>Move seated party{movingParty ? ` · ${movingParty.guestName || 'Walk-in'} · ${movingParty.partySize} guests` : ''}</strong>
          <p>{movingParty ? transferDestination ? `Destination: ${transferDestination.table_name}` : 'Tap an open table that fits the party. Switch rooms to see more tables.' : 'This party is no longer seated.'}</p>
          <button type="button" disabled={saving || !movingParty || !transferDestination || !!tableSession(transferDestination.id)} onClick={() => {
            if (movingParty && transferDestination) void transferSeatedParty(movingParty, transferDestination)
          }}>Move party</button>
          <button type="button" disabled={saving} onClick={() => {
            setTableTransfer({ sessionId: '', tableId: '' })
            setTableTransferError('')
          }}>Cancel move</button>
          {tableTransferError && <p role="alert">{tableTransferError}</p>}
        </div>}
        {tableAssignmentDraft && <div className="floor-booking-assignment">
          <strong>Assign tables · {tableAssignmentDraft.reservation.guest_name} · {tableAssignmentDraft.reservation.party_size} guests</strong>
          <p>Select the replacement tables, then save.</p>
          <p role="status">{bookingAssignmentTables.length ? bookingAssignmentTables.map(table=>table.table_name).join(' + ') + ' · ' + bookingAssignmentSeats + ' seats' : 'No tables selected'}</p>
          <button type="button" disabled={tableAssignmentSaving||!tableAssignmentDraft.tableIds.length} onClick={()=>void saveTableAssignment()}>{tableAssignmentSaving?'Saving…':'Save tables'}</button>
          <button type="button" disabled={tableAssignmentSaving} onClick={()=>setTableAssignmentDraft(null)}>Cancel</button>
          {tableAssignmentError && <p role="alert">{tableAssignmentError}</p>}
        </div>}
      {arrangeMode && (
        <div data-design-block="copy.49af0c766e6ec77b.1"
          style={{
            padding: '10px 14px',
            margin: '10px 0',
            borderRadius: '10px',
            background: '#ffffff',
            border: '1px dashed #f4b860',
            color: '#f4b860',
            fontSize: '13px',
          }}
        ><ScreenText id="FloorPage.e2482425827e283f">
          Drag any table to match your real floor layout. Positions save automatically when you let go.
        </ScreenText></div>
      )}

      <div className="floor-room-toolbar">
      <div data-design-block="copy.284d5689c459e90b.1" className="room-tabs">
        {rooms.map((room) => (
          <button data-design-block="copy.595be0a573b364cb.1"
            key={room.id}
            className={
              room.id === activeRoomId
                ? 'active'
                : ''
            }
            onClick={() => {
              setActiveRoomId(room.id)
            }}
          >
            {room.name}
          </button>
        ))}
      </div>
        {!arrangeMode&&<button type="button" className="floor-room-zoom" aria-label={fitRoom?'Zoom room':'Fit room'}
          onClick={()=>setFitRoom(value=>!value)}>{fitRoom?'Zoom':'Fit'}</button>}
      </div>
       {activeSessions.length>0&&<div className="floor-occupancy-legend" aria-label="Table occupancy colors">
        <span className="floor-occupancy-key" data-occupied-tone="seated"><i aria-hidden="true"/>Occupied</span>
        <span className="floor-occupancy-key" data-occupied-tone="one-hour"><i aria-hidden="true"/>60+ min</span>
        <span className="floor-occupancy-key" data-occupied-tone="two-hours"><i aria-hidden="true"/>120+ min</span>
        <span className="floor-occupancy-key" data-occupied-tone="overdue"><i aria-hidden="true"/>Check table</span>
       </div>}
       {overdueParties.length > 0 && <details className="floor-overdue-checks" aria-label="Overdue table checks">
        <summary><span role="status">{overdueParties.length} {overdueParties.length === 1 ? 'party needs' : 'parties need'} a table check</span></summary>
        <div className="floor-overdue-list">
        {overdueParties.map(session => {
          const labels = tables.filter(table => table.id === session.primaryTableId || session.tableIds.includes(table.id))
            .map(table => table.table_name).join(' + ')
          return <div key={session.id}>
            <strong>{labels || 'Assigned table'} · {session.partySize} guests · {elapsedMinutes(session.seatedAt)} min</strong>
            <button type="button" disabled={saving} onClick={() =>
              setTableCheckSnoozes(previous => ({ ...previous, [session.id]: Date.now() + 15 * 60000 }))
            }>Still seated · check in 15 min</button>
            <button type="button" disabled={saving} onClick={() => {
              if (window.confirm('Have the guests left and do these tables need cleaning?')) {
                void handleStatusChange(session.id, 'dirty')
              }
            }}>Needs cleaning</button>
            <button type="button" disabled={saving} onClick={() => {
              if (window.confirm('Have the guests left and are all of these tables clean and ready to seat?')) {
                void handleStatusChange(session.id, 'ready')
              }
            }}>Mark ready</button>
          </div>
        })}
        </div>
       </details>}
       {!!serverKeys.length&&<div className="floor-server-legend" aria-label="Server colors">{serverKeys.map(key=>{const assignment=assignments.find(a=>(a.server_id||'guest:'+a.guest_name)===key)!;return <span key={key}><i style={{background:serverSwatch(key)}}/>{assignment.server_id?memberName(assignment.server_id):assignment.guest_name||'Unlinked team member'}{assignment.server_id&&legendRoster.key===rosterKey&&legendRoster.hours[assignment.server_id]?.length>0&&<small>{legendRoster.hours[assignment.server_id].join(' · ')}</small>}</span>})}</div>}
       {/* LIVE FLOOR */}
       <div data-design-block="copy.04d68e17bc6f50c2.1" className="floor-map-scroll" data-fit-room={fitRoom}
        onTouchStart={e=>{suppressTableClick.current=false;swipeStart.current=!arrangeMode&&e.currentTarget.scrollWidth<=e.currentTarget.clientWidth&&e.touches.length===1?{x:e.touches[0].clientX,y:e.touches[0].clientY}:null}}
        onTouchMove={e=>{const start=swipeStart.current;if(start&&e.touches.length===1&&Math.abs(e.touches[0].clientX-start.x)>20)suppressTableClick.current=true;else if(e.touches.length!==1)swipeStart.current=null}}
        onTouchCancel={()=>{swipeStart.current=null}}
        onTouchEnd={e=>{const start=swipeStart.current;swipeStart.current=null;if(!start||arrangeMode||!e.changedTouches.length)return;const dx=e.changedTouches[0].clientX-start.x,dy=e.changedTouches[0].clientY-start.y;if(Math.abs(dx)>70&&Math.abs(dx)>Math.abs(dy)*1.5){suppressTableClick.current=true;switchRoom(dx<0?1:-1)}}}>
      <div data-design-block="copy.8f9ba52002845c31.1"
        className="floor-canvas"
        ref={floorCanvasRef}
        data-swipe-enabled={!arrangeMode}
        style={arrangeMode ? {
          ...canvasStyle,
          border: '1px dashed var(--app-accent, #d7b795)',
          touchAction: 'none',
        } : canvasStyle}
      >
        {activeTables.map((table) => {
          const selected = tableTransfer.sessionId ? tableTransfer.tableId === table.id : (tableAssignmentDraft?.tableIds ?? selectedTableIds).includes(table.id)

          const assignedServer =
            tableServer(table.id)

          const tableAssignment=assignments.find(a=>a.table_id===table.id)
          const serverTint=tableAssignment?serverSwatch(tableAssignment.server_id||'guest:'+tableAssignment.guest_name):undefined
          const activeSession =
            tableSession(table.id)

          const tone = activeSession ? occupiedTone(activeSession) : undefined
          const upcomingReservation =
            reservationForTable(table.id)

          return (
            <button data-design-block="copy.083172655a60a9cf.1"
              key={table.id}
              aria-pressed={selected}
              data-occupied-tone={tone}
              aria-label={`${table.table_name}, ${table.seat_count} seats${activeSession ? (tone === 'overdue' ? ", occupied, check table" : ", occupied") : ""}${selected ? ", selected" : ""}`}
              className={`floor-table ${
                table.shape
              } ${
                selected ? 'selected' : ''
              } ${
                activeSession ? 'occupied' : ''
              }`}
              style={{
                ...floorTableGeometry(table),
                background: activeSession ? undefined : serverTint,
                color: activeSession ? '#ffffff' : serverTint ? '#241b17' : undefined,
                boxShadow: selected ? '0 0 0 3px #241b17, 0 0 0 6px white' : serverTint ? '0 0 10px '+serverTint : undefined,
                border: selected
                  ? '3px solid var(--app-accent, #d7b795)'
                  : arrangeMode
                  ? '2px dashed var(--app-muted)'
                  : undefined,
                cursor: arrangeMode
                  ? 'grab'
                  : undefined,
                touchAction: arrangeMode
                  ? 'none'
                  : undefined,
                opacity:
                  arrangeMode &&
                  draggingTableId === table.id
                    ? 0.7
                    : undefined,
              }}
              disabled={tableAssignmentSaving || (!!tableTransfer.sessionId && (saving || !movingParty || !!activeSession || table.seat_count < movingParty.partySize))}
              onClick={() => {
                if (suppressTableClick.current) {suppressTableClick.current=false;return}
                if (tableTransfer.sessionId) {
                  setTableTransferError('')
                  setTableTransfer({ sessionId: tableTransfer.sessionId, tableId: table.id })
                  return
                }
                if (!tableAssignmentDraft) {
                  toggleTable(table.id)
                  return
                }
                setTableAssignmentDraft(draft=>draft && ({
                  ...draft,
                  tableIds: draft.tableIds.includes(table.id)
                    ? draft.tableIds.filter(id=>id!==table.id)
                    : [...draft.tableIds, table.id],
                }))
              }}
              onPointerDown={(event) =>
                handleTablePointerDown(
                  event,
                  table.id,
                )
              }
              onPointerMove={
                handleTablePointerMove
              }
              onPointerUp={handleTablePointerUp}
              onPointerCancel={
                handleTablePointerUp
              }
            >
              {activeSession&&<span className="floor-occupied-marker" style={{backgroundColor: serverTint}} aria-hidden="true"/>}
              <strong>
                {table.table_name}
              </strong>

              <span className="floor-table-caption">
                {assignedServer ||
                  `${table.seat_count} seats`}
              </span>

              {!activeSession && upcomingReservation && (
                <span className="floor-table-status"
                  style={{
                    display: 'block',
                    marginTop: '4px',
                    fontSize: '10px',
                    fontWeight: 700,
                  }}
                >
                  {formatReservationTime(upcomingReservation.reservation_time)}<PageWord id="copy.93d18fae2672d0ce.1">·</PageWord>{' '}
                  {upcomingReservation.guest_name}
                  <ReservationCardOnFileIcon location={locationId} reservationId={upcomingReservation.id}/>
                  <ReservationOccasionIcons reservation={upcomingReservation}/>
                </span>
              )}

              {activeSession && (
                <>
                  <span className="floor-table-status"
                    style={{
                      display: 'block',
                      marginTop: '4px',
                      fontSize: '10px',
                      fontWeight: 700,
                    }}
                  >
                    {tone === 'overdue' ? 'Check table' : statusLabel(activeSession.status)}
                  </span>

                  <span className="floor-table-status"
                    style={{
                      display: 'block',
                      marginTop: '2px',
                      fontSize: '11px',
                      fontWeight: 700,
                    }}
                  >
                    {activeSession.partySize}<ScreenText id="FloorPage.157d0929048b90c2"> guests ·</ScreenText>{' '}
                    {elapsedMinutes(
                      activeSession.seatedAt,
                    )}<ScreenText id="FloorPage.0f0cfbadeed9a791">
                    m
                  </ScreenText></span>
                </>
              )}
            </button>
          )
        })}
      </div>
      </div>
      </section>
      </div>
       {/* TABLE ACTION BAR */}
      {!tableAssignmentDraft && selectedTableIds.length > 0 && (
        <div data-design-block="copy.a17dccd7e00ce5cf.1" className="floor-action-bar">
          <span>
            {selectedTableIds.length}{' '}
            {selectedTableIds.length === 1
              ? <PageWord id="copy.6111d32d5ab81b12.1">{"table"}</PageWord>
              : <PageWord id="copy.408ff896c5ef5752.1">{"tables"}</PageWord>}{' '}<PageWord id="copy.93d18fae2672d0ce.2">· </PageWord>{selectedSeatCount}<ScreenText id="FloorPage.3da2884b5dc69618"> seats
          </ScreenText></span>

          <button data-design-block="copy.6566991e14a1b844.1"
            onClick={() =>
              setSelectedTableIds([])
            }
          ><ScreenText id="FloorPage.7c1a046c38f0618b">
            Clear selection
          </ScreenText></button>
          {selectedTable && (
  <button data-design-block="copy.5b917339b7e5d4cd.1"
    onClick={() =>
      setShowTablePanel(true)
    }
  ><ScreenText id="FloorPage.9b2f77700fe7077c">
    Details
  </ScreenText></button>
)}

          {floorAccess.can('floor','sections')&&<button type="button" disabled={saving||arrangeMode||!selectedTableIds.length} onClick={()=>openSectionEditor(undefined,[...selectedTableIds])}>Assign section</button>}

          <button data-design-block="copy.9058c8ac3ece9938.1"
            disabled={selectedTableIds.length === 0}
            onClick={() => {
              openSeating()
            }}
          ><ScreenText id="FloorPage.abad2549f07a8373">
            Seat
          </ScreenText></button>


        </div>
      )}

      {/* OPEN SHIFT PANEL */}
      {showShiftPanel && (
        <TaskDialog title={activeShift?.status==='scheduled'?`Open ${activeShift.shift_name}`:'Open today’s shift'} busy={saving} onClose={()=>setShowShiftPanel(false)}>
            {error&&<p role="alert">{error}</p>}
            <label data-design-block="copy.3d1e6e08d094dff9.1"><ScreenText id="FloorPage.72315bf916b430e1">
              Shift

              </ScreenText><select disabled={activeShift?.status==='scheduled'}
                value={newShiftName}
                onChange={(event) =>
                  setNewShiftName(
                    event.target.value,
                  )
                }
              >
                <PageOption designId="copy.d0b3b78ab7c329c3.1"><ScreenText plain id="FloorPage.644f79249f780284">Dinner</ScreenText></PageOption>
                <PageOption designId="copy.cf8b1096f40c81dc.1"><ScreenText plain id="FloorPage.5a58428e7ba03821">Lunch</ScreenText></PageOption>
                <PageOption designId="copy.3790e9217f554885.1"><ScreenText plain id="FloorPage.d61e76a805bdb17f">Brunch</ScreenText></PageOption>
                <PageOption designId="copy.53f16ee1d39de3f5.1"><ScreenText plain id="FloorPage.de40e31eea0cffd5">
                  Private Event
                </ScreenText></PageOption>
              </select>
            </label>

            <div data-design-block="copy.9e11331a5a9c1bca.1" className="modal-actions">
              <button data-design-block="copy.f23a28fa469615ae.1"
                onClick={() =>
                  setShowShiftPanel(false)
                }
              ><ScreenText id="FloorPage.35b3af9424bcbf32">
                Cancel
              </ScreenText></button>

              <button data-design-block="copy.04513a9935d61aff.1"
                className="primary-button"
                onClick={handleCreateShift}
                disabled={saving}
              >
                {saving
                  ? <PageWord id="copy.a2dcfa04fe890217.1">{"Opening…"}</PageWord>
                  : <PageWord id="copy.9edf63cd9421412f.1">{"Open shift"}</PageWord>}
              </button>
            </div>
        </TaskDialog>
      )}

      {editingBooking && floorAccess.can('floor','reservations') && (
        <ReservationEditor reservation={editingBooking} locationId={locationId} tables={tables} team={team}
          onClose={()=>setEditingBooking(null)}
          onSaved={()=>{
            setEditingBooking(null)
            setFloorNotice('Reservation updated.')
            void loadReservations(locationId)
          }} />
      )}
      {manualReservation&&<ManualReservation floating location={locationId} organization={organizationId} tables={tables} initialDate={activeShift?.shift_date??reservationToday()} onClose={()=>setManualReservation(false)} onSaved={message=>{setReservationUploadMessage(message);setSidebarReservationId('');setShowReservationsPanel(true);void loadReservations(locationId)}}/>}
      {showReservationsPanel && (
        <AccessSection page="floor" section="reservations"><FloorFloatingPanel title={sidebarReservationId?'Reservation details':'Reservation tools & history'} open onClose={()=>{setShowReservationsPanel(false);setSidebarReservationId('')}}>{!sidebarReservationId&&<><div className="feed-actions"><button type="button" disabled={!locationId||!organizationId} onClick={()=>setManualReservation(true)}>+ Reservation</button><ReservationFileUpload location={locationId} organization={organizationId} initialDate={activeShift?.shift_date??reservationToday()} onSaved={message=>{setReservationUploadMessage(message);void loadReservations(locationId)}}/></div><FutureReservations location={locationId} onChanged={()=>void loadReservations(locationId)}/>
            <ReservationGuestbook location={locationId}/></>}
            <p data-design-block="copy.b78f32efa3eeed28.3" className="eyebrow"><ScreenText id="FloorPage.58f3288ba914ecb7">Reservations</ScreenText></p>
            <AccessSection page="floor" section="reservations"><h2 data-design-block="copy.2e495f44a1c1f630.4"><ScreenText id="FloorPage.def1336055c8be14">Today's Reservations</ScreenText></h2></AccessSection>

            {reservationUploadMessage && (
              <div data-design-block="copy.ab88a71bfee5c3c5.1"
                style={{
                  padding: '10px 12px',
                  marginBottom: '12px',
                  borderRadius: '10px',
                  background: '#ffffff',
                }}
              >
                {reservationUploadMessage}
              </div>
            )}

            <div data-design-block="copy.f451f22175e74d5f.1"
              style={{
                display: 'grid',
                gap: '8px',
                maxHeight: '55vh',
                overflowY: 'auto',
              }}
            >
              {reservations.length === 0 ? (
                <div data-design-block="copy.8a9a91a2792704af.3" className="empty-state"><ScreenText id="FloorPage.8cdc268eec105d05">
                  No reservations uploaded for this shift.
                </ScreenText></div>
              ) : (
                reservations.filter(r=>!sidebarReservationId||r.id===sidebarReservationId).map((reservation) => (
                  <div data-design-block="copy.05463b1af064b774.1"
                    key={reservation.id}
                    style={{
                      padding: '12px',
                      borderRadius: '12px',
                      background: '#ffffff',
                      border: '1px solid var(--app-border)',
                    }}
                  >
                    <ReservationGuestInfo location={locationId} reservationKey={reservation.id} name={reservation.guest_name} occasion={reservation} party={reservation.party_size} date={reservationToday()} time={reservation.reservation_time} status={reservation.status} onSeat={c=>beginReservationSeating({...reservation,phone:c.phone,email:c.email})}/>

                    <div data-design-block="copy.282e4b288c06818d.1" style={{ marginTop: '4px' }}>
                      {reservation.party_size}<ScreenText id="FloorPage.bc0b2dc8673deba3"> guests
                      </ScreenText>{reservation.table_name
                        ? ` · ${reservation.table_name}`
                        : <PageWord id="copy.e41a4b5091eeeab4.1">{" · Unassigned table"}</PageWord>}
                    </div>

                    <div data-design-block="copy.5e216a0f3b6331a4.1"
                      style={{
                        marginTop: '4px',
                        opacity: 0.75,
                        fontSize: '13px',
                      }}
                    >
                      {reservation.is_birthday ? <PageWord id="copy.6d6c1d4ca22d6df6.1">{"🎂 Birthday "}</PageWord> : <PageWord id="copy.d8faa01e919cbb07.3">{""}</PageWord>}
                      {reservation.is_vip ? <PageWord id="copy.f33e31ed72695421.1">{"⭐ VIP "}</PageWord> : <PageWord id="copy.d8faa01e919cbb07.4">{""}</PageWord>}
                      {reservation.occasion || ''}
                    </div>
                    {reservation.assigned_server_id && <p><PageWord id="sectioncopy.4322959eecd190a1ccfd">{"Server: "}</PageWord>{memberName(reservation.assigned_server_id)}</p>}
                    {reservation.notes && <p>{reservation.notes}</p>}
                    <button type="button" disabled={['cancelled','canceled','no_show','seated','completed'].includes(reservation.status)} onClick={()=>beginReservationSeating(reservation)}>Seat reservation</button>
                    <ClearReservationButton location={locationId} day={reservationToday()} reservation={reservation} disabled={saving}/>
                    <button type="button" disabled={saving} onClick={()=>setEditingBooking(reservation)}>Edit reservation</button>
                  </div>
                ))
              )}
            </div>

            <button data-design-block="copy.862d38c35ab96a95.1"
              style={{
                width: '100%',
                marginTop: '14px',
                padding: '12px',
              }}
              onClick={() => setShowReservationsPanel(false)}
            ><ScreenText id="FloorPage.8d3f00a24cc68549">
              Close
            </ScreenText></button>
        </FloorFloatingPanel></AccessSection>
      )}

      {showSmartPanel && (
        <AccessSection page="floor" section="sections"><div data-design-block="copy.4c37ee59da8684e0.4" className="modal-backdrop">
          <div data-design-block="copy.7d0744713f5fc9bb.4" className="modal-card">
            <p data-design-block="copy.b78f32efa3eeed28.4" className="eyebrow"><ScreenText id="FloorPage.0c90f34dd45cb5c2">SectionIQ</ScreenText></p>
            <div className="form-grid"><label>Recommendation date<input type="date" value={smartDay} onChange={e=>{setSmartDay(e.target.value);setSmartRecommendations([])}}/></label><label>Position<select value={smartRole} onChange={e=>{setSmartRole(e.target.value);setSmartRecommendations([])}}>{['server','bartender','host','busser','manager','kitchen'].map(r=><option key={r}>{r}</option>)}</select></label><label><input type="checkbox" checked={smartPotential} onChange={e=>setSmartPotential(e.target.checked)}/>Include potential employees — confirm availability</label><button disabled={smartLoading} onClick={()=>void handleSmartSection()}>Analyze selected combination</button></div><AccessSection page="floor" section="sections"><h2 data-design-block="copy.2e495f44a1c1f630.5"><ScreenText id="FloorPage.a17e164e8984911a">Smart Section</ScreenText></h2></AccessSection>{smartLoading&&<p data-design-block="copy.d70411190a777647.2" role="status"><ScreenText id="FloorPage.3cc5f5f9eee5793a">Checking history and assigned capacity…</ScreenText></p>}{smartNotice&&<p data-design-block="copy.d70411190a777647.3" role="status">{smartNotice}</p>}{smartError&&<div role="alert"><p>{smartError}</p><button type="button" disabled={smartLoading} onClick={()=>void handleSmartSection()}>Retry closeout history</button></div>}

            <div data-design-block="copy.9d44ed5cc078bb68.1"
              style={{
                padding: '12px',
                borderRadius: '12px',
                background: '#ffffff',
                marginBottom: '14px',
              }}
            >
              <strong>
                {selectedTables
                  .map((table) => table.table_name)
                  .join(', ')}
              </strong>

              <div data-design-block="copy.e77c76adc6fbb128.1" style={{ marginTop: '5px', opacity: 0.75 }}>
                {selectedSeatCount}<ScreenText id="FloorPage.1e21c88bc28cc5d3"> seats ·</ScreenText>{' '}
                {reservations
                  .filter((reservation) =>
                    assignedTables(reservation).some(id=>selectedTableIds.includes(id)),
                  )
                  .reduce(
                    (total, reservation) =>
                      total + reservation.party_size,
                    0,
                  )}{' '}<ScreenText id="FloorPage.f0a2d26707228fe6">
                upcoming reserved covers
              </ScreenText></div>
            </div>

            <div data-design-block="copy.20ed96841559d606.1" style={{ display: 'grid', gap: '10px' }}>
              {smartRecommendations.filter(r=>smartPotential||r.scheduled).map(
                (recommendation, index) => (
                  <div data-design-block="copy.a14eb06a1bf41547.1"
                    key={recommendation.employeeId}
                    style={{
                      padding: '14px',
                      borderRadius: '14px',
                      border: '1px solid var(--app-border)',
                      background:
                        index === 0 ? '#172033' : '#ffffff',
                    }}
                  >
                    <div data-design-block="copy.527427938a04e864.1"
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        gap: '12px',
                        alignItems: 'center',
                      }}
                    >
                      <strong>
                        {index === 0 ? <PageWord id="copy.3b9b597229a99dd2.1">{"⭐ "}</PageWord> : <PageWord id="copy.d8faa01e919cbb07.5">{""}</PageWord>}
                        <TeamProfileName userId={recommendation.employeeId.startsWith('schedule:')?undefined:recommendation.employeeId} locationId={locationId} name={recommendation.employeeName}/>
                      </strong>

                      <strong>
                        {recommendation.score}<PageWord id="copy.bd94848227743545.1">/100
                      </PageWord></strong>
                    </div>

                    <div data-design-block="copy.d2f0974ac6918540.1"
                      style={{
                        marginTop: '6px',
                        fontSize: '13px',
                        opacity: 0.8,
                      }}
                    >
                      {recommendation.historicalUses > 0
                        ? `${recommendation.historicalUses} closeouts · $${recommendation.avgNetSales.toFixed(
                            0,
                          )}/closeout avg`
                        : <PageWord id="copy.3409158e16ac927e.1">{"No historical sales data yet"}</PageWord>}
                      {recommendation.lastCloseoutDate&&<div>Latest submitted closeout: {recommendation.lastCloseoutDate}</div>}{recommendation.avgSalesPerHour!==null && <div data-design-block="copy.542b94986fcaef05.3"><PageWord id="copy.a40e1250af9e4f4f.1">$</PageWord>{recommendation.avgSalesPerHour.toFixed(0)}<ScreenText id="FloorPage.f99c8033c61d6f17">/hr average · </ScreenText>{recommendation.timedUses}<ScreenText id="FloorPage.24a6edb170727de9"> timed closeouts</ScreenText></div>}
                    </div>

                    <div data-design-block="copy.1e51d7226c295f37.1"
                      style={{
                        marginTop: '4px',
                        fontSize: '13px',
                        opacity: 0.8,
                      }}
                    ><ScreenText id="FloorPage.14863dce1469a07a">
                      Other planned capacity on this date:</ScreenText>{' '}
                      {recommendation.currentSeats}<ScreenText id="FloorPage.2c216c77f3f8764e"> seats
                    </ScreenText></div>

                    <div data-design-block="copy.da16f3bf4b456fec.1"
                      style={{
                        marginTop: '6px',
                        fontSize: '13px',
                      }}
                    >
                      {recommendation.reason}
                    </div>

                    <button data-design-block="copy.a2be5cf46993ba75.1"
                      className="primary-button"
                      style={{
                        width: '100%',
                        marginTop: '10px',
                      }}
                      onClick={() => {
                        setShowSmartPanel(false)
                        setFloorView('sections');setScheduleEditRequest({id:'',nonce:Date.now(),employee_id:recommendation.employeeId.startsWith('schedule:')?undefined:recommendation.employeeId,guest_name:recommendation.employeeId.startsWith('schedule:')?recommendation.employeeName:undefined,date:smartDay})
                      }}
                    ><ScreenText id="FloorPage.2e430a58775b49a6">
                      Use this employee
                    </ScreenText></button>
                  </div>
                ),
              )}

              {!smartLoading && !smartError && smartRecommendations.length === 0 && (
                <div data-design-block="copy.8a9a91a2792704af.4" className="empty-state"><ScreenText id="FloorPage.eda10a0961fcbc53">
                  No eligible employees were found.
                </ScreenText></div>
              )}
            </div>

            <button data-design-block="copy.9658ac84e1a77322.1"
              style={{
                width: '100%',
                marginTop: '14px',
                padding: '12px',
              }}
              onClick={() => setShowSmartPanel(false)}
            ><ScreenText id="FloorPage.80e029a009b73576">
              Close
            </ScreenText></button>
          </div>
        </div></AccessSection>
      )}



      {showRotationPanel && (
        <FloorFloatingPanel title="Rotation & seating" open onClose={()=>setShowRotationPanel(false)}>
            <p data-design-block="copy.b78f32efa3eeed28.5" className="eyebrow"><ScreenText id="FloorPage.36533d646910fe8a">Quick Rotation</ScreenText></p>
            {error&&<p role="alert">{error}</p>}
            <h2 data-design-block="copy.2e495f44a1c1f630.6"><ScreenText id="FloorPage.4bbc2c8e9674777f">Cover Counter</ScreenText></h2>

            <label>Guest source<select disabled={!!pendingWalkin} value={seatReservationId} onChange={e=>{setSeatReservationId(e.target.value);const r=reservations.find(r=>r.id===e.target.value);if(r){setGuestName(r.guest_name);setPartySize(r.party_size);setGuestPhone(r.phone??'');setGuestEmail(r.email??'');setRotationCoversByServer(Object.fromEntries(rotationServers.map(server=>[server.id,r.party_size])))}}}><option value="">Walk-in</option>{reservations.map(r=><option key={r.id} value={r.id}>{formatReservationTime(r.reservation_time)} · {r.guest_name} · {r.party_size} guests</option>)}</select></label>
            <details open><summary>Recent seating · {seatingHistory.length} parties</summary><button type="button" onClick={()=>void loadSeatingHistory(activeShiftId)}>Refresh seating</button>{historyError&&<p role="alert">Seating history unavailable: {historyError}</p>}{!historyError&&!seatingHistory.length&&<p>No seating recorded by the connected tracker for this shift yet.</p>}<ol className="floor-seating-history">{seatingHistory.map(h=><li key={h.session_id}><strong>{h.table_names} · {h.party_size} guests</strong><span>{new Date(h.seated_at).toLocaleTimeString('en-US',{timeZone:'America/Chicago',hour:'numeric',minute:'2-digit',hour12:true})} Central · {h.source==='reservation'?'Reservation':'Walk-in'}</span><span>{h.server_name} · {h.closed_at?'Cleared':h.status.replace(/_/g,' ')}</span><ReservationEntryHistory key={locationId+h.session_id} location={locationId} entryKey={'live:'+h.session_id}/></li>)}</ol></details>
            {rotationServers.length === 0 ? (
              <>
                <label data-design-block="copy.3d1e6e08d094dff9.4"><ScreenText id="FloorPage.e90fea599ed4cb12">
                  Number of servers
                  </ScreenText><input
                    type="number"
                    min="1"
                    max="20"
                    value={rotationServerCount}
                    onChange={(event) =>
                      resizeRotationSetup(
                        Number(event.target.value) || 1,
                      )
                    }
                  />
                </label>

                <div data-design-block="copy.cbeb8f9db1603955.1"
                  style={{
                    display: 'grid',
                    gap: '10px',
                    marginTop: '14px',
                    maxHeight: '52vh',
                    overflowY: 'auto',
                  }}
                >
                  {Array.from(
                    { length: rotationServerCount },
                    (_, index) => (
                      <div data-design-block="copy.e8721ae108312591.1"
                        key={index}
                        style={{
                          padding: '12px',
                          borderRadius: '12px',
                          background: '#ffffff',
                          border: '1px solid var(--app-border)',
                        }}
                      >
                        <strong><ScreenText id="FloorPage.a4aeb5371f4daacc">Server </ScreenText>{index + 1}</strong>

                        <select
                          style={{ marginTop: '8px' }}
                          value={
                            rotationSetupUserIds[index] ?? ''
                          }
                          onChange={(event) => {
                            const value = event.target.value

                            setRotationSetupUserIds(
                              (current) =>
                                current.map(
                                  (item, itemIndex) =>
                                    itemIndex === index
                                      ? value
                                      : item,
                                ),
                            )

                            if (value) {
                              setRotationCustomNames(
                                (current) =>
                                  current.map(
                                    (item, itemIndex) =>
                                      itemIndex === index
                                        ? ''
                                        : item,
                                  ),
                              )
                            }
                          }}
                        >
                          <PageOption designId="copy.01dd6ca544071143.1" value=""><ScreenText plain id="FloorPage.6348abf845e59969">
                            Choose from team
                          </ScreenText></PageOption>

                          {eligibleRotationTeam().map(
                            (member) => (
                              <option
                                key={member.user_id}
                                value={member.user_id}
                              >
                                {memberName(member.user_id)}
                              </option>
                            ),
                          )}
                        </select>

                        <div data-design-block="copy.b29ddddbfea1f315.1"
                          style={{
                            margin: '8px 0',
                            textAlign: 'center',
                            opacity: 0.65,
                            fontSize: '12px',
                          }}
                        ><ScreenText id="FloorPage.a5c8af2403b757c3">
                          OR
                        </ScreenText></div>

                        <PageInput designId="copy.ef722d1b07d7fc54.1"
                          value={
                            rotationCustomNames[index] ?? ''
                          }
                          onChange={(event) => {
                            const value = event.target.value

                            setRotationCustomNames(
                              (current) =>
                                current.map(
                                  (item, itemIndex) =>
                                    itemIndex === index
                                      ? value
                                      : item,
                                ),
                            )

                            if (value.trim()) {
                              setRotationSetupUserIds(
                                (current) =>
                                  current.map(
                                    (item, itemIndex) =>
                                      itemIndex === index
                                        ? ''
                                        : item,
                                  ),
                              )
                            }
                          }}
                          placeholder="Type a name"
                        />
                      </div>
                    ),
                  )}
                </div>

                <button data-design-block="copy.89feb09a16fef347.1"
                  className="primary-button"
                  style={{
                    width: '100%',
                    marginTop: '14px',
                  }}
                  onClick={handleBuildRotation}
                  disabled={saving}
                >
                  {saving ? <PageWord id="copy.03a48f5cedff3cdf.1">{"Starting…"}</PageWord> : <PageWord id="copy.a60503f94b370334.1">{"Start Rotation"}</PageWord>}
                </button>
              </>
            ) : (
              <>
                <div data-design-block="copy.eba9ba39acf05c79.1"
                  style={{
                    padding: '12px',
                    marginBottom: '12px',
                    borderRadius: '12px',
                    background: '#ffffff',
                    border: '1px solid var(--app-border)',
                  }}
                >
                  <div data-design-block="copy.6a7f9908e4420d8e.1"
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: '12px',
                    }}
                  >
                    <div data-design-block="copy.542b94986fcaef05.4">
                      <strong><ScreenText id="FloorPage.078ec7cd050cb122">Running Cover Count</ScreenText></strong>
                      <div data-design-block="copy.78a61e515bca378c.1"
                        style={{
                          marginTop: '2px',
                          opacity: 0.7,
                          fontSize: '12px',
                        }}
                      ><ScreenText id="FloorPage.ea7da507308a74cf">
                        Select a table, enter covers, then record the seating.
                      </ScreenText></div>
                    </div>

                    <div data-design-block="copy.cf3b1dff1c691ef4.1"
                      style={{
                        fontSize: '22px',
                        fontWeight: 800,
                      }}
                    >
                      {rotationServers.reduce(
                        (sum, server) =>
                          sum + server.cover_count,
                        0,
                      )}
                    </div>
                  </div>
                </div>

                <div data-design-block="copy.56e575f218b9e374.1"
                  style={{
                    display: 'grid',
                    gap: '10px',
                    maxHeight: '55vh',
                    overflowY: 'auto',
                  }}
                >
                  {[...rotationServers]
                    .sort(
                      (a, b) =>
                        a.cover_count - b.cover_count ||
                        a.slot_number - b.slot_number,
                    )
                    .map((server) => {
                      const nextUp =
                        nextRotationServer()?.id === server.id

                      return (
                        <div data-design-block="copy.489dcbf3d9c44afd.1"
                          key={server.id}
                          style={{
                            padding: '12px',
                            borderRadius: '12px',
                            background: '#ffffff',
                            border: nextUp
                              ? '2px solid #f4b860'
                              : '1px solid var(--app-border)',
                          }}
                        >
                          {nextUp && (
                            <div data-design-block="copy.1e94910803ff224d.1"
                              style={{
                                marginBottom: '6px',
                                color: '#f4b860',
                                fontSize: '12px',
                                fontWeight: 800,
                                textTransform: 'uppercase',
                                letterSpacing: '0.08em',
                              }}
                            ><ScreenText id="FloorPage.1ab02bc87a372fbf">
                              Next Up
                            </ScreenText></div>
                          )}

                          <div data-design-block="copy.7f97c9a56afb3344.1"
                            style={{
                              display: 'flex',
                              justifyContent: 'space-between',
                              gap: '12px',
                              alignItems: 'center',
                            }}
                          >
                            <strong style={{ fontSize: '17px' }}>
                              <TeamProfileName userId={server.user_id} locationId={locationId} name={server.display_name}/>
                            </strong>

                            <strong
                              style={{
                                minWidth: '48px',
                                textAlign: 'center',
                                fontSize: '24px',
                              }}
                            >
                              {server.cover_count}
                            </strong>
                          </div>

                          <label data-design-block="copy.4bb3b288795a39bc.1" style={{ marginTop: '10px' }}><ScreenText id="FloorPage.dbce12e1285071b6">
                            Table
                            </ScreenText><select
                              value={
                                rotationTableByServer[server.id] ?? ''
                              }
                              onChange={(event) => {
                                const tableId = event.target.value
                                const selectedTable = tables.find(
                                  (table) => table.id === tableId,
                                )

                                setRotationTableByServer((current) => ({
                                  ...current,
                                  [server.id]: tableId,
                                }))

                                if (selectedTable) {
                                  setRotationCoversByServer((current) => ({
                                    ...current,
                                    [server.id]:
                                      selectedTable.seat_count,
                                  }))
                                }
                              }}
                            >
                              <PageOption designId="copy.d4ea599428437bb2.1" value=""><ScreenText plain id="FloorPage.62553bd52e34f7ed">
                                Choose table
                              </ScreenText></PageOption>

                              {[...tables]
                                .sort((a, b) =>
                                  a.table_name.localeCompare(
                                    b.table_name,
                                    undefined,
                                    { numeric: true },
                                  ),
                                )
                                .map((table) => (
                                  <option
                                    key={table.id}
                                    value={table.id}
                                  >
                                    {table.table_name} · {table.seat_count}{' '}<ScreenText plain id="FloorPage.25f8ad0dd7eaaa08">
                                    seats
                                  </ScreenText></option>
                                ))}
                            </select>
                          </label>

                          <label data-design-block="copy.4bb3b288795a39bc.2" style={{ marginTop: '10px' }}><ScreenText id="FloorPage.58ade1e6aa4b11b6">
                            Covers
                            </ScreenText><input
                              type="number"
                              min="1"
                              max="50"
                              value={
                                rotationCoversByServer[server.id] ?? 2
                              }
                              onChange={(event) =>
                                setRotationCoversByServer(
                                  (current) => ({
                                    ...current,
                                    [server.id]: Math.max(
                                      1,
                                      Number(event.target.value) || 1,
                                    ),
                                  }),
                                )
                              }
                            />
                          </label>

                          <div data-design-block="copy.a4eb1d95f3091c8c.1"
                            style={{
                              display: 'grid',
                              gridTemplateColumns:
                                'repeat(4, 1fr)',
                              gap: '6px',
                              marginTop: '8px',
                            }}
                          >
                            {[1, 2, 4, 6].map((covers) => (
                              <button data-design-block="copy.09aa59b789e45d7e.1"
                                key={covers}
                                onClick={() =>
                                  setRotationCoversByServer(
                                    (current) => ({
                                      ...current,
                                      [server.id]: covers,
                                    }),
                                  )
                                }
                              >
                                {covers}
                              </button>
                            ))}
                          </div>

                          <button data-design-block="copy.94000139883b200d.1"
                            className="primary-button"
                            style={{
                              width: '100%',
                              marginTop: '8px',
                            }}
                            onClick={() =>
                              submitRotationSeating(server.id)
                            }
                            disabled={
                              saving ||
                              !rotationTableByServer[server.id]
                            }
                          ><ScreenText id="FloorPage.b7a81351b2a65fc5">
                            Record Seating
                          </ScreenText></button>

                          <button data-design-block="copy.1ade9a0ed1a49dc1.1"
                            style={{
                              width: '100%',
                              marginTop: '6px',
                            }}
                            onClick={() =>
                              correctRotationCover(server.id)
                            }
                            disabled={saving}
                          ><ScreenText id="FloorPage.4be8115d05aa0496">
                            −1 Cover Correction
                          </ScreenText></button>
                        </div>
                      )
                    })}
                </div>

                <div data-design-block="copy.9e11331a5a9c1bca.3" className="modal-actions">
                  <button data-design-block="copy.a0150d50c23670e5.1"
                    onClick={async () => {
                      await loadRotationLog(activeShiftId)
                      setShowRotationLogPanel(true)
                    }}
                  ><ScreenText id="FloorPage.4926bb8bf7347b08">
                    View Log
                  </ScreenText></button>

                  <button data-design-block="copy.8395b1232abb217b.1" onClick={resetRotation}><ScreenText id="FloorPage.ac6cec9ed256d135">
                    Reset Counts
                  </ScreenText></button>

                  <button data-design-block="copy.e702afa8596221ee.1" onClick={clearRotation}><ScreenText id="FloorPage.0c59baac33d1d2d7">
                    Change Servers
                  </ScreenText></button>
                </div>
              </>
            )}

            <button data-design-block="copy.e4fb08895f601f8c.1"
              style={{
                width: '100%',
                marginTop: '12px',
                padding: '12px',
              }}
              onClick={() => setShowRotationPanel(false)}
            ><ScreenText id="FloorPage.0178fa9eedc6fab6">
              Close
            </ScreenText></button>
        </FloorFloatingPanel>
      )}

      {showRotationLogPanel && (
        <FloorFloatingPanel title="Rotation activity" open onClose={()=>setShowRotationLogPanel(false)}>
            <p data-design-block="copy.b78f32efa3eeed28.6" className="eyebrow"><ScreenText id="FloorPage.2b12726504638ada">Rotation Log</ScreenText></p>
            <h2 data-design-block="copy.2e495f44a1c1f630.7"><ScreenText id="FloorPage.e53bc7ea45411714">Seating History</ScreenText></h2>

            <div data-design-block="copy.a0ec39957135231b.1"
              style={{
                marginBottom: '12px',
                opacity: 0.75,
                fontSize: '13px',
              }}
            ><ScreenText id="FloorPage.8c3a59721fc2c5d0">
              Every recorded rotation seating for this shift.
            </ScreenText></div>

            <div data-design-block="copy.79dc4ea3bb6a1b45.1"
              style={{
                display: 'grid',
                gap: '8px',
                maxHeight: '60vh',
                overflowY: 'auto',
              }}
            >
              {rotationLog.map((entry) => (
                <div data-design-block="copy.f781c899ea0abf26.1"
                  key={entry.id}
                  style={{
                    padding: '10px 12px',
                    borderRadius: '10px',
                    background: '#ffffff',
                    border: '1px solid var(--app-border)',
                    display: 'grid',
                    gridTemplateColumns: 'auto 1fr auto',
                    gap: '10px',
                    alignItems: 'center',
                  }}
                >
                  <div data-design-block="copy.869f278b30cfb7c7.1"
                    style={{
                      fontSize: '12px',
                      opacity: 0.7,
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {new Date(entry.created_at).toLocaleTimeString(
                      [],
                      {
                        hour: 'numeric',
                        minute: '2-digit',hour12:true},
                    )}
                  </div>

                  <div data-design-block="copy.542b94986fcaef05.5">
                    <strong><TeamProfileName userId={entry.user_id} locationId={locationId} name={entry.display_name}/></strong>
                    <div data-design-block="copy.ce270456ef8dd440.1"
                      style={{
                        marginTop: '2px',
                        fontSize: '12px',
                        opacity: 0.75,
                      }}
                    >
                      {entry.action === 'correction'
                        ? <PageWord id="copy.34e93948e4091ddd.1">{"Cover correction"}</PageWord>
                        : entry.table_name || 'No table'}
                    </div>
                  </div>

                  <strong
                    style={{
                      color:
                        entry.covers_delta < 0
                          ? '#f87171'
                          : '#f4b860',
                    }}
                  >
                    {entry.covers_delta > 0 ? <PageWord id="copy.ff5000e121d51ab4.1">{"+"}</PageWord> : <PageWord id="copy.d8faa01e919cbb07.6">{""}</PageWord>}
                    {entry.covers_delta}
                  </strong>
                </div>
              ))}

              {rotationLog.length === 0 && (
                <div data-design-block="copy.8a9a91a2792704af.5" className="empty-state"><ScreenText id="FloorPage.450555d426340623">
                  No rotation activity has been recorded yet.
                </ScreenText></div>
              )}
            </div>

            <button data-design-block="copy.a014a18cc9ddf9ea.1"
              style={{
                width: '100%',
                marginTop: '12px',
                padding: '12px',
              }}
              onClick={() => setShowRotationLogPanel(false)}
            ><ScreenText id="FloorPage.b0a9402496a5997a">
              Close Log
            </ScreenText></button>
        </FloorFloatingPanel>
      )}

      {showTableEditor && (
        <div data-design-block="copy.4c37ee59da8684e0.7" className="modal-backdrop">
          <div data-design-block="copy.7d0744713f5fc9bb.7" className="modal-card">
            <p data-design-block="copy.b78f32efa3eeed28.7" className="eyebrow"><ScreenText id="FloorPage.38a8cd80580a8ade">Floor Setup</ScreenText></p>
            <h2 data-design-block="copy.2e495f44a1c1f630.8"><ScreenText id="FloorPage.3400468575b918d6">Edit Table</ScreenText></h2>

            <label data-design-block="copy.3d1e6e08d094dff9.5"><ScreenText id="FloorPage.d5b819eda57f40e2">
              Table name
              </ScreenText><PageInput designId="copy.6970f8b9974aa997.1"
                value={editTableName}
                onChange={(event) =>
                  setEditTableName(event.target.value)
                }
                placeholder="B7"
              />
            </label>

            <label data-design-block="copy.84c506c83683b9a2.1" style={{ marginTop: '12px' }}><ScreenText id="FloorPage.dbde6abf70229975">
              Number of seats
              </ScreenText><input
                type="number"
                min="1"
                max="50"
                value={editSeatCount}
                onChange={(event) =>
                  setEditSeatCount(
                    Math.max(
                      1,
                      Number(event.target.value) || 1,
                    ),
                  )
                }
              />
            </label>

            <div data-design-block="copy.11e45b6c129dc915.1"
              style={{
                display: 'grid',
                gridTemplateColumns: '1fr 1fr',
                gap: '8px',
                marginTop: '12px',
              }}
            >
              <button data-design-block="copy.99dad4982b330239.1"
                onClick={() =>
                  setEditSeatCount((current) =>
                    Math.max(1, current - 1),
                  )
                }
              ><ScreenText id="FloorPage.7df20441dc99277c">
                − Seat
              </ScreenText></button>

              <button data-design-block="copy.d771f94609e14b76.1"
                onClick={() =>
                  setEditSeatCount((current) => current + 1)
                }
              ><ScreenText id="FloorPage.56d4bb2b594a79fe">
                + Seat
              </ScreenText></button>
            </div>

            <div data-design-block="copy.9e11331a5a9c1bca.4" className="modal-actions">
              <button data-design-block="copy.86ffe4ecf71a40cc.1"
                onClick={() => setShowTableEditor(false)}
              ><ScreenText id="FloorPage.1f6078b10fb33539">
                Cancel
              </ScreenText></button>

              <button data-design-block="copy.a775ce546e45c350.1"
                className="primary-button"
                onClick={handleSaveTableEdits}
                disabled={saving}
              >
                {saving ? <PageWord id="copy.87c81a288257d9a4.1">{"Saving…"}</PageWord> : <PageWord id="copy.2dbb49ef9fb9856f.1">{"Save Table"}</PageWord>}
              </button>
            </div>
          </div>
        </div>
      )}

      {showAddTablePanel && (
        <div data-design-block="copy.4c37ee59da8684e0.8" className="modal-backdrop">
          <div data-design-block="copy.7d0744713f5fc9bb.8" className="modal-card">
            <p data-design-block="copy.b78f32efa3eeed28.8" className="eyebrow"><ScreenText id="FloorPage.346033551ea3dce7">Floor Setup</ScreenText></p>
            <h2 data-design-block="copy.2e495f44a1c1f630.9"><ScreenText id="FloorPage.562edf163d27ecd6">Add Table</ScreenText></h2>
            {addTableError&&<p role="alert">{addTableError}</p>}

            <div data-design-block="copy.fa67687a0b969081.1"
              style={{
                marginBottom: '12px',
                opacity: 0.75,
              }}
            ><ScreenText id="FloorPage.6f6020f550b3c4fe">
              Adding to:</ScreenText>{' '}
              {rooms.find((room) => room.id === activeRoomId)
                ?.name || 'Current room'}
            </div>

            <label data-design-block="copy.3d1e6e08d094dff9.6"><ScreenText id="FloorPage.99f2b354b41dd831">
              Table name
              </ScreenText><PageInput designId="copy.6970f8b9974aa997.2"
                value={newTableName}
                onChange={(event) =>
                  setNewTableName(event.target.value)
                }
                placeholder="B7"
              />
            </label>

            <label data-design-block="copy.84c506c83683b9a2.2" style={{ marginTop: '12px' }}><ScreenText id="FloorPage.bbb3a9965c19a24a">
              Seats
              </ScreenText><input
                type="number"
                min="1"
                max="50"
                value={newTableSeats}
                onChange={(event) =>
                  setNewTableSeats(
                    Math.max(
                      1,
                      Number(event.target.value) || 1,
                    ),
                  )
                }
              />
            </label>

            <label data-design-block="copy.84c506c83683b9a2.3" style={{ marginTop: '12px' }}><ScreenText id="FloorPage.dcfaa96bfcf2cec6">
              Shape
              </ScreenText><select
                value={newTableShape}
                onChange={(event) =>
                  setNewTableShape(
                    event.target.value as
                      | 'round'
                      | 'square'
                      | 'rectangle',
                  )
                }
              >
                <PageOption designId="copy.6dd52f48d51083c0.1" value="round"><ScreenText plain id="FloorPage.8500ea567aa4bd25">Round</ScreenText></PageOption>
                <PageOption designId="copy.e82e8c16c59cc472.1" value="square"><ScreenText plain id="FloorPage.291495e00a793806">Square</ScreenText></PageOption>
                <PageOption designId="copy.62c8f1db637f963c.1" value="rectangle"><ScreenText plain id="FloorPage.3af2249adffcf41a">
                  Rectangle
                </ScreenText></PageOption>
              </select>
            </label>

            <div data-design-block="copy.9e11331a5a9c1bca.5" className="modal-actions">
              <button data-design-block="copy.a5371c39117b0481.1"
                onClick={() => setShowAddTablePanel(false)}
              ><ScreenText id="FloorPage.91d61fc9637665bf">
                Cancel
              </ScreenText></button>

              <button data-design-block="copy.f7f58db5b92d0791.1"
                className="primary-button"
                onClick={handleAddTable}
                disabled={saving || !newTableName.trim()}
              >
                {saving ? <PageWord id="copy.27d187ddf4f3df62.1">{"Adding…"}</PageWord> : <PageWord id="copy.375ab12114a4992b.1">{"Add Table"}</PageWord>}
              </button>
            </div>
          </div>
        </div>
      )}

      {showTablePanel && selectedTable && (
        <div data-design-block="copy.4c37ee59da8684e0.9" className="modal-backdrop">
          <div data-design-block="copy.7d0744713f5fc9bb.9" className="modal-card">
            <p data-design-block="copy.b78f32efa3eeed28.9" className="eyebrow"><ScreenText id="FloorPage.4ec46a48d32a4de1">Table Details</ScreenText></p>

            <h2 data-design-block="copy.2e495f44a1c1f630.10">{selectedTable.table_name}</h2>

            <div data-design-block="copy.5cb9abe3ddb93aab.1"
              style={{
                display: 'grid',
                gap: '12px',
                marginTop: '16px',
                marginBottom: '20px',
              }}
            >
              <div data-design-block="copy.542b94986fcaef05.6">
                <strong><ScreenText id="FloorPage.198e75feb878e9db">Seats</ScreenText></strong>
                <div data-design-block="copy.542b94986fcaef05.7">{selectedTable.seat_count}</div>
              </div>

              <div data-design-block="copy.542b94986fcaef05.8">
                <strong><ScreenText id="FloorPage.7a591ebeaee5ae1c">Server</ScreenText></strong>
                <div data-design-block="copy.542b94986fcaef05.9">
                  {tableServer(selectedTable.id) || 'Unassigned'}
                </div>
              </div>

              <div data-design-block="copy.542b94986fcaef05.10">
                <strong><ScreenText id="FloorPage.06501eeecca19ad5">Status</ScreenText></strong>
                <div data-design-block="copy.542b94986fcaef05.11">
                  {tableSession(selectedTable.id)
                    ? statusLabel(
                        tableSession(selectedTable.id)!.status,
                      )
                    : <PageWord id="copy.cfc3dd4d20c5c25a.1">{"🟢 Ready"}</PageWord>}
                </div>
              </div>

              {tableSession(selectedTable.id) && (
                <>
                  <div data-design-block="copy.542b94986fcaef05.12">
                    <strong><ScreenText id="FloorPage.a4d07ddfcdfe7d97">Party</ScreenText></strong>
                    <div data-design-block="copy.542b94986fcaef05.13">
                      {tableSession(selectedTable.id)
                        ?.guestName || 'Walk-in'}
                    </div>
                  </div>

                  <div data-design-block="copy.542b94986fcaef05.14">
                    <strong><ScreenText id="FloorPage.524c23465d32c375">Guests</ScreenText></strong>
                    <div data-design-block="copy.542b94986fcaef05.15">
                      {
                        tableSession(selectedTable.id)
                          ?.partySize
                      }
                    </div>
                  </div>

                  <div data-design-block="copy.542b94986fcaef05.16">
                    <strong><ScreenText id="FloorPage.1abd80f51855397e">Time Seated</ScreenText></strong>
                    <div data-design-block="copy.542b94986fcaef05.17">
                      {elapsedMinutes(
                        tableSession(selectedTable.id)!
                          .seatedAt,
                      )}{' '}<ScreenText id="FloorPage.7900dcf374573b5f">
                      min
                    </ScreenText></div>
                  </div>
                </>
              )}
            </div>

            <button type="button" disabled={saving||arrangeMode} onClick={()=>{const plan=activePlans.find(p=>p.table_ids.includes(selectedTable.id));openSectionEditor(plan?sectionCards.find(c=>c.id===plan.id):undefined,[selectedTable.id])}}><PageWord id="sectioncopy.bf60b3bd041cd37c2dd6">{"Change section assignment"}</PageWord></button>
            <div data-design-block="copy.add593ba59bb8ba3.1"
              style={{
                display: 'grid',
                gap: '10px',
              }}
            >
              <button data-design-block="copy.26081c60c34fbde6.1"
                className="primary-button"
                onClick={() => {
                  setShowTablePanel(false)
                  openSeating()
                }}
              ><ScreenText id="FloorPage.a04a646c889f8fe4">
                Seat Guests
              </ScreenText></button>

              {tableSession(selectedTable.id) ? (
                <>
                  <button data-design-block="copy.0b83f527d64c6292.1"
                    onClick={() =>
                      handleStatusChange(
                        tableSession(selectedTable.id)!.id,
                        'seated',
                      )
                    }
                    disabled={saving}
                  ><ScreenText id="FloorPage.093ec970131d5b82">
                    🔵 Seated
                  </ScreenText></button>

                  <button data-design-block="copy.0041ce45cc03a0ea.1"
                    onClick={() =>
                      handleStatusChange(
                        tableSession(selectedTable.id)!.id,
                        'drinks',
                      )
                    }
                    disabled={saving}
                  ><ScreenText id="FloorPage.1d19103e786ec74f">
                    🟡 Drinks
                  </ScreenText></button>

                  <button data-design-block="copy.74b8070df806b940.1"
                    onClick={() =>
                      handleStatusChange(
                        tableSession(selectedTable.id)!.id,
                        'food',
                      )
                    }
                    disabled={saving}
                  ><ScreenText id="FloorPage.8353242e893ef598">
                    🟠 Food
                  </ScreenText></button>

                  <button data-design-block="copy.fff9d536b2919137.1"
                    onClick={() =>
                      handleStatusChange(
                        tableSession(selectedTable.id)!.id,
                        'check',
                      )
                    }
                    disabled={saving}
                  ><ScreenText id="FloorPage.9b188c58096a18aa">
                    🟣 Check
                  </ScreenText></button>

                  <button data-design-block="copy.06bcdb53500430ca.1"
                    onClick={() =>
                      handleStatusChange(
                        tableSession(selectedTable.id)!.id,
                        'dirty',
                      )
                    }
                    disabled={saving}
                  ><ScreenText id="FloorPage.ceb815d3af266d20">
                    ⚫ Dirty / Needs Busser
                  </ScreenText></button>

                  <button data-design-block="copy.c6a5d90b24fa8984.1"
                    onClick={() =>
                      handleStatusChange(
                        tableSession(selectedTable.id)!.id,
                        'manager',
                      )
                    }
                    disabled={saving}
                  ><ScreenText id="FloorPage.26c57cd297d801b5">
                    🔴 Manager Assist
                  </ScreenText></button>

                  {floorAccess.can('floor', 'reservations') && <button type="button" disabled={saving}
                    onClick={() => {
                      const session = tableSession(selectedTable.id)
                      if (session) void unseatParty(session.id)
                    }}>Unseat party</button>}
                  <button data-design-block="copy.9bb146fa8dd419a9.1"
                    className="primary-button"
                    onClick={() =>
                      handleStatusChange(
                        tableSession(selectedTable.id)!.id,
                        'ready',
                      )
                    }
                    disabled={saving}
                  ><ScreenText id="FloorPage.19c6834d7471e913">
                    🟢 Mark Ready / Close Table
                  </ScreenText></button>
                </>
              ) : (
                <button data-design-block="copy.1d791020f9ee2372.2" disabled><ScreenText id="FloorPage.51023ef8ef67b615">
                  No active table session
                </ScreenText></button>
              )}

              {tableSession(selectedTable.id) && floorAccess.can('floor', 'reservations') &&
                <button type="button" disabled={saving || arrangeMode || !!tableAssignmentDraft} onClick={() => {
                  const session = tableSession(selectedTable.id)
                  if (!session) return
                  setTableTransferError('')
                  setTableTransfer({ sessionId: session.id, tableId: '' })
                  setShowTablePanel(false)
                  setFloorView('map')
                  assignmentMapRef.current?.focus()
                }}>Move seated party</button>}

              <button data-design-block="copy.4695f7bf27ca451f.1"
                onClick={() => {
                  setShowTablePanel(false)
                  openTableEditor(selectedTable)
                }}
              ><ScreenText id="FloorPage.281d6ce601d5bdda">
                Edit Table
              </ScreenText></button>

              <button data-design-block="copy.2b915457c74cddc3.1"
                onClick={() => setShowTablePanel(false)}
              ><ScreenText id="FloorPage.b26f7c26db4411a3">
                Close
              </ScreenText></button>
            </div>
          </div>
        </div>
      )}

      {showSeatPanel && (
        <FloorFloatingPanel title="Seat guests" open onClose={()=>{if(!saving)setShowSeatPanel(false)}}><p>Confirm the party and tables. Overlapping unlocked bookings may move. Locked placements and occupied tables are protected.</p><TableMapChoice location={locationId} selected={selectedTableIds} onChange={setSelectedTableIds} disabled={saving} onTablesChanged={()=>void loadFloorTablesForCorrection()}/><details><summary>Suggested tables & combinations</summary><p>Smallest fitting single tables or saved same-room combinations. Occupied tables and locked placements are excluded. Overlapping unlocked placements may move.</p>{seatGroupError&&<p role="alert">{seatGroupError}</p>}{seatingSuggestions.map(group=>{const ids=group.map(t=>t.id);return <button type="button" key={[...ids].sort().join(':')} disabled={saving} onClick={()=>{setSelectedTableIds(ids);const servers=[...new Set(ids.map(id=>assignments.find(a=>a.table_id===id)?.server_id).filter(Boolean))];setSeatServerId(servers.length===1?servers[0]??'':'')}}>{group.map(t=>t.table_name).join(' + ')} · {group.reduce((n,t)=>n+t.seat_count,0)} seats{group.length>1?' · Approved combination':''}</button>})}{!seatingSuggestions.length&&<p>No fitting suggestion in this room. Check another room or review saved combinations in Capacity & availability.</p>}</details><label>Room<select value={activeRoomId} disabled={saving} onChange={e=>setActiveRoomId(e.target.value)}>{rooms.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}</select></label><div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(95px,1fr))',gap:8,margin:'12px 0'}}>{tables.filter(t=>t.room_id===activeRoomId).sort((a,b)=>a.table_name.localeCompare(b.table_name,undefined,{numeric:true})).map(t=>{const occupied=activeSessions.some(session=>session.tableIds.includes(t.id));return <button type="button" key={t.id} disabled={saving||occupied} aria-pressed={selectedTableIds.includes(t.id)} onClick={()=>{toggleTable(t.id);const server=assignments.find(a=>a.table_id===t.id)?.server_id;if(!seatServerId&&server)setSeatServerId(server)}} style={{outline:selectedTableIds.includes(t.id)?'3px solid currentColor':undefined}}>{t.table_name} · {t.seat_count} seats{occupied?' · Occupied':''}</button>})}</div><p role="status">{selectedTables.map(t=>t.table_name).join(' + ')||'Choose a table'} · {selectedTables.reduce((sum,t)=>sum+t.seat_count,0)} selected seats for {partySize} guests</p>
            <p data-design-block="copy.b78f32efa3eeed28.10" className="eyebrow"><ScreenText id="FloorPage.7699845ffa5f9e0f">Seat Guests</ScreenText></p>{error && <p data-design-block="copy.83c54cb8d7aa1605.2" role="alert">{error}</p>}

            <h2 data-design-block="copy.2e495f44a1c1f630.11">
              {selectedTableIds.length === 1
                ? selectedTables[0]?.table_name
                : `${selectedTableIds.length} Tables`}
            </h2>

            <div data-design-block="copy.ef3831348326b4dd.1"
              style={{
                marginTop: '8px',
                marginBottom: '12px',
                opacity: 0.75,
              }}
            >
              {selectedTables
                .map((table) => table.table_name)
                .join(', ')}
            </div>

            <label>Guest source<select disabled={!!pendingWalkin} value={seatReservationId} onChange={e=>{setSeatReservationId(e.target.value);const r=reservations.find(r=>r.id===e.target.value);if(r){setGuestName(r.guest_name);setPartySize(r.party_size);setGuestPhone(r.phone??'');setGuestEmail(r.email??'');setRotationCoversByServer(Object.fromEntries(rotationServers.map(server=>[server.id,r.party_size])))}}}><option value="">Walk-in</option>{reservations.map(r=><option key={r.id} value={r.id}>{formatReservationTime(r.reservation_time)} · {r.guest_name} · {r.party_size} guests</option>)}</select></label>
            <label data-design-block="copy.3d1e6e08d094dff9.7"><ScreenText id="FloorPage.e3fc8c139dc34fa7">Server</ScreenText><select value={seatServerId} onChange={e=>setSeatServerId(e.target.value)}><PageOption designId="copy.189336433fd632f3.1" value=""><ScreenText plain id="FloorPage.384d6bb051c367b8">Choose server</ScreenText></PageOption>{team.map(m=><option key={m.user_id} value={m.user_id}>{memberName(m.user_id)}</option>)}</select></label>
            <p data-design-block="copy.0cae27057d8f304b.4"><ScreenText id="FloorPage.531998f4645e3d0d">One party will occupy all selected tables. Choose the server responsible for the party.</ScreenText></p>
            <label data-design-block="copy.3d1e6e08d094dff9.8"><ScreenText id="FloorPage.e44aeebd7e732765">
              Guest name
              </ScreenText><PageInput designId="copy.ff79d67758490dce.1"
                value={guestName}
                onChange={(event) =>
                  setGuestName(event.target.value)
                }
                placeholder="Guest name"
              />
            </label>

            <label data-design-block="copy.84c506c83683b9a2.4" style={{ marginTop: '12px' }}><ScreenText id="FloorPage.e50cc9012f7e103e">
              Phone number
              </ScreenText><PageInput designId="copy.a42e9d195e37c0fe.1"
                value={guestPhone}
                onChange={(event) =>
                  setGuestPhone(event.target.value)
                }
                placeholder="504-555-1234"
              />
            </label>

            <label data-design-block="copy.84c506c83683b9a2.5" style={{ marginTop: '12px' }}><ScreenText id="FloorPage.f2dddedb7989ec42">
              Email
              </ScreenText><PageInput designId="copy.13c5af369c48b20d.1"
                type="email"
                value={guestEmail}
                onChange={(event) =>
                  setGuestEmail(event.target.value)
                }
                placeholder="guest@email.com"
              />
            </label>

            <label data-design-block="copy.84c506c83683b9a2.6" style={{ marginTop: '12px' }}><ScreenText id="FloorPage.6f52ad3b8af5273e">
              Party size
              </ScreenText><PartySizeInput
                type="number"
                min="1"
                value={partySize}
                onChange={(event) =>
                  setPartySize(
                    Math.max(
                      1,
                      Number(event.target.value) || 1,
                    ),
                  )
                }
              />
            </label>

            <div data-design-block="copy.9e11331a5a9c1bca.6" className="modal-actions">
              <button data-design-block="copy.9f9661135e57fdbf.1"
                onClick={() => {
                  setShowSeatPanel(false)
                  setGuestName('')
                  setGuestPhone('')
                  setGuestEmail('')
                  setPartySize(1)
                }}
              ><ScreenText id="FloorPage.8017a93cf20f7eca">
                Cancel
              </ScreenText></button>

              <button data-design-block="copy.ddaa3c75cf087367.1"
                className="primary-button"
                onClick={handleSeatGuests}
                disabled={saving||!selectedTableIds.length||!seatServerId||activeShift?.status!=='open'||selectedTables.reduce((sum,t)=>sum+t.seat_count,0)<partySize}
              >
                {saving ? <PageWord id="copy.a0a40f399cc29220.1">{"Seating…"}</PageWord> : <PageWord id="copy.b872eb79d876f747.1">{"Seat selected tables"}</PageWord>}
              </button>
            </div>
        </FloorFloatingPanel>
      )}
    </DesignSection>
  )
}



