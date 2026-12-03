import type { Item, Parameters, Result } from '../core/types'
import { breakText, isPause, isStop, readableLength } from './breaking'

const clean = (value: string | number | undefined, fallback: number, min: number, max: number) => {
  const numeric = Number(value)
  return Number.isFinite(numeric) ? Math.min(max, Math.max(min, numeric)) : fallback
}

function linesFor(text: string, width: number): string[] {
  return breakText(text, width)
}

export function evaluate(items: Item[], parameters: Parameters): Result {
  const width = clean(parameters.width, 16, 4, 40)
  const speed = clean(parameters.speed, 132, 40, 360)
  const breath = clean(parameters.breath, 0.6, 0, 5)
  const response = clean(parameters.response, 3, 0, 30)
  const entries = [...items].sort((a, b) => Number(a.values.order) - Number(b.values.order)).map(item => {
    const lines = linesFor(String(item.values.text ?? ''), width)
    const over = lines.filter(line => readableLength(line) > width).length
    const duration = lines.reduce((sum, line) => {
      const punctuation = [...line].reduce((wait, letter) => wait + (isStop(letter) ? 0.8 : isPause(letter) ? 0.28 : 0), 0)
      return sum + readableLength(line) * 60 / speed + punctuation
    }, 0) + Math.max(0, lines.length - 1) * breath + (item.values.voices === '问答' && lines.length ? response : 0)
    return {item, lines, over, duration}
  })
  const lines = entries.reduce((sum, entry) => sum + entry.lines.length, 0)
  const exceptions = entries.reduce((sum, entry) => sum + entry.over, 0)
  const duration = entries.reduce((sum, entry) => sum + entry.duration, 0)
  return {
    headline: lines ? `编排 ${lines} 行，${exceptions} 组超出行宽` : '请录入要领读的意群',
    summary: '「／」为建议换气处。复核超宽意群是否需要重新标组，再交给领读人。',
    metrics: [
      {label: '段落朗读总时长', value: `${duration.toFixed(1)} 秒`, detail: '包含句间停顿、换气与问答留时'},
      {label: '建议换气点', value: String(entries.reduce((sum, entry) => sum + Math.max(0, entry.lines.length - 1), 0)), detail: '统计同一段内的换行'},
      {label: '未拆超宽意群', value: String(exceptions), detail: `参考行宽 ${width} 字`},
    ],
    findings: entries.map(({item, lines, duration, over}) => ({
      id: item.id,
      title: item.name,
      detail: lines.length ? lines.join(' ／ ') : '该段没有可排的意群。',
      value: `${lines.length} 行 · ${duration.toFixed(1)} 秒`,
      tone: over ? 'warn' : lines.length ? 'good' : 'neutral',
    })),
    plot: {title: '逐段领读节拍', unit: '秒', variant: 'bars', marks: entries.map(entry => ({label: entry.item.name, value: Number(entry.duration.toFixed(1)), group: String(entry.item.values.voices)}))},
  }
}
