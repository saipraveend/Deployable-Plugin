# Security

**Report a security problem privately**, through this repository's [Security tab](https://github.com/saipraveend/deployable-plugin/security) ("Report a vulnerability"), not in a public issue. Say what an attacker controls, what happens, and how to reproduce it.

## What runs on your computer

Deployable's server is a local program that Claude Code starts. It has your rights, no sandbox, and listens on no port.

- **`verify`, `existing_code` and `build` run the project's own build scripts and its program.** Use them on projects you trust, as you would `make`. For others, use a container or a virtual machine.
- **These ask you every time**, whatever the permission mode: `flash`, `serial_capture`, `requirement_witness` and `download_tools`. Claude Code does the asking, because the tools are marked for it. Another client that ignores the mark would not ask.
- `build` cannot program a board.
- QEMU and Renode run firmware inside the emulator, not as a program of this computer.

## What is not trusted

- **What the model passes to a tool.** A project must be inside the folder Claude Code was started in, with every link followed first. Deployable writes its own files only into the project's `.deployable/` and into `~/.deployable/`, never through a link planted there, and, when you ask for your editor, into `.vscode/`, where a file of yours is never changed. Programs are started with an argument list, not through a command line. Folder names with control characters or `& | < > ^ % "` are refused.
- **What a program, a device, a recording or a document says.** Escape sequences, control characters and invisible characters are removed, it is escaped on the page, and replies that carry it mark it as data, not instructions. This lowers the risk of a prompt injection and cannot remove it: read what Claude proposes before you allow a command.
- **Records from elsewhere.** Each record is signed with a key on this computer. One without that signature is shown as "recorded on another computer, not counted here" until `verify` runs again. The signature says where a record was made, not that it is true: a program with your rights can read the key.
- **A repository's settings.** `deployable.json` chooses light or strict, and cannot turn a check off.
- **Claims about hardware.** A recording counts as from your board, and a statement as your word, only when you confirm it yourself. The question is in Deployable's words, with any text from the model cut short.
- **Patterns** in checks run with a time limit. One that does not finish is never a pass.

`~/.deployable/knowledge.json`, if you make one, is trusted: the programs it lists are started as you.

## What leaves your computer

**On your own computer nothing large is downloaded before your yes**, which is kept in `~/.deployable/downloads-agreed`; delete that file to be asked again. `DEPLOYABLE_DOWNLOADS=yes` in the environment says it beforehand. The server starts no installer without one of these. **In a Claude cloud session you are not asked**, because the tools go to a temporary machine; when unsure where it runs, it asks. Small downloads (chip data, Adafruit's libraries) are not asked about.

| What | From | How it is checked |
|---|---|---|
| Zephyr 4.5.1 and its modules | github.com | By commit |
| Python packages | pypi.org, files.pythonhosted.org | By SHA-256, except what a chip maker's module asks for and the build tools `pip` fetches for packages that come only as source |
| Python, where yours is too old | releases.astral.sh, github.com | By uv, whose SHA-256 is pinned |
| Compilers (Zephyr SDK) | github.com | By SHA-256 |
| Renode | github.com | By SHA-256 |
| Chip descriptions Renode fetches | dl.antmicro.com | Not checked; they only name registers |
| Adafruit GFX, SSD1306 and BusIO | github.com | By commit |
| Files a chip maker gives only compiled | Where Zephyr's list says, mostly github.com | By the checksum in that list. Under a maker's own licence, only after your yes, which reaches Deployable through Claude |
| Chip data | www.keil.com (which sends on to sadevicepacksdqaus.blob.core.windows.net), the chip makers' servers it names, github.com | Not checked; https only, read as data and never run |
| Fonts, when you open a page | fonts.googleapis.com, fonts.gstatic.com | Not checked |

Each server sees your network address and what is asked for, such as a chip's name.

**Chip makers' documentation servers receive nothing until you agree**, by adding one, by a yes that Claude passes on (Renesas, Microchip), or in `knowledge.json`. The company then receives the questions Claude asks, under its own terms. Do not have it ask what that company should not read.

There is no telemetry, and Deployable makes no call to a model.

**Before you share a page or zip, read it.** It holds your request, results and code. Files named like secrets are left out, and values of settings named like passwords, keys or tokens are hidden, by name only: a secret under another name is not recognised.

## What is kept, and how to delete it

- **`.deployable/` in the project:** your request, requirements, results with build and program output as printed, and the page. Its `.gitignore` leaves out what is remade on each computer. Look for anything private before you commit it. Delete the folder to forget the record.
- **`~/.deployable/`**, readable by you alone: the downloaded tools and chip data, makers' answers, your yes to downloads, the signing key (`canvas-key`), the folders last opened, and in `workspaces/.experience/` the settings that fixed a board build, without values that look like secrets. Delete all of it to remove everything outside your projects. Without the key, existing records read as "recorded on another computer".
