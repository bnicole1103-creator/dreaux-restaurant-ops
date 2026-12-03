import {emptyMenuItem, type MenuData} from './menuCatalog'

const labeledField = /^(name|item|description|category|price|notes)\s*:\s*(.*)$/i
const pricedHeading = /^([^$•|]+?)\s*(?:\.{2,}\s*|[–—-]\s*)?\$\s*(\d+(?:\.\d{1,2})?)\s*$/
const sectionHeading = /^(?:(?:signature|seasonal|holiday|classic|house|featured|craft|brunch)\s+)*(?:cocktails|mocktails|martinis|wines?|beer|appetizers|small plates|entr[ée]es|desserts|sides|sandwiches|salads|non[- ]alcoholic drinks)$/i

function parseLabeledItem(lines: string[]): MenuData {
  const item = emptyMenuItem()
  let field: 'description' | 'notes' = 'description'
  for (const line of lines) {
    const match = line.match(labeledField)
    if (!match) {
      if (!item.name && line.trim()) item.name = line.trim()
      else item[field] += (item[field] ? '\n' : '') + line
      continue
    }
    const key = match[1].toLowerCase()
    const value = match[2].trim()
    if (key === 'name' || key === 'item') item.name = value
    else if (key === 'category') item.category = value
    else if (key === 'price') {
      if (!/^\$?\d+(\.\d{1,2})?$/.test(value)) {
        throw Error('Review price for ' + (item.name || 'item') + '. Use one numeric price or leave it out and edit the item later.')
      }
      item.prices[0].cents = Math.round(Number(value.replace('$', '')) * 100)
    } else {
      field = key === 'notes' ? 'notes' : 'description'
      item[field] += (item[field] ? '\n' : '') + value
    }
  }
  return item
}

function parseMenuPage(lines: string[]): MenuData[] {
  if (lines.some(line => labeledField.test(line))) return [parseLabeledItem(lines)]

  const items: MenuData[] = []
  let item: MenuData | undefined
  let category: string | undefined
  for (const line of lines) {
    const trimmed = line.trim()
    if (sectionHeading.test(trimmed)) {
      category = trimmed
      item = undefined
      continue
    }
    const heading = trimmed.match(pricedHeading)
    if (heading && /\p{L}/u.test(heading[1])) {
      item = emptyMenuItem()
      item.name = heading[1].trim()
      item.category = category ?? item.category
      item.prices[0].cents = Math.round(Number(heading[2]) * 100)
      items.push(item)
    } else if (item) {
      item.description += (item.description ? '\n' : '') + trimmed
    }
  }
  return items.length ? items.map(entry => ({...entry, description: entry.description.trim()})) : [parseLabeledItem(lines)]
}

export function parseBulkMenuImport(text: string): MenuData[] {
  const blocks = text.replace(/\r\n?/g, '\n')
    .split(/\n\s*-{3,}\s*\n|\n(?=\s*(?:name|item)\s*:)/i)
    .filter(block => block.trim())
  const items = blocks.flatMap(block => parseMenuPage(block.split('\n')))
  if (items.length < 1 || items.length > 50) {
    throw Error('Import 1–50 items at a time. Use priced headings or separate labeled items with --- or Name:.')
  }
  return items
}
