<template>
  <ElDialog
    :model-value="modelValue"
    title="再生ログ"
    width="min(840px, 94vw)"
    @update:model-value="$emit('update:modelValue', $event)"
    @open="refresh"
  >
    <p class="surface-note">
      項目・画面・結果ごとの最終日時と回数です。この端末に保存されます。
      Webの成功は読み込みイベントまでで、表示内容は確認しません。
    </p>
    <div class="log-controls">
      <ElCheckbox v-model="failuresOnly">失敗のみ</ElCheckbox>
      <ElButton :loading="loading" @click="refresh">更新</ElButton>
    </div>
    <p v-if="error" role="alert">再生ログを読み込めませんでした。</p>
    <p v-else-if="!loading && rows.length === 0">
      該当する再生ログはありません。
    </p>
    <ElTable v-else :data="rows" max-height="420" aria-label="再生ログ">
      <ElTableColumn label="最終日時" width="155">
        <template #default="{ row }">{{
          dateFormat.format(new Date(row.date))
        }}</template>
      </ElTableColumn>
      <ElTableColumn label="画面・Playlist" min-width="145">
        <template #default="{ row }"
          >{{ row.displayName }} / {{ row.playlistName }}</template
        >
      </ElTableColumn>
      <ElTableColumn label="項目" min-width="115">
        <template #default="{ row }">
          {{ row.position + 1 }}.
          {{ row.itemName ?? typeLabels[row.type as AssetType] }}
        </template>
      </ElTableColumn>
      <ElTableColumn label="結果" width="160">
        <template #default="{ row }">
          {{ row.stage === 'fallback' ? '代替: ' : ''
          }}{{ resultLabels[row.result as PlaybackResult] }}
        </template>
      </ElTableColumn>
      <ElTableColumn prop="count" label="回数" width="62" align="right" />
    </ElTable>
  </ElDialog>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  ElButton,
  ElCheckbox,
  ElDialog,
  ElTable,
  ElTableColumn
} from 'element-plus'
import { getFutaeApi } from '../../shared/api'
import type {
  PlaybackHistoryEntry,
  PlaybackResult
} from '../../shared/playback-history'
import type { AssetType } from '../../shared/types'

defineProps<{ modelValue: boolean }>()
defineEmits<{ 'update:modelValue': [value: boolean] }>()

const entries = ref<PlaybackHistoryEntry[]>([])
const failuresOnly = ref(true)
const rows = computed(() =>
  failuresOnly.value
    ? entries.value.filter((entry) => entry.result !== 'loaded')
    : entries.value
)
const loading = ref(false)
const error = ref(false)
const dateFormat = new Intl.DateTimeFormat('ja-JP', {
  dateStyle: 'short',
  timeStyle: 'medium'
})
const typeLabels = { image: '画像', video: '動画', web: 'Web' }
const resultLabels = {
  loaded: '読込成功',
  error: '読込エラー',
  timeout: 'タイムアウト',
  'invalid-url': '無効なURL'
}

const refresh = async () => {
  loading.value = true
  error.value = false
  try {
    entries.value = await getFutaeApi().playbackHistory.list()
  } catch {
    error.value = true
  } finally {
    loading.value = false
  }
}
</script>

<style scoped lang="scss">
.log-controls {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-block: 0.75rem;
}
</style>
