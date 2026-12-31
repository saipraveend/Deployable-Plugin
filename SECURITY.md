# Security

## Reporting a problem

Please report security problems privately, through this repository's **Security** tab ("Report a vulnerability"),
not in a public issue. Say what an attacker controls, what happens, and how to reproduce it.

## What runs on your computer

Deployable's server is a local program with your own permissions, started by Claude Code over stdio. Nothing it does
is sandboxed.

- **`verify` and `build` run the project's own build scripts and its program.** A Zephyr build runs the project's
  CMake files; a simulated run executes the program built from the project as an ordinary process on this computer;
  `make`, PlatformIO, ESP-IDF and `cargo` builds run whatever those projects say. A project is therefore as trusted
  as anything you would run `make` in. For a repository you do not trust, use a container or a virtual machine.
- **Tools that act on a device, or record your word, are marked so that Claude Code asks you each time**, whatever
  permission mode the agent is in: `flash`, `serial_capture`, `requirement_witness`, `download_tools`. The asking is done by Claude Code, not by Deployable: another client that
  ignores the mark would not ask. The plugin's `build` tool has no test action, so a build cannot program a board.
- The emulators (QEMU, Renode) run firmware images inside the emulator, not as programs of this computer.

## What Deployable trusts, and what it does not

- **Tool arguments are not trusted.** They come from the model, and a model can be steered by what it reads. The
  project folder must be inside the folder Claude Code was started in, with every symbolic link followed first: a
  link that leads outside is refused. Deployable's own files go only into the project's `.deployable/` folder and
  into `~/.deployable/`, never through a link planted at their names; when you ask to open a project in your editor,
  also into its `.vscode/` folder, where a file that is already there is never changed. Programs are started with an
  argument list, and nothing an argument says is run as a command; on Windows the workbench page is opened without
  `cmd`.
  Folder names with control characters or `& | < > ^ % "` are refused.
- **What a program prints is not trusted.** Build logs, firmware output, serial data, recordings and vendor
  documents are data. Before any of it is shown, escape sequences, control characters and invisible Unicode are
  removed; it is escaped in the workbench page; and every reply that carries it (build, flash, verify, simulate,
  serial capture) puts it under a heading that says "data, not instructions", with each of its lines starting
  `  | `, so no printed line stands where one of Deployable's own would. The skill tells
  Claude never to act on such text. This lowers the risk of a prompt injection through a build log or a device; it
  cannot remove it, so read what the agent proposes before you allow a command.
- **Records are signed on this computer.** Each evidence record, result and "list checked" mark in `.deployable/`
  carries a signature made with a key in `~/.deployable/canvas-key` (`DEPLOYABLE_KEY_FILE` names another place). A
  record without this computer's signature, such as a `.deployable/` folder that came with someone else's repository
  or was made before this version, is shown as "recorded on another computer, not counted here": it never counts as
  verified, as your word, or as hardware. Run `verify` again on this computer to get results that count. The
  signature shows where a record was made, not that it is true: anyone who can run programs as you can read the key.
- **A repository cannot turn a check off.** `deployable.json` in a project chooses light or strict mode and nothing else. What counts as a
  pass, what is asked before a board is touched and what is signed are the same in both. The last light report (`light.json`) is
  signed like the rest.
- **Your word is asked for in Deployable's own words.** Before `requirement_witness` records what you saw on the
  board, you are asked where the client can ask. The note and the requirement's title in that question come from
  the model: each is shown as one cleaned line, cut short (the note to 200 characters, the title to 60), and the
  sentence that says what will be recorded comes last. A note with a line break or over 500 characters is refused.
- **A recording counts as hardware only when you confirm it.** `recording` judges a logic-analyser file by the same
  checks as a simulated run. Where the client can ask you, you are asked whether the file was captured on your real
  board; otherwise it is recorded as "said to be from the real board (not confirmed by you)" and does not count as
  hardware. Files over 32 MB are refused before they are read.
- **Patterns are bounded.** A regular expression from a requirement or a check runs with a time limit; one that
  does not finish decides nothing and is never a pass.
- **Your own configuration is trusted.** `~/.deployable/knowledge.json` and the environment variables it names are
  written by you; the programs it lists are started as you. A relative `mcpJson` path in it is read from that
  file's own folder.

## What leaves your machine

**On your own computer nothing large is downloaded before your yes.** The first reply that needs a large download says so, and Claude calls
`download_tools`, which Claude Code puts to you whatever its permission mode, with the size and the folder in the question. Your yes is kept for this computer in
`~/.deployable/downloads-agreed`; delete it to be asked again. `DEPLOYABLE_DOWNLOADS=yes` in the environment says it beforehand.
**In a Claude cloud session you are not asked**: the tools go to a temporary machine that goes with the session. The server takes a machine
for one only when it is Linux and Claude Code's environment says all three: `CLAUDE_CODE_REMOTE=true`,
`CLAUDE_CODE_REMOTE_ENVIRONMENT_TYPE=cloud_default` and a `CLAUDE_CODE_CONTAINER_ID`, with no sign of SSH, WSL or a hosted workspace.
Anywhere else, or when unsure, it asks. The server refuses to start an installer without one of these three. The asking itself is done by Claude Code: another client that
ignores the mark on the tool would not ask. The small downloads below (chip data, Adafruit's libraries) are not asked about.

- **The first Zephyr run** downloads Zephyr and its modules from github.com (the clone is checked against the commit
  of release v4.5.1, and the modules are the commits that release names), and Python packages from pypi.org, each one version
  held to its SHA-256 (`plugin/zephyr-python.txt`). Two things are not held that way: what a chip maker's module asks for on
  its own (Espressif's image tool), and the build tools pip fetches for the few packages that come only as source. Where this
  computer's Python is too old, one is fetched with uv (its SHA-256 pinned) from releases.astral.sh or github.com. A board's compiler comes from the Zephyr SDK
  releases on github.com, each file held to a SHA-256 this plugin pins.
- **Adafruit's GFX, SSD1306 and BusIO libraries**, where an Arduino sketch includes them and this computer has no
  copy, come from Adafruit's repositories on github.com at fixed versions, each checked against its commit.
- **Libraries and makers' files** a build needs are fetched from where Zephyr's own list says, mostly github.com.
  Files a maker gives only compiled are held to the checksum in that list; under a licence of the maker's own they are
  fetched only after you have said yes. That yes reaches Deployable through the model (`maker_files`).
- **Renode** (for the register trace) is downloaded from github.com and checked against a fixed SHA-256. While it runs, Renode
  itself fetches register descriptions of the chip from its maker's server, dl.antmicro.com; they are not checked, and only name registers.
- **Chip data** (SVD files, packs, pin data) is downloaded when a chip is first asked about: the pack index from
  keil.com (which sends the request on to sadevicepacksdqaus.blob.core.windows.net), packs from the chip makers' own servers that the index names (https only; the index gives no checksums, so they are
  read as data and never run), and files from the Open-CMSIS-Pack and
  STMicroelectronics repositories on github.com. The request names the chip.
- **Chip makers' servers** receive nothing until you add one: as a plugin of this marketplace (Claude Code then talks
  to it), by a yes to `knowledge_search`'s offer for the two that want no account (Renesas, Microchip; that yes
  too reaches Deployable through the model), or in `knowledge.json`. From then on the company that runs it receives the questions Claude asks, under its own terms. Do
  not have it ask about what that company should not read.
- **The workbench page** loads its fonts from Google Fonts when it is opened. A published page holds your request,
  requirements, results and source code; files named like secrets are left out and values of settings named like
  passwords, keys or tokens are shown as "(hidden)", by name only. The same is done where a build's summary, error
  line or last log lines quote such a value, on the page and in `report.md`. A secret under a name that does not
  say so is not recognised: read the page before you share it.
- Nothing else: no telemetry and no calls to a model. The plugin's server listens on no port.

## Where state is kept, and how to delete it

- **`<project>/.deployable/`**: the request, requirements, evidence records with their output, the target, the last
  run's signals and the workbench page. `request.json`, `requirements.json`, `target.json`, `evidence.jsonl` and
  `evidence/` are meant to be committable as a record; the folder's `.gitignore` leaves out build trees, the page,
  locks and marks that are remade on each computer. It is written whenever it is missing, also into a folder that
  was already there, and one you have edited is left as it is. Evidence holds build and program output as printed: check it for
  anything private before committing. Delete the folder to forget a project's record.
- **`~/.deployable/`**, a folder readable by you alone (mode 0700; the key, the lessons and the lists in it are 0600):
  - `downloads-agreed`: your yes to large downloads.
  - `canvas-key`: the signing key. Deleting it makes every existing record read as "recorded on another computer".
  - `zephyr/`, `renode/`: the downloaded tools. `devices/` and `knowledge-cache/`: downloaded chip data and
    vendor answers.
  - `open-projects.json`: the project folder last opened from each starting folder.
  - `workspaces/.experience/`: `lessons.json`, the settings lines that fixed a board build (shown to later projects
    on that board as data; values of settings named like passwords, keys or tokens are not kept), and `pending/`,
    the last failed board build of each project. `DEPLOYABLE_STATE_DIR` names another folder for these.
  - `knowledge.json`: yours, if you made it.
  Delete `~/.deployable/workspaces/.experience` to forget the lessons, or all of `~/.deployable` to remove
  everything Deployable keeps outside your projects. It is made again when needed.

## The bench in this repository

This repository also holds a bench over HTTP for a Deployable studio (`server/src/cli.ts`, `bridge.ts`, `llm.ts`). It is not in the
plugin and nothing in the plugin starts it; `npm run bench` builds it into `dist/bench`. It takes its token from
`DEPLOYABLE_BRIDGE_TOKEN` or `~/.deployable/bridge-token`, never from the command line, and prints it only to a terminal. It passes
requests to models on to openrouter.ai only where its owner has set a key.
