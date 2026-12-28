import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { copyToDrive, editorFiles, writeEditorFiles, zipProject } from "./editor.js";

const temp = () => mkdtemp(path.join(os.tmpdir(), "editor-"));

describe("going on in an editor", () => {
  it("writes files that name the person's home folder, not this computer's", () => {
    const f = editorFiles({ kind: "zephyr", board: "rpi_pico", ownZephyr: true, sdk: "zephyr-sdk-1.0.1", simulated: true });
    const all = Object.values(f).join("");
    expect(all).not.toContain(os.homedir());
    const tasks = JSON.parse(f[".vscode/tasks.json"]!) as { tasks: { label: string; args: string[]; options: { env: Record<string, string> } }[] };
    expect(tasks.tasks[0]).toMatchObject({ label: "Build", args: ["build", "-b", "rpi_pico", "-d", "${workspaceFolder}/build", "${workspaceFolder}"], options: { env: { ZEPHYR_SDK_INSTALL_DIR: "${userHome}/.deployable/zephyr/zephyr-sdk-1.0.1" } } });
    expect(f[".vscode/launch.json"]).toContain("zephyr.exe");
  });
  it("asks for the board where none is named", () => {
    expect(editorFiles({ kind: "zephyr", ownZephyr: false, simulated: false })[".vscode/tasks.json"]).toContain("${input:board}");
    expect(editorFiles({ kind: "arduino", board: "uno", ownZephyr: false, simulated: false })[".vscode/tasks.json"]).toContain("arduino:avr:uno");
  });
  it("leaves a file the person has as it is, and does not write through a link", async () => {
    const dir = await temp(), away = await temp();
    await mkdir(path.join(dir, ".vscode"));
    await writeFile(path.join(dir, ".vscode/settings.json"), "mine");
    expect(await writeEditorFiles(dir, { ".vscode/settings.json": "x", ".vscode/tasks.json": "y" })).toEqual({ written: [".vscode/tasks.json"], kept: [".vscode/settings.json"] });
    expect(await readFile(path.join(dir, ".vscode/settings.json"), "utf8")).toBe("mine");
    const linked = await temp();
    await symlink(away, path.join(linked, ".vscode"));
    await expect(writeEditorFiles(linked, { ".vscode/tasks.json": "y" })).rejects.toThrow(/link/);
  });
  it("puts the project's own files in one zip, without build output or keys", async () => {
    const dir = await temp();
    await mkdir(path.join(dir, "src")); await mkdir(path.join(dir, "build"));
    await writeFile(path.join(dir, "src/main.c"), "int main;\n"); await writeFile(path.join(dir, "build/x.o"), "o"); await writeFile(path.join(dir, ".env"), "K=1");
    const z = await zipProject(dir, "lamp");
    expect(z?.count).toBe(1);
    const out = execFileSync("python3", ["-I", "-c", "import sys,zipfile;z=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None;print(z.namelist(),z.read('lamp/src/main.c'))", z!.file], { encoding: "utf8" });
    expect(out.trim()).toBe("['lamp/src/main.c'] b'int main;\\n'");
  });
});

describe("a board waiting in its USB bootloader", () => {
  const drive = async (...ids: string[]) => { const root = await temp(); for (const id of ids) { await mkdir(path.join(root, id)); await writeFile(path.join(root, id, "INFO_UF2.TXT"), `UF2 Bootloader v3.0\nModel: x\nBoard-ID: ${id}\n`); } return root; };
  it("takes the file as a copy onto its drive", async () => {
    const root = await drive("RPI-RP2"), uf2 = path.join(await temp(), "zephyr.uf2");
    await writeFile(uf2, "UF2");
    expect(await copyToDrive(uf2, "RPI-RP2", [root])).toEqual({ id: "RPI-RP2", at: path.join(root, "RPI-RP2") });
    expect(await readFile(path.join(root, "RPI-RP2", "firmware.uf2"), "utf8")).toBe("UF2");
  });
  it("is not given another board's firmware, and none is chosen among several", async () => {
    expect(await copyToDrive("/none", "RP2350", [await drive("RPI-RP2")])).toMatch(/Nothing was copied/);
    expect(await copyToDrive("/none", undefined, [await drive("A", "B")])).toMatch(/Two or more/);
    expect(await copyToDrive("/none", undefined, [await temp()])).toBeUndefined();
  });
});
