import type { TaskPreset } from './taskWorkflow'
import { taskPositionMatches, workingPositionKey } from './workingPositions'

type Recipient = { user: string; name: string; role: string; positions?: readonly string[] }
export type QuickTaskEntry = {
  list: { title: string; position: string; phase: string; items: string[]; due: string | null }
  groupId: string
  users: string[]
  split: boolean
}

type TaskGroup = Pick<TaskPreset, 'title' | 'position' | 'assignment_positions'>

const isBarGroup = ({ title, position }: TaskGroup) =>
  ['bar', 'bartender'].includes(workingPositionKey(position))
  || /^\s*(?:server\s*\/\s*bartender|bartender\s*\/\s*server)\b/i.test(title)

export function taskAssignmentPriority(group: TaskGroup): readonly string[] {
  if (group.assignment_positions?.length) return group.assignment_positions
  if (isBarGroup(group)) return ['Bartender', 'Server']
  switch (workingPositionKey(group.position)) {
    case 'host': return ['Host', 'Server', 'Bartender']
    case 'busser': return ['Busser', 'Food Runner', 'Expo']
    case 'busser / food runner': return ['Busser / Food Runner', 'Expo']
    case 'food runner': return ['Food Runner', 'Expo']
    case 'expo': return ['Expo', 'Food Runner']
    default: return [group.position || 'General']
  }
}

const assignmentPositionKey = (position: string) =>
  workingPositionKey(position) === 'bar' ? 'bartender' : workingPositionKey(position)

function matchesPosition(position: string, role: string) {
  return taskPositionMatches(assignmentPositionKey(position), assignmentPositionKey(role))
}

export function quickTaskRecipientMatches(group: TaskGroup, role: string) {
  return taskAssignmentPriority(group).some(position => matchesPosition(position, role))
}

export function buildQuickTaskPlan(groups: TaskPreset[], crew: Recipient[]): QuickTaskEntry[] {
  const loads = new Map<string, number>()
  const plan: QuickTaskEntry[] = []
  const orderedGroups = [...groups.filter(group => !isBarGroup(group)), ...groups.filter(isBarGroup)]

  for (const group of orderedGroups) {
    const priority = taskAssignmentPriority(group)
    const matches = (person: Recipient, position: string) =>
      (person.positions ?? [person.role]).some(role => matchesPosition(position, role))
    const firstAvailable = priority.find(position => crew.some(person => matches(person, position)))
    if (!firstAvailable) throw Error('No matching crew for ' + group.title + '. Review the roster or work phase.')

    const pool = crew.filter(person => matches(person, firstAvailable))
    const assigned = new Map<string, string[]>()
    const split = isBarGroup(group) && pool.length > 1
    for (const items of split ? group.items.map(item => [item]) : [group.items]) {
      const person = pool.sort((a, b) => (loads.get(a.user) ?? 0) - (loads.get(b.user) ?? 0)
        || (assigned.get(a.user)?.length ?? 0) - (assigned.get(b.user)?.length ?? 0)
        || a.name.localeCompare(b.name) || a.user.localeCompare(b.user))[0]
      assigned.set(person.user, [...(assigned.get(person.user) ?? []), ...items])
      loads.set(person.user, (loads.get(person.user) ?? 0) + items.length)
    }

    for (const [user, items] of assigned) {
      plan.push({ groupId: group.id, users: [user], split, list: {
        title: group.title, position: group.position, phase: group.phase,
        items, due: group.due_time?.slice(0, 5) ?? null,
      } })
    }
  }

  return plan
}
