/**
 * Where the commands run, and what that means for the person: whether a simulated run can be made here, whether a
 * board on USB can be reached from here, and how a file here is opened by them. Read from what the system and the
 * client say of themselves. What they do not say (a phone, a board nobody listed) is left open, never guessed.
 */
import os from "node:os";
import { inClaudeCloud } from "./claude.js";

/**
 * `cloud`: a machine of the client's, with no USB and no screen of the person's. `remote`: a computer reached over SSH
 * or a hosted workspace. `wsl`: Linux inside Windows, where USB belongs to Windows. Else the computer's own system.
 */
export type Place = "cloud" | "remote" | "wsl" | "mac" | "windows" | "linux";

export function placeOf(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform, release: string = os.release()): Place {
  if (inClaudeCloud(env)) return "cloud";
  if (env.SSH_CONNECTION || env.SSH_CLIENT || env.CODESPACES === "true" || env.GITPOD_WORKSPACE_ID) return "remote";
  if (platform === "darwin") return "mac";
  if (platform === "win32") return "windows";
  // Microsoft's own kernel names itself; the variable is missing where a service started the client.
  return env.WSL_DISTRO_NAME || /microsoft/i.test(release) ? "wsl" : "linux";
}

/** Whether the person can open a file here by its path. On the other two it has to be sent to them. */
export const filesAreTheirs = (p: Place): boolean => p !== "cloud" && p !== "remote";

/** One paragraph for the agent as a chat starts: what it may say at once about this place. */
export function placeLine(p: Place): string {
  const sim = "Zephyr projects and Arduino sketches can be run and measured in simulation";
  return `WHERE THIS RUNS: ${({
    cloud: `a cloud machine. ${sim}. No board can be reached from here: the person downloads one page and loads the board from their own computer. From a phone or tablet, loading comes later: this chat can be opened on a computer.`,
    remote: `a remote computer. ${sim} if it is Linux. Its USB ports are not the ones at the person's desk, so the page that loads the board is sent to them.`,
    wsl: `Linux inside Windows (WSL). ${sim}. A board on USB normally belongs to Windows and is not seen here: the page that loads it is opened in Chrome or Edge on Windows.`,
    mac: "a Mac. There is no simulated run on a Mac: say that at the start. A program that builds here is built, not tested.",
    windows: "Windows without WSL. Nothing can be built or simulated here: say that at the start, and that Claude Code inside WSL can.",
    linux: `a Linux computer. ${sim}. A board plugged into it can be loaded and read, after the person agrees.`,
  } satisfies Record<Place, string>)[p]}`;
}

/** A path inside WSL as Windows opens it. Undefined where the distribution is not named, and it cannot be known. */
export function windowsPath(file: string, distro: string | undefined): string | undefined {
  const drive = /^\/mnt\/([a-z])(\/.*)?$/.exec(file);
  if (drive) return `${drive[1]!.toUpperCase()}:${(drive[2] ?? "/").replace(/\//g, "\\")}`;
  return distro ? `\\\\wsl.localhost\\${distro}${file.replace(/\//g, "\\")}` : undefined;
}

/** What can be said about the board from the ports seen here. No port seen is never "no board". */
export function boardLine(p: Place, ports: string[] | undefined): string {
  if (p === "cloud") return "BOARD: cannot be reached from here.";
  if (ports?.length) return `BOARD: seen on this computer: ${ports.slice(0, 6).join(", ")}. Whether that is the person's board is theirs to say. If it is, offer to load it here (flash, serial_capture): they are asked first.`;
  return p === "wsl" ? "BOARD: none is seen inside WSL, which is normal: Windows holds the USB ports."
    : p === "remote" ? "BOARD: none is seen on this remote computer. It may be plugged in where the person sits: the page loads it there."
    : "BOARD: no serial port of a board is seen here. That does not show that none is plugged in: the page loads it either way.";
}
