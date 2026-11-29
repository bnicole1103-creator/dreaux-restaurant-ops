export type ExpectedTaskAssignment = {
  user: string
  name?: string
  title: string
  items: string[]
}

type TaskRecord = {
  user_id: string
  title: string
  items: string[]
}

export function countMissingTaskAssignments(expected: ExpectedTaskAssignment[], records: TaskRecord[]) {
  const key = (user: string, title: string, items: string[]) => JSON.stringify([user, title, items])
  const counts = new Map<string, number>()
  for (const record of records) {
    const id = key(record.user_id, record.title, record.items)
    counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  let missing = 0
  for (const assignment of expected) {
    const id = key(assignment.user, assignment.title, assignment.items)
    const count = counts.get(id) ?? 0
    if (count === 0) missing++
    else counts.set(id, count - 1)
  }
  return missing
}
