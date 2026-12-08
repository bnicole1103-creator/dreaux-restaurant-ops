import type {ReactNode} from 'react'
import {celebrationStyles, missedStyles, type BadgeNotificationChoices} from '../lib/badgeNotificationStyles'
import {QuestBadgeMark} from './QuestBadgeDesigner'
import './ProfileBadges.css'

export function BadgeNotification({icon,title,detail,children,preview=false}:{
  icon:string;title:string;detail:ReactNode;children?:ReactNode;preview?:boolean
}) {
  return <aside className={'badge-celebration'+(preview?' badge-celebration-preview':'')} aria-label={preview?'Notification preview':title}>
    <div role={preview?undefined:'status'}>
      <strong><span aria-hidden="true">{icon}</span> {title}</strong>
      <div>{detail}</div>
    </div>
    {children}
  </aside>
}

export type CelebratedBadge = {key:string;label:string;count:number;design:unknown}

export function EarnedBadgeNotification({style,awards,children,preview}:{
  style:BadgeNotificationChoices['celebration'];awards:CelebratedBadge[];children?:ReactNode;preview?:boolean
}) {
  const count=awards.reduce((sum,award)=>sum+award.count,0)
  return <BadgeNotification preview={preview} icon={celebrationStyles[style].icon}
    title={count===1?'You earned a badge!':'You earned '+count+' badges!'} detail={
      <ul className="badge-celebration-awards">{awards.map(award=><li key={award.key}>
        <QuestBadgeMark design={award.design}/>
        <span>{award.label}{award.count>1&&' ×'+award.count}</span>
      </li>)}</ul>
    }>{children}</BadgeNotification>
}

export function MissedMissionNotification({style,detail,children,preview}:{
  style:BadgeNotificationChoices['missed'];detail:string;children?:ReactNode;preview?:boolean
}) {
  return <BadgeNotification preview={preview} icon={missedStyles[style].icon}
    title="Missions missed last service day" detail={detail}>{children}</BadgeNotification>
}
