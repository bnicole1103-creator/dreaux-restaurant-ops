export function floorSeatingErrorMessage(error: unknown, fallback: string): string {
  if (typeof error !== 'object' || error === null) return fallback
  if ('code' in error && error.code === '42501') {
    return 'This account does not have permission to seat this party. Ask management to check Floor access.'
  }
  if ('message' in error && typeof error.message === 'string' && error.message.trim()) {
    return error.message
  }
  return fallback
}
