import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import ts from 'typescript'

const source=readFileSync('src/lib/menuCatalog.ts','utf8')
const {outputText}=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}})
const {pricedMenuChoices,suggestMenuSalesPlan}=await import('data:text/javascript;base64,'+Buffer.from(outputText).toString('base64'))
const item=(id,name,category,cents,minimum=1,service='regular')=>({id,name,category,service,prices:[{label:'Menu price',cents,minimum,unit:'order'}]})
const choices=pricedMenuChoices([
 item('pasta','Seafood pasta','Entrées',4400),
 item('ceo','CEO','Cocktails',1600),
 item('dessert','Bread pudding','Desserts',1000,2),
 item('other','Brunch special','Entrées',3000,1,'brunch'),
], 'regular')
const rows=suggestMenuSalesPlan(300,choices)
assert.deepEqual(rows.map(row=>row.item.name),['Seafood pasta','CEO','Bread pudding'])
assert.ok(rows.reduce((sum,row)=>sum+row.quantity*row.item.price.cents,0)>=30000)
assert.ok(rows.every(row=>row.quantity>=row.item.price.minimum))
assert.equal(suggestMenuSalesPlan(1,choices).length,1)
assert.deepEqual(suggestMenuSalesPlan(0,choices),[])
assert.deepEqual(suggestMenuSalesPlan(300,[]),[])
assert.ok(suggestMenuSalesPlan(23.01,[choices[2]])[0].quantity*choices[2].price.cents>=2301)
