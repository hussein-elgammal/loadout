// The commands that sign a profile in and start it. profiles.ts is what a profile is and where it is saved.
import path from 'node:path'
import { AGENTS, type Tool } from './agents'
import type { Profile } from './profiles'
import { posixQuote, psQuote } from './shell'

/** The command that signs an account in. The tool does the signing in; Loadout sees no password. */
export function signInCommand(folder: string, method: string, tool: Tool = 'claude'): string {
  const { variable, methods } = AGENTS[tool]
  if (!Object.hasOwn(methods, method)) throw new Error('Pick how to sign in.')
  const run = [`${variable}=${posixQuote(folder)}`, tool, methods[method]!.args].filter(Boolean).join(' ')
  return tool === 'claude' ? run : `mkdir -p ${posixQuote(folder)} && ${run}`
}

/** `~` and `~/...` as a full path. */
export const expandHome = (folder: string, home: string) => (folder === '~' || /^~[\\/]/.test(folder) ? path.join(home, folder.slice(2)) : folder)

/** Where a new profile goes and what signs it in. The form shows this command and adding the profile runs it. */
export function signInPlan(home: string, typed: string, method: string, tool: Tool): { folder: string; command: string } {
  const folder = expandHome(typed.trim(), home)
  return { folder, command: signInCommand(folder, method, tool) }
}

/** Starts the sign-in for a profile that has just been saved, and says what happened. It never fails: the profile exists by now. */
export async function finishAdding(name: string, command: string, terminal: { run(command: string): Promise<boolean>; copy(text: string): void; open(): Promise<unknown> }): Promise<string> {
  if (await terminal.run(command).catch(() => false)) return `Added ${name}. Finish signing in from the terminal and browser.`
  terminal.copy(command)
  void terminal.open().catch(() => undefined)
  return `Added ${name}. The sign-in command is copied: paste it in your terminal.`
}

const SERVICE = 'dev.loadout.profile'

function variables(profile: Profile, tool: Tool): [string, string][] {
  const pairs: [string, string | undefined][] = [
    [AGENTS[tool].variable, profile.configDirectory], ['ANTHROPIC_BASE_URL', profile.baseURL], ['ANTHROPIC_MODEL', profile.model],
    ['ANTHROPIC_DEFAULT_OPUS_MODEL', profile.opusModel], ['ANTHROPIC_DEFAULT_SONNET_MODEL', profile.sonnetModel], ['ANTHROPIC_DEFAULT_HAIKU_MODEL', profile.haikuModel],
    ['API_TIMEOUT_MS', profile.timeoutMilliseconds?.toString()],
    ...Object.keys(profile.extraEnvironment).sort().map((key): [string, string] => [key, profile.extraEnvironment[key]!]),
  ]
  return pairs.filter((pair): pair is [string, string] => Boolean(pair[1]))
}

/**
 * Text for the person to copy and run themselves. The key is never in it: on macOS and Linux the shell asks the
 * system's password store for it at launch. Windows has no such tool, so there the person sets the variable.
 */
export function launchCommands(profile: Profile, platform: NodeJS.Platform, tool: Tool = 'claude'): { title: string; command: string; note?: string }[] {
  const pairs = variables(profile, tool)
  const variable = profile.tokenKind === 'apiKey' ? 'ANTHROPIC_API_KEY' : 'ANTHROPIC_AUTH_TOKEN'
  if (platform === 'win32') {
    const names = pairs.map(([name]) => name)
    const set = pairs.map(([name, value]) => `$env:${name} = ${psQuote(value)}; `).join('')
    const clear = names.length ? ` finally { ${names.map(name => `Remove-Item Env:${name} -ErrorAction SilentlyContinue`).join('; ')} }` : ''
    const run = names.length ? `try { ${set}${tool} @args }${clear}` : `${tool} @args`
    const note = profile.tokenKind ? `This profile needs a key. Set ${variable} yourself before you run it: Loadout does not store keys on Windows.` : undefined
    return [
      { title: 'Run it once (PowerShell)', command: `& { ${run} }`, note },
      { title: `Add ${profile.command} to your PowerShell profile`, command: `function ${profile.command} { ${run} }` },
    ]
  }
  const mac = platform === 'darwin'
  const account = profile.id.toUpperCase()
  const parts = pairs.map(([name, value]) => `${name}=${posixQuote(value)}`)
  if (profile.tokenKind) parts.push(`${variable}="$(${mac ? `security find-generic-password -s ${SERVICE} -a ${account} -w` : `secret-tool lookup service ${SERVICE} account ${account}`})"`)
  const run = [...parts, tool].join(' ')
  const label = posixQuote(`Loadout: ${profile.name}`)
  return [
    ...(profile.tokenKind ? [{
      title: 'Save the key, once',
      command: mac ? `security add-generic-password -U -s ${SERVICE} -a ${account} -l ${label} -w` : `secret-tool store --label=${label} service ${SERVICE} account ${account}`,
      note: mac ? 'Your terminal asks for the key and puts it in the Keychain. Loadout never sees it.' : 'Your terminal asks for the key and puts it in your keyring (needs secret-tool). Loadout never sees it.',
    }] : []),
    { title: 'Run it once', command: run },
    { title: `Add ${profile.command} to your shell config`, command: `alias ${profile.command}=${posixQuote(run)}` },
  ]
}
