import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Knowledge, boundErrata, errataIn, errataNames } from "./knowledge.js";

describe("the names an errata tool is asked about", () => {
  it("are the chip's own kinds for the instances the code uses", () => {
    const chip = { peripherals: ["ADC1", "ADC2", "GPIOA", "GPIOB", "DMA1", "TIM2", "LPTIM1", "USART2", "RCC"], clockController: "RCC" };
    expect(errataNames(["ADC1", "GPIOA", "DMA1_Channel1", "TIM2", "RCC"], chip)).toEqual(["ADC", "DMA", "GPIO", "RCC", "TIM"]);
    // Another maker's names stay that maker's.
    const other = { peripherals: ["UARTE0", "UARTE1", "TIMER0", "TIMER1", "SAADC", "P0", "P1"] };
    expect(errataNames(["UARTE0", "TIMER1", "SAADC"], other)).toEqual(["SAADC", "TIMER", "UARTE"]);
  });
  it("without the chip's list, reads each name as a question would be, and leaves out what is no name", () => {
    expect(errataNames(["ADC1", "USART2", "not a name!", ""])).toEqual(["ADC", "USART"]);
  });
});

describe("an errata tool's answer", () => {
  const cite = "st · errata STM32G431RBT6";
  it("is read entry by entry: peripheral, title, description and workaround", () => {
    const raw = JSON.stringify({ input_matched: true, matched_part_numbers: ["STM32G431RBT6"], matched_peripherals: ["USART"], unmatched_terms: [], results: [{ peripheral: "USART", title: "Anticipated end-of-transmission signaling in SPI slave mode", description: "In SPI slave mode the USART may signal the end of transmission before the last bit is shifted out.", workaround: "Wait for the TC flag rather than TXE before disabling the peripheral." }] });
    expect(errataIn(raw, ["USART"], cite)).toEqual([{ peripheral: "USART", title: "Anticipated end-of-transmission signaling in SPI slave mode", text: "In SPI slave mode the USART may signal the end of transmission before the last bit is shifted out.\nWorkaround: Wait for the TC flag rather than TXE before disabling the peripheral.", source: cite }]);
  });
  it("reads another shape too: errata grouped by module, each with its document", () => {
    const raw = JSON.stringify({ groups: [{ module: "SAADC", document: "Errata v1.7", items: [{ id: 212, summary: "Events are not generated when switching from scan mode", details: "Switching from scan mode to no-scan mode may stop the END event from being generated.", mitigation: "Reset the SAADC by power cycling it before changing the mode." }] }] });
    const got = errataIn(raw, ["SAADC"], "acme · errata X1");
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ peripheral: "SAADC", title: "Events are not generated when switching from scan mode", source: "acme · errata X1 · Errata v1.7" });
    expect(got[0]!.text).toMatch(/END event[\s\S]*Workaround: Reset the SAADC/);
  });
  it("takes nothing from an answer with no errata in it, and one entry from plain text", () => {
    expect(errataIn(JSON.stringify({ input_matched: true, matched_part_numbers: ["A", "B"], results: [], message: "No errata are listed for these peripherals on this part number." }), ["TIM"], cite)).toEqual([]);
    const text = "ADC: Wrong conversion result when the ADC is enabled right after calibration.\nDescription: the first conversion started within four ADC clock cycles of the end of calibration may be wrong.\nWorkaround: wait at least four ADC clock cycles after ADCAL is cleared before setting ADEN.";
    const got = errataIn(text, ["ADC", "TIM"], cite);
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ peripheral: "ADC", source: cite });
  });
  it("is bounded: each entry short, a few per peripheral", () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ peripheral: i % 2 ? "TIM" : "ADC", title: `Problem ${i}`, description: `Sentence about problem ${i} that goes on. `.repeat(60) }));
    const got = errataIn(JSON.stringify({ results: many }), ["ADC", "TIM"], cite);
    expect(got).toHaveLength(30);
    expect(Math.max(...got.map((e) => e.text.length))).toBeLessThanOrEqual(500);
    const kept = boundErrata(got);
    expect(kept.filter((e) => e.peripheral === "ADC")).toHaveLength(6);
    expect(kept.map((e) => e.title).slice(0, 2)).toEqual(["Problem 0", "Problem 1"]);
  });
});

describe("errata from a maker's server", () => {
  let dir = "";
  let log = "";
  let st: Knowledge;
  const calls = async () => (await readFile(log, "utf8")).trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as { tool: string; part_number_or_series?: string; list_peripheral?: string[] }).filter((c) => c.tool === "errata");
  const chip = { peripherals: ["USART1", "USART2", "GPIOA", "GPIOB", "FDCAN1", "TIM2", "RCC"], clockController: "RCC" };

  beforeAll(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "deployable-errata-"));
    log = path.join(dir, "st.log");
    await writeFile(log, "");
    process.env.FAKE_ST_LOG = log;
    await writeFile(path.join(dir, "st.json"), JSON.stringify({ sources: [{ id: "st", vendor: "STMicroelectronics", appliesTo: "^stm32", command: process.execPath, args: [path.resolve("tests/fixtures/fake-st-mcp.mjs")] }] }));
    st = await Knowledge.load(path.join(dir, "st.json"), path.join(dir, "cache"));
  });
  afterAll(async () => {
    await st.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("returns the errata of the peripherals asked for, by the exact part number, and caches the answer", async () => {
    const r = await st.errata("STM32G431RB stm32g4-nucleo-g431rb", ["USART2", "GPIOA"], { chip });
    expect(r).toMatchObject({ status: "ok", part: "STM32G431RB", peripherals: ["GPIO", "USART"], cached: false });
    expect(r.errata).toEqual([{ peripheral: "USART", title: "Anticipated end-of-transmission signaling in SPI slave mode", text: expect.stringContaining("Workaround: Wait for the TC flag"), source: "st · errata STM32G431RBT6" }]);
    expect((await calls()).at(-1)).toEqual({ tool: "errata", part_number_or_series: "STM32G431RBT6", list_peripheral: ["GPIO", "USART"] });
    const before = (await calls()).length;
    const again = await st.errata("STM32G431RB stm32g4-nucleo-g431rb", ["GPIOA", "USART2"], { chip });
    expect(again.cached).toBe(true);
    expect(again.errata).toEqual(r.errata);
    expect((await calls()).length).toBe(before);
  });

  it("says why the list is empty: no errata listed, a part the tool does not know, no source for the maker", async () => {
    const none = await st.errata("STM32G431RB stm32g4-nucleo-g431rb", ["TIM2"], { chip });
    expect(none).toMatchObject({ status: "ok", errata: [] });
    expect(none.reason).toBeUndefined();
    const unknown = await st.errata("STM32G999ZZ", ["TIM2"]);
    expect(unknown).toMatchObject({ status: "unknown-part", errata: [] });
    expect(unknown.reason).toMatch(/does not know the part STM32G999ZZ/);
    const other = await st.errata("nRF52840 nrf52840dk", ["UARTE0"]);
    expect(other).toMatchObject({ status: "no-source", errata: [] });
    expect(other.reason).toMatch(/no knowledge source for the maker of the nRF52840/);
  });
});

describe("errata from a maker's server whose back end fails for a moment", () => {
  let dir = "";
  let mode = "";
  const chip = { peripherals: ["USART1", "USART2", "GPIOA", "TIM2", "RCC"], clockController: "RCC" };
  const board = "STM32G431RB stm32g4-nucleo-g431rb";
  /** A bench with the failing server, and its own cache: nothing is carried from one test to the next. */
  const bench = async (name: string) => {
    await writeFile(path.join(dir, `${name}.json`), JSON.stringify({ sources: [{ id: "st", vendor: "STMicroelectronics", appliesTo: "^stm32", command: process.execPath, args: [path.resolve("tests/fixtures/trace-knowledge/fake-errata-mcp.mjs")], env: { FAKE_ERRATA_MODE_FILE: mode } }] }));
    return Knowledge.load(path.join(dir, `${name}.json`), path.join(dir, `cache-${name}`));
  };
  const cached = async (name: string) => (await readdir(path.join(dir, `cache-${name}`)).catch(() => [] as string[])).length;

  beforeAll(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "deployable-errata-down-"));
    mode = path.join(dir, "mode");
  });
  afterAll(async () => { await rm(dir, { recursive: true, force: true }); });

  it("says the list is not known when the errata query answers with an error, keeps nothing, and answers once the source is back", async () => {
    const st = await bench("query");
    try {
      await writeFile(mode, "errata-error");
      const down = await st.errata(board, ["USART2"], { chip });
      expect(down).toMatchObject({ status: "error", errata: [], cached: false });
      expect(down.reason).toMatch(/could not be asked.*answered with an error \(503 Service Unavailable/);
      expect(await cached("query")).toBe(0);
      await writeFile(mode, "ok");
      const back = await st.errata(board, ["USART2"], { chip });
      expect(back).toMatchObject({ status: "ok", cached: false });
      expect(back.errata.map((e) => e.peripheral)).toEqual(["USART"]);
    } finally { await st.close(); }
  });

  it("does not take a failed look-up of the part number for a part the tool does not know", async () => {
    for (const failing of ["series-error", "part-error"]) {
      const st = await bench(failing);
      try {
        await writeFile(mode, failing);
        const down = await st.errata(board, ["USART2"], { chip });
        expect(down).toMatchObject({ status: "error", errata: [] });
        expect(down.reason).toMatch(/answered with an error/);
        expect(await cached(failing)).toBe(0);
        // The part number is looked up again, not taken from the failed look-up.
        await writeFile(mode, "ok");
        expect(await st.errata(board, ["USART2"], { chip })).toMatchObject({ status: "ok", part: "STM32G431RB", cached: false, errata: [expect.objectContaining({ peripheral: "USART", source: "st · errata STM32G431RBT6" })] });
      } finally { await st.close(); }
    }
  });

  it("keeps a search whose errata could not be asked only until it can be asked again", async () => {
    const st = await bench("search");
    try {
      await writeFile(mode, "errata-error");
      const down = await st.search(board, "USART transmit", { chip });
      expect(down.snippets.length).toBeGreaterThan(0);
      expect(down.snippets.some((s) => /errata/.test(s.source))).toBe(false);
      expect(down.errors.join(" ")).toMatch(/errata tool answered with an error/);
      await writeFile(mode, "ok");
      const back = await st.search(board, "USART transmit", { chip });
      expect(back.cached).toBe(false);
      expect(back.errors).toEqual([]);
      expect(back.snippets.some((s) => /errata STM32G431RBT6/.test(s.source))).toBe(true);
      expect((await st.search(board, "USART transmit", { chip })).cached).toBe(true);
    } finally { await st.close(); }
  });

  it("keeps a search whose document search answered with an error only until it answers", async () => {
    const st = await bench("docs");
    try {
      await writeFile(mode, "search-error");
      const down = await st.search(board, "USART transmit", { chip });
      expect(down.snippets.some((s) => /RM0440/.test(s.source))).toBe(false);
      expect(down.errors.join(" ")).toMatch(/search tool answered with an error \(503 Service Unavailable/);
      await writeFile(mode, "ok");
      const back = await st.search(board, "USART transmit", { chip });
      expect(back).toMatchObject({ cached: false, errors: [] });
      expect(back.snippets.some((s) => /RM0440/.test(s.source))).toBe(true);
    } finally { await st.close(); }
  });

  it("does not serve an answer kept before errors were told from answers: it may be a failure kept as \"none listed\"", async () => {
    const st = await bench("old");
    try {
      await writeFile(mode, "ok");
      // What an earlier version kept for a week when the errata query answered with an error.
      const key = createHash("sha256").update(JSON.stringify(["errata-v1", board.toLowerCase(), ["st"], ["USART"]])).digest("hex").slice(0, 32);
      await mkdir(path.join(dir, "cache-old"), { recursive: true });
      await writeFile(path.join(dir, "cache-old", `${key}.json`), JSON.stringify({ at: Date.now(), result: { status: "ok", part: "STM32G431RB", peripherals: ["USART"], errata: [], cached: false } }));
      const r = await st.errata(board, ["USART2"], { chip });
      expect(r).toMatchObject({ status: "ok", cached: false });
      expect(r.errata.map((e) => e.peripheral)).toEqual(["USART"]);
    } finally { await st.close(); }
  });

  it("lets the set-up probe go on when the errata tool answers the part look-up with an error", async () => {
    const st = await bench("probe");
    try {
      await writeFile(mode, "part-error");
      const report = (await st.probe(board)).join("\n");
      expect(report).toMatch(/exact part number for STM32G431RB: NOT LOOKED UP: st: the errata tool answered with an error \(503/);
      expect(report).toMatch(/What Deployable would give the model/);
    } finally { await st.close(); }
  });

  it("says which source failed: a source that could not be reached is not the errata tool, which answered", async () => {
    await writeFile(mode, "ok");
    await writeFile(path.join(dir, "two.json"), JSON.stringify({ sources: [
      { id: "st", vendor: "STMicroelectronics", appliesTo: "^stm32", command: process.execPath, args: [path.resolve("tests/fixtures/trace-knowledge/fake-errata-mcp.mjs")], env: { FAKE_ERRATA_MODE_FILE: mode } },
      { id: "notes", vendor: "STMicroelectronics", appliesTo: "^stm32", command: path.join(dir, "no-such-server") },
    ] }));
    const two = await Knowledge.load(path.join(dir, "two.json"), path.join(dir, "cache-two"));
    try {
      const none = await two.errata(board, ["TIM2"], { chip });
      expect(none).toMatchObject({ status: "error", errata: [], cached: false });
      expect(none.reason).toMatch(/^The maker's errata tool lists none for these peripherals, but not every knowledge source for the STM32G431RB could be reached, and one that was not may list errata \(notes: /);
      const some = await two.errata(board, ["USART2"], { chip });
      expect(some).toMatchObject({ status: "ok", errata: [expect.objectContaining({ peripheral: "USART" })] });
      expect(some.reason).toMatch(/^The list may be incomplete\. Not every knowledge source/);
      expect(await readdir(path.join(dir, "cache-two")).catch(() => [])).toEqual([]);
      // The errata tool's own failure is said to be that.
      await writeFile(mode, "errata-error");
      expect((await two.errata(board, ["TIM2"], { chip })).reason).toMatch(/^The maker's errata tool could not be asked \(.*st: the errata tool answered with an error/);
    } finally { await two.close(); }
  });
});

describe("a maker's server process", () => {
  let dir = "";
  let mode = "";
  let starts = "";
  let calls = "";
  const chip = { peripherals: ["USART1", "USART2", "GPIOA", "TIM2", "RCC"], clockController: "RCC" };
  const board = "STM32G431RB stm32g4-nucleo-g431rb";
  const fake = path.resolve("tests/fixtures/trace-knowledge/fake-errata-mcp.mjs");
  const bench = async (name: string, env: Record<string, string> = {}) => {
    await writeFile(path.join(dir, `${name}.json`), JSON.stringify({ sources: [{ id: "st", vendor: "STMicroelectronics", appliesTo: "^stm32", command: process.execPath, args: [fake], env: { FAKE_ERRATA_MODE_FILE: mode, FAKE_ERRATA_STARTS: starts, FAKE_ERRATA_CALLS: calls, ...env } }] }));
    return Knowledge.load(path.join(dir, `${name}.json`), path.join(dir, `cache-${name}`));
  };
  const lines = async (file: string) => (await readFile(file, "utf8")).trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>);
  const started = async () => (await lines(starts)) as { pid: number; env: Record<string, string> }[];
  const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

  beforeAll(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "deployable-vendor-process-"));
    mode = path.join(dir, "mode");
  });
  beforeEach(async () => {
    starts = path.join(dir, `starts-${Math.random().toString(36).slice(2)}`);
    calls = path.join(dir, `calls-${Math.random().toString(36).slice(2)}`);
    await writeFile(starts, "");
    await writeFile(calls, "");
    await writeFile(mode, "ok");
  });
  afterAll(async () => { await rm(dir, { recursive: true, force: true }); });

  it("is closed when a request to it fails, and no process it started outlives the bench's close()", async () => {
    const st = await bench("broken");
    try {
      await writeFile(mode, "search-broken");
      for (let i = 0; i < 3; i++) expect((await st.search(board, `USART transmit ${i}`)).errors.join(" ")).toMatch(/^st: /);
      // Each failed look-up opened a new connection, and closed the one that failed.
      expect((await started()).length).toBe(3);
    } finally { await st.close(); }
    expect((await started()).map((s) => s.pid).filter(alive)).toEqual([]);
  });

  it("is closed when it does not answer in time, and the look-up says so plainly", async () => {
    const st = await bench("hang");
    try {
      // Opened with the time a server is given to start, so a slow start on a busy machine is not what times out.
      expect((await st.search(board, "reference manual")).errors).toEqual([]);
      st.callTimeoutMs = 400;
      await writeFile(mode, "search-hang");
      const t0 = Date.now();
      const r = await st.search(board, "USART transmit");
      expect(Date.now() - t0).toBeLessThan(10_000);
      expect(r.errors).toEqual(["st: no answer within 400 ms"]);
      expect((await lines(calls)).some((c) => c.tool === "kb_query" && c.query === "USART transmit")).toBe(true);
      st.callTimeoutMs = 30_000;
      await writeFile(mode, "ok");
      expect((await st.search(board, "USART transmit")).snippets.some((s) => /RM0440/.test(s.source))).toBe(true);
      expect((await started()).length).toBe(2);
    } finally { await st.close(); }
    expect((await started()).map((s) => s.pid).filter(alive)).toEqual([]);
  });

  it("is started once for look-ups made at the same moment", async () => {
    const st = await bench("together");
    try {
      const [search, errata] = await Promise.all([st.search(board, "USART transmit", { chip }), st.errata(board, ["USART2"], { chip })]);
      expect(search.errors).toEqual([]);
      expect(errata.status).toBe("ok");
      expect((await started()).length).toBe(1);
    } finally { await st.close(); }
    expect((await started()).map((s) => s.pid).filter(alive)).toEqual([]);
  });

  it("that never answers while it is being opened does not outlive the bench's close()", async () => {
    // Stuck while starting, and it does not end when its input does: only being stopped ends it.
    await writeFile(mode, "start-hang");
    const st = await bench("start-hang");
    st.callTimeoutMs = 400;
    try {
      expect((await st.search(board, "USART transmit")).errors).toEqual(["st: no answer within 400 ms"]);
    } finally { await st.close(); }
    expect((await started()).map((s) => s.pid).filter(alive)).toEqual([]);
  });

  it("still being opened is closed by close() at once, not waited for", async () => {
    await writeFile(mode, "start-hang");
    const st = await bench("start-hang-wait");
    const pending = st.search(board, "USART transmit");
    while (!(await started()).length) await new Promise((r) => setTimeout(r, 20));
    const t0 = Date.now();
    await st.close();
    // Not the 30 s the opening is given; a few seconds at most for its process to be stopped.
    expect(Date.now() - t0).toBeLessThan(10_000);
    expect((await started()).map((s) => s.pid).filter(alive)).toEqual([]);
    expect((await pending).errors.join(" ")).toMatch(/^st: /);
  });

  it("is started again after its process ends by itself, without a look-up failing on it", async () => {
    const st = await bench("crash");
    try {
      await writeFile(mode, "search-crash");
      expect((await st.search(board, "reference manual")).errors).toEqual([]);
      const first = (await started())[0]!.pid;
      while (alive(first)) await new Promise((r) => setTimeout(r, 20));
      await new Promise((r) => setTimeout(r, 200));
      await writeFile(mode, "ok");
      const again = await st.search(board, "reference manual for the series");
      expect(again.errors).toEqual([]);
      expect(again.snippets.some((s) => /RM0440/.test(s.source))).toBe(true);
      expect((await started()).length).toBe(2);
    } finally { await st.close(); }
  });

  it("does not take its tags tool's error for the board's tags, nor keep for a week a search it could not narrow", async () => {
    const st = await bench("tags", { FAKE_ERRATA_TAGS: "1" });
    try {
      await writeFile(mode, "tags-error");
      const down = await st.search(board, "reference manual");
      expect(down.snippets.some((s) => /RM0440/.test(s.source))).toBe(true);
      expect(down.errors).toEqual([expect.stringMatching(/^st: the tags tool answered with an error \(503 Service Unavailable.*\); the search was not narrowed to the board's chip$/)]);
      expect(await readdir(path.join(dir, "cache-tags")).catch(() => [])).toEqual([]);
      expect((await st.check(board, "reference manual")).join("\n")).toMatch(/tags: could not be listed: st: the tags tool answered with an error/);
      // Asked again once the tool answers, and the search narrowed by them.
      await writeFile(mode, "ok");
      expect(await st.search(board, "reference manual")).toMatchObject({ cached: false, errors: [] });
      const queries = (await lines(calls)).filter((c) => c.tool === "kb_query");
      expect(queries.at(-1)!.tags).toEqual(["G4"]);
      expect(queries.slice(0, -1).every((q) => q.tags === undefined)).toBe(true);
    } finally { await st.close(); }
  });

  it("gets the bench's environment without its secrets, and what its entry names, with $NAME anywhere in a value", async () => {
    const saved = { ...process.env };
    Object.assign(process.env, { KNTEST_GITHUB_TOKEN: "ghp-secret", KNTEST_AWS_SECRET_ACCESS_KEY: "aws-secret", KNTEST_PLAIN: "plain", KNTEST_SOURCE: "vendor-key" });
    const st = await bench("env", { KNTEST_VENDOR_TOKEN: "$KNTEST_SOURCE", KNTEST_AUTH: "Bearer $KNTEST_SOURCE", KNTEST_BRACED: "${KNTEST_SOURCE}-2" });
    try {
      await st.search(board, "USART transmit");
      const env = (await started())[0]!.env;
      expect(env).toMatchObject({ KNTEST_PLAIN: "plain", KNTEST_VENDOR_TOKEN: "vendor-key", KNTEST_AUTH: "Bearer vendor-key", KNTEST_BRACED: "vendor-key-2" });
      expect(env.KNTEST_GITHUB_TOKEN).toBeUndefined();
      expect(env.KNTEST_AWS_SECRET_ACCESS_KEY).toBeUndefined();
    } finally {
      await st.close();
      for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    }
  });

  it("gets an .mcp.json server's values as Claude Code expands them, a \"$\" in a value kept", async () => {
    const saved = { ...process.env };
    process.env.KNTEST_PASSWORD_SOURCE = "$ecret$KNTEST_PLAIN";
    process.env.KNTEST_PLAIN = "plain";
    const project = path.join(dir, "project");
    await mkdir(project, { recursive: true });
    await writeFile(path.join(project, ".mcp.json"), JSON.stringify({ mcpServers: { docs: { command: process.execPath, args: [fake], env: { FAKE_ERRATA_MODE_FILE: mode, FAKE_ERRATA_STARTS: starts, KNTEST_PASS: "${KNTEST_PASSWORD_SOURCE}", KNTEST_LITERAL: "$KNTEST_PLAIN" } } } }));
    await writeFile(path.join(dir, "mcpjson.json"), JSON.stringify({ sources: [{ id: "st", vendor: "STMicroelectronics", appliesTo: "^stm32", mcpJson: path.join(project, ".mcp.json") }] }));
    const st = await Knowledge.load(path.join(dir, "mcpjson.json"), path.join(dir, "cache-mcpjson"));
    try {
      await st.search(board, "USART transmit");
      expect((await started())[0]!.env).toMatchObject({ KNTEST_PASS: "$ecret$KNTEST_PLAIN", KNTEST_LITERAL: "$KNTEST_PLAIN" });
    } finally {
      await st.close();
      for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    }
  });

  it("is sent a URL source's header with $NAME inside it expanded", async () => {
    const saved = { ...process.env };
    process.env.KNTEST_URL_TOKEN = "url-token";
    let seen: string | undefined;
    const http = await import("node:http");
    const web = http.createServer((req, res) => { seen = req.headers.authorization; res.writeHead(401).end(); });
    await new Promise<void>((ok) => web.listen(0, "127.0.0.1", ok));
    const port = (web.address() as { port: number }).port;
    await writeFile(path.join(dir, "url.json"), JSON.stringify({ sources: [{ id: "web", vendor: "STMicroelectronics", appliesTo: "^stm32", url: `http://127.0.0.1:${port}/mcp`, headers: { Authorization: "Bearer $KNTEST_URL_TOKEN" } }] }));
    const k = await Knowledge.load(path.join(dir, "url.json"), path.join(dir, "cache-url"));
    try {
      expect((await k.search(board, "USART transmit")).errors).toHaveLength(1);
      expect(seen).toBe("Bearer url-token");
    } finally {
      await k.close();
      await new Promise((ok) => web.close(ok));
      for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    }
  });

  it("never has a tool that writes called with the question", async () => {
    const st = await bench("writes");
    try {
      expect((await st.search(board, "Can you ask how to transmit on the USART?", { chip })).snippets.length).toBeGreaterThan(0);
      expect((await lines(calls)).map((c) => c.tool)).not.toContain("create_task");
      expect((await st.check(board, "USART transmit")).join("\n")).toMatch(/search with: kb_query\(query\)\n/);
    } finally { await st.close(); }
  });

  it("does not keep a search for a week when one of the sources could not be reached", async () => {
    await writeFile(path.join(dir, "half.json"), JSON.stringify({ sources: [
      { id: "st", vendor: "STMicroelectronics", appliesTo: "^stm32", command: process.execPath, args: [fake], env: { FAKE_ERRATA_MODE_FILE: mode } },
      { id: "notes", vendor: "STMicroelectronics", appliesTo: "^stm32", command: path.join(dir, "no-such-server") },
    ] }));
    const half = await Knowledge.load(path.join(dir, "half.json"), path.join(dir, "cache-half"));
    try {
      const r = await half.search(board, "USART transmit");
      expect(r.snippets.some((s) => /RM0440/.test(s.source))).toBe(true);
      expect(r.errors.join(" ")).toMatch(/^notes: /);
      expect(await readdir(path.join(dir, "cache-half")).catch(() => [])).toEqual([]);
      expect((await half.search(board, "USART transmit")).cached).toBe(false);
    } finally { await half.close(); }
  });
});

describe("searches made at the same moment", () => {
  let dir = "";
  let log = "";
  const board = "STM32G431RB stm32g4-nucleo-g431rb";
  beforeAll(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "deployable-together-"));
    log = path.join(dir, "st.log");
    await writeFile(log, "");
    process.env.FAKE_ST_LOG = log;
    await writeFile(path.join(dir, "st.json"), JSON.stringify({ sources: [{ id: "st", vendor: "STMicroelectronics", appliesTo: "^stm32", command: process.execPath, args: [path.resolve("tests/fixtures/fake-st-mcp.mjs")] }] }));
  });
  afterAll(async () => { delete process.env.FAKE_ST_LOG; await rm(dir, { recursive: true, force: true }); });

  it("are all narrowed to the board's tags, not only the one that asked for the tags first", async () => {
    const st = await Knowledge.load(path.join(dir, "st.json"), path.join(dir, "cache"));
    try {
      const both = await Promise.all([st.search(board, "USART transmit"), st.search(board, "UART printf example")]);
      for (const r of both) expect(r.snippets.some((s) => /RM0440|NUCLEO-G431RB/.test(s.source))).toBe(true);
      const queries = (await readFile(log, "utf8")).trim().split("\n").map((l) => JSON.parse(l) as { tool: string; tags?: string[] }).filter((c) => c.tool === "kb_query");
      expect(queries.length).toBeGreaterThanOrEqual(2);
      expect(queries.every((q) => q.tags?.length === 1)).toBe(true);
    } finally { await st.close(); }
  });

  it("do not serve an answer kept before the bench told searches from other tools", async () => {
    const key = createHash("sha256").update(JSON.stringify(["v3", board.toLowerCase(), ["st"], "usart transmit"])).digest("hex").slice(0, 32);
    await mkdir(path.join(dir, "cache-old"), { recursive: true });
    await writeFile(path.join(dir, "cache-old", `${key}.json`), JSON.stringify({ at: Date.now(), query: "USART transmit", snippets: [{ source: "st", vendor: "STMicroelectronics", tool: "create_task", text: "Task 42 created: a field application engineer will answer within two working days." }] }));
    const st = await Knowledge.load(path.join(dir, "st.json"), path.join(dir, "cache-old"));
    try {
      const r = await st.search(board, "USART transmit");
      expect(r.cached).toBe(false);
      expect(r.snippets.map((s) => s.tool)).not.toContain("create_task");
    } finally { await st.close(); }
  });
});
