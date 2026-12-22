import { isObject, type Json } from './fsutil'

const MARKERS = ['token', 'secret', 'password', 'passwd', 'credential', 'auth', 'bearer', 'key', 'signature']
const credentialName = (name: string) => MARKERS.some(marker => name.toLowerCase().includes(marker))

/**
 * `${NAME}` references are expanded by Claude Code from the environment, so they are not secrets themselves.
 * `${NAME:-value}` is different: the value after `:-` is written right there in the file.
 */
export function isPlaceholder(value: string): boolean {
  const rest = value.replace(/\$\{[A-Za-z_][A-Za-z0-9_]*(:-)?\}/g, '')
  return rest !== value && ['', 'bearer', 'basic', 'token'].includes(rest.trim().toLowerCase())
}

const literal = (value: unknown) => typeof value === 'string' && value !== '' && !isPlaceholder(value)

interface Hidden { from: number; to: number; name: string }

/**
 * Where one argument holds credentials, as ranges of the text. The warning and the redaction both go by this,
 * so what is warned about and what is kept out of the Library cannot drift apart.
 */
function secretsInArg(arg: string, before: unknown): Hidden[] {
  const whole = (from: number, name: string): Hidden[] => (literal(arg.slice(from)) ? [{ from, to: arg.length, name }] : [])
  const header = /^(--header=|-H=?)?([A-Za-z0-9_-]+):\s*((?:Bearer|Basic)\s+)?/i.exec(arg)
  if (header && credentialName(header[2]!) && (header[1] || before === '--header' || before === '-H')) {
    return literal(arg.slice(header[0].length)) && literal(arg.slice(header[0].length - (header[3]?.length ?? 0))) ? whole(header[0].length, header[2]!) : []
  }
  const equals = arg.indexOf('=')
  if (equals > 0 && !arg.slice(0, equals).includes('://') && credentialName(arg.slice(0, equals))) return whole(equals + 1, arg.slice(0, equals))
  if (typeof before === 'string' && before.startsWith('-') && !before.includes('=') && credentialName(before) && !arg.startsWith('-')) return whole(0, before)
  const found: Hidden[] = []
  const add = (from: number, value: string, name: string) => { if (literal(value)) found.push({ from, to: from + value.length, name }) }
  for (const match of arg.matchAll(/([a-z][a-z0-9+.-]*):\/\/([^/@?#\s]+)@/gi)) {
    const user = match[2]!, start = match.index + match[1]!.length + 3, colon = user.indexOf(':')
    if (colon >= 0) add(start + colon + 1, user.slice(colon + 1), 'URL_PASSWORD')
    // "ssh://git@host" names a user; "https://ghp_…@host" is a token.
    else if (/^https?$/i.test(match[1]!)) add(start, user, 'URL_TOKEN')
  }
  if (arg.includes('://')) {
    for (const match of arg.matchAll(/([?&])([^=&#\s]+)=([^&#\s]*)/g)) {
      if (credentialName(match[2]!)) add(match.index + match[2]!.length + 2, match[3]!, match[2]!)
    }
  }
  return found.sort((a, b) => a.from - b.from)
}

/** Why putting this server in a shared file could leak something. Empty when nothing looks sensitive. */
export function secretWarnings(config: Json): string[] {
  const reasons: string[] = []
  const count = (value: unknown) => (isObject(value) ? Object.values(value).filter(literal).length : 0)
  const env = count(config.env), headers = count(config.headers)
  if (env) reasons.push(`${env} environment variable${env === 1 ? '' : 's'}`)
  if (headers) reasons.push(`${headers} header${headers === 1 ? '' : 's'}`)
  const args = Array.isArray(config.args) ? config.args.filter((arg): arg is string => typeof arg === 'string') : []
  const inArgs = args.some((arg, index) => secretsInArg(arg, args[index - 1]).length > 0)
  if (inArgs) reasons.push('arguments that look like credentials')
  const url = typeof config.url === 'string' ? config.url : ''
  const query = [...url.matchAll(/[?&]([^=&#]+)=([^&#]*)/g)].some(match => credentialName(match[1]!) && literal(match[2]))
  if (/^[a-z][a-z0-9+.-]*:\/\/[^/@?#]+@/i.test(url) || query) reasons.push('a URL that contains credentials')
  return reasons
}

export interface Redaction { text: string; variables: string[]; replaced: number }

export const variablesIn = (text: string) =>
  [...new Set([...text.matchAll(/\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-[^}]*)?\}/g)].map(match => match[1]!))].sort()

/**
 * A copy of a server entry that is safe to keep in the Library: every secret value becomes a `${NAME}` reference.
 * Returns undefined when the entry cannot be read or a secret would survive. Nothing sensitive: unchanged.
 */
export function redact(text: string): Redaction | undefined {
  let config: unknown
  try { config = JSON.parse(text) } catch { return undefined }
  if (!isObject(config)) return undefined
  const secrets: string[] = []
  /** The ones stored under a name that says they are a credential. These are checked for even when short. */
  const credentials: string[] = []
  const names = new Set(variablesIn(text))
  const clean = (name: string) => name.toUpperCase().replace(/[^A-Z0-9]/g, '_').replace(/^_+|_+$/g, '') || 'MCP_SECRET'
  const reference = (name: string) => { names.add(name); return `\${${name}}` }
  /** What to store instead of a literal value: the person's own reference without its default, or a new reference. */
  const hide = (value: string, variable: string, credential: boolean, scheme = '') => {
    const defaults: string[] = []
    const bare = value.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*):-([^}]+)\}/g, (_match, name: string, fallback: string) => {
      defaults.push(fallback)
      return `\${${name}}`
    })
    const found = defaults.length && isPlaceholder(bare) ? defaults : [value.slice(scheme.length)]
    secrets.push(...found)
    if (credential) credentials.push(...found)
    return found === defaults ? bare : scheme + reference(variable)
  }
  const next: Json = { ...config }

  if (isObject(next.env)) {
    next.env = Object.fromEntries(Object.entries(next.env).map(([key, value]) =>
      [key, literal(value) ? hide(value as string, clean(key), credentialName(key)) : value]))
  }
  if (isObject(next.headers)) {
    next.headers = Object.fromEntries(Object.entries(next.headers).map(([key, value]) => {
      if (!literal(value)) return [key, value]
      // "Bearer abc" keeps its scheme so the entry still reads correctly.
      const scheme = ['Bearer ', 'Basic '].find(prefix => (value as string).startsWith(prefix)) ?? ''
      return [key, hide(value as string, `MCP_${clean(key)}`, credentialName(key), scheme)]
    }))
  }
  if (Array.isArray(next.args)) {
    const args: unknown[] = [...next.args]
    args.forEach((arg, index) => {
      if (typeof arg !== 'string') return
      // From the end, so that replacing one range does not move the others.
      args[index] = secretsInArg(arg, (next.args as unknown[])[index - 1]).reduceRight((text, { from, to, name }) =>
        text.slice(0, from) + hide(text.slice(from, to), `MCP_${clean(name)}`, true) + text.slice(to), arg)
    })
    next.args = args
  }
  if (typeof next.url === 'string') {
    let url = next.url.replace(/([?&])([^=&#]+)=([^&#]*)/g, (match, mark: string, name: string, value: string) => {
      if (!credentialName(name) || !literal(value)) return match
      return `${mark}${name}=${hide(value, `MCP_${clean(name)}`, true)}`
    })
    url = url.replace(/^([A-Za-z][A-Za-z0-9+.-]*:\/\/)([^/@?#]+)@/, (_match, scheme: string, info: string) => {
      const parts = info.split(':')
      secrets.push(...parts)
      credentials.push(...parts.slice(1))
      return scheme
    })
    next.url = url
  }
  if (!secrets.length) return { text, variables: [...names].sort(), replaced: 0 }
  const output = JSON.stringify(next, null, 2)
  // No sizeable secret may appear anywhere in what is handed back.
  if (secrets.some(secret => secret.length >= 8 && output.includes(secret))) return undefined
  // A short one would match by accident as part of other text, so for those a whole value has to be equal.
  const values = (value: unknown): unknown[] => (typeof value === 'object' && value !== null ? Object.values(value).flatMap(values) : [value])
  if (values(next).some(value => typeof value === 'string' && credentials.includes(value) && !/^(true|false|\d{1,3})$/i.test(value))) return undefined
  return { text: output, variables: [...names].sort(), replaced: secrets.length }
}
