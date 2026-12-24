import { lstat, mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, utimes, writeFile } from "node:fs/promises";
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
  it("write a synced file beside its name and move it into place: a link there is replaced, never written or read through", async () => {
    const top = await fresh();
    const store = new WorkspaceStore(path.join(top, "ws"));
    await store.sync("p", [{ path: "src/main.c", content: "int main(void) { return 0; }\n" }], true);
    const dir = store.projectDir("p");
    await writeFile(path.join(top, "victim"), "keep\n");
    await rm(path.join(dir, "src", "main.c"));
    await symlink(path.join(top, "victim"), path.join(dir, "src", "main.c"));
    // The manifest too: a build can leave a link where it goes.
    await rm(path.join(dir, ".deployable-manifest.json"));
    await symlink(path.join(top, "victim"), path.join(dir, ".deployable-manifest.json"));
    const r = await store.sync("p", [{ path: "src/main.c", content: "keep\n" }], true);
    // The link's target has the same text as the new file: it is still written, since a link is not the file.
    expect(r.written).toBe(1);
    expect((await lstat(path.join(dir, "src", "main.c"))).isSymbolicLink()).toBe(false);
    expect((await lstat(path.join(dir, ".deployable-manifest.json"))).isSymbolicLink()).toBe(false);
    expect(await readFile(path.join(top, "victim"), "utf8")).toBe("keep\n");
    // Unchanged files are left alone, so a build stays incremental.
    expect((await store.sync("p", [{ path: "src/main.c", content: "keep\n" }], true)).written).toBe(0);
  });

  it("refuse a folder that leads out of the project before anything is made in it", async () => {
    const top = await fresh();
    const outside = path.join(top, "outside");
    await mkdir(outside);
    const store = new WorkspaceStore(path.join(top, "ws"));
    await store.sync("p", [{ path: "a.c", content: "a" }], true);
    const dir = store.projectDir("p");
    await symlink(outside, path.join(dir, "lib"));
    await symlink(path.join(top, "nowhere"), path.join(dir, "gone"));
    await expect(store.sync("p", [{ path: "lib/deep/x.c", content: "x" }], true)).rejects.toThrow("Path leaves the project through a link: lib/deep/x.c");
    await expect(store.sync("p", [{ path: "gone/x.c", content: "x" }], true)).rejects.toThrow("Path leaves the project through a link: gone/x.c");
    expect(await readdir(outside)).toEqual([]);
    await expect(lstat(path.join(top, "nowhere"))).rejects.toThrow();
    await expect(store.sync("p", [{ path: "../q/x.c", content: "x" }], true)).rejects.toThrow(/escapes the project directory/);
  });

  it("refuse a project whose folder is a link out of the workspace, and never sweep through one", async () => {
    const top = await fresh();
    const root = path.join(top, "ws");
    const outside = path.join(top, "outside");
    await mkdir(path.join(outside, "build"), { recursive: true });
    await writeFile(path.join(outside, "build", "keep.o"), "o");
    await writeFile(path.join(outside, ".deployable-manifest.json"), "{}");
    const old = new Date(Date.now() - 90 * 24 * 3600_000);
    await utimes(path.join(outside, ".deployable-manifest.json"), old, old);
    await mkdir(root);
    await symlink(outside, path.join(root, "evil"));
    const store = new WorkspaceStore(root);
    expect(() => store.projectDir("evil")).toThrow(/is a link that leads out of the bench's workspace/);
    expect(await store.exists("evil")).toBe(false);
    await expect(store.sync("evil", [{ path: "a.c", content: "a" }], true)).rejects.toThrow(/leads out of the bench's workspace/);
    expect(await store.sweep(30)).toEqual([]);
    expect(await readFile(path.join(outside, "build", "keep.o"), "utf8")).toBe("o");
    expect((await readdir(outside)).sort()).toEqual([".deployable-manifest.json", "build"]);

    // A real project idle that long is swept; a link named build inside it is removed, not followed.
    await store.sync("real", [{ path: "a.c", content: "a" }], true);
    const dir = store.projectDir("real");
    await symlink(path.join(outside, "build"), path.join(dir, "build"));
    await utimes(path.join(dir, ".deployable-manifest.json"), old, old);
    expect(await store.sweep(30)).toEqual(["real"]);
    await expect(lstat(path.join(dir, "build"))).rejects.toThrow();
    expect(await readFile(path.join(outside, "build", "keep.o"), "utf8")).toBe("o");
    // A link that stays inside the workspace names another of its projects.
    await symlink(dir, path.join(root, "alias"));
    expect(store.projectDir("alias")).toBe(path.join(root, "alias"));
  });
});
