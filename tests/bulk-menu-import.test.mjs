import assert from 'node:assert/strict'
import { build } from 'esbuild'

const { outputFiles } = await build({ entryPoints: ['src/lib/bulkMenuImport.ts'], bundle: true, format: 'esm', write: false })
const { parseBulkMenuImport } = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'))

const items = parseBulkMenuImport(`Justini's

SIGNATURE COCKTAILS

CREOLE SANTA $16
DUSSE COGNAC • EGG NOG • WHIPPED CREAM •
CINNAMON

SUGAR COOKIE $16
VANILLA VODKA • AMARETTO • IRISH CREAM • HOLIDAY
SPRINKLES

DESSERTS
Bread pudding .... $12.50
Rum sauce
`)
assert.equal(items.length, 3)
assert.deepEqual(items.map(({ name, category, prices }) => [name, category, prices[0].cents]), [
  ['CREOLE SANTA', 'SIGNATURE COCKTAILS', 1600],
  ['SUGAR COOKIE', 'SIGNATURE COCKTAILS', 1600],
  ['Bread pudding', 'DESSERTS', 1250],
])
assert.equal(items[0].description, 'DUSSE COGNAC • EGG NOG • WHIPPED CREAM •\nCINNAMON')
assert.match(items[1].description, /SPRINKLES$/)

const labeled = parseBulkMenuImport('Name: Fries\nDescription: With sauce\nPrice: 7\n---\nItem: Soup\nDescription: Daily special\nNotes: Ask about ingredients')
assert.deepEqual(labeled.map(item => item.name), ['Fries', 'Soup'])
assert.equal(labeled[1].prices[0].cents, null)
assert.equal(labeled[1].notes, 'Ask about ingredients')
assert.throws(() => parseBulkMenuImport('Name: Fries\nPrice: market'), /Review price/)
assert.throws(() => parseBulkMenuImport(Array.from({length: 51}, (_, i) => `Cocktail ${i} $16`).join('\n')), /1–50/)
