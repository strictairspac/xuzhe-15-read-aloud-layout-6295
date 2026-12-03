import test from 'node:test'
import assert from 'node:assert/strict'
import { typeset } from '../src/domain/typesetting.ts'
import { PAGE_CAPACITY } from '../src/domain/breaking.ts'
import type { Item, TypesetEdition } from '../src/core/types.ts'

let seq = 0
const item = (name: string, text: string, order: number, voices: string = '领读'): Item => ({
  id: 'T' + String(++seq).padStart(2, '0'),
  name, group: '测试', note: '',
  values: { text, voices, order },
})

// 每个意群 8 个字、行宽 8，保证一个意群独占一行，便于按行数构造页面。
const fullLines = (count: number, prefix = '组') =>
  Array.from({ length: count }, (_, i) => prefix + '甲乙丙丁戊己' + i).join('|')

const params = (width = 16) => ({ width })

test('首次排印按新稿顺序分页，每页不超过 12 行，问答空行与正文同页', () => {
  const items = [
    item('甲', '甲一|甲二|甲三|甲四|甲五|甲六|甲七|甲八|甲九|甲十|甲十一|甲十二|甲十三', 1),
    item('乙问', '乙问一|乙问二', 2, '问答'),
  ]
  const out = typeset(items, params(), null)
  assert.equal(out.ok, true)
  if (!out.ok) return
  for (const page of out.edition.pages) assert.ok(page.lines.length <= PAGE_CAPACITY)
  const last = out.edition.pages[out.edition.pages.length - 1]
  const blankLine = last.lines.find(line => line.blank)
  assert.ok(blankLine, '问答记录应生成接话空行')
  const blankIndex = last.lines.findIndex(line => line.blank)
  assert.ok(blankIndex > 0 && last.lines[blankIndex - 1].itemId === items[1].id)
})

test('已发页页码、正文、换气点保持原样，新内容按新稿顺序重排', () => {
  const width = 8
  const items = [
    item('甲', fullLines(13, '甲'), 1),
    item('乙', '乙一|乙二', 2),
    item('丙', '丙一|丙二', 3),
  ]
  const first = typeset(items, params(width), null)
  assert.equal(first.ok, true)
  if (!first.ok) return
  assert.ok(first.edition.pages.length > 1, '前置条件：甲应独占至少一页')
  const base: TypesetEdition = structuredClone(first.edition)
  base.issuedPageNumbers = [1]
  // 在已发页之后插入新记录、并调整未发内容顺序；已发的甲页不得被改动。
  const edited = [items[0], item('新丁', '丁一|丁二', 2), items[2], items[1]]
  const again = typeset(edited, params(width), base)
  assert.equal(again.ok, true)
  if (!again.ok) return
  const frozen = again.edition.pages.find(page => page.page === 1)
  const basePage = base.pages.find(page => page.page === 1)
  assert.deepEqual(frozen?.lines.map(line => line.fingerprint), basePage?.lines.map(line => line.fingerprint))
  assert.ok(again.edition.issuedPageNumbers.includes(1))
  const names = again.edition.pages.flatMap(page => page.lines.map(line => line.itemName))
  assert.ok(names.includes('新丁'))
  assert.ok(names.lastIndexOf('甲') < names.indexOf('新丁'))
})

test('改稿动到已发页时失败，指出卡在哪一段且不新增版本', () => {
  const items = [item('甲', '甲一|甲二|甲三', 1), item('乙', '乙一|乙二', 2)]
  const first = typeset(items, params(8), null)
  if (!first.ok) throw new Error('首次排印应成功')
  const base: TypesetEdition = structuredClone(first.edition)
  base.issuedPageNumbers = [1]
  const edited = [{ ...items[0], values: { ...items[0].values, text: '甲一|甲二|甲三（改）' } }, items[1]]
  const again = typeset(edited, params(8), base)
  assert.equal(again.ok, false)
  if (again.ok) return
  assert.equal(again.code, 'frozen-conflict')
  assert.equal(again.anchorPage, 1)
  assert.match(again.reason, /甲/)
})

test('夹在已发页之间的内容装不下时失败并报告卡位与剩余行数', () => {
  const width = 8
  // 三个整页：头、腰、脚各占满 12 行，页码 1/2/3 清晰。
  const head = item('头', fullLines(PAGE_CAPACITY, '头'), 1)
  const middle = item('腰', fullLines(PAGE_CAPACITY, '腰'), 2)
  const foot = item('脚', fullLines(PAGE_CAPACITY, '脚'), 3)
  const first = typeset([head, middle, foot], params(width), null)
  if (!first.ok) throw new Error('首次排印应成功: ' + (first.ok ? '' : first.reason))
  assert.deepEqual(first.edition.pages.map(page => page.lines.length), [PAGE_CAPACITY, PAGE_CAPACITY, PAGE_CAPACITY])
  const base: TypesetEdition = structuredClone(first.edition)
  base.issuedPageNumbers = [1, 3]
  // 行宽不变，只把中腰加长；它被夹在已发第 1、3 页之间，只有 1 个页槽，装不下即报错。
  const grownMiddle = item('腰', fullLines(PAGE_CAPACITY + 5, '腰长'), 2)
  const again = typeset([head, grownMiddle, foot], params(width), base)
  assert.equal(again.ok, false)
  if (again.ok) return
  assert.equal(again.code, 'does-not-fit')
  assert.match(again.reason, /腰/)
  assert.match(again.reason, new RegExp(String(PAGE_CAPACITY)))
})

test('同一次排印的重试不新增版本（幂等）', () => {
  const items = [item('甲', '甲一|甲二', 1), item('乙', '乙一|乙二', 2)]
  const first = typeset(items, params(10), null)
  if (!first.ok) throw new Error('首次排印应成功')
  const again = typeset(structuredClone(items), params(10), first.edition)
  assert.equal(again.ok, true)
  if (!again.ok) return
  assert.equal(again.reused, true)
  assert.equal(again.edition.id, first.edition.id)
})

test('为保持已发页码会插入留白页，页码连续且冻结页编号不变', () => {
  const width = 8
  // 初始：头 24 行（第 1、2 页），脚 12 行（第 3 页）。冻结第 3 页。
  const head = item('头', fullLines(PAGE_CAPACITY * 2, '头'), 1)
  const foot = item('脚', fullLines(PAGE_CAPACITY, '脚'), 2)
  const first = typeset([head, foot], params(width), null)
  if (!first.ok) throw new Error('首次排印应成功')
  const footPage = first.edition.pages.at(-1)!.page
  assert.equal(footPage, 3)
  const base: TypesetEdition = structuredClone(first.edition)
  base.issuedPageNumbers = [footPage]
  // 头部缩短到 12 行只占第 1 页；脚仍是冻结第 3 页，第 2 页成为留白页。
  const shortHead = item('头', fullLines(PAGE_CAPACITY, '头短'), 1)
  const again = typeset([shortHead, foot], params(width), base)
  assert.equal(again.ok, true)
  if (!again.ok) return
  const frozen = again.edition.pages.find(page => page.page === footPage && !page.spacer)
  assert.ok(frozen, '冻结页编号必须保持不变')
  const numbers = again.edition.pages.map(page => page.page)
  assert.deepEqual(numbers, [...new Set(numbers)].sort((a, b) => a - b), '页码不得重号')
  assert.ok(again.edition.pages.some(page => page.spacer), '应出现保持页码的留白页')
})

test('前导新增内容超过冻结页号前的页槽时同样判卡位，不挤占已发页码', () => {
  const width = 8
  const head = item('头', fullLines(PAGE_CAPACITY, '头'), 1)
  const foot = item('脚', fullLines(PAGE_CAPACITY, '脚'), 2)
  const first = typeset([head, foot], params(width), null)
  if (!first.ok) throw new Error('首次排印应成功')
  const footPage = first.edition.pages.at(-1)!.page
  const base: TypesetEdition = structuredClone(first.edition)
  base.issuedPageNumbers = [footPage]
  const huge = item('新增', fullLines(PAGE_CAPACITY * 3, '新'), 0)
  const again = typeset([huge, head, foot], params(width), base)
  assert.equal(again.ok, false)
  if (again.ok) return
  assert.equal(again.code, 'does-not-fit')
  assert.equal(again.anchorPage, footPage)
})
