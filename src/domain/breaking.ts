import type { Item, TypesetLine } from '../core/types.ts'

export const PAGE_CAPACITY = 12

export const readableLength = (text: string) => [...text].filter(letter => /[\p{L}\p{N}]/u.test(letter)).length

const stop = /[。！？!?；;]$/u
const pause = /[，、：,:]$/u

export const isStop = (text: string) => stop.test(text)
export const isPause = (text: string) => pause.test(text)

/**
 * 按竖线切出不可拆意群，用动态规划把意群整组组合成行。
 * 超宽的单个意群不拆，保留原样交给人工复核。
 */
export function breakText(text: string, width: number): string[] {
  const phrases = text.split(/[|｜]/u).filter(group => group.trim())
  const lengths = phrases.map(readableLength)
  const prefix = [0]
  for (const length of lengths) prefix.push(prefix[prefix.length - 1] + length)
  const ideal = width * 0.82
  const cost = new Array<number>(phrases.length + 1).fill(Infinity)
  const next = new Array<number>(phrases.length)
  cost[phrases.length] = 0
  for (let start = phrases.length - 1; start >= 0; start -= 1) {
    for (let end = start + 1; end <= phrases.length; end += 1) {
      const length = prefix[end] - prefix[start]
      if (length > width && end > start + 1) break
      const last = end === phrases.length
      const breakWord = phrases[end - 1].trimEnd()
      const over = Math.max(0, length - width)
      const balance = (length - ideal) ** 2 * (last ? 0.22 : 1)
      const interruption = last || stop.test(breakWord) ? 0 : pause.test(breakWord) ? 1 : 6
      const widowed = last && start > 0 && length < width * 0.35 ? 9 : 0
      const total = balance + 16 * over ** 2 + interruption + widowed + 4 + cost[end]
      if (total >= cost[start]) continue
      cost[start] = total
      next[start] = end
    }
  }
  const lines: string[] = []
  for (let index = 0; index < phrases.length; index = next[index]) {
    lines.push(phrases.slice(index, next[index]).join('').trim())
  }
  return lines
}

export type ItemBlock = { item: Item; lines: TypesetLine[] }

/**
 * 把一条记录排成带节拍的行：除该条最后一行外，行末都是建议换气点；
 * 问答记录在末尾追加一行接话空行，空行与其正文同组、必须同页。
 */
export function buildBlock(item: Item, width: number): ItemBlock {
  const texts = breakText(String(item.values.text ?? ''), width)
  const lines: TypesetLine[] = texts.map((text, index) => ({
    itemId: item.id,
    itemName: item.name,
    text,
    blank: false,
    breath: index < texts.length - 1,
    fingerprint: lineFingerprint(item.id, text, false),
  }))
  if (item.values.voices === '问答') {
    lines.push({ itemId: item.id, itemName: item.name, text: '', blank: true, breath: false, fingerprint: lineFingerprint(item.id, '', true) })
  }
  return { item, lines }
}

export function lineFingerprint(itemId: string, text: string, blank: boolean) {
  return itemId + '|' + (blank ? '□' : text)
}

export function orderItems(items: Item[]): Item[] {
  return [...items].sort((a, b) => Number(a.values.order) - Number(b.values.order))
}
