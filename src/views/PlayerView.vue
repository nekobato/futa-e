<template>
  <div class="player-stage">
    <div
      v-if="!missingDisplayTarget && displayEnabled && !safeMode"
      :key="attempt"
      class="player-media"
    >
      <img
        v-if="stage === 'fallback' || currentItem?.type === 'image'"
        :data-attempt="attempt"
        :src="stage === 'fallback' ? fallbackSource : currentSource"
        :alt="stage === 'fallback' ? '代替画像' : currentItemAlt"
        @load="onLoaded"
        @error="onMediaError"
      />
      <video
        v-else-if="currentItem?.type === 'video'"
        :data-attempt="attempt"
        :src="currentSource"
        :muted="currentItem.mute ?? false"
        :loop="currentItemHeldForever"
        autoplay
        playsinline
        @loadeddata="onLoaded"
        @ended="onVideoEnded"
        @error="onMediaError"
      />
      <iframe
        v-else-if="currentItem?.type === 'web' && currentSource"
        :data-attempt="attempt"
        :src="currentSource"
        @load="onLoaded"
        @error="onMediaError"
      ></iframe>
    </div>

    <div v-if="missingDisplayTarget" class="player-overlay">
      <div>
        <h2>利用できません</h2>
        <p>
          このプレイリストはモニター個別設定です。対象ディスプレイを検出できないため、再生できません。
        </p>
      </div>
    </div>

    <div v-else-if="!displayEnabled" class="player-overlay">
      <div>
        <h2>表示停止中</h2>
        <p>このディスプレイは現在無効です。</p>
      </div>
    </div>

    <div v-else-if="safeMode" class="player-overlay">
      <div>
        <img :src="safeModeUrl" alt="セーフモード" />
        <h2>セーフモード</h2>
        <p>{{ safeModeMessage }}</p>
      </div>
    </div>

    <div class="player-cursor-shield" aria-hidden="true"></div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { getFutaeApi } from '../shared/api'
import { createDefaultConfig } from '../shared/defaults'
import {
  getActivePlaylist,
  getEffectiveDisplayConfig,
  isDisplayPlaybackTarget
} from '../shared/player-config'
import {
  createPlaybackOrder,
  firstPlayablePointer,
  isItemHeldForever,
  nextPlayablePointer,
  resolveItemAdvancePolicy
} from '../shared/playback'
import {
  isBundledMediaSource,
  SAFE_MODE_MEDIA_SOURCE
} from '../shared/local-assets'
import type { PlaybackResult } from '../shared/playback-history'
import type { DisplayInfo, PlayerConfig, PlaylistItem } from '../shared/types'
import {
  isAllowedWebUrl,
  isDirectMediaUrl,
  titleFromPath
} from '../shared/utils'

const api = getFutaeApi()
const displayId = new URLSearchParams(window.location.search).get('displayId')

const config = ref<PlayerConfig>(createDefaultConfig())
const detectedDisplays = ref<DisplayInfo[]>([])
const currentIndex = ref(0)
const safeModeMessage = ref('')
const stage = ref<'source' | 'fallback'>('source')
const attempt = ref(0)
let loaded = false
const MEDIA_LOAD_TIMEOUT_MS = 15_000
const playbackOrder = ref<number[]>([])
const orderPointer = ref(0)

const failedIndices = new Set<number>()
const workingFallbackIndices = new Set<number>()

let playbackTimer: number | null = null
let loadTimer: number | null = null
let heartbeatTimer: number | null = null
let removeConfigListener: (() => void) | null = null
let removeDisplayListener: (() => void) | null = null

// Resolve relative to index.html for packaged file:// windows as well as dev.
const bundledSource = (src: string) =>
  new URL(src.replace(/^\//, ''), window.location.href).toString()
const safeModeUrl = bundledSource(SAFE_MODE_MEDIA_SOURCE)

const effectiveDisplay = computed(() =>
  getEffectiveDisplayConfig(config.value, displayId)
)
const activePlaylistConfig = computed(() => getActivePlaylist(config.value))
const effectiveActivePlaylistConfig = computed(() =>
  getActivePlaylist({
    activePlaylistId: config.value.activePlaylistId,
    playlists: effectiveDisplay.value.playlists
  })
)
const missingDisplayTarget = computed(
  () =>
    activePlaylistConfig.value.perDisplay &&
    (!displayId ||
      !detectedDisplays.value.some((display) => display.id === displayId))
)
const displayEnabled = computed(
  () =>
    !missingDisplayTarget.value &&
    Boolean(displayId) &&
    isDisplayPlaybackTarget(config.value, displayId ?? '')
)
const activePlaylist = computed(() => effectiveActivePlaylistConfig.value.items)
const currentItem = computed(
  () => activePlaylist.value[currentIndex.value] ?? null
)
const currentItemHeldForever = computed(() =>
  isItemHeldForever(currentItem.value)
)
const currentItemAlt = computed(() =>
  currentItem.value
    ? (currentItem.value.sourceName ?? titleFromPath(currentItem.value.src))
    : 'プレイリスト項目'
)
const safeMode = computed(() => Boolean(safeModeMessage.value))
const resolveSource = (src: string): string => {
  if (!src) {
    return ''
  }

  if (isBundledMediaSource(src)) {
    return bundledSource(src)
  }

  return isDirectMediaUrl(src) ? src : api.assets.toUrl(src)
}

const currentSource = computed(() => {
  const item = currentItem.value
  if (!item) {
    return ''
  }

  if (item.type === 'web') {
    return isAllowedWebUrl(item.src) ? item.src.trim() : ''
  }

  return resolveSource(item.src)
})
const fallbackSource = computed(() =>
  resolveSource(currentItem.value?.fallbackSrc ?? '')
)

const clearTimers = () => {
  if (playbackTimer !== null) window.clearTimeout(playbackTimer)
  if (loadTimer !== null) window.clearTimeout(loadTimer)
  playbackTimer = null
  loadTimer = null
}

const enterSafeMode = (message: string) => {
  clearTimers()
  safeModeMessage.value = message
  attempt.value++
}

const scheduleNext = (delayMs: number) => {
  const scheduledAttempt = attempt.value
  playbackTimer = window.setTimeout(() => {
    if (attempt.value === scheduledAttempt) moveToNextItem(false)
  }, delayMs)
}

const report = (result: PlaybackResult) => {
  const item = currentItem.value
  if (!item) return
  api.playbackHistory.report({
    playlistId: effectiveActivePlaylistConfig.value.id,
    itemId: item.id,
    position: currentIndex.value,
    stage: stage.value,
    result
  })
}

const startAttempt = (nextStage: 'source' | 'fallback', timeoutMs: number) => {
  clearTimers()
  stage.value = nextStage
  loaded = false
  const currentAttempt = ++attempt.value
  loadTimer = window.setTimeout(() => {
    if (attempt.value === currentAttempt && !loaded) failAttempt('timeout')
  }, timeoutMs)
}

const startPlaybackForItem = (item: PlaylistItem | null) => {
  if (!item) {
    enterSafeMode('プレイリストが空です。')
    return
  }

  safeModeMessage.value = ''
  startAttempt(
    'source',
    item.type === 'web'
      ? effectiveActivePlaylistConfig.value.webTimeoutSec * 1000
      : MEDIA_LOAD_TIMEOUT_MS
  )

  if (item.type === 'web' && !isAllowedWebUrl(item.src)) {
    const currentAttempt = attempt.value
    queueMicrotask(() => {
      if (attempt.value === currentAttempt) failAttempt('invalid-url')
    })
  }
}

const selectPointer = (pointer: number | null, useWorkingFallback = false) => {
  if (pointer === null) {
    enterSafeMode('再生可能な項目がありません。')
    return
  }

  orderPointer.value = pointer
  currentIndex.value = playbackOrder.value[pointer] ?? 0
  if (useWorkingFallback && workingFallbackIndices.has(currentIndex.value)) {
    startAttempt('fallback', MEDIA_LOAD_TIMEOUT_MS)
    return
  }
  startPlaybackForItem(currentItem.value)
}

const resetPlayback = () => {
  clearTimers()
  attempt.value++
  failedIndices.clear()
  workingFallbackIndices.clear()
  safeModeMessage.value = ''

  if (!displayEnabled.value || missingDisplayTarget.value) return
  if (activePlaylist.value.length === 0) {
    enterSafeMode('プレイリストが空です。')
    return
  }

  playbackOrder.value = createPlaybackOrder(
    activePlaylist.value.length,
    effectiveActivePlaylistConfig.value.shuffle
  )
  selectPointer(firstPlayablePointer(playbackOrder.value, failedIndices))
}

const nextPointer = () =>
  nextPlayablePointer(playbackOrder.value, orderPointer.value, failedIndices)

const moveToNextItem = (afterFailure: boolean) => {
  if (!displayEnabled.value) {
    clearTimers()
    return
  }

  const following = nextPointer()
  if (following !== null) {
    selectPointer(following, afterFailure)
    return
  }

  if (!effectiveActivePlaylistConfig.value.loop) {
    if (afterFailure) {
      let pointer = orderPointer.value - 1
      while (
        pointer >= 0 &&
        !workingFallbackIndices.has(playbackOrder.value[pointer])
      ) {
        pointer--
      }
      selectPointer(pointer < 0 ? null : pointer, true)
    } else {
      enterSafeMode('再生が完了しました。')
    }
    return
  }

  // Keep exclusions while skipping bad entries; retry them on a later good cycle.
  if (!afterFailure) {
    failedIndices.clear()
    workingFallbackIndices.clear()
  }
  playbackOrder.value = createPlaybackOrder(
    activePlaylist.value.length,
    effectiveActivePlaylistConfig.value.shuffle
  )
  selectPointer(
    firstPlayablePointer(playbackOrder.value, failedIndices),
    afterFailure
  )
}

const failAttempt = (result: Exclude<PlaybackResult, 'loaded'>) => {
  report(result)
  if (stage.value === 'source' && fallbackSource.value) {
    startAttempt('fallback', MEDIA_LOAD_TIMEOUT_MS)
    return
  }

  failedIndices.add(currentIndex.value)
  workingFallbackIndices.delete(currentIndex.value)
  moveToNextItem(true)
}

const isCurrentMedia = (event: Event): boolean =>
  !safeMode.value &&
  displayEnabled.value &&
  (event.currentTarget as HTMLElement | null)?.dataset.attempt ===
    String(attempt.value)

const onLoaded = (event: Event) => {
  const item = currentItem.value
  if (!item || loaded || !isCurrentMedia(event)) return

  clearTimers()
  loaded = true
  report('loaded')
  const playlist = effectiveActivePlaylistConfig.value
  if (stage.value === 'fallback') {
    // Keep a working substitute on screen if nothing else can be tried.
    failedIndices.delete(currentIndex.value)
    workingFallbackIndices.add(currentIndex.value)
    const excluded = new Set([...failedIndices, currentIndex.value])
    const canContinue =
      nextPointer() !== null ||
      (playlist.loop &&
        firstPlayablePointer(playbackOrder.value, excluded) !== null)
    if (canContinue) {
      const delay =
        item.playbackMode === 'duration' && item.durationSec !== undefined
          ? item.durationSec
          : playlist.defaultDurationSec
      scheduleNext(delay * 1000)
    }
    return
  }

  const policy = resolveItemAdvancePolicy(item, playlist.defaultDurationSec)
  if (policy.type === 'timer') scheduleNext(policy.delayMs)
}

const onVideoEnded = (event: Event) => {
  if (isCurrentMedia(event) && !currentItemHeldForever.value)
    moveToNextItem(false)
}

const onMediaError = (event: Event) => {
  if (isCurrentMedia(event)) failAttempt('error')
}

const applyConfig = (next: PlayerConfig) => {
  config.value = next
  resetPlayback()
}

const syncDisplays = (displays: DisplayInfo[]) => {
  detectedDisplays.value = displays
  resetPlayback()
}

const startHeartbeat = () => {
  heartbeatTimer = window.setInterval(() => {
    api.player.heartbeat()
  }, 5000)
}

onMounted(async () => {
  syncDisplays(await api.displays.list())
  applyConfig(await api.config.getPlayback())
  removeConfigListener = api.config.onUpdated((next) => {
    applyConfig(next)
  })
  removeDisplayListener = api.displays.onChanged((displays) => {
    syncDisplays(displays)
  })
  startHeartbeat()
})

onBeforeUnmount(() => {
  clearTimers()
  removeConfigListener?.()
  removeDisplayListener?.()
  if (heartbeatTimer) {
    window.clearInterval(heartbeatTimer)
  }
})
</script>

<style lang="scss">
.player-stage {
  width: 100vw;
  height: 100vh;
  background: #0b0b0b;
  position: relative;
  overflow: hidden;
  cursor: none;
}

.player-stage,
.player-stage * {
  cursor: none !important;
}

.player-media {
  width: 100%;
  height: 100%;
  display: grid;
  place-items: center;

  img,
  video,
  iframe {
    width: 100%;
    height: 100%;
    object-fit: cover;
    border: none;
  }
}

.player-overlay {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  background: rgba(0, 0, 0, 0.75);
  color: #fff;
  text-align: center;
  padding: 40px;

  img {
    width: min(420px, 60vw);
    margin-bottom: 20px;
  }
}

.player-cursor-shield {
  position: absolute;
  inset: 0;
  z-index: 10;
  cursor: none;
}
</style>
