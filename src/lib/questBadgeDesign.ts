export const questBadgeIcons = {
  trophy: ['🏆', 'Trophy'], crown: ['👑', 'Crown'], fleur: ['⚜️', 'Fleur-de-lis'], medal: ['🏅', 'Medal'],
  star: ['⭐', 'Star'], flame: ['🔥', 'Flame'], cheers: ['🥂', 'Cheers'], snow: ['❄️', 'Snowflake'],
} as const
export const questBadgeColors = {
  gold: ['#f8e2a5', '#553600', 'Gold'], berry: ['#f9dce8', '#762947', 'Berry'],
  emerald: ['#d7eee0', '#1c513a', 'Emerald'], midnight: ['#253451', '#fff1c4', 'Midnight'],
  lavender: ['#e9e0fa', '#51366e', 'Lavender'], cranberry: ['#922f47', '#fff5ef', 'Cranberry'],
} as const
export const questBadgeShapes = { medallion:'Medallion', shield:'Shield', stamp:'Stamp' } as const
export type QuestBadgeDesign = {
  icon:keyof typeof questBadgeIcons
  color:keyof typeof questBadgeColors
  shape:keyof typeof questBadgeShapes
  title:string
}
export const defaultQuestBadge: QuestBadgeDesign = {icon:'trophy',color:'gold',shape:'medallion',title:'Shift Quest cleared'}

function hasKey<T extends object>(options:T,value:unknown): value is keyof T {
  return typeof value==='string'&&Object.prototype.hasOwnProperty.call(options,value)
}

export function safeQuestBadge(value:unknown):QuestBadgeDesign {
  const design=value as Partial<QuestBadgeDesign>|null
  return {
    icon:hasKey(questBadgeIcons,design?.icon)?design.icon:defaultQuestBadge.icon,
    color:hasKey(questBadgeColors,design?.color)?design.color:defaultQuestBadge.color,
    shape:hasKey(questBadgeShapes,design?.shape)?design.shape:defaultQuestBadge.shape,
    title:typeof design?.title==='string'&&design.title.trim()?Array.from(design.title.trim()).slice(0,40).join(''):defaultQuestBadge.title,
  }
}
