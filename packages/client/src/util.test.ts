import { describe, expect, it } from 'vitest'
import { commentIdFromHash, formatCommentTime, normalizeWebsite } from './util'

describe('comment links', () => {
  it.each([
    ['#ecoku-comment-1', 1],
    ['#ecoku-comment-907', 907],
    ['#ecoku-comment-999999999999999', 999999999999999],
  ])('reads %s as comment %i', (hash, id) => {
    expect(commentIdFromHash(hash)).toBe(id)
  })

  it.each([
    '',
    '#',
    '#comments',
    '#ecoku-comment-',
    '#ecoku-comment-0',
    '#ecoku-comment--1',
    '#ecoku-comment-1.5',
    '#ecoku-comment-12a',
    '#ecoku-comment-1234567890123456',
    'ecoku-comment-1',
    '#ecoku-comment-1 ',
  ])('ignores %j', (hash) => {
    expect(commentIdFromHash(hash)).toBeNull()
  })
})

describe('website input', () => {
  it.each([
    ['example.com', 'https://example.com'],
    ['  example.com/path  ', 'https://example.com/path'],
    ['//example.com', 'https://example.com'],
    ['localhost:8080', 'https://localhost:8080'],
    ['https://example.com', 'https://example.com'],
    ['http://example.com', 'http://example.com'],
    ['HTTPS://Example.com', 'HTTPS://Example.com'],
    ['', ''],
    ['   ', ''],
  ])('normalizes %j to %j', (input, expected) => {
    expect(normalizeWebsite(input)).toBe(expected)
  })

  it('leaves a value that names another scheme for validation to reject', () => {
    expect(normalizeWebsite('javascript:alert(1)')).toBe('javascript:alert(1)')
    expect(normalizeWebsite('ftp://example.com')).toBe('ftp://example.com')
    expect(normalizeWebsite('mailto:guest@example.com')).toBe('mailto:guest@example.com')
  })
})

describe('comment time', () => {
  it('uses the localized unknown-time label for a missing or invalid timestamp', () => {
    expect(formatCommentTime(undefined, 'UTC', 'Unknown time')).toBe('Unknown time')
    expect(formatCommentTime('not a date', 'UTC', '时间未知')).toBe('时间未知')
  })
})
