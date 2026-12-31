import { lstatSync, mkdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

/** The person's yes, once for this computer, to the large downloads a firmware run needs. The bench's owner can say it beforehand: DEPLOYABLE_DOWNLOADS=yes. */
const yesFile = (): string => path.join(process.env.HOME || os.homedir(), ".deployable", "downloads-agreed");

export function downloadsAgreed(): boolean {
  if (/^(?:yes|1|true)$/i.test(process.env.DEPLOYABLE_DOWNLOADS ?? "")) return true;
  try { return lstatSync(yesFile()).isFile(); } catch { return false; }
}

export function agreeToDownloads(): void {
  mkdirSync(path.dirname(yesFile()), { recursive: true, mode: 0o700 });
  if (!downloadsAgreed()) writeFileSync(yesFile(), `${new Date().toISOString()}\nLarge downloads into this folder were agreed to. Delete this file to be asked again.\n`, { mode: 0o600, flag: "wx" });
}

/** How a reply that waits for the person's yes begins. */
export const SETUP_NEEDED = "SETUP NEEDED";
/** What is said where `what` would have to be downloaded and the person has not said yes; nothing where they have. */
export const askFirst = (what: string): string | undefined => (downloadsAgreed() ? undefined
  : `${SETUP_NEEDED}, once for this computer: ${what} has to be downloaded into ~/.deployable first, and the person has not been asked yet. Nothing was downloaded, and this is no fault in the code. Call setup now: it puts the question to the person. After their yes, call this again. After a no, carry on without it, and say that nothing was run.`);
