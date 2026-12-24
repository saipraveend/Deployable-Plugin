import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const SKILL = "plugin/skills/firmware/SKILL.md";

describe("the skill the server's instructions send the agent to", () => {
  it("is there, names itself, and is not ignored by git", () => {
    expect(existsSync(SKILL)).toBe(true);
    expect(readFileSync(SKILL, "utf8")).toMatch(/^---\nname: firmware\ndescription: .{50,1024}\n---\n/);
    // git check-ignore exits 1 when the file is not ignored. A .gitignore line once kept the skill out of every install.
    let ignored = true;
    try { execFileSync("git", ["check-ignore", "-q", "--no-index", SKILL]); } catch (e) { ignored = (e as { status?: number }).status !== 1; }
    expect(ignored).toBe(false);
  });
});
