<div align="center">

<img src="docs/images/loadout-icon.svg" alt="Loadout" width="120" height="120">

# Loadout

**See which Claude Code skills can run code on your computer.**

Loadout checks the skills you already have and shows you why, usually with the exact line.
It also shows everything else Claude Code loads, and lets you change it safely.

[![CI](https://github.com/hussein-elgammal/loadout/actions/workflows/ci.yml/badge.svg)](https://github.com/hussein-elgammal/loadout/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-7c5cff.svg)](LICENSE)
![Platforms](https://img.shields.io/badge/macOS%20%C2%B7%20Windows%20%C2%B7%20Linux-lightgrey)
![Local only](https://img.shields.io/badge/runs-locally%2C%20no%20account-12b48b.svg)
[![Follow on X](https://img.shields.io/badge/follow-%40Husein__Elgamal-000000?logo=x&logoColor=white)](https://x.com/Husein_Elgamal)
[![Sponsor](https://img.shields.io/badge/sponsor-PayPal-0070ba.svg)](https://www.paypal.me/HusseinElgammal24)

[Website](https://loadout-app.pages.dev) &nbsp;·&nbsp;
[Download](#download) &nbsp;·&nbsp;
[What's new](#whats-new) &nbsp;·&nbsp;
[Video guide](#video-guide) &nbsp;·&nbsp;
[Features](#features) &nbsp;·&nbsp;
[Supported agents](#supported-agents) &nbsp;·&nbsp;
[Build from source](#build-from-source) &nbsp;·&nbsp;
[Safety](#safety) &nbsp;·&nbsp;
[FAQ](#faq) &nbsp;·&nbsp;
[Contributing](CONTRIBUTING.md)

<br>

<img src="docs/images/project.png" alt="Loadout showing the skills, agents and MCP servers one project loads" width="880">

<sub>Made-up demo projects. Nothing here is real data.</sub>

</div>

<br>

## Find the skill that runs code

A skill looks like a page of text, but it can hold a hook that runs a command on your computer. Loadout reads what is
**already installed**, in Global and in every project it has loaded, and marks what runs code.

<div align="center">
<img src="docs/images/runs-code.png" alt="A skill called formatter, marked because line 9 downloads a script and runs it" width="520">
</div>

Open **Installed** and press **Runs code** to see only those. It looks for:

- Hooks, and commands that run as soon as a skill or command is used
- Commands that download something and run it straight away, such as `curl … | sh`, also in the files beside a skill
- Shell commands approved in advance, and changes to when Claude Code asks for your permission
- Compiled programs, and server settings that run a command

Scripts in a skill and local MCP servers are common, so those get a quieter label. Loadout only reads the files. It never
runs them and sends nothing anywhere. It looks for known patterns, so it can miss things: a skill can also ask Claude to
do something harmful in plain words. Read a skill before you trust it.

## Why Loadout

**Know what your coding agent is carrying.** Your coding agents pick up skills, agents, MCP servers and memory from
folders you never open: your home folder, each project, plugins, and the notes the agent saves for itself. Add a few
things a week and, six months later, you cannot say what is loaded, why a skill behaves differently in one project
than another, or what a downloaded skill can run.

Loadout puts all of it in one window and answers the questions a list of files cannot:

- **Which one wins?** When a personal skill and a project skill share a name, Loadout applies Claude Code's priority
  rules and marks each item as in use, overridden or switched off, and says why.
- **What does it cost?** About how much of the context window is spent before you type anything, and by which item.
- **What can run code?** It checks the skills, agents, commands, servers and plugins you already have, and anything you
  import, and shows you the line where it can.
- **Can I undo that?** Every change shows the exact files it will touch first, and is saved in History.

It is a manager for your setup. It is not a terminal and not a proxy: you keep using your agents the way you do now.

## What's new

### 0.3.0 (December 2026)

- **A Changed label** on a skill, agent, command or plugin whose files are different from when you last reviewed it
- **What changed** names every changed file and shows new lines in Markdown and scripts, and **Mark as reviewed** clears the label

### 0.2.0 (December 2026)

- **Checks what you already have**, not only new imports: skills, agents, commands, MCP servers and plugins
- **A Runs code button** on the Installed page, and **See why** with the reason and, in most cases, the exact line
- **Flags commands that download something and run it**, such as `curl … | sh`, also when you import
- **Quieter labels** for ordinary scripts, and "Not fully checked" when something could not be read

### 0.1.0 (December 2026)

- The first release: see everything Claude Code loads, and change it safely with a preview and undo

See [all releases](https://github.com/hussein-elgammal/loadout/releases) for the files, or [What's new](https://loadout-app.pages.dev/whats-new) with pictures.
To hear about new versions, press **Watch → Custom → Releases** at the top of this page.

## Video guide

New to Loadout? This 8-minute video shows the whole app, step by step.

<div align="center">
<a href="https://youtu.be/CfH3udaCEEI"><img src="docs/images/video-guide.jpg" alt="Watch the Loadout video guide on YouTube" width="720"></a>
</div>

Or jump to the part you need:

| Time | Part | What you will learn |
|---|---|---|
| [1:31](https://youtu.be/CfH3udaCEEI?t=91) | **See what's loaded** | What Claude Code gets in a project, and which copy wins |
| [2:10](https://youtu.be/CfH3udaCEEI?t=130) | **Everything installed** | Find anything you have, and where it lives |
| [2:45](https://youtu.be/CfH3udaCEEI?t=165) | **What it costs in context** | How much space your setup uses before you type |
| [3:09](https://youtu.be/CfH3udaCEEI?t=189) | **Move things around** | Copy, move or link a skill between projects |
| [3:46](https://youtu.be/CfH3udaCEEI?t=226) | **Turn things off** | Keep a skill for yourself, or switch it off |
| [4:10](https://youtu.be/CfH3udaCEEI?t=250) | **Undo a mistake** | Bring back something you removed |
| [4:27](https://youtu.be/CfH3udaCEEI?t=267) | **Import safely** | Catch a hidden command in a zip before you import it |
| [5:27](https://youtu.be/CfH3udaCEEI?t=327) | **Marketplace** | Find a plugin and choose where it goes |
| [5:59](https://youtu.be/CfH3udaCEEI?t=359) | **Memories and sessions** | Read what Claude saved, and resume an old session |
| [6:28](https://youtu.be/CfH3udaCEEI?t=388) | **Profiles** | Keep work and personal accounts apart |

## See what changed in a skill

A skill can be clean when you add it and pick up a new command on the next `git pull`. Loadout remembers how each skill,
agent, command and plugin looked when it first saw it, and marks it **Changed** when the files are different.

<div align="center">
<img src="docs/images/what-changed.png" alt="A skill called release-notes with two new lines, one of which downloads a script and runs it" width="520">
</div>

Press **What changed** to see every changed file, with the new lines in Markdown and scripts. **Mark as reviewed** clears
the label until the next change. Loadout keeps fingerprints and not your text, only on your computer, so it cannot show
lines that were taken out. It checks when you open it, come back to it or press Refresh.

## Features

| Feature | What it does |
|---|---|
| **See what loads** | Global and per-project pages with search, filters by kind, and a button to open the file. |
| **Know the cost** | A token estimate for the start of every session, and for each item. |
| **Move things around** | Copy, move or link skills, agents, commands and MCP servers between accounts, projects and the Library. |
| **Turn things off** | Four access levels for a skill (on, name only, you only, off). Switch plugins, agents and servers off, or remove them. |
| **Undo** | History keeps what undo needs. Undo refuses if you have edited the result since. |
| **The Library** | A shelf your agent does not load. Park things there and install them into the projects that need them. |
| **Find what runs code** | Checks everything already installed, not only new imports, and shows the file and line. |
| **See what changed** | Marks a skill, agent, command or plugin that changed since you last reviewed it, for example after a `git pull`, and shows the new lines. |
| **Import safely** | Read a zip or folder before importing it. Anything that runs code starts unticked. Settings and hooks are never imported. |
| **Installed** | Every skill, agent, command, MCP server and plugin in one list, with where each one lives and which are only in projects. |
| **Marketplace** | Browse any GitHub plugin list, pick Global and any projects, then copy the install commands or have your terminal run them after you confirm. Claude Code does the installing. |
| **Profiles** | Separate logins for personal, work or a client, each with its own sessions and history, in one switcher. |
| **Memories and sessions** | Read what Claude Code saved for a project, find an old conversation and copy the command that resumes it. |

<div align="center">
<img src="docs/images/copy.png" alt="Copying a skill to another project, with the destination chosen" width="430">
&nbsp;
<img src="docs/images/import.png" alt="Importing a zip: one skill is flagged Runs code and left unticked" width="430">
<br><br>
<img src="docs/images/installed.png" alt="The Installed page: every skill and agent in one list, with where each one lives" width="880">
</div>

## Supported agents

Loadout is built for **Claude Code**. A read-only view of DeepSeek Harness is included too.

Codex and Gemini CLI are planned. Reading what they load, separate profiles, switching, removing and copying between
setups are on the [roadmap](#roadmap).

## Download

The latest version is **0.3.0**. All files and checksums are on the [releases page](https://github.com/hussein-elgammal/loadout/releases/latest).

| System | Most computers | Other |
|---|---|---|
| **macOS** | [Apple Silicon (M1 and later)](https://github.com/hussein-elgammal/loadout/releases/download/v0.3.0/Loadout-0.3.0-mac-arm64.dmg) | [Intel](https://github.com/hussein-elgammal/loadout/releases/download/v0.3.0/Loadout-0.3.0-mac-x64.dmg) |
| **Windows** | [64-bit](https://github.com/hussein-elgammal/loadout/releases/download/v0.3.0/Loadout-0.3.0-win-x64.zip) | [ARM](https://github.com/hussein-elgammal/loadout/releases/download/v0.3.0/Loadout-0.3.0-win-arm64.zip) |
| **Linux** | [64-bit](https://github.com/hussein-elgammal/loadout/releases/download/v0.3.0/Loadout-0.3.0-linux-x64.tar.gz) | [ARM](https://github.com/hussein-elgammal/loadout/releases/download/v0.3.0/Loadout-0.3.0-linux-arm64.tar.gz) |

These builds are not signed by Apple or Microsoft yet, so your system warns you the first time:

- **macOS:** drag Loadout to Applications and open it once. When macOS blocks it, go to **System Settings → Privacy & Security**
  and press **Open Anyway**.
- **Windows:** unzip the folder and run `Loadout.exe`. If SmartScreen appears, press **More info → Run anyway**.
- **Linux:** unpack the archive and run `./loadout`. If it reports a sandbox error, run
  `sudo chown root chrome-sandbox && sudo chmod 4755 chrome-sandbox` in that folder once.

Loadout does not update itself. To update, download the new version and replace the old one. See [What's new](#whats-new).

## Build from source

You need Node 24 or newer.

```bash
git clone https://github.com/hussein-elgammal/loadout.git
cd loadout
npm install
npm start
```

From source, you can try it on a fake home folder without touching your real setup:

```bash
LOADOUT_HOME=/path/to/a/fake/home npm start
```

Build the app for your own platform with `npm run pack:mac`, `npm run pack:win` or `npm run pack:linux`.

## Safety

Your agent config holds API keys and can run code, so Loadout is strict about what it does.

- **Nothing changes until you confirm.** Before writing, it re-checks that nothing changed since the preview.
- **Secrets stay hidden.** MCP server env values, arguments and headers are never displayed, previewed or copied into a
  command. They are not copied into a shared `.mcp.json` unless you confirm, and become `${NAME}` references in the Library.
- **Imports are not run.** Importing only copies files into the Library. Skills with links, or over 2,000 files or 50 MB, are not copied.
- **Plugins are not downloaded by Loadout.** The Marketplace only reads lists. "Run in Terminal" (macOS) opens your own terminal and runs the commands you can see, only after you confirm; Claude Code does the downloading.
- **No account, no analytics, no proxy.** Your agents keep talking to their models directly, and Loadout stores no keys.
  The only thing it fetches from the internet is a marketplace list from GitHub, and only while that page is open.

Found a vulnerability? Please do not open a public issue. See [CONTRIBUTING.md](CONTRIBUTING.md#reporting-a-security-problem).

## FAQ

<details>
<summary><b>Does it change my agent's config?</b></summary>

Only when you press Apply on a change you have previewed, and only for Claude Code. DeepSeek Harness is read-only. Every
change can be undone from History, and Undo refuses if the file was edited again since.
</details>

<details>
<summary><b>Does it send anything about my setup anywhere?</b></summary>

No. It has no account, no analytics and no server. The one network request is reading a public marketplace list from GitHub.
</details>

<details>
<summary><b>Can I try it without risking my real setup?</b></summary>

Yes. <a href="#build-from-source">Run it from source</a> with <code>LOADOUT_HOME</code> pointed at an empty or copied folder and it will use that instead of your home folder.
</details>

<details>
<summary><b>Why does my system warn me when I open it?</b></summary>

The app is not signed or notarized by Apple yet, and the Windows build is unsigned. See <a href="#download">Download</a> for how to
open it, compare the file with the checksums on the releases page, or build it from source.
</details>

## Roadmap

Done:
- [x] Global and project views with Claude Code's priority rules
- [x] Copy, move, link, switch off and remove, with undo
- [x] Library, safe import and marketplaces
- [x] Checking what is already installed for code that runs
- [x] Memories and sessions
- [x] Showing what changed since you last reviewed it
- [x] Profiles for Claude Code

Next:
- [ ] Codex: see what it loads, profiles, switch and remove things, copy between setups
- [ ] Gemini CLI: the same
- [ ] Sessions, Library and marketplaces for Codex and Gemini CLI
- [ ] Sign and notarize the Mac version with Apple, and sign the Windows installer
- [ ] Summarizing sessions with a model (opt-in, since it needs a model)

## Contributing

Bug reports and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) first. The main rule: tests use a fake
home folder and never real config, session logs or keys.

## Author

Made by **Hussein Elgammal**, a software engineer.

**Follow me on X for updates, and sponsor the project if it saves you time:**

<p>
  <a href="https://github.com/hussein-elgammal"><img src="https://img.shields.io/badge/-%20-181717?style=for-the-badge&logo=github&logoColor=white" alt="GitHub" height="40"></a>
  <a href="https://www.linkedin.com/in/husseinelgammal/"><img src="docs/images/linkedin.svg" alt="LinkedIn" height="40"></a>
  <a href="https://www.youtube.com/@husseinElgammal24"><img src="https://img.shields.io/badge/-%20-FF0000?style=for-the-badge&logo=youtube&logoColor=white" alt="YouTube" height="40"></a>
  <a href="https://x.com/Husein_Elgamal"><img src="https://img.shields.io/badge/-%20-000000?style=for-the-badge&logo=x&logoColor=white" alt="X" height="40"></a>
  <a href="https://hashnode.com/@husseinelgammal"><img src="https://img.shields.io/badge/-%20-2962FF?style=for-the-badge&logo=hashnode&logoColor=white" alt="Hashnode" height="40"></a>
  <a href="https://www.paypal.me/HusseinElgammal24"><img src="https://img.shields.io/badge/-%20-0070BA?style=for-the-badge&logo=paypal&logoColor=white" alt="PayPal" height="40"></a>
</p>

## License

[MIT](LICENSE). The name "Loadout" and the Pip logo are not covered by the license: please use a different name and
logo for a fork you distribute.

Loadout is an independent project. It is not made or endorsed by Anthropic. Claude Code belongs
to its owners.
