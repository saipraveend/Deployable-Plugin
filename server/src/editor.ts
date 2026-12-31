/**
 * Going on in the person's own editor: the files that let VS Code (and editors that read the same) build, run, flash
 * and debug the project at once, the steps to open it, and the project as one file where it is on another computer.
 *
 * Only files that are not there yet are written: an editor's settings the person has are theirs.
 */
import { copyFile, lstat, mkdir, readdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { arduinoBoard } from "./build.js";
import { LinkRefused, canvasPath, readRegular, readRegularBytes, writeWhole } from "./safefs.js";
import { crc32 } from "./screen.js";

export type EditorKind = "zephyr" | "arduino" | "platformio" | "other";
export interface EditorAsk {
  kind: EditorKind;
  board?: string;
  /** Zephyr's folder and the tools' folder, where they are Deployable's own in the person's home. */
  ownZephyr: boolean;
  /** The folder name of Deployable's own copy of Zephyr's compilers (zephyr-sdk-1.0.1), where it has one. */
  sdk?: string;
  /** Whether a simulated run has left a program to debug. */
  simulated: boolean;
}

/** The editor files for a project, by their path in it. */
export function editorFiles(a: EditorAsk): Record<string, string> {
  const json = (x: unknown) => `${JSON.stringify(x, null, 2)}\n`;
  const out: Record<string, string> = {};
  if (a.kind === "platformio" || a.kind === "other") {
    if (a.kind === "platformio") out[".vscode/extensions.json"] = json({ recommendations: ["platformio.platformio-ide"] });
    return out;
  }
  if (a.kind === "arduino") {
    const b = arduinoBoard(a.board);
    const cli = (args: string[]) => ({ type: "shell", command: "arduino-cli", args, problemMatcher: ["$gcc"] });
    out[".vscode/extensions.json"] = json({ recommendations: ["ms-vscode.cpptools"] });
    // Arduino.h as Deployable's run has it, so that the editor knows its functions before any core is installed.
    out[".vscode/c_cpp_properties.json"] = json({ version: 4, configurations: [{ name: "Sketch", includePath: ["${workspaceFolder}/**", "${workspaceFolder}/.deployable/sketch/core"], forcedInclude: ["${workspaceFolder}/.deployable/sketch/core/Arduino.h"], cppStandard: "gnu++17" }] });
    out[".vscode/settings.json"] = json({ "files.associations": { "*.ino": "cpp" } });
    out[".vscode/tasks.json"] = json({
      version: "2.0.0",
      ...(b ? {} : { inputs: [{ id: "fqbn", type: "promptString", description: "Your board, as arduino-cli names it", default: "arduino:avr:uno" }] }),
      tasks: [
        { label: "Build", ...cli(["compile", "--fqbn", b?.fqbn ?? "${input:fqbn}", "--export-binaries", "."]), group: { kind: "build", isDefault: true } },
        { label: "Upload to the board", ...cli(["compile", "--upload", "--fqbn", b?.fqbn ?? "${input:fqbn}", "."]) },
        { label: "Which boards are plugged in", ...cli(["board", "list"]) },
      ],
    });
    return out;
  }
  // Zephyr. Deployable's own copy is named by the person's home folder, so the files work for whoever opens them.
  const env = a.ownZephyr
    ? { ZEPHYR_BASE: "${userHome}/.deployable/zephyr/ws/zephyr", PATH: "${userHome}/.deployable/zephyr/venv/bin:${env:PATH}", ...(a.sdk ? { ZEPHYR_TOOLCHAIN_VARIANT: "zephyr", ZEPHYR_SDK_INSTALL_DIR: `\${userHome}/.deployable/zephyr/${a.sdk}` } : {}) }
    : undefined;
  const west = (args: string[]) => ({ type: "shell", command: "west", args, options: { cwd: env ? env.ZEPHYR_BASE : "${env:ZEPHYR_BASE}", ...(env ? { env } : {}) }, problemMatcher: ["$gcc"] });
  const board = a.board ?? "${input:board}";
  const build = ["build", "-b", board, "-d", "${workspaceFolder}/build", "${workspaceFolder}"];
  out[".vscode/extensions.json"] = json({ recommendations: ["ms-vscode.cpptools"] });
  out[".vscode/settings.json"] = json({ "C_Cpp.default.compileCommands": "${workspaceFolder}/build/compile_commands.json", "files.associations": { "*.overlay": "dts", "*.dtsi": "dts", "prj.conf": "properties" }, "cmake.configureOnOpen": false });
  out[".vscode/tasks.json"] = json({
    version: "2.0.0",
    ...(a.board ? {} : { inputs: [{ id: "board", type: "promptString", description: "Your board, as Zephyr names it", default: "rpi_pico" }] }),
    tasks: [
      { label: "Build", ...west(build), group: { kind: "build", isDefault: true } },
      { label: "Build from scratch", ...west([...build.slice(0, 1), "-p", "always", ...build.slice(1)]) },
      { label: "Flash the board", ...west(["flash", "-d", "${workspaceFolder}/build"]), dependsOn: "Build" },
      { label: "Debug on the board", ...west(["debug", "-d", "${workspaceFolder}/build"]), dependsOn: "Build" },
      { label: "Settings menu", ...west(["build", "-t", "menuconfig", "-d", "${workspaceFolder}/build"]) },
    ],
  });
  if (a.simulated) out[".vscode/launch.json"] = json({
    version: "0.2.0",
    configurations: [{ name: "Step through on pretend pins (Linux)", type: "cppdbg", request: "launch", MIMode: "gdb", program: "${workspaceFolder}/.deployable/sim-build/zephyr/zephyr.exe", args: ["-stop_at=30"], cwd: "${workspaceFolder}" }],
  });
  return out;
}

/** Writes the files that are not there yet. A folder reached through a link is not written to. */
export async function writeEditorFiles(dir: string, files: Record<string, string>): Promise<{ written: string[]; kept: string[] }> {
  const written: string[] = [], kept: string[] = [];
  for (const [rel, text] of Object.entries(files)) {
    const at = path.join(dir, rel);
    if (await lstat(at).catch(() => undefined)) { kept.push(rel); continue; }
    const folder = path.dirname(at);
    await mkdir(folder).catch((e: NodeJS.ErrnoException) => { if (e.code !== "EEXIST") throw e; });
    if (!(await lstat(folder)).isDirectory()) throw new LinkRefused(`${path.relative(dir, folder)} in this project is a link or a file, not a folder, so Deployable does not write there.`);
    await writeWhole(at, text);
    written.push(rel);
  }
  return { written, kept };
}

/** How the person opens it, for the editor their project is most at home in. */
export function openSteps(a: EditorAsk, name: string): string {
  if (a.kind === "arduino") return `Arduino IDE: File > Open, choose ${name}/${name}.ino, pick the board and port at the top, press Upload.\nVS Code: File > Open Folder, choose ${name}; accept the recommended extension; Terminal > Run Task > Upload to the board (needs arduino-cli).`;
  if (a.kind === "platformio") return `VS Code: File > Open Folder, choose ${name}; accept the recommended PlatformIO extension; press the arrow in the bottom bar to upload.`;
  if (a.kind === "zephyr") return `VS Code: File > Open Folder, choose ${name}; accept the recommended extension; press Ctrl+Shift+B (Cmd+Shift+B on a Mac) to build; Terminal > Run Task > Flash the board.\nCLion: open the folder as a CMake project. Vim, Emacs, Zed and others with clangd: build once, then point clangd at build/compile_commands.json.`;
  return `Open the folder ${name} in the editor or IDE the project was made with; its own build files are unchanged.`;
}

// ── The project as one file ─────────────────────────────────────────────────────────────────────────────────────

const LEAVE = /^(?:build.*|\.deployable|\.git|\.pio|node_modules|target|managed_components|twister-out.*|__pycache__|\.env.*|.*\.(?:pem|key))$/;

/** A zip of the project's own files (no build output, no record, no key files), kept in .deployable for sending. `more`: files to add, such as the firmware; `as`: the zip's own name. */
export async function zipProject(dir: string, name: string, more: { rel: string; file: string }[] = [], as = name): Promise<{ file: string; count: number } | undefined> {
  const files: { rel: string; data: Buffer }[] = [];
  let total = 0;
  const walk = async (rel: string, depth: number): Promise<void> => {
    for (const it of (await readdir(path.join(dir, rel), { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
      if (LEAVE.test(it.name) || files.length > 2000 || total > 40_000_000) continue;
      const r = rel ? `${rel}/${it.name}` : it.name;
      if (it.isDirectory() && depth < 10) await walk(r, depth + 1);
      else if (it.isFile()) { const t = await readRegularBytes(path.join(dir, r), 10 * 1024 * 1024).catch(() => undefined); if (t) { files.push({ rel: r, data: t }); total += t.length; } }
    }
  };
  await walk("", 0);
  if (!files.length) return undefined;
  for (const m of more) { const t = await readRegularBytes(m.file, 32 * 1024 * 1024).catch(() => undefined); if (t && !files.some((f) => f.rel === m.rel)) files.push({ rel: m.rel, data: t }); }
  const at = await canvasPath(dir, `${as}.zip`);
  await writeWhole(at, zipOf(files.map((f) => ({ name: `${name}/${f.rel}`, data: f.data }))));
  return { file: at, count: files.length };
}

/** A zip archive with its files stored as they are. */
export function zipOf(files: { name: string; data: Buffer }[]): Buffer {
  const parts: Buffer[] = [], list: Buffer[] = [];
  let at = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, "utf8");
    const common = Buffer.alloc(26);
    common.writeUInt16LE(20, 0); common.writeUInt16LE(0x0800, 2); // names in UTF-8
    common.writeUInt16LE(0, 4); common.writeUInt16LE(0, 6); common.writeUInt16LE(0x21, 8); // stored; 1 January 1980
    common.writeUInt32LE(crc32(f.data), 10); common.writeUInt32LE(f.data.length, 14); common.writeUInt32LE(f.data.length, 18);
    common.writeUInt16LE(name.length, 22);
    parts.push(Buffer.from([0x50, 0x4b, 3, 4]), common, name, f.data);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(at, 10);
    list.push(Buffer.from([0x50, 0x4b, 1, 2, 20, 0]), common, tail, name);
    at += 30 + name.length + f.data.length;
  }
  const dir = Buffer.concat(list);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, dir, end]);
}

// ── A board in its USB bootloader ───────────────────────────────────────────────────────────────────────────────

/** The USB drives of boards waiting in a UF2 bootloader: each has INFO_UF2.TXT, which names the board. */
export async function uf2Drives(roots?: string[]): Promise<{ at: string; id: string }[]> {
  const user = os.userInfo().username;
  const out: { at: string; id: string }[] = [];
  for (const root of roots ?? ["/Volumes", `/media/${user}`, `/run/media/${user}`, "/media", "/mnt"]) {
    for (const n of await readdir(root).catch(() => [])) {
      const at = path.join(root, n);
      const info = await readRegular(path.join(at, "INFO_UF2.TXT"), 4096).catch(() => undefined);
      if (info) out.push({ at, id: /^Board-ID:\s*(\S+)/im.exec(info)?.[1] ?? n });
    }
  }
  return out;
}

/** Copies a UF2 file onto the one waiting board. A string says why not; undefined: no board is waiting. */
export async function copyToDrive(uf2: string, expected: string | undefined, roots?: string[]): Promise<{ id: string; at: string } | string | undefined> {
  const drives = await uf2Drives(roots);
  if (!drives.length) return undefined;
  if (drives.length > 1) return `Two or more boards are waiting in their USB bootloaders (${drives.map((d) => `${d.id} at ${d.at}`).join(", ")}). Ask the person to unplug all but the one to program.`;
  const d = drives[0]!;
  if (expected && d.id.toLowerCase() !== expected.toLowerCase()) return `The board waiting in its USB bootloader says it is ${d.id}, and this firmware is for ${expected}. Nothing was copied. Ask the person which board they have; if it is another one, build for that.`;
  await copyFile(uf2, path.join(d.at, "firmware.uf2"));
  return d;
}
