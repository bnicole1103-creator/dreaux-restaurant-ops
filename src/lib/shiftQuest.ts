export const shiftQuestBadgeMessage = '🏆 I cleared my Shift Challenge!'

export type MissionState = 'open' | 'complete' | 'unassigned' | 'unavailable'
export type MissionProgress = { state: MissionState; detail: string }

export function missionProgress(done: number, total: number, empty: string, unit: string): MissionProgress {
  return total === 0 ? { state: 'unassigned', detail: empty } : {
    state: done === total ? 'complete' : 'open',
    detail: `${done}/${total} ${unit}`,
  }
}

export function taskMission(lists: {items: string[]; checks: {index: number}[]}[]) {
  let done = 0
  let total = 0
  for (const list of lists) {
    total += list.items.length
    done += new Set(list.checks.map(check => check.index)
      .filter(index => Number.isInteger(index) && index >= 0 && index < list.items.length)).size
  }
  return missionProgress(done, total, 'No assigned tasks', 'tasks checked')
}

export function questProgress(missions: MissionProgress[]) {
  const done = missions.filter(mission => mission.state === 'complete').length
  const assigned = done + missions.filter(mission => mission.state === 'open').length
  const cleared = assigned > 0 && done === assigned && missions.length > 0
    && missions.every(mission => mission.state !== 'unavailable')
  return { done, assigned, cleared }
}
