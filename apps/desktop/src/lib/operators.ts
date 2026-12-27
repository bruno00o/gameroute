import list from './operator-names.json'

const SHORT_NAMES = list.names.map(([pattern, short]) => ({
  pattern: new RegExp(pattern, 'i'),
  short,
}))

const LEGAL_SUFFIX = new RegExp(list.legalSuffix, 'i')

export function shortOperatorName(raw: string | null | undefined): string | null {
  const name = raw?.trim()
  if (!name) return null

  for (const { pattern, short } of SHORT_NAMES) {
    if (pattern.test(name)) return short
  }

  let cleaned = name
  for (let previous = ''; previous !== cleaned; ) {
    previous = cleaned
    cleaned = cleaned
      .replace(LEGAL_SUFFIX, '')
      .replace(/-AS\d*$/i, '')
      .replace(/[\s,.-]+$/, '')
  }
  return cleaned || name
}
