import {safeQuestBadge,type QuestBadgeDesign} from './questBadgeDesign'
import {safeBackground,wallpaperStyle} from './themeBackgrounds'
import type {DecalSettings} from './decals'
import type {CSSProperties} from 'react'
import {personalStickerBank,type PersonalStickerId} from './stickerBank'
import {profileWallStyle,wallPatterns} from './chatWallStyle'
export const personalThemes={
 vanilla:{label:'Vanilla & gold',background:'#faf1e3',card:'#fffaf3',ink:'#3b291d',accent:'#c5a171',border:'#deccb4'},
 rose:{label:'Rose lounge',background:'#fbeaf0',card:'#fff8fa',ink:'#532a3a',accent:'#dca5b6',border:'#e8c2ce'},
 garden:{label:'Garden party',background:'#e9f3e8',card:'#fafff8',ink:'#284634',accent:'#a8c69f',border:'#c1d5bd'},
 sky:{label:'Cloud nine',background:'#eaf0fc',card:'#f9fbff',ink:'#293d60',accent:'#acbfe0',border:'#c4d0e7'},
 mardi:{label:'Mardi Gras',background:'#f0e9f8',card:'#fcf9ff',ink:'#4b2e65',accent:'#d4b465',border:'#d9c7e6'},
 autumn:{label:'Autumn glow',background:'#faeadd',card:'#fff9f3',ink:'#603822',accent:'#d8a57e',border:'#e8c7af'},
 evergreen:{label:'Evergreen & gold',background:'#e8f2eb',card:'#f7fcf8',ink:'#264638',accent:'#ad8b4d',border:'#a9c6b7'},
 cranberry:{label:'Cranberry Christmas',background:'#f9e6e9',card:'#fff7f8',ink:'#681e36',accent:'#c26b7d',border:'#e5b0bb'},
 frost:{label:'Winter frost',background:'#e9f6fa',card:'#f8fdff',ink:'#233e58',accent:'#78afc5',border:'#b1d2de'},
 midnight:{label:'Midnight countdown',background:'#292538',card:'#353046',ink:'#fff2d2',accent:'#dcc084',border:'#716487'},
 cupid:{label:'Cupid’s lounge',background:'#fce4ef',card:'#fff7fb',ink:'#691b45',accent:'#d97aa6',border:'#eab0ce'},
 haunted:{label:'Haunted house',background:'#31283b',card:'#3c304a',ink:'#fff0dd',accent:'#f0a76a',border:'#79618a'}
} as const
export const personalDecals={none:'No decal',sparkles:'Sparkle trim',botanical:'Botanical trim',ribbon:'Ribbon trim',film:'Film strip',holly:'Holly garland',snowfall:'Snowflake lace',countdown:'Midnight stars',cupid:'Cupid ribbon',beads:'Carnival beads',spooky:'Haunted trim',spring:'Spring blossoms'} as const
export type GenmojiImage = `data:image/png;base64,${string}`
export function isGenmoji(value:unknown):value is GenmojiImage {
 return typeof value==='string' && value.length<=65536 && /^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]+=*$/.test(value)
}
export type PersonalSticker={id:PersonalStickerId|GenmojiImage;spot:'left'|'center'|'right';size:number;rotation:number}
export type PersonalConfig={questBadge?:QuestBadgeDesign;background?:DecalSettings;theme:keyof typeof personalThemes;pattern:keyof typeof wallPatterns;decal:keyof typeof personalDecals;stickers:PersonalSticker[]}
export const defaultPersonalConfig:PersonalConfig={theme:'vanilla',pattern:'plain',decal:'none',stickers:[],background:undefined}
const owns=(o:object,k:unknown)=>typeof k==='string'&&Object.prototype.hasOwnProperty.call(o,k)
export function safePersonalConfig(value:unknown):PersonalConfig{const v=value as Partial<PersonalConfig>|null;return {questBadge:v?.questBadge?safeQuestBadge(v.questBadge):undefined,background:safeBackground(v?.background),theme:owns(personalThemes,v?.theme)?v!.theme!:'vanilla',pattern:owns(wallPatterns,v?.pattern)?v!.pattern!:'plain',decal:owns(personalDecals,v?.decal)?v!.decal!:'none',stickers:Array.isArray(v?.stickers)?v.stickers.filter(s=>s&&(isGenmoji(s.id)||personalStickerBank.some(b=>b[0]===s.id))&&['left','center','right'].includes(s.spot)&&Number.isFinite(s.size)&&Number.isFinite(s.rotation)).slice(0,6).map(s=>({...s,size:Math.max(24,Math.min(64,s.size)),rotation:Math.max(-25,Math.min(25,s.rotation))})):[]}}
export function personalSpaceStyle(value:unknown):CSSProperties{const c=safePersonalConfig(value),t=personalThemes[c.theme],paper=profileWallStyle({profile_pattern:c.pattern});return {...paper,...wallpaperStyle(c.background),backgroundColor:t.background,color:t.ink,'--app-background':t.background,'--app-card':t.card,'--app-text':t.ink,'--app-muted':t.ink,'--app-accent':t.accent,'--app-border':t.border} as CSSProperties}
