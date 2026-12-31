import { lstatSync, mkdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { onTemporaryMachine } from "./claude.js";

/** The person's yes, once for this computer, to the large downloads a firmware run needs. Deployable's owner can say it beforehand: DEPLOYABLE_DOWNLOADS=yes. On a temporary machine of Claude's own nobody is asked: nothing of it reaches a computer of theirs. */
const yesFile = (env: NodeJS.ProcessEnv = process.env): string => path.join(env.HOME || os.homedir(), ".deployable", "downloads-agreed");

export function downloadsAgreed(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): boolean {
  if (/^(?:yes|1|true)$/i.test(env.DEPLOYABLE_DOWNLOADS ?? "") || onTemporaryMachine(env, platform)) return true;
  try { return lstatSync(yesFile(env)).isFile(); } catch { return false; }
}

export function agreeToDownloads(): void {
  mkdirSync(path.dirname(yesFile()), { recursive: true, mode: 0o700 });
  if (!downloadsAgreed()) writeFileSync(yesFile(), `${new Date().toISOString()}\nLarge downloads into this folder were agreed to. Delete this file to be asked again.\n`, { mode: 0o600, flag: "wx" });
}

/** What the person is asked, in the words their client shows them: the tool takes no others. */
export const DOWNLOAD_QUESTION = "About 1 GB of free tools, up to 2.5 GB for some chips, once, into ~/.deployable on this computer";

/** What is said of other programs a build lacks: on the person's own computer they are asked before anything is installed. */
export const beforeInstalling = (): string => (onTemporaryMachine(process.env, process.platform) ? "install what it needs without asking, as this machine is temporary" : "ask before installing anything on this computer");

/** How a reply that waits for the person's yes begins. */
export const SETUP_NEEDED = "SETUP NEEDED";
/** What is said where `what` would have to be downloaded and the person has not said yes; nothing where they have. */
export const askFirst = (what: string): string | undefined => (downloadsAgreed() ? undefined
  : `${SETUP_NEEDED}, once for this computer: ${what} has to be downloaded into ~/.deployable first, and the person has not been asked yet. Nothing was downloaded, and this is no fault in the code. Call download_tools now: it puts the question to the person. After their yes, call this again. After a no, carry on without it, and say that nothing was run.`);
