import type { TaskPreset } from './taskWorkflow'
import { taskPositionMatches, workingPositionKey } from './workingPositions'

type Recipient = { user: string; name: string; role: string }
export type QuickTaskEntry = {
  list: { title: string; position: string; phase: string; items: string[]; due: string | null }
  users: string[]
  split: boolean
}

type TaskGroup = Pick<TaskPreset, 'title' | 'position'>

const crewRole = (position: string) => {
  const role = workingPositionKey(position)
  return role === 'bar' ? 'bartender' : role
}

const isBarGroup = ({ title, position }: TaskGroup) =>
  crewRole(position) === 'bartender'
  || /^\s*(?:server\s*\/\s*bartender|bartender\s*\/\s*server)\b/i.test(title)

export function quickTaskRecipientMatches(preset: TaskGroup, position: string) {
  const group = workingPositionKey(preset.position)
  const staff = crewRole(position)
  if (isBarGroup(preset)) return ['bartender', 'server'].includes(staff)
  if (group === 'host') return staff === 'host'
  if (['busser', 'busser / food runner', 'food runner', 'expo'].includes(group)) {
    return ['food runner', 'busser / food runner', 'expo'].includes(staff)
  }
  return taskPositionMatches(group, staff)
}

export function buildQuickTaskPlan(groups: TaskPreset[], crew: Recipient[]): QuickTaskEntry[] {
  const loads = new Map<string, number>()
  const plan: QuickTaskEntry[] = []

  for (const group of [...groups.filter(group => !isBarGroup(group)), ...groups.filter(group => isBarGroup(group))]) {
    const pool = crew.filter(person => quickTaskRecipientMatches(group, person.role))
    if (!pool.length) throw Error('No matching crew for ' + group.title + '. Review the roster or work phase.')

    const assigned = new Map<string, string[]>()
    const bar = isBarGroup(group)
    const usedRoles = new Set<string>()
    for (const items of bar ? group.items.map(item => [item]) : [group.items]) {
      // Give each working role a share before balancing the rest by workload.
      const unusedRoles = bar ? pool.filter(person => !usedRoles.has(crewRole(person.role))) : []
      const candidates = unusedRoles.length ? unusedRoles : [...pool]
      const person = candidates.sort((a, b) => (loads.get(a.user) ?? 0) - (loads.get(b.user) ?? 0)
        || (assigned.get(a.user)?.length ?? 0) - (assigned.get(b.user)?.length ?? 0)
        || a.name.localeCompare(b.name))[0]
      assigned.set(person.user, [...(assigned.get(person.user) ?? []), ...items])
      usedRoles.add(crewRole(person.role))
      loads.set(person.user, (loads.get(person.user) ?? 0) + items.length)
    }

    for (const [user, items] of assigned) {
      plan.push({ users: [user], split: bar, list: {
        title: group.title, position: group.position, phase: group.phase,
        items, due: group.due_time?.slice(0, 5) ?? null,
      } })
    }
  }

  return plan
}
