import { isObject } from './fsutil'

/** A GitHub repository that publishes a Claude Code plugin marketplace. Only the catalog file is ever read. */
export interface Source { owner: string; repo: string }
export interface Listing {
  name: string
  description: string
  category?: string
  version?: string
  author?: string
  homepage?: string
  mentionsMCP: boolean
  mentionsSkills: boolean
}
export interface Catalog { name: string; description?: string; plugins: Listing[] }

export const STARTERS: Source[] = [
  { owner: 'anthropics', repo: 'claude-plugins-official' },
  { owner: 'jeremylongshore', repo: 'claude-code-plugins' }, // the catalog behind tonsofskills.com
]

/** Names go into copied commands, so only plain identifier characters are allowed. */
export const isPlainName = (value: string) => value.length <= 100 && value !== '.' && value !== '..' && /^[A-Za-z0-9_.-]+$/.test(value)

/** `owner/repo`, `github.com/owner/repo` or a full GitHub URL. Other hosts are refused. */
export function parseSource(text: string): Source | undefined {
  let value = text.trim().replace(/^https?:\/\//i, '').replace(/^www\./i, '')
  if (/^github\.com\//i.test(value)) value = value.slice('github.com/'.length)
  else if (value.split('/')[0]?.includes('.')) return undefined
  const [owner = '', repo = ''] = value.replace(/\/+$/, '').split('/')
  const name = repo.replace(/\.git$/, '')
  return isPlainName(owner) && isPlainName(name) ? { owner, repo: name } : undefined
}

export const catalogURL = (source: Source) => `https://raw.githubusercontent.com/${source.owner}/${source.repo}/HEAD/.claude-plugin/marketplace.json`

const clip = (value: unknown, limit: number): string | undefined => {
  const text = typeof value === 'string' ? value.trim() : ''
  return text ? (text.length > limit ? `${text.slice(0, limit)}…` : text) : undefined
}

/** The text comes from a stranger: shown only as plain text, and names are checked before they reach a command. */
export function parseCatalog(text: string): Catalog {
  const invalid = new Error('That file is not a Claude Code marketplace.')
  let root: unknown
  try { root = JSON.parse(text) } catch { throw invalid }
  if (!isObject(root) || typeof root.name !== 'string' || !isPlainName(root.name)) throw invalid
  const seen = new Set<string>()
  const plugins = (Array.isArray(root.plugins) ? root.plugins : []).flatMap((entry: unknown): Listing[] => {
    if (!isObject(entry) || typeof entry.name !== 'string' || !isPlainName(entry.name) || seen.has(entry.name)) return []
    seen.add(entry.name)
    const tags = entry.keywords ?? entry.tags
    const words = new Set(`${entry.name} ${typeof entry.description === 'string' ? entry.description : ''} ${Array.isArray(tags) ? tags.join(' ') : ''}`.toLowerCase().split(/[^a-z0-9]+/))
    const homepage = typeof entry.homepage === 'string' && /^https:\/\/[^\s]+$/.test(entry.homepage) ? entry.homepage : undefined
    return [{
      name: entry.name,
      description: clip(entry.description, 400) ?? '',
      category: clip(entry.category, 40),
      version: clip(entry.version, 20),
      author: clip(isObject(entry.author) ? entry.author.name : entry.author, 60),
      homepage,
      mentionsMCP: entry.mcpServers !== undefined || words.has('mcp'),
      mentionsSkills: entry.skills !== undefined || words.has('skill') || words.has('skills'),
    }]
  }).sort((a, b) => a.name.localeCompare(b.name))
  const metadata = isObject(root.metadata) ? root.metadata.description : undefined
  return { name: root.name, description: clip(root.description ?? metadata, 300), plugins }
}

const LIMIT = 8 * 1048576

/** A plain HTTPS GET with no cookies or credentials, a time limit and a size limit. */
export async function fetchCatalog(source: Source, get: typeof fetch = fetch): Promise<Catalog> {
  let response: Response, text = ''
  try {
    response = await get(catalogURL(source), { headers: { 'User-Agent': 'Loadout' }, credentials: 'omit', signal: AbortSignal.timeout(20_000) })
    if (response.ok) {
      const chunks: Uint8Array[] = []
      let size = 0
      for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
        size += chunk.length
        if (size > LIMIT) throw new RangeError()
        chunks.push(chunk)
      }
      text = Buffer.concat(chunks).toString('utf8')
    }
  } catch (error) {
    if (error instanceof RangeError) throw new Error('That marketplace file is unexpectedly large, so it was not loaded.')
    if ((error as Error).name === 'TimeoutError') throw new Error('Network error: the request timed out. Try again.')
    throw new Error('Network error: no network connection. Check your internet and try again.')
  }
  if (response.status === 404) throw new Error('No marketplace found there. The repository needs a .claude-plugin/marketplace.json file.')
  if (!response.ok) throw new Error(`The server answered with an error (${response.status}). Try again later.`)
  return parseCatalog(text)
}
