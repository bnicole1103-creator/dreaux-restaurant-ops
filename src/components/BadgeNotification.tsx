import type {GenmojiImage} from '../lib/genmoji'
import {useEffect,useId,useRef,type ReactNode} from 'react'
import {celebrationStyles, missedStyles, type BadgeNotificationChoices} from '../lib/badgeNotificationStyles'
import {QuestBadgeMark} from './QuestBadgeDesigner'
import './ProfileBadges.css'

export function BadgeNotification({icon,title,detail,children,preview=false}:{
  icon:ReactNode;title:string;detail:ReactNode;children?:ReactNode;preview?:boolean
}) {
  const dialog=useRef<HTMLDialogElement>(null)
  const titleId=useId()
  const detailId=useId()
  useEffect(()=>{
    const popup=dialog.current
    if(!popup)return
    popup.showModal()
    return ()=>popup.close()
  },[])

  const content=<>
    <div>
      <strong id={titleId}><span aria-hidden="true">{icon}</span> {title}</strong>
      <div id={detailId}>{detail}</div>
    </div>
    <div className="badge-notification-actions">{children}</div>
  </>
  return preview
    ? <aside className="badge-celebration badge-celebration-preview" aria-label="Notification preview">{content}</aside>
    : <dialog ref={dialog} className="badge-celebration badge-notification-dialog" aria-labelledby={titleId}
        aria-describedby={detailId} onCancel={event=>{
          event.preventDefault()
          dialog.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.click()
        }}>{content}</dialog>
}

export type CelebratedBadge = {key:string;label:string;count:number;design:unknown}

export function EarnedBadgeNotification({style,awards,children,preview,genmoji}:{
  style:BadgeNotificationChoices['celebration'];awards:CelebratedBadge[];genmoji?:GenmojiImage|null;children?:ReactNode;preview?:boolean
}) {
  const count=awards.reduce((sum,award)=>sum+award.count,0)
  return <BadgeNotification preview={preview} icon={genmoji?<img className="badge-notification-icon" src={genmoji} alt=""/>:celebrationStyles[style].icon}
    title={count===1?'You earned a badge!':'You earned '+count+' badges!'} detail={
      <ul className="badge-celebration-awards">{awards.map(award=><li key={award.key}>
        <QuestBadgeMark design={award.design}/>
        <span>{award.label}{award.count>1&&' ×'+award.count}</span>
      </li>)}</ul>
    }>{children}</BadgeNotification>
}

export function MissedMissionNotification({style,detail,children,preview,genmoji,title='Missions missed last service day'}:{
  style:BadgeNotificationChoices['missed'];detail:string;genmoji?:GenmojiImage|null;title?:string;children?:ReactNode;preview?:boolean
}) {
  return <BadgeNotification preview={preview} icon={genmoji?<img className="badge-notification-icon" src={genmoji} alt=""/>:missedStyles[style].icon}
    title={title} detail={detail}>{children}</BadgeNotification>
}
