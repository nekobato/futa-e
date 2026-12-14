import type { AssetType } from './types'
import { isRecord } from './utils'

export type PlaybackResult = 'loaded' | 'error' | 'timeout' | 'invalid-url'

export type PlaybackReport = {
  playlistId: string
  itemId: string
  position: number
  stage: 'source' | 'fallback'
  result: PlaybackResult
}

export type PlaybackHistoryEntry = PlaybackReport & {
  date: string
  displayId: string
  displayName: string
  playlistName: string
  itemName?: string
  type: AssetType
  count: number
}

export const parsePlaybackReport = (value: unknown): PlaybackReport | null => {
  if (!isRecord(value)) return null
  const { playlistId, itemId, position, stage, result } = value
  if (
    typeof playlistId !== 'string' ||
    typeof itemId !== 'string' ||
    typeof position !== 'number' ||
    !Number.isSafeInteger(position) ||
    position < 0 ||
    (stage !== 'source' && stage !== 'fallback') ||
    (result !== 'loaded' &&
      result !== 'error' &&
      result !== 'timeout' &&
      result !== 'invalid-url')
  )
    return null
  return { playlistId, itemId, position, stage, result }
}

const MAX_PER_RESULT_GROUP = 150

/** Counts repeated results and keeps failures from being displaced by routine successes. */
export const updatePlaybackHistory = (
  entries: PlaybackHistoryEntry[],
  event: Omit<PlaybackHistoryEntry, 'count'>
): PlaybackHistoryEntry[] => {
  const matches = (entry: PlaybackHistoryEntry) =>
    entry.displayId === event.displayId &&
    entry.playlistId === event.playlistId &&
    entry.itemId === event.itemId &&
    entry.stage === event.stage &&
    entry.result === event.result
  const previous = entries.find(matches)
  let successful = 0
  let failed = 0
  return [
    { ...event, count: (previous?.count ?? 0) + 1 },
    ...entries.filter((entry) => !matches(entry))
  ].filter((entry) =>
    entry.result === 'loaded'
      ? ++successful <= MAX_PER_RESULT_GROUP
      : ++failed <= MAX_PER_RESULT_GROUP
  )
}
