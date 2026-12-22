/**
 * Changes one member of a JSON object and leaves every other byte alone. ~/.claude.json is also written by
 * Claude Code, so reformatting it, or losing precision in numbers, is not acceptable.
 */
interface Member { key: string; keyStart: number; value: Node }
interface Node { start: number; end: number; members?: Member[] }

function parse(text: string): Node {
  JSON.parse(text) // rejects anything invalid, so the walk below can trust the syntax
  let at = 0
  const space = () => { while (' \t\r\n'.includes(text[at] ?? 'x')) at++ }
  const string = (): string => {
    const start = at++
    while (text[at] !== '"') at += text[at] === '\\' ? 2 : 1
    return JSON.parse(text.slice(start, ++at)) as string
  }
  const value = (): Node => {
    space()
    const start = at
    if (text[at] === '{' || text[at] === '[') {
      const isObject = text[at] === '{'
      const close = isObject ? '}' : ']'
      const members: Member[] = []
      at++
      for (space(); text[at] !== close; space()) {
        if (isObject) {
          const keyStart = at
          const key = string()
          space()
          at++ // ':'
          members.push({ key, keyStart, value: value() })
        } else value()
        space()
        if (text[at] === ',') at++
      }
      at++
      return { start, end: at, members: isObject ? members : undefined }
    }
    if (text[at] === '"') string()
    else while (at < text.length && !',}] \t\r\n'.includes(text[at]!)) at++
    return { start, end: at }
  }
  return value()
}

// Like JSON.parse, the last of two equal keys wins.
const find = (node: Node, key: string) => node.members?.filter(member => member.key === key).pop()

function objectAt(root: Node, path: string[]): Node | undefined {
  let node: Node | undefined = root
  for (const key of path) node = node && find(node, key)?.value
  return node?.members ? node : undefined
}

const lineIndent = (text: string, at: number) => /^[ \t]*/.exec(text.slice(text.lastIndexOf('\n', at - 1) + 1, at))![0]

/** Moves a multi-line value to a new depth. Its last line carries the depth it had. */
function reindent(raw: string, indent: string, newline: string): string {
  const [first = '', ...rest] = raw.split(/\r?\n/)
  const base = /^[ \t]*/.exec(rest.at(-1) ?? '')![0]
  return [first, ...rest.map(line => indent + (line.startsWith(base) ? line.slice(base.length) : line.trimStart()))].join(newline)
}

export function memberText(text: string, path: string[], key: string): string | undefined {
  const member = objectAt(parse(text), path)
  const found = member && find(member, key)
  return found && text.slice(found.value.start, found.value.end)
}

/** How many levels of `path` do not exist yet. */
export function missingLevels(text: string, path: string[]): number {
  const root = parse(text)
  for (let depth = 0; depth <= path.length; depth++) {
    let node: Node | undefined = root
    for (const key of path.slice(0, depth)) node = node && find(node, key)?.value
    if (!node) return path.length - depth + 1
    if (!node.members) throw new Error('A value on the way to this entry is not an object.')
  }
  return 0
}

export function setMember(text: string, path: string[], key: string, raw: string): string {
  const root = parse(text)
  if (!root.members) throw new Error('The file is not a JSON object.')
  const object = objectAt(root, path)
  if (!object) {
    if (!path.length) throw new Error('The file is not a JSON object.')
    missingLevels(text, path) // throws when something on the way is not an object
    const wrapped = `{\n  ${JSON.stringify(key)}: ${reindent(raw, '  ', '\n')}\n}`
    return setMember(text, path.slice(0, -1), path.at(-1)!, wrapped)
  }
  const newline = text.includes('\r\n') ? '\r\n' : '\n'
  const members = object.members!
  const closing = lineIndent(text, object.start)
  const indent = members.length ? lineIndent(text, members[0]!.keyStart) || `${closing}  ` : `${closing}  `
  const value = reindent(raw, indent, newline)
  const existing = find(object, key)
  let next: string
  if (existing) next = text.slice(0, existing.value.start) + value + text.slice(existing.value.end)
  else {
    const member = `${JSON.stringify(key)}: ${value}`
    const last = members.at(-1)
    next = last
      ? `${text.slice(0, last.value.end)},${newline}${indent}${member}${text.slice(last.value.end)}`
      : `${text.slice(0, object.start)}{${newline}${indent}${member}${newline}${closing}}${text.slice(object.end)}`
  }
  JSON.parse(next)
  return next
}

export function removeMember(text: string, path: string[], key: string): string {
  const object = objectAt(parse(text), path)
  const members = object?.members
  const index = members?.map(member => member.key).lastIndexOf(key) ?? -1
  if (!object || !members || index < 0) return text
  if (members.filter(member => member.key === key).length > 1) throw new Error(`"${key}" is in this file more than once, so removing it would switch the other one on. Delete the extra one by hand first.`)
  const member = members[index]!
  let next: string
  if (members.length === 1) next = `${text.slice(0, object.start)}{}${text.slice(object.end)}`
  else if (index < members.length - 1) next = text.slice(0, member.keyStart) + text.slice(members[index + 1]!.keyStart)
  else next = text.slice(0, members[index - 1]!.value.end) + text.slice(member.value.end)
  JSON.parse(next)
  return next
}

export function isEmptyObject(text: string, path: string[]): boolean {
  return objectAt(parse(text), path)?.members?.length === 0
}
