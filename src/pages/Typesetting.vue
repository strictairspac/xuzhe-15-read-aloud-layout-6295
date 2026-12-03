<script setup lang="ts">
import { computed, ref } from 'vue'
import { meta, rowTime } from '../core/workspace'
import { controls, scenarios } from '../domain/controls'
import { exportEdition } from '../core/exports'
import { PAGE_CAPACITY } from '../domain/breaking'
import { useWorkspace, workspace } from '../store'
import FieldInput from '../components/FieldInput.vue'
import ScenarioPicker from '../components/ScenarioPicker.vue'
import SectionHead from '../components/SectionHead.vue'
import type { TypesetEdition } from '../core/types'

const app = useWorkspace()
const scenarioIndex = ref(0)
const values = ref({ width: scenarios[0].values.width } as Record<string, string | number>)
const feedback = ref('')
const anchor = ref<number>()
const notice = ref('')
const canRun = computed(() => app.state.role !== 'reader')

const edition = computed<TypesetEdition | undefined>(() => app.state.editions[0])
const issuedSet = computed(() => new Set(edition.value?.issuedPageNumbers ?? []))
const totalLines = computed(() => edition.value?.pages.reduce((sum, page) => sum + page.lines.length, 0) ?? 0)

function choose(index: number) {
  scenarioIndex.value = index
  values.value = { width: scenarios[index].values.width }
}
function submit() {
  notice.value = ''
  feedback.value = ''
  anchor.value = undefined
  const result = workspace.layout(values.value)
  feedback.value = result.error
  anchor.value = result.anchorPage
  if (result.reused) notice.value = '本次排印与现行版本完全一致，沿用旧版、未新增版本。'
}
function toggleIssued(page: number) {
  if (!edition.value) return
  const issued = !issuedSet.value.has(page)
  const error = workspace.markIssued(edition.value.id, page, issued)
  feedback.value = error ?? ''
}
function printFolio() {
  window.print()
}
</script>

<template>
  <main>
    <SectionHead :title="meta.modules[3]" hint="每页至多 12 行，问答空行与正文同页、意群整组排；圈定已发页后，改稿重排保持已发页码、正文和换气点不变。" />
    <div class="work-grid">
      <form class="panel" novalidate @submit.prevent="submit">
        <h2>排印设置</h2>
        <ScenarioPicker :active="scenarioIndex" @choose="choose" />
        <div class="form-grid">
          <FieldInput :field="controls[0]" :value="values.width ?? ''" @change="values.width = $event" />
        </div>
        <p class="rule-note">每页固定 {{ PAGE_CAPACITY }} 行；速度与停顿在「断句排演」里调整，这里只决定分行与分页。</p>
        <div class="actions">
          <AppButton primary type="submit" :disabled="!canRun">重排领读稿</AppButton>
          <AppButton v-if="edition" :disabled="app.state.role === 'reader'" @click="exportEdition(edition)">导出补印版</AppButton>
          <AppButton v-if="edition" secondary @click="printFolio">打印</AppButton>
        </div>
        <p v-if="feedback" class="feedback" role="alert">{{ feedback }}</p>
        <p v-if="notice" class="notice" role="status">{{ notice }}</p>
        <p v-if="!canRun" class="muted">访客仅可查看已排好的版本。</p>
      </form>

      <section class="panel folio-panel">
        <div class="actions" v-if="edition">
          <h2>当前排印版 <small class="muted">第 {{ edition.id.slice(0, 8) }} 版 · {{ rowTime(edition.at) }}</small></h2>
          <StatusPill :tone="edition.issuedPageNumbers.length ? 'good' : 'neutral'">{{ edition.issuedPageNumbers.length }} 页已发</StatusPill>
        </div>
        <p v-if="edition" class="muted">共 {{ edition.pages.length }} 页、{{ totalLines }} 行；复核员可把任意页圈为「已发」，已发页重排时冻结。</p>

        <div v-if="!edition" class="empty">还没有排印版本。设置行宽后执行一次排印。</div>

        <div v-else class="folio-grid">
          <article v-for="page in edition.pages" :key="page.page" class="folio-page" :class="{ spacer: page.spacer, issued: issuedSet.has(page.page) }" :data-anchor="anchor === page.page ? 'true' : 'false'">
            <header class="folio-head">
              <span class="folio-no">第 {{ page.page }} 页</span>
              <label v-if="!page.spacer" class="issue-toggle">
                <input type="checkbox" :checked="issuedSet.has(page.page)" :disabled="app.state.role !== 'reviewer'" @change="toggleIssued(page.page)" />
                已发
              </label>
              <span v-else class="muted">留白页</span>
            </header>
            <ol v-if="!page.spacer" class="folio-lines">
              <li v-for="(line, lineIndex) in page.lines" :key="lineIndex" :class="{ blank: line.blank }">
                <template v-if="line.blank"><span class="blank-slot">（留时间请孩子接话）</span></template>
                <template v-else>{{ line.text }}<i v-if="line.breath" class="breath" aria-label="换气点">／</i></template>
              </li>
            </ol>
            <p v-else class="muted spacer-note">为保持后续已发页码不变而预留的空页。</p>
          </article>
        </div>
      </section>
    </div>
  </main>
</template>
