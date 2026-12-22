import { posixQuote, psQuote } from './shell'
import type { Account } from './types'

/** Names go into a command the user will paste, so anything unusual is refused rather than escaped. */
const SAFE = /^[A-Za-z0-9._@:/-]+$/

/** `claude …` for one account, written for the user's shell. Returns undefined when it cannot be pasted safely. */
export function claudeCommand(args: string[], account: Account, platform: NodeJS.Platform, project?: string): string | undefined {
  if (!args.every(arg => SAFE.test(arg) && !arg.startsWith('@'))) return undefined
  if ([project, account.folder].some(text => text && /[\x00-\x1f\x7f‘’‚‛]/.test(text))) return undefined
  const command = `claude ${args.join(' ')}`
  if (platform === 'win32') {
    // PowerShell: a quote inside single quotes is doubled. The variable is removed so it does not linger in the window.
    const run = (account.folder ? [`$env:CLAUDE_CONFIG_DIR=${psQuote(account.folder)}`, command, 'Remove-Item Env:CLAUDE_CONFIG_DIR'] : [command]).join('; ')
    // `if ($?)` is the PowerShell counterpart of `cd … &&` below: nothing runs in the wrong folder.
    return project ? `Set-Location -LiteralPath ${psQuote(project)}; if ($?) { ${run} }` : run
  }
  const prefix = project ? `cd ${posixQuote(project)} && ` : ''
  const env = account.folder ? `CLAUDE_CONFIG_DIR=${posixQuote(account.folder)} ` : ''
  return prefix + env + command
}
