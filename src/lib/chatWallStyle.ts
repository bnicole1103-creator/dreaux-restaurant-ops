import {safeBackground,wallpaperStyle} from './themeBackgrounds'
import type {DecalSettings} from './decals'
import {appFonts} from './appearance'
export const chatFonts={
 ...appFonts,
 bookman:{label:'Bookman',css:'"Bookman Old Style", "URW Bookman", Georgia, serif'},
 didot:{label:'Didot',css:'Didot, "Bodoni MT", "Times New Roman", serif'},
 garamond:{label:'Garamond',css:'Garamond, "Hoefler Text", "Palatino Linotype", serif'},
 humanist:{label:'Humanist sans',css:'"Gill Sans", "Trebuchet MS", sans-serif'},
 typewriter:{label:'Typewriter',css:'"American Typewriter", "Courier New", monospace'},
} as const
export const chatInk={espresso:'#3b241b',berry:'#7a2148',plum:'#5d3270',navy:'#1d466b',teal:'#12605b',rust:'#9a3c16',forest:'#356025',black:'#191919', cocoa:'#563527', burgundy:'#69223a', orchid:'#653783', indigo:'#333d7a', jade:'#17584a', copper:'#85442c', slate:'#374452', olive:'#4e582d'} as const
export const chatPaper={cream:'#fff7ed',rose:'#ffe7ed',lavender:'#eee7ff',sky:'#e5f3ff',mint:'#e4f5e9',gold:'#fff1c9', linen:'#f3e9db', peach:'#ffdfd0', blush:'#f6cfde', lilac:'#e5d9f4', periwinkle:'#dce2ff', ice:'#def2f4', sage:'#dfebd9', silver:'#edf0f4'} as const
export const wallPatterns={plain:'Solid',dots:'Polka dots',stripes:'Stripes',glow:'Gradient glow',confetti:'Confetti'} as const
export type ChatWallStyle={profile_background?:DecalSettings;chat_background?:DecalSettings;name_font:keyof typeof chatFonts;name_color:keyof typeof chatInk;message_font:keyof typeof chatFonts;message_color:keyof typeof chatInk;bubble_color:keyof typeof chatPaper;profile_color:keyof typeof chatPaper;profile_pattern:keyof typeof wallPatterns;chat_pattern:keyof typeof wallPatterns}
export const defaultChatStyle:ChatWallStyle={name_font:'system',name_color:'espresso',message_font:'system',message_color:'espresso',bubble_color:'cream',profile_color:'cream',profile_pattern:'plain',chat_pattern:'plain',profile_background:undefined,chat_background:undefined}
export function safeChatStyle(value:unknown):ChatWallStyle{const v=value as Partial<ChatWallStyle>|null;return {profile_background:safeBackground(v?.profile_background),chat_background:safeBackground(v?.chat_background),name_font:v?.name_font&&Object.prototype.hasOwnProperty.call(chatFonts,v.name_font)?v.name_font:'system',name_color:v?.name_color&&Object.prototype.hasOwnProperty.call(chatInk,v.name_color)?v.name_color:'espresso',message_font:v?.message_font&&Object.prototype.hasOwnProperty.call(chatFonts,v.message_font)?v.message_font:'system',message_color:v?.message_color&&Object.prototype.hasOwnProperty.call(chatInk,v.message_color)?v.message_color:'espresso',bubble_color:v?.bubble_color&&Object.prototype.hasOwnProperty.call(chatPaper,v.bubble_color)?v.bubble_color:'cream',profile_color:v?.profile_color&&Object.prototype.hasOwnProperty.call(chatPaper,v.profile_color)?v.profile_color:'cream',profile_pattern:v?.profile_pattern&&Object.prototype.hasOwnProperty.call(wallPatterns,v.profile_pattern)?v.profile_pattern:'plain',chat_pattern:v?.chat_pattern&&Object.prototype.hasOwnProperty.call(wallPatterns,v.chat_pattern)?v.chat_pattern:'plain'}}
export function nameStyle(style:unknown){const s=safeChatStyle(style);return {fontFamily:chatFonts[s.name_font].css,color:chatInk[s.name_color]}}
export function responseStyle(style:unknown){const s=safeChatStyle(style);return {fontFamily:chatFonts[s.message_font].css,color:chatInk[s.message_color],fontSize:'1.05rem'}}
function paperStyle(color:keyof typeof chatPaper,pattern:keyof typeof wallPatterns){
 const images={plain:'none',dots:'radial-gradient(#3b241b12 1px,transparent 1px)',stripes:'repeating-linear-gradient(135deg,transparent 0 12px,#ffffff66 12px 24px)',glow:'linear-gradient(135deg,#ffffffbb,transparent 55%,#ffffff66)',confetti:'radial-gradient(circle at 15% 20%,#7a214818 2px,transparent 3px),radial-gradient(circle at 75% 65%,#1d466b18 2px,transparent 3px)'}
 return {backgroundColor:chatPaper[color],backgroundImage:images[pattern],backgroundSize:pattern==='dots'?'14px 14px':pattern==='confetti'?'38px 38px':'auto',color:chatInk.espresso}
}
export function bubbleStyle(style:unknown){const s=safeChatStyle(style);return paperStyle(s.bubble_color,s.chat_pattern)}
export function profileWallStyle(style:unknown){const s=safeChatStyle(style);return {...paperStyle(s.profile_color,s.profile_pattern),...wallpaperStyle(s.profile_background)}}

export function chatWallBackground(style:unknown){const s=safeChatStyle(style);return s.chat_background?{backgroundColor:chatPaper[s.bubble_color],...wallpaperStyle(s.chat_background)}:{}}
