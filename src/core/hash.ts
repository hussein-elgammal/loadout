import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

/** Fingerprint of a file, folder or link. Links are not followed. undefined when nothing is there. */
export function hashPath(target: string): string | undefined {
  let stat: fs.Stats
  try { stat = fs.lstatSync(target) } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
  const hash = createHash('sha256')
  const feed = (current: string, info: fs.Stats) => {
    if (info.isSymbolicLink()) hash.update(`link:${fs.readlinkSync(current)}`)
    else if (!info.isFile() && !info.isDirectory()) hash.update('special\n') // a pipe or socket: nothing to read
    else if (info.isDirectory()) {
      hash.update('dir\n')
      for (const name of fs.readdirSync(current).sort()) {
        hash.update(`entry:${name}\n`)
        feed(path.join(current, name), fs.lstatSync(path.join(current, name)))
      }
    } else {
      const data = fs.readFileSync(current)
      hash.update(`file:${data.length}\n`)
      hash.update(data)
    }
  }
  feed(target, stat)
  return hash.digest('hex')
}

/** False for a number with more digits than JavaScript keeps, which would otherwise be rounded before hashing. */
function survivesParsing(source: string, value: number): boolean {
  if (!/^-?\d+(\.\d+)?$/.test(source) || source.replace(/\D/g, '').replace(/^0+/, '').length <= 15) return true
  return String(value) === (source.includes('.') ? source.replace(/0+$/, '').replace(/\.$/, '') : source)
}

const exactNumbers = (_key: string, value: unknown, context?: { source?: string }) =>
  typeof value === 'number' && context?.source !== undefined && !survivesParsing(context.source, value) ? `\u0000number:${context.source}` : value

/** Same meaning, same hash: key order and spacing do not matter. */
export function hashJson(text: string | undefined): string | undefined {
  if (text === undefined) return undefined
  const stable = (value: unknown): string =>
    Array.isArray(value) ? `[${value.map(stable).join(',')}]`
      : value && typeof value === 'object'
        ? `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stable((value as Record<string, unknown>)[key])}`).join(',')}}`
        : JSON.stringify(value)
  return createHash('sha256').update(stable(JSON.parse(text, exactNumbers as (key: string, value: unknown) => unknown))).digest('hex')
}
