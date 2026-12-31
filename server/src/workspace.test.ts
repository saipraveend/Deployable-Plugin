import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { WorkspaceStore, artifactsIn, insideProject } from "./workspace.js";

const made: string[] = [];
const fresh = async () => {
  // Resolved, so that paths compare equal where the temporary folder is itself behind a link (macOS).
  const d = await realpath(await mkdtemp(path.join(os.tmpdir(), "dp-ws-")));
  made.push(d);
  return d;
};
afterAll(async () => { for (const d of made) await rm(d, { recursive: true, force: true }); });

describe("a file named inside a project", () => {
  it("is found where it really is, and refused when that is outside the project", async () => {
    const top = await fresh();
    const dir = path.join(top, "proj");
    await mkdir(path.join(dir, "build"), { recursive: true });
    await writeFile(path.join(dir, "build", "zephyr.elf"), "elf");
    await writeFile(path.join(top, "secret.elf"), "secret");
    await symlink(path.join(dir, "build", "zephyr.elf"), path.join(dir, "latest.elf"));
    await symlink(path.join(top, "secret.elf"), path.join(dir, "out.elf"));
    await symlink(top, path.join(dir, "up"));
    await symlink(path.join(top, "nowhere"), path.join(dir, "dangling.elf"));
    expect(await insideProject(dir, "build/zephyr.elf")).toBe(path.join(dir, "build", "zephyr.elf"));
    // A link that stays inside is followed to the real file.
    expect(await insideProject(dir, "latest.elf")).toBe(path.join(dir, "build", "zephyr.elf"));
    for (const out of ["out.elf", "up/secret.elf", "../secret.elf", path.join(top, "secret.elf"), "dangling.elf", "missing.elf", ".", "up"]) expect(await insideProject(dir, out), out).toBeUndefined();
  });

  it("is listed as a build output only where it is a file of the project", async () => {
    const top = await fresh();
    const dir = path.join(top, "proj");
    await mkdir(path.join(dir, "build"), { recursive: true });
    await writeFile(path.join(dir, "build", "zephyr.elf"), "elf");
    await writeFile(path.join(top, "secret.elf"), "secret");
    await symlink(path.join(top, "secret.elf"), path.join(dir, "build", "out.elf"));
    // A link to nothing used to make the whole listing fail.
    await symlink(path.join(top, "nowhere"), path.join(dir, "build", "dangling.hex"));
    await symlink(path.join(dir, "build", "zephyr.elf"), path.join(dir, "build", "same.elf"));
    expect((await artifactsIn(dir)).map((a) => a.path).sort()).toEqual(["build/same.elf", "build/zephyr.elf"]);
  });
});

describe("the bench's own project folders", () => {
  it("refuse a project whose folder is a link out of the workspace", async () => {
    const top = await fresh();
    const root = path.join(top, "ws");
    const outside = path.join(top, "outside");
    await mkdir(path.join(outside, "build"), { recursive: true });
    await writeFile(path.join(outside, "build", "keep.o"), "o");
    await mkdir(root);
    await symlink(outside, path.join(root, "evil"));
    const store = new WorkspaceStore(root);
    expect(() => store.projectDir("evil")).toThrow(/is a link that leads out of Deployable's workspace/);
    expect(await store.exists("evil")).toBe(false);
    const dir = path.join(root, "real");
    await mkdir(dir);
    // A link that stays inside the workspace names another of its projects.
    await symlink(dir, path.join(root, "alias"));
    expect(store.projectDir("alias")).toBe(path.join(root, "alias"));
  });
});
