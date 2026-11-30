import { useState } from 'react'
import { positionLabel } from '../lib/taskWorkflow'
import { workingPositionKey } from '../lib/workingPositions'

export function TaskAssignmentPriority({ positions, priority, defaults, onChange }: {
  positions: string[]
  priority: readonly string[] | null
  defaults: readonly string[]
  onChange: (priority: string[] | null) => void
}) {
  const [next, setNext] = useState('')
  const order = priority ?? defaults
  const options = positions.filter(position => !order.some(role => workingPositionKey(role) === workingPositionKey(position)))

  function move(index: number, offset: number) {
    const reordered = [...order]
    const target = index + offset
    reordered[index] = order[target]
    reordered[target] = order[index]
    onChange(reordered)
  }

  return <fieldset>
    <legend>Assignment priority</legend>
    <p>The planner uses the first position with eligible crew. Put Any position last if any scheduled employee can cover the list.</p>
    <ol>
      {order.map((position, index) => <li key={position}>
        {positionLabel(position)}{' '}
        <button type="button" aria-label={'Move ' + positionLabel(position) + ' up'} disabled={index === 0} onClick={() => move(index, -1)}>↑</button>
        <button type="button" aria-label={'Move ' + positionLabel(position) + ' down'} disabled={index === order.length - 1} onClick={() => move(index, 1)}>↓</button>
        <button type="button" aria-label={'Remove ' + positionLabel(position)} disabled={order.length === 1} onClick={() => onChange(order.filter((_, i) => i !== index))}>Remove</button>
      </li>)}
    </ol>
    <label>Add a position
      <select value={options.includes(next) ? next : ''} onChange={event => setNext(event.target.value)}>
        <option value="">Choose a position</option>
        {options.map(position => <option key={position} value={position}>{positionLabel(position)}</option>)}
      </select>
    </label>
    <button type="button" disabled={!options.includes(next)} onClick={() => { onChange([...order, next]); setNext('') }}>Add</button>
    {priority && <button type="button" onClick={() => { onChange(null); setNext('') }}>Use default priority</button>}
  </fieldset>
}
