import { mkdir } from "node:fs/promises";
import path from "node:path";
import { privateDir } from "./safefs.js";

/**
 * Deployable's own folder in the person's home, and the folder projects are kept in, for the person alone: lessons,
 * caches and whole project sources are kept there. A folder made earlier with wider rights is
 * narrowed. A projects folder the person chose elsewhere (--workspace-dir) is made if missing and otherwise left as
 * they set it.
 */
export async function ownFolders(home: string, workspaceDir: string): Promise<void> {
  await privateDir(home);
  if (workspaceDir === home || workspaceDir.startsWith(home + path.sep)) await privateDir(workspaceDir);
  else await mkdir(workspaceDir, { recursive: true, mode: 0o700 });
}
