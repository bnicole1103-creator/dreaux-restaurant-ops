export function pastedPostImages(clipboard: DataTransfer): File[] {
  const files = Array.from(clipboard.files)
  if (files.length) return files.filter(file => file.type.startsWith('image/'))
  return Array.from(clipboard.items)
    .filter(item => item.kind === 'file' && item.type.startsWith('image/'))
    .map(item => item.getAsFile())
    .filter((file): file is File => file !== null)
}
