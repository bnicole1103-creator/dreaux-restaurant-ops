import assert from 'node:assert/strict'
import {build} from 'esbuild'
const bundle=await build({entryPoints:['src/lib/inlineGenmojiText.ts'],bundle:true,format:'esm',write:false})
const {plainGenmojiText,retainGenmojiNotes}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'))
const vest='[genmoji:'+ 'a'.repeat(32)+']'
const drink='[genmoji:'+ 'b'.repeat(32)+']'
const notes='🌲 Specials today\nBlack vest '+vest+' is required.\n'+drink+' Cocktail launch.'
assert.equal(plainGenmojiText(notes),'🌲 Specials today\nBlack vest  is required.\n Cocktail launch.')
assert.equal(retainGenmojiNotes('Team notes\nBlack vest is required.\nCocktail launch.',notes),'Team notes\nBlack vest '+vest+' is required.\n'+drink+' Cocktail launch.')
const rewritten=retainGenmojiNotes('Wear a black vest.',notes)
assert.ok(rewritten.includes('Black vest '+vest+' is required.'))
assert.ok(rewritten.includes(drink+' Cocktail launch.'))
assert.equal(retainGenmojiNotes(rewritten,notes),rewritten)
assert.equal(retainGenmojiNotes('Plain draft','Plain notes'),'Plain draft')
console.log('Genmojis retain their position in matched lines and survive rewritten notes without duplicate markers.')
