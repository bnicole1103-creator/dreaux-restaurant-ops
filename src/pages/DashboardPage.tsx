import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { HomeQuickActions } from '../components/HomeQuickActions'
import { LayoutSection, CustomPageSections } from '../components/PageLayout'
import { HomeCrewFeed } from '../components/HomeCrewFeed'
import { PersonalHome } from '../components/PersonalSpace'
import { useManagementAccess } from '../components/ManagementAccess'
import { AccessSection } from '../components/AppAccess'
import { WeeklyCalendar } from '../components/WeeklyCalendar'
import { PushPreferences } from '../components/PushPreferences'
import { ScreenText } from '../components/ScreenText'
import { loadTenantData } from '../lib/tenant'
import '../components/HomeArrangement.css'
import './Appearance.css'

export function DashboardPage({user}:{user:string}) {
 const postAccess = useManagementAccess()
 const [location,setLocation] = useState('')
 const [name,setName] = useState('')
 const [error,setError] = useState('')

 useEffect(() => {
  let live = true
  void loadTenantData().then(tenant => {
   const loc = tenant.locations[0]
   if (!loc) throw Error('No active location found.')
   if (live) {
    setLocation(loc.id)
    setName(loc.name || tenant.organization.name)
   }
  }).catch(error => { if (live) setError(String(error.message ?? error)) })
  return () => { live = false }
 }, [])

 return <PersonalHome location={location} user={user} brand={name}
  feed={location&&<LayoutSection id="home.crewFeed" label="Crew Wall"><HomeCrewFeed key={location} location={location}/></LayoutSection>}
  quickActions={location && <HomeQuickActions key={location} location={location} brand={name}/>}>
  {postAccess.gm && !new URLSearchParams(window.location.search).has('wording-preview') &&
   <Link data-editor-ignore="true" className="home-customize-link" to="/settings/wording">Customize Home →</Link>}
  {error && <p role="alert">{error}</p>}
  {!location && !error && <p role="status"><ScreenText id="DashboardPage.a1d1c867053fcd8f">Loading your restaurant…</ScreenText></p>}
  {location && <>
   <LayoutSection id="home.notifications" label="Notifications"><AccessSection page="home" section="notifications"><PushPreferences/></AccessSection></LayoutSection>
   <LayoutSection id="home.calendar" label="Weekly calendar"><AccessSection page="home" section="calendar"><WeeklyCalendar location={location}/></AccessSection></LayoutSection>
  </>}
  <CustomPageSections group="home.layout"/>
 </PersonalHome>
}
