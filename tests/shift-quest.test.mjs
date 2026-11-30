import assert from 'node:assert/strict'
import { build } from 'esbuild'

const { outputFiles } = await build({
  entryPoints: ['src/lib/shiftQuest.ts'],
  bundle: true,
  format: 'esm',
  write: false,
})
const { missionProgress, questProgress, taskMission } = await import(
  'data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64')
)

const complete = missionProgress(1, 1, 'No quiz', 'quizzes submitted')
const open = missionProgress(0, 1, 'No quiz', 'quizzes submitted')
const unassigned = missionProgress(0, 0, 'No quiz', 'quizzes submitted')
assert.deepEqual(questProgress([complete, open]), { done: 1, assigned: 2, cleared: false })
assert.deepEqual(questProgress([complete, unassigned]), { done: 1, assigned: 1, cleared: true })
assert.equal(questProgress([unassigned]).cleared, false)
assert.equal(questProgress([complete, { state: 'unavailable', detail: '' }]).cleared, false)
assert.deepEqual(taskMission([
  { items: ['One', 'Two'], checks: [{index: 0}, {index: 0}, {index: 2}] },
  { items: ['Three'], checks: [{index: 0}] },
]), { state: 'open', detail: '2/3 tasks checked' })
assert.equal(taskMission([]).state, 'unassigned')
