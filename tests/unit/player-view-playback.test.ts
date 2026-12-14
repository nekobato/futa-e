import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, nextTick } from 'vue'
import { createDefaultConfig } from '../../src/shared/defaults'
import type { PlaylistItem } from '../../src/shared/types'
import PlayerView from '../../src/views/PlayerView.vue'

const { getFutaeApi } = vi.hoisted(() => ({ getFutaeApi: vi.fn() }))
vi.mock('../../src/shared/api', () => ({ getFutaeApi }))

const image = (
  id: string,
  extra: Partial<PlaylistItem> = {}
): PlaylistItem => ({
  id,
  type: 'image',
  src: `https://fixtures.invalid/${id}.png`,
  ...extra
})
let dispose: (() => void) | undefined

beforeEach(() => {
  vi.useFakeTimers()
  window.history.replaceState(null, '', '?view=player&displayId=1')
})
afterEach(() => {
  dispose?.()
  dispose = undefined
  vi.useRealTimers()
})

const mountPlayer = async (items: PlaylistItem[], loop = false) => {
  const config = createDefaultConfig()
  Object.assign(config.playlists[0], {
    items,
    loop,
    defaultDurationSec: 2,
    webTimeoutSec: 3
  })
  const report = vi.fn()
  getFutaeApi.mockReturnValue({
    config: {
      getPlayback: async () => config,
      onUpdated: () => () => undefined
    },
    displays: { list: async () => [], onChanged: () => () => undefined },
    assets: { toUrl: (id: string) => `futae-media://asset/${id}` },
    player: { heartbeat: () => undefined },
    playbackHistory: { report }
  })
  const container = document.createElement('div')
  document.body.append(container)
  const app = createApp(PlayerView)
  app.mount(container)
  dispose = () => {
    app.unmount()
    container.remove()
  }
  await vi.advanceTimersByTimeAsync(0)
  const media = () => container.querySelector<HTMLElement>('.player-media > *')
  const emit = async (type: string) => {
    media()?.dispatchEvent(new Event(type))
    await nextTick()
  }
  const advance = async (ms: number) => {
    await vi.advanceTimersByTimeAsync(ms)
    await nextTick()
  }
  return { container, report, media, emit, advance }
}

describe('player loading and fallback', () => {
  it('skips an image without a fallback, ignores late events, and logs the next success', async () => {
    const player = await mountPlayer([image('bad'), image('good')])
    const oldImage = player.media()
    await player.emit('error')
    expect(player.media()?.getAttribute('src')).toContain('good.png')
    expect(player.container.textContent).not.toContain('セーフモード')
    oldImage?.dispatchEvent(new Event('load'))
    expect(player.report).toHaveBeenCalledTimes(1)
    await player.emit('load')
    expect(
      player.report.mock.calls.map(([event]) => [
        event.itemId,
        event.stage,
        event.result
      ])
    ).toEqual([
      ['bad', 'source', 'error'],
      ['good', 'source', 'loaded']
    ])
  })

  it('uses the configured image after Web timeout and continues without exposing a warning', async () => {
    const player = await mountPlayer([
      {
        ...image('web'),
        type: 'web',
        playbackMode: 'forever',
        fallbackSrc: 'fallback-asset'
      },
      image('next')
    ])
    await player.advance(2999)
    expect(player.media()?.tagName).toBe('IFRAME')
    await player.advance(1)
    expect(player.media()?.getAttribute('src')).toBe(
      'futae-media://asset/fallback-asset'
    )
    await player.emit('load')
    expect(player.container.textContent).not.toMatch(
      /セーフモード|タイムアウト/
    )
    await player.advance(2000)
    expect(player.media()?.getAttribute('src')).toContain('next.png')
    expect(
      player.report.mock.calls.map(([event]) => [event.stage, event.result])
    ).toEqual([
      ['source', 'timeout'],
      ['fallback', 'loaded']
    ])
  })

  it('skips a broken fallback as well as its original media', async () => {
    const player = await mountPlayer([
      image('bad', { fallbackSrc: 'missing' }),
      image('good')
    ])
    await player.emit('error')
    await player.emit('error')
    expect(player.media()?.getAttribute('src')).toContain('good.png')
    expect(player.container.textContent).not.toContain('セーフモード')
    expect(player.report.mock.calls.map(([event]) => event.stage)).toEqual([
      'source',
      'fallback'
    ])
  })

  it.each([false, true])(
    'keeps a working fallback visible when candidates fail (loop=%s)',
    async (loop) => {
      const player = await mountPlayer(
        [image('bad', { fallbackSrc: 'working' }), image('also-bad')],
        loop
      )
      await player.emit('error')
      await player.emit('load')
      await player.advance(2000)
      expect(player.media()?.getAttribute('src')).toContain('also-bad')
      await player.emit('error')
      expect(player.media()?.getAttribute('src')).toBe(
        'futae-media://asset/working'
      )
      await player.emit('load')
      await player.advance(4000)
      expect(player.media()?.getAttribute('src')).toBe(
        'futae-media://asset/working'
      )
      expect(player.container.textContent).not.toContain('セーフモード')
    }
  )

  it('preserves normal non-loop completion', async () => {
    const player = await mountPlayer([image('one'), image('two')])
    await player.emit('load')
    await player.advance(2000)
    expect(player.media()?.getAttribute('src')).toContain('two.png')
    await player.emit('load')
    await player.advance(2000)
    expect(player.media()).toBeNull()
    expect(player.container.textContent).toContain('再生が完了しました。')
  })

  it('does not keep retrying a previously loaded fallback if it now fails', async () => {
    const player = await mountPlayer([
      image('first', { fallbackSrc: 'working' }),
      image('second')
    ])
    await player.emit('error')
    await player.emit('load')
    await player.advance(2000)
    await player.emit('error')
    expect(player.media()?.getAttribute('src')).toBe(
      'futae-media://asset/working'
    )
    await player.emit('error')
    expect(player.media()).toBeNull()
    expect(player.container.textContent).toContain(
      '再生可能な項目がありません。'
    )
  })

  it('does not advance before readiness and uses Safe Mode only when all eligible items fail', async () => {
    const player = await mountPlayer([image('one'), image('two')], true)
    await player.advance(2000)
    expect(player.media()?.getAttribute('src')).toContain('one.png')
    await player.advance(13000)
    expect(player.media()?.getAttribute('src')).toContain('two.png')
    await player.emit('error')
    expect(player.media()).toBeNull()
    expect(player.container.textContent).toContain(
      '再生可能な項目がありません。'
    )
    expect(player.report.mock.calls.map(([event]) => event.result)).toEqual([
      'timeout',
      'error'
    ])
  })
})
