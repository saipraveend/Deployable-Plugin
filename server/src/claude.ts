/**
 * What is particular to Claude Code: how it says that it runs in the cloud, how its hooks are answered, and how its
 * record of a chat is read. The rest of the server knows nothing of it, so that another client needs only its own
 * version of this file.
 */

/** Set on the machines Claude Code runs on in the browser. */
export const inClaudeCloud = (env: NodeJS.ProcessEnv): boolean => env.CLAUDE_CODE_REMOTE === "true";

/**
 * Whether this is a temporary machine of Claude's own, which goes with the session. Every sign has to be there: a
 * session on the person's own computer that is steered from elsewhere, a pool of a company's own machines, or a
 * computer reached over SSH may show some of them, and is asked like any other.
 */
export const onTemporaryMachine = (env: NodeJS.ProcessEnv, platform: NodeJS.Platform): boolean =>
  inClaudeCloud(env) && platform === "linux" && env.CLAUDE_CODE_REMOTE_ENVIRONMENT_TYPE === "cloud_default" && /^container_/.test(env.CLAUDE_CODE_CONTAINER_ID ?? "")
  && !["SSH_CONNECTION", "SSH_CLIENT", "SSH_TTY", "WSL_DISTRO_NAME", "CODESPACES", "GITPOD_WORKSPACE_ID"].some((k) => env[k]);

/** The answer of a Stop hook that has the agent go on once, with this text, and shows the person no error. */
export const goOn = (text: string): string => JSON.stringify({ hookSpecificOutput: { hookEventName: "Stop", additionalContext: text } });

/** Whether the agent itself could have changed files since the person last wrote, read from the end of the chat's record. */
export function changedFilesThisTurn(transcript: string): boolean {
  const lines = transcript.split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    let m: { type?: string; isMeta?: boolean; isSidechain?: boolean; message?: { content?: unknown } };
    try { m = JSON.parse(lines[i]!) as typeof m; } catch { continue; }
    const content = Array.isArray(m?.message?.content) ? (m.message.content as { type?: string; name?: string }[]) : [];
    if (m?.type === "assistant" && content.some((c) => c?.type === "tool_use" && /^(?:Write|Edit|MultiEdit|NotebookEdit|Bash|PowerShell|Task|Agent)$/.test(c.name ?? ""))) return true;
    if (m?.type === "user" && !m.isMeta && !m.isSidechain && !content.some((c) => c?.type === "tool_result")) return false;
  }
  return false;
}
