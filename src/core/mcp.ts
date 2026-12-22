import type { Json } from './fsutil'

/** Command name or URL host only. Arguments, env and headers can hold tokens, so they are never read into the result. */
export function safeDetail(config: Json): string {
  if (typeof config.command === 'string') return config.command.split(/[\\/]/).filter(Boolean).pop() ?? 'command'
  if (typeof config.url === 'string') {
    try { return new URL(config.url).hostname || 'remote server' } catch { return 'remote server' }
  }
  return typeof config.type === 'string' && /^[a-z-]{1,20}$/.test(config.type) ? config.type : 'unknown'
}
