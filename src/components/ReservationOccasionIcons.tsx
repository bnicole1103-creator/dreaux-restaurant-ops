export type ReservationOccasion = {
  occasion?: string | null
  notes?: string | null
  is_birthday?: boolean | null
  is_vip?: boolean | null
}

const occasions = [
  { label: 'Birthday', icon: '🎂', pattern: /\b(?:birthdays?|b[ -]?day)\b/i },
  { label: 'Anniversary', icon: '🥂', pattern: /\banniversar(?:y|ies)\b/i },
  { label: 'Christmas Pop-Up', icon: '🎄', pattern: /\b(?:christmas|holiday[\s_-]+pop[\s_-]*up)\b/i },
  { label: 'Graduation', icon: '🎓', pattern: /\bgraduation\b/i },
  { label: 'Engagement or wedding', icon: '💍', pattern: /\b(?:engagement|wedding|bridal shower)\b/i },
  { label: 'Baby shower', icon: '🍼', pattern: /\bbaby shower\b/i },
  { label: 'Employee', icon: '👤', pattern: /\bemployee\b/i },
  { label: 'Friend of owner', icon: '🤝', pattern: /\bfriend of (?:the )?owner\b/i },
  { label: 'VIP', icon: '⭐', pattern: /\bvip\b/i },
  { label: 'Celebration', icon: '🎉', pattern: /\bcelebration\b/i },
]

export function ReservationOccasionIcons({reservation}: {reservation: ReservationOccasion}) {
  const description = [reservation.occasion, reservation.notes].filter(Boolean).join('\n')
  const matched = occasions.filter(({label, pattern}) =>
    (label === 'Birthday' && reservation.is_birthday) ||
    (label === 'VIP' && reservation.is_vip) ||
    pattern.test(description)
  )
  if (!matched.length) return null

  return <span className="reservation-occasion-icons">
    {matched.map(({label, icon}) => <span key={label} role="img" aria-label={label} title={label}>{icon}</span>)}
  </span>
}
