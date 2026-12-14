import Store from 'electron-store'
import {
  updatePlaybackHistory,
  type PlaybackHistoryEntry
} from '../src/shared/playback-history'

let store: Store<{ entries: PlaybackHistoryEntry[] }> | undefined
let entries: PlaybackHistoryEntry[] | undefined
let pendingWrite: NodeJS.Timeout | undefined

const getStore = () =>
  (store ??= new Store<{ entries: PlaybackHistoryEntry[] }>({
    name: 'futae-playback-history',
    defaults: { entries: [] },
    clearInvalidConfig: true
  }))

export const listPlaybackHistory = (): PlaybackHistoryEntry[] =>
  (entries ??= getStore().get('entries'))

/** Coalesce writes across active screens; playback never waits for logging. */
export const flushPlaybackHistory = (): void => {
  if (!pendingWrite) return
  clearTimeout(pendingWrite)
  pendingWrite = undefined
  try {
    if (entries) getStore().set('entries', entries)
  } catch {
    console.warn('Unable to save playback history.')
  }
}

export const recordPlaybackHistory = (
  event: Omit<PlaybackHistoryEntry, 'count'>
): void => {
  entries = updatePlaybackHistory(listPlaybackHistory(), event)
  pendingWrite ??= setTimeout(flushPlaybackHistory, 2000).unref()
}
