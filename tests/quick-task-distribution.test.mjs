import assert from 'node:assert/strict'
import { build } from 'esbuild'

const { outputFiles } = await build({
  stdin: {
    resolveDir: process.cwd(),
    contents: "export * from './src/lib/quickTaskPlan'; export * from './src/lib/releasedTaskAssignments';",
  },
  bundle: true,
  format: 'esm',
  write: false,
})
const { buildQuickTaskPlan, quickTaskRecipientMatches, countMissingTaskAssignments } =
  await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'))

const crew = [
  { user: 'a', name: 'Ari', role: 'Server' },
  { user: 'b', name: 'Bea', role: 'Bartender' },
  { user: 'c', name: 'Cam', role: 'Server' },
  { user: 'd', name: 'Dee', role: 'Host' },
  { user: 'e', name: 'Eli', role: 'Expediter' },
  { user: 'f', name: 'Fran', role: 'Busser' },
]
const plan = buildQuickTaskPlan([
  { title: 'Host duties', position: 'Host', phase: 'Opening', items: ['Check guest list'] },
  { title: 'Busser / runner duties', position: 'Busser / Runner', phase: 'Opening', items: ['Stock clean trays'] },
  { title: 'Bar duties', position: 'Bartender', phase: 'Opening', items: ['Clean station', 'Stock supplies', 'Check ice'], due_time: '14:00:00' },
], crew)
assert.deepEqual(plan.slice(0, 2).map(entry => entry.users), [['d'], ['f']])
const bar = plan.slice(2)
assert.deepEqual(bar.map(entry => entry.users[0]), ['b'])
assert.deepEqual(bar.flatMap(entry => entry.list.items), ['Clean station', 'Stock supplies', 'Check ice'])
assert.equal(bar[0].list.due, '14:00')
assert.equal(quickTaskRecipientMatches({position:'Host', title:''}, 'Server'), true)
assert.equal(quickTaskRecipientMatches({position:'Food Runner', title:''}, 'Expo'), true)
assert.equal(quickTaskRecipientMatches({position:'Bar', title:''}, 'Host'), false)

const host = { title: 'Host duties', position: 'Host', items: ['A'] }
assert.deepEqual(buildQuickTaskPlan([host], crew.slice(0, 3))[0].users, ['a'])
assert.deepEqual(buildQuickTaskPlan([host], [crew[1]])[0].users, ['b'])
assert.throws(() => buildQuickTaskPlan([host], crew.slice(4)), /No matching crew/)
assert.deepEqual(buildQuickTaskPlan([{ ...host, assignment_positions: ['Expo', 'Host'] }], crew)[0].users, ['e'])
assert.throws(() => buildQuickTaskPlan([{ ...host, assignment_positions: ['Host'] }], crew.slice(0, 3)), /No matching crew/)
assert.deepEqual(buildQuickTaskPlan([host], [
  ...crew.slice(0, 2), { ...crew[2], positions: ['Server', 'Host'] },
])[0].users, ['c'])

const legacyBar = {
  title: 'Server / Bartender — Closing · Glassware & tools', position: 'Server',
  phase: 'Closing', items: ['Wash shakers', 'Polish glasses'],
}
assert.deepEqual(buildQuickTaskPlan([legacyBar], crew)[0].users, ['b'])
const fallbackBar = buildQuickTaskPlan([legacyBar], [crew[0], crew[2]])
assert.deepEqual(fallbackBar.map(entry => entry.users[0]), ['a', 'c'])
assert.ok(fallbackBar.every(entry => entry.split && entry.list.items.length === 1))

const expected = plan.map(({ users, list }) => ({ user: users[0], title: list.title, items: list.items }))
const records = expected.map(task => ({ user_id: task.user, title: task.title, items: task.items }))
assert.equal(countMissingTaskAssignments(expected, records), 0)
assert.equal(countMissingTaskAssignments(expected, records.slice(1)), 1)
assert.equal(countMissingTaskAssignments([...expected, expected[0]], records), 1)
assert.equal(countMissingTaskAssignments(expected, [{ ...records[0], user_id: 'f' }, ...records.slice(1)]), 1)

const secondBartender = { user: 'g', name: 'Gray', role: 'Bartender' }
const barSetup = [
  { id: 'garnish', title: 'Garnish prep', position: 'Bartender', phase: 'Opening', items: ['Slice oranges', 'Fill garnish tray'], assignment_group: 'Bar Setup' },
  { id: 'glassware', title: 'Stock glassware', position: 'Bartender', phase: 'Morning', items: ['Polish martini glasses'], due_time: '11:30:00', assignment_group: ' bar setup ' },
]
const groupedPlan = buildQuickTaskPlan(barSetup, [...crew, secondBartender])
assert.deepEqual(groupedPlan.map(entry => entry.users), [['b'], ['b']])
assert.deepEqual(groupedPlan.map(entry => entry.list.items), barSetup.map(list => list.items))
assert.equal(groupedPlan[1].list.due, '11:30')
assert.ok(groupedPlan.every(entry => !entry.split))
assert.deepEqual(buildQuickTaskPlan(barSetup, crew.filter(person => person.role === 'Server')).map(entry => entry.users), [['a'], ['a']])

const incompatible = { ...barSetup[1], assignment_positions: ['Host'] }
assert.throws(() => buildQuickTaskPlan([barSetup[0], incompatible], crew), /No eligible employee can take every list/)
const differentPhase = { ...incompatible, phase: 'Closing' }
assert.deepEqual(buildQuickTaskPlan([barSetup[0], differentPhase], crew).map(entry => entry.users), [['b'], ['d']])

const noOpeners = buildQuickTaskPlan(barSetup, [], true)
assert.deepEqual(noOpeners.map(entry => entry.users), [[], []])
assert.ok(noOpeners.every(entry => entry.assignmentGroup === noOpeners[0].assignmentGroup))
assert.deepEqual(noOpeners.map(entry => entry.list.items), barSetup.map(list => list.items))
assert.deepEqual(buildQuickTaskPlan([host], [], true)[0].users, [])
