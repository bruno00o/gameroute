import { describe, expect, it } from 'vitest'

const files = import.meta.glob<Record<string, string>>('/messages/fr.json', {
  import: 'default',
  eager: true,
})

const texts = Object.entries(files['/messages/fr.json']).filter(
  ([, text]) => typeof text === 'string'
)

const matching = (pattern: RegExp) =>
  texts.filter(([, text]) => pattern.test(text)).map(([key]) => key)

describe('French texts', () => {
  it('keep double punctuation, quotes and percentages on the line of their word', () => {
    expect(texts.length).toBeGreaterThan(1000)
    expect(matching(/ [:;?!»%]|« |«[^\u00a0]|[^\u00a0]»/)).toEqual([])
  })

  it('keep units on the line of their number', () => {
    expect(matching(/[\d}] (ms|s|h|min|Ko)(?![\p{L}\d])/u)).toEqual([])
  })

  it('use one kind of apostrophe and ellipsis', () => {
    expect(matching(/'|\.\.\./)).toEqual([])
  })
})
