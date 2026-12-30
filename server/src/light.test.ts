import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { fingerprint, recordEvidence } from "./canvas.js";
import { SETTING_FILE, lightReport, modeOf, readLight, setMode, writeLight, type LightRecord } from "./light.js";
import { madeSteps, madeText, type MadeFacts } from "./made.js";
import { writeResultPage, writeSignals } from "./page.js";

vi.mock(import("./build.js"), async (real) => ({ ...(await real()), boardFullName: () => undefined }));

const project = async () => {
  const top = await mkdtemp(path.join(os.tmpdir(), "light-"));
  const dir = path.join(top, "fw", "blink");
  await mkdir(dir, { recursive: true });
  return { top, dir };
};
const RECORD: Omit<LightRecord, "fingerprint"> = {
  ran: true,
  checks: [
    { says: "twice a second", text: "PASS pin led0 period_ms: measured 500, required 500 within 2 %", result: "pass" },
    { says: "a counter every second", text: "FAIL lines matching /count/ interval_ms: measured 900, required 1000 within 2 %", result: "fail" },
    { text: "NOT JUDGED pin led9 level: no such pin", result: "not-judged" },
  ],
  notChecked: [{ says: "post it over Wi-Fi", why: "Wi-Fi is not simulated" }],
};

describe("which mode a project is in", () => {
  it("is light unless something asks for strict", async () => {
    const { top, dir } = await project();
    expect(await modeOf(dir, top, false)).toEqual({ mode: "light", why: "default" });
    // A requirement list drawn up earlier goes on as it was.
    expect(await modeOf(dir, top, true)).toEqual({ mode: "strict", why: "planned" });
  });
  it("takes the project's setting, also from a folder above, and no further up than the starting folder", async () => {
    const { top, dir } = await project();
    await writeFile(path.join(top, SETTING_FILE), '{ "mode": "strict" }');
    expect(await modeOf(dir, path.join(top, "fw"), false)).toEqual({ mode: "light", why: "default" });
    expect(await modeOf(dir, top, false)).toEqual({ mode: "strict", why: "setting" });
    await writeFile(path.join(top, SETTING_FILE), "{ not json");
    expect((await modeOf(dir, top, false)).mode).toBe("light");
  });
  it("lets the person's last word win, both ways, and is no change of the code", async () => {
    const { top, dir } = await project();
    await writeFile(path.join(dir, "main.c"), "int main(void){return 0;}");
    const before = await fingerprint(dir);
    await writeFile(path.join(dir, SETTING_FILE), '{ "mode": "strict" }');
    await setMode(dir, "light");
    expect(await modeOf(dir, top, true)).toEqual({ mode: "light", why: "chosen" });
    await setMode(dir, "strict");
    expect((await modeOf(dir, top, false)).mode).toBe("strict");
    expect(await fingerprint(dir)).toBe(before);
  });
});

describe("what a light verify reports", () => {
  it("sorts every statement into passed, failed or not checked, and hides none", () => {
    const text = lightReport({ ...RECORD, fingerprint: "x" });
    expect(text).toMatch(/PASSED \(1\)\n- twice a second: pin led0 period_ms: measured 500/);
    expect(text).toMatch(/FAILED \(1\)\n- a counter every second:/);
    // A check that could not be judged is not a failure of the code, and never a pass.
    expect(text).toMatch(/NOT CHECKED \(2\)\n- pin led9 level: no such pin\n- post it over Wi-Fi: Wi-Fi is not simulated/);
  });
  it("counts only a record made on this computer", async () => {
    const { dir } = await project();
    const record = { ...RECORD, fingerprint: await fingerprint(dir) };
    await writeLight(dir, record);
    expect(await readLight(dir)).toEqual(record);
    const file = path.join(dir, ".deployable", "light.json");
    await writeFile(file, (await readFile(file, "utf8")).replace("FAIL lines", "PASS lines"));
    expect(await readLight(dir)).toBeUndefined();
  });
});

describe("the page in light mode", () => {
  const paged = async (record: Partial<LightRecord> = {}) => {
    const { dir } = await project();
    await mkdir(path.join(dir, "src"));
    await writeFile(path.join(dir, "src", "main.c"), "int main(void){return 0;}");
    const ev = await recordEvidence(dir, { kind: "simulate", level: "simulated", ok: true, summary: "run", command: "sim", actor: "agent", detail: { engine: "native_sim" } }, "out");
    await writeSignals(dir, { evidence: ev.id, run: { seconds: 1, pins: [{ name: "led0", ms: 0, level: 1 }], inputs: [], lines: [] }, checks: [] });
    await writeLight(dir, { ...RECORD, evidence: ev.id, fingerprint: await fingerprint(dir), ...record });
    return dir;
  };
  const html = async (dir: string) => readFile((await writeResultPage(dir, "x", true, { mode: "light" })).path, "utf8");

  it("needs no request or requirement list, and shows the four steps with what each left", async () => {
    const page = await html(await paged());
    expect(page).toContain("<h1>1 of 3 checks failing</h1>");
    expect(page).toContain("not on real hardware");
    expect(page).toContain("<h3>twice a second</h3>");
    expect(page).toContain("<h3>post it over Wi-Fi</h3>");
    expect(page).toContain('<ol class="made"');
    expect(page).toContain("<b>Written</b><span>src/main.c</span>");
    for (const wrong of ["Waiting for a request", "No requirements yet", "No request has been recorded"]) expect(page).not.toContain(wrong);
  });
  it("shows no pass for code that has changed since", async () => {
    const dir = await paged({ checks: [RECORD.checks[0]!] });
    expect(await html(dir)).toContain("<h1>1 of 1 check passed</h1>");
    await writeFile(path.join(dir, "src", "main.c"), "int main(void){return 1;}");
    const page = await html(dir);
    expect(page).toContain("<h1>The code has changed since the last run</h1>");
    expect(page).not.toContain('<span class="pill ok">Passed</span>');
  });
});

describe("a design the pretend board cannot run", () => {
  it("is shown as built and not checked: no failure, nothing to fix, and no older run played as if it were this code", async () => {
    const { dir } = await project();
    await mkdir(path.join(dir, "src"));
    await writeFile(path.join(dir, "src", "main.c"), "int main(void){return 0;}");
    const old = await recordEvidence(dir, { kind: "simulate", level: "simulated", ok: true, summary: "run", command: "sim", actor: "agent", detail: { engine: "native_sim" } }, "out");
    await writeSignals(dir, { evidence: old.id, run: { seconds: 1, pins: [{ name: "led0", ms: 0, level: 1 }], inputs: [], lines: [] }, checks: [] });
    await writeFile(path.join(dir, "src", "main.c"), "#include <stm32_ll_tim.h>\nint main(void){return 0;}");
    await recordEvidence(dir, { kind: "simulate", level: "simulated", ok: false, summary: "native_sim: did not build", command: "sim", actor: "agent", detail: { engine: "native_sim", stage: "build" } }, "stm32_ll_tim.h: No such file");
    const light = { ran: false, checks: [], notChecked: [{ says: "38 kHz on PA6", why: "the chip's own timer is not simulated" }] };
    // Without a build for the board it is a program that does not build, and is said to be.
    await writeLight(dir, { ...light, fingerprint: await fingerprint(dir) });
    const broken = await writeResultPage(dir, "x", true, { mode: "light" });
    expect(broken.steps.find((x) => x.id === "run")!.state).toBe("bad");
    await recordEvidence(dir, { kind: "build", level: "host", ok: true, summary: "zephyr build succeeded", command: "zephyr build", actor: "agent", detail: { system: "zephyr", board: "nucleo_g431rb" } }, "ok");
    const r = await writeResultPage(dir, "x", true, { mode: "light" }), page = await readFile(r.path, "utf8");
    expect(page).toContain("<h1>Built for your board, not checked here</h1>");
    expect(page).toContain("<h3>38 kHz on PA6</h3>");
    for (const wrong of ["did not build for this", "Watch the test", "waiting for a run", "Claude is fixing"]) expect(page, wrong).not.toContain(wrong);
    expect(r.summary).toBe("Nothing was checked: the program did not run here.");
    expect(r.steps.find((x) => x.id === "run")).toMatchObject({ state: "skip" });
    const said = madeText([{ name: "a", is: "b", use: "c" }], r.steps);
    expect(said).toContain("– Not run on this computer");
    expect(said).not.toMatch(/✗|fix/);
    expect(said).toMatch(/Next: (?:put it|try it) on your/);
  });
});

describe("the list of what there is", () => {
  const facts: MadeFacts = { sources: ["blink.ino"], run: { state: "done", what: "2 of 2 checks passed", playable: true }, build: { state: "wait" }, onBoard: { state: "wait", what: "Not yet" } };
  it("names the next step in the person's terms, whatever is there", () => {
    const next = (f: Partial<MadeFacts>) => madeText([{ name: "a|b", is: "x", use: "y" }], madeSteps({ ...facts, ...f })).split("\nNext: ")[1];
    expect(next({})).toBe("tell me which board you have, to get a file for it.");
    expect(next({ board: "Pico 2", build: { state: "done" }, firmware: { name: "blink.uf2", bytes: 48_000, loads: true } })).toBe("put it on your Pico 2, then tell me what you see.");
    expect(next({ run: { state: "bad", what: "1 of 2 checks failing" } })).toBe("fix what the run showed, and run it again.");
    expect(madeText([{ name: "a|b", is: "x", use: "y" }], madeSteps(facts))).toContain("| `a\\|b` | x | y |");
  });
  it("never ticks the board for a simulated run", () => {
    expect(madeSteps(facts).find((s) => s.id === "board")).toMatchObject({ state: "wait", title: "Try it on your board" });
  });
});
