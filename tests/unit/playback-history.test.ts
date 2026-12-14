import { describe, expect, it } from 'vitest'
import {
  parsePlaybackReport,
  updatePlaybackHistory,
  type PlaybackHistoryEntry
} from '../../src/shared/playback-history'

const source = {
  playlistId: 'playlist',
  itemId: 'fixture',
  position: 0,
  stage: 'source',
  result: 'error'
} as const
const entry = {
  ...source,
  date: '2026-12-14T03:00:00.000Z',
  displayId: '1',
  displayName: '画面1',
  playlistName: 'テスト',
  type: 'image'
} as const

describe('playback history', () => {
  it('validates the minimal IPC report and does not copy URLs or other renderer fields', () => {
    expect(
      parsePlaybackReport({
        ...source,
        url: 'https://example.invalid/?token=fixture'
      })
    ).toEqual(source)
    expect(parsePlaybackReport({ ...source, position: -1 })).toBeNull()
    expect(parsePlaybackReport({ ...source, result: 'unexpected' })).toBeNull()
    expect(parsePlaybackReport({ ...source, stage: 'unknown' })).toBeNull()
  })

  it('counts repeats without mixing display or source/fallback results', () => {
    let rows = updatePlaybackHistory([], entry)
    rows = updatePlaybackHistory(rows, {
      ...entry,
      stage: 'fallback',
      result: 'loaded'
    })
    rows = updatePlaybackHistory(rows, { ...entry, displayId: '2' })
    rows = updatePlaybackHistory(rows, {
      ...entry,
      date: '2026-12-14T04:00:00.000Z'
    })
    expect(rows).toHaveLength(3)
    expect(rows[0]).toMatchObject({
      count: 2,
      date: '2026-12-14T04:00:00.000Z'
    })
    expect(rows[1].count).toBe(1)
    expect(rows[2].stage).toBe('fallback')
  })

  it('keeps failures visible even after many successful loads', () => {
    let rows: PlaybackHistoryEntry[] = updatePlaybackHistory([], entry)
    for (let index = 0; index < 200; index++) {
      rows = updatePlaybackHistory(rows, {
        ...entry,
        result: 'loaded',
        itemId: `ok-${index}`
      })
    }
    expect(rows).toHaveLength(151)
    expect(rows.at(-1)).toMatchObject({ result: 'error', itemId: 'fixture' })
    expect(rows.find((row) => row.itemId === 'ok-0')).toBeUndefined()
  })
})
