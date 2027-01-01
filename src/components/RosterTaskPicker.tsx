import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import type { AssignmentGroup } from '../lib/taskAssignmentGroups'
import { quickTaskRecipientMatches } from '../lib/quickTaskPlan'

type Pick = { id:string; version:number }
type Template = { phase?:string; reviewed?:boolean; weekday?:number|null; id:string; items:string[]; title:string; position:string; assignment_positions?:string[]|null; assignment_group?:string|null }

type Catalog = { location:string; templates:Record<string,Template>; saved:AssignmentGroup[]; errors:string[] }
export function useRosterTaskCatalog(location:string) {
  const [catalog,setCatalog]=useState<Catalog>()
  useEffect(()=>{
    if(!location)return
    let live=true
    void Promise.allSettled([
      supabase.rpc('staff_tasks_templates',{p_location_id:location}),
      supabase.rpc('staff_task_assignment_groups',{p_location_id:location}),
    ]).then(([templates,groups])=>{
      if(!live)return
      const templateRows=templates.status==='fulfilled'&&!templates.value.error?templates.value.data??[]:null
      const saved=groups.status==='fulfilled'&&!groups.value.error?groups.value.data??[]:null
      setCatalog({
        location,
        templates:Object.fromEntries((templateRows??[]).map((template:Template)=>[template.id,template])),
        saved:saved??[],
        errors:[...(!templateRows?['Task previews and preset groups are unavailable.']:[]),...(!saved?['Saved assignment groups are unavailable.']:[])],
      })
    })
    return()=>{live=false}
  },[location])
  return catalog?.location===location?catalog:undefined
}

export function RosterTaskPicker({ catalog, position, options, value, onChange }: {
  catalog:Catalog|undefined
  position:string
  options:{ id:string;title:string;version:number }[]
  value:Pick[]
  onChange:(value:Pick[])=>void
}) {
  const [query,setQuery]=useState('')
  const [showOther,setShowOther]=useState(false)
  const templates=catalog?.templates??{}
  const optionsById=new Map(options.map(option=>[option.id,option]))
  const groups=new Map<string,typeof options>()
  for(const option of options){
    const name=templates[option.id]?.assignment_group?.trim()
    if(name)groups.set(name,[...(groups.get(name)??[]),option])
  }
  const savedGroups=[
    ...Array.from(groups,([name,lists])=>({id:'preset:'+name,name,lists,missing:0,kind:'Preset group'})),
    ...(catalog?.saved??[]).map(group=>{
      const lists=[...new Set(group.definition.templates.map(t=>t.id))].flatMap(id=>{
        const option=optionsById.get(id)
        return option?[option]:[]
      })
      return {id:group.id,name:group.name,lists,missing:group.definition.templates.length-lists.length,kind:'Saved assignment group'}
    }),
  ].sort((a,b)=>a.name.localeCompare(b.name))
  const search=query.trim().toLowerCase()
  const selected=new Set(value.map(item=>item.id))
  const visible=options.filter(option=>{
    const template=templates[option.id]
    return [option.title,template?.assignment_group].some(label=>label?.toLowerCase().includes(search))
      && (showOther||selected.has(option.id)||!template||quickTaskRecipientMatches(template,position))
  })
  return <details>
    <summary>Task lists · {value.length?value.length+' selected':'Choose lists (optional)'}</summary>
    <details>
      <summary>Selected task lists · {value.length}</summary>
      {!value.length&&<p>No task lists selected.</p>}
      <div style={{display:'grid',gap:8}}>{value.map(item=>{
        const option=optionsById.get(item.id)
        const template=templates[item.id]
        return <div key={item.id}>
          <label style={{display:'flex',gap:8,alignItems:'start'}}><input type="checkbox" checked
            onChange={()=>onChange(value.filter(pick=>pick.id!==item.id))}/>
            {option?.title??template?.title??'Unavailable task list'}{!option?' · No longer available':''}
          </label>
          {template&&<details><summary>Preview tasks</summary><ol>{template.items.map((task,index)=><li key={index}>{task}</li>)}</ol></details>}
        </div>
      })}</div>
    </details>
    <label>Find a task list or group<input value={query} onChange={event=>setQuery(event.target.value)}/></label>
    <label><input type="checkbox" checked={showOther} onChange={event=>setShowOther(event.target.checked)}/>Show lists for other positions</label>
    {!catalog&&<p role="status">Loading saved groups…</p>}
    {catalog?.errors.map(error=><p role="alert" key={error}>{error}</p>)}
    {savedGroups.length>0&&<div aria-label="Saved task groups">
      <strong>Saved task groups</strong>
      <p>Add a group’s checklists to this shift. Saved employees and timing are not copied.</p>
      {savedGroups.filter(group=>[group.name,...group.lists.map(list=>list.title)].some(label=>label.toLowerCase().includes(search))).map(group=>{
        const remaining=group.lists.filter(list=>!selected.has(list.id))
        return <details key={group.id}>
          <summary>{group.name} · {group.lists.length} available {group.lists.length===1?'list':'lists'} · {group.kind}</summary>
          {group.lists.length>0&&<ul>{group.lists.map(list=><li key={list.id}><label style={{display:'flex',gap:8,alignItems:'start'}}><input type="checkbox" checked={selected.has(list.id)} onChange={event=>onChange(event.target.checked?[...value,{id:list.id,version:list.version}]:value.filter(item=>item.id!==list.id))}/>{list.title}</label></li>)}</ul>}
          {group.missing>0&&<p>{group.missing} saved {group.missing===1?'list is':'lists are'} no longer available here.</p>}
          <button type="button" disabled={!remaining.length} onClick={()=>onChange([...value,...remaining.map(({id,version})=>({id,version}))])}>
            {remaining.length?'Add group to this shift':group.lists.length?'Group already selected':'No lists available'}
          </button>
        </details>
      })}
    </div>}
    {!visible.length&&<p>No matching lists. Change the search or show other positions.</p>}
    <div style={{maxHeight:320,overflowY:'auto',display:'grid',gap:8}}>
      {visible.map(option=><div key={option.id}>
        <label style={{display:'flex',gap:8,alignItems:'start'}}>
          <input type="checkbox" checked={selected.has(option.id)}
            onChange={event=>onChange(event.target.checked?[...value,{id:option.id,version:option.version}]:value.filter(item=>item.id!==option.id))}/>
          {option.title}
        </label>
        <details><summary>Preview tasks</summary>
          {templates[option.id]?<ol>{templates[option.id].items.map((item,index)=><li key={index}>{item}</li>)}</ol>:<p>Preview unavailable.</p>}
        </details>
      </div>)}
    </div>
  </details>
}
