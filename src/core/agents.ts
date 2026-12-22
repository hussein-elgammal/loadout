/**
 * The coding agents that can have profiles. This is the only place they are described: main and the window both read
 * it. Another agent that moves its folder with an environment variable needs an entry here, and a reader for its
 * setup in tools.ts.
 * The key is also the agent's command and the name of its usual folder (`claude` runs, and lives in `~/.claude`).
 */
interface SignInMethod { title: string; args: string; note: string }

interface Agent {
  title: string
  /** The environment variable that points the agent at a profile's folder. */
  variable: string
  /** Whether that variable names the agent's config folder itself, or a home folder that contains it. */
  variableIs: 'config' | 'home'
  /** Where Loadout keeps this agent's profiles, in `~/.loadout/`. */
  file: string
  /** Any one of these inside a folder means the agent has used it. */
  markers: string[]
  /** The first one is what the form starts on. */
  methods: Record<string, SignInMethod>
}

const agents = {
  claude: {
    title: 'Claude Code', variable: 'CLAUDE_CONFIG_DIR', variableIs: 'config',
    // Shared with the Mac app, which knows only Claude. The other agents get files of their own.
    file: 'profiles.json',
    markers: ['settings.json', '.claude.json', 'projects', 'skills'],
    methods: {
      plan: { title: 'Claude plan', args: 'auth login --claudeai', note: 'Your Pro, Max or Team plan. Claude Code signs in through your browser; Loadout never sees the password.' },
      console: { title: 'Console login', args: 'auth login --console', note: 'An Anthropic Console account, billed by API usage.' },
      sso: { title: 'SSO', args: 'auth login --sso', note: 'Your company’s single sign-on, in the browser.' },
    },
  },
} satisfies Record<string, Agent>

export type Tool = keyof typeof agents
export const AGENTS: Record<Tool, Agent> = agents
export const TOOL_IDS = Object.keys(agents) as Tool[]
export const isTool = (value: unknown): value is Tool => typeof value === 'string' && Object.hasOwn(agents, value)
export const asTool = (value: unknown): Tool => (isTool(value) ? value : 'claude')
