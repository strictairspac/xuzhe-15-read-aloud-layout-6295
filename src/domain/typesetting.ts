import type { Item, Parameters, TypesetEdition, TypesetLine, TypesetOutcome, TypesetPage } from '../core/types.ts'
import { buildBlock, orderItems, PAGE_CAPACITY } from './breaking.ts'

type Region = { kind: 'free' | 'frozen'; anchorPage?: number; lines: TypesetLine[] }
type FrozenRef = { page: number; itemId: string; offset: number; fingerprints: string[] }
type Packed = { pages: TypesetLine[][]; overflow: { itemName: string; remaining: number } | null }

const cleanWidth = (value: string | number | undefined) => {
  const numeric = Number(value)
  return Number.isFinite(numeric) ? Math.min(40, Math.max(4, Math.round(numeric))) : 16
}

/**
 * 在容量固定（每页 12 行）的页槽里贪心装行。
 * 行不可拆、问答空行与其前一行绑定，整组意群已在断行阶段保证不拆。
 * 超出 slot 数即装不下，返回卡住的第一条记录与剩余行数。
 */
function pack(lines: TypesetLine[], slots: number): Packed {
  const pages: TypesetLine[][] = [[]]
  let current: TypesetLine[] = pages[0]
  const openPage = () => {
    pages.push([])
    current = pages[pages.length - 1]
  }
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    if (line.blank) {
      // 问答空行必须与前一条正文同页；当前页只剩 0 个有效位时整组移到下一页。
      if (current.length >= PAGE_CAPACITY - 1) {
        const previous = current.pop() as TypesetLine
        if (pages.length === slots) return { pages, overflow: { itemName: line.itemName, remaining: lines.length - index } }
        openPage()
        current.push(previous, line)
      } else {
        current.push(line)
      }
      continue
    }
    if (current.length >= PAGE_CAPACITY) {
      if (pages.length === slots) return { pages, overflow: { itemName: line.itemName, remaining: lines.length - index } }
      openPage()
    }
    current.push(line)
  }
  return { pages: pages.filter(page => page.length), overflow: null }
}

/** 依据已发页把当前记录流切成区域，并逐页校验冻结内容（页码、正文、换气点）。 */
function buildRegions(items: Item[], width: number, frozen: FrozenRef[]): { regions: Region[]; conflict: { reason: string; anchorPage: number } | null } {
  const blocks = orderItems(items).map(item => buildBlock(item, width))
  const indexById = new Map(blocks.map((block, position) => [block.item.id, position]))
  const regions: Region[] = []
  let cursor = 0
  let conflict: { reason: string; anchorPage: number } | null = null

  for (const ref of frozen) {
    const target = indexById.get(ref.itemId)
    // 已发页之前、按新稿顺序排列的未发记录整体排进固定页槽。
    const gap: TypesetLine[] = []
    while (cursor < blocks.length && (target === undefined || cursor < target)) {
      gap.push(...blocks[cursor].lines)
      cursor += 1
    }
    regions.push({ kind: 'free', lines: gap })
    if (target === undefined) {
      conflict = { reason: `第 ${ref.page} 页已发，但新稿中找不到对应记录，该记录可能已被删除。`, anchorPage: ref.page }
      break
    }
    const block = blocks[target]
    if (ref.offset >= block.lines.length) {
      conflict = { reason: `改稿动到了已发第 ${ref.page} 页：「${block.item.name}」的行数少于发出的版本。`, anchorPage: ref.page }
      break
    }
    // 从锚定记录的指定行起，跨记录逐行比对整页指纹。
    const actual: TypesetLine[] = []
    let position = target
    let lineIndex = ref.offset
    while (actual.length < ref.fingerprints.length && position < blocks.length) {
      actual.push(blocks[position].lines[lineIndex])
      lineIndex += 1
      if (lineIndex >= blocks[position].lines.length) {
        position += 1
        lineIndex = 0
      }
    }
    const matches = actual.length === ref.fingerprints.length && actual.every((line, index) => line.fingerprint === ref.fingerprints[index])
    if (!matches) {
      conflict = { reason: `改稿动到了已发第 ${ref.page} 页：「${block.item.name}」起的正文或换气点与发出的版本不一致。`, anchorPage: ref.page }
      break
    }
    regions.push({ kind: 'frozen', anchorPage: ref.page, lines: actual })
    cursor = position
  }
  if (conflict) return { regions, conflict }
  const tail: TypesetLine[] = []
  while (cursor < blocks.length) {
    tail.push(...blocks[cursor].lines)
    cursor += 1
  }
  regions.push({ kind: 'free', lines: tail })
  return { regions, conflict: null }
}

function digestOf(width: number, items: Item[], frozen: FrozenRef[]) {
  const body = orderItems(items).map(item => `${item.id}:${item.values.order}:${item.values.voices}:${item.values.text}`).join('‖')
  const pins = frozen.map(ref => `${ref.page}:${ref.itemId}#${ref.offset}=${ref.fingerprints.join(',')}`).join('‖')
  return `w${width}::${body}::frozen[${pins}]`
}

export function typeset(items: Item[], parameters: Parameters, base: TypesetEdition | null, now: string = new Date().toISOString()): TypesetOutcome {
  if (!items.length) return { ok: false, code: 'does-not-fit', reason: '请至少保留一条记录再排印。' }
  const width = cleanWidth(parameters.width)
  if (orderItems(items).some(item => !String(item.values.text ?? '').trim())) {
    return { ok: false, code: 'does-not-fit', reason: '存在没有正文的记录，请先回到分段原稿补全。' }
  }
  const frozen: FrozenRef[] = base
    ? base.pages
        .filter(page => base.issuedPageNumbers.includes(page.page))
        .map(page => {
          const firstLine = page.lines[0]
          const offset = firstLine ? page.lines.findIndex(line => line.itemId === firstLine.itemId) : 0
          return { page: page.page, itemId: firstLine?.itemId ?? '', offset: Math.max(0, offset), fingerprints: page.lines.map(line => line.fingerprint) }
        })
    : []

  if (base) {
    const same = digestOf(width, items, frozen) === base.digest
    if (same) return { ok: true, edition: base, reused: true }
  }

  // 没有已发页：整体自由分页，尾部区域不限页数，总能排下。
  if (!frozen.length) {
    const lines = orderItems(items).flatMap(item => buildBlock(item, width).lines)
    const { pages, overflow } = pack(lines, Number.MAX_SAFE_INTEGER)
    if (overflow) return { ok: false, code: 'does-not-fit', reason: `「${overflow.itemName}」无法排进页面。` }
    const edition: TypesetEdition = {
      id: crypto.randomUUID(), at: now, width, baseId: base?.id ?? null,
      digest: digestOf(width, items, frozen), inputs: items.map(item => item.name + ' · ' + item.id),
      pages: pages.map((page, index) => ({ page: index + 1, lines: page, spacer: false })),
      issuedPageNumbers: [],
    }
    return { ok: true, edition, reused: false }
  }

  const { regions, conflict } = buildRegions(items, width, frozen)
  if (conflict) return { ok: false, code: 'frozen-conflict', reason: conflict.reason, anchorPage: conflict.anchorPage }

  const numbered: TypesetPage[] = []
  let pageNo = 1
  for (let index = 0; index < regions.length; index += 1) {
    const region = regions[index]
    if (region.kind === 'frozen') {
      numbered.push({ page: region.anchorPage as number, lines: region.lines, spacer: false })
      pageNo = (region.anchorPage as number) + 1
      continue
    }
    const nextFrozen = regions.slice(index + 1).find(candidate => candidate.kind === 'frozen')
    if (nextFrozen) {
      // 页槽由下一张冻结页的固定页码决定，自由区只能填这一段，装不下即卡位。
      const slots = Math.max(0, (nextFrozen.anchorPage as number) - pageNo)
      const { pages, overflow } = pack(region.lines, slots)
      if (overflow) {
        return {
          ok: false, code: 'does-not-fit',
          reason: `夹在已发页之间的「${overflow.itemName}」装不下：到第 ${nextFrozen.anchorPage} 页前只剩 ${slots} 个页槽（每页 ${PAGE_CAPACITY} 行），还有 ${overflow.remaining} 行待排。`,
          anchorPage: nextFrozen.anchorPage,
        }
      }
      for (const page of pages) {
        numbered.push({ page: pageNo, lines: page, spacer: false })
        pageNo += 1
      }
      while (pageNo < (nextFrozen.anchorPage as number)) {
        numbered.push({ page: pageNo, lines: [], spacer: true })
        pageNo += 1
      }
    } else {
      const { pages, overflow } = pack(region.lines, Number.MAX_SAFE_INTEGER)
      if (overflow) return { ok: false, code: 'does-not-fit', reason: `「${overflow.itemName}」无法排进页面。` }
      for (const page of pages) {
        numbered.push({ page: pageNo, lines: page, spacer: false })
        pageNo += 1
      }
    }
  }

  const edition: TypesetEdition = {
    id: crypto.randomUUID(), at: now, width, baseId: base?.id ?? null,
    digest: digestOf(width, items, frozen), inputs: items.map(item => item.name + ' · ' + item.id),
    pages: numbered.sort((a, b) => a.page - b.page),
    issuedPageNumbers: frozen.map(ref => ref.page),
  }
  return { ok: true, edition, reused: false }
}
