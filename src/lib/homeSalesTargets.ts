import { calculateTargets, type TargetInputs } from './salesTargets'
import { supabase } from './supabase'

type HomeSalesTargets = {
  ready: boolean
  team_target?: number | null
  individual_target?: number | null
}

export async function loadHomeSalesTargets(location: string, day: string, signal: AbortSignal, includeTeamGoal = false): Promise<HomeSalesTargets> {
  const args = { p_location_id: location, p_date: day }
  const result = await supabase.rpc('my_home_sales_targets', args).abortSignal(signal)
  if (result.error) throw result.error
  const targets = result.data as HomeSalesTargets
  if (!includeTeamGoal || targets.team_target != null) return targets

  // The team goal can be set before the roster is ready for individual allocation.
  const inputsResult = await supabase.rpc('sales_target_inputs', args).abortSignal(signal)
  if (inputsResult.error || !inputsResult.data) return targets
  const inputs = inputsResult.data as TargetInputs
  const goal = calculateTargets(day, inputs, [])
  const hasGoal = inputs.team_goal_override != null || !goal.missing.length
  const invalidHistory = goal.issues.includes('Enter a valid past six-week net sales total.')
  if (!hasGoal || (inputs.team_goal_override == null && invalidHistory) || !Number.isFinite(goal.total) || goal.total < 0) return targets
  return { ...targets, team_target: goal.total }
}
