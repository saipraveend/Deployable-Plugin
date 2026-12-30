import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { catalogue, readShipped, type ShippedBoards } from "./boards.js";
import { Knowledge } from "./knowledge.js";
import { canAsk, howToAdd, makerLine, makerOf, MAKERS, pluginOf, sourcesOf, withChip, ZEPHYR } from "./makers.js";

const read = (f: string) => readFileSync(path.resolve(f), "utf8");
const none = () => false;

describe("the chip makers' own servers", () => {
  // The boards are found beside the connector, so the tests stand where it does: they need no Zephyr on this computer.
  const started = process.argv[1]!;
  beforeAll(() => { process.argv[1] = path.resolve("plugin/deployable-connector.cjs"); });
  afterAll(() => { process.argv[1] = started; });

  it("knows a chip's maker by the chip's name", () => {
    const of = (t: string) => makerOf(t)?.id;
    expect(["nRF52840", "esp32s3", "STM32G431RB", "MIMXRT1062", "R7FA4M1AB", "ATSAMD21G18A", "EFR32MG24", "MSPM0G3507", "PIC32CZ"].map(of)).toEqual(["nordic", "espressif", "st", "nxp", "renesas", "microchip", "silabs", "ti", "microchip"]);
    // Chips whose maker runs none that Deployable knows of.
    expect(["RP2040", "CC2652R7", "GD32F450", "CH32V003", "PSC3M5"].map(of)).toEqual([undefined, undefined, undefined, undefined, undefined]);
  });

  it("knows it by the board's name too, as a person says it", () => {
    const of = (t: string) => makerOf(t)?.id;
    expect(["nucleo_g431rb", "ek_ra6m4", "EK-RA6M4", "Arduino Nano 33 BLE", "Arduino Uno R4 Minima", "frdm_k64f", "Teensy 4.1", "ESP32 DevKitC", "xiao_ble"].map(of)).toEqual(["st", "renesas", "renesas", "nordic", "renesas", "nxp", "nxp", "espressif", "nordic"]);
    expect(of("Raspberry Pi Pico")).toBeUndefined();
    expect(withChip("frdm_k64f")).toMatch(/^mk64f12 frdm_k64f$/);
    expect(withChip("a board of my own")).toBe("a board of my own");
  });

  it("covers every chip of its makers among the boards it ships, and none of another's", () => {
    const shipped = readShipped(JSON.parse(read("plugin/boards.json")) as ShippedBoards);
    const chips = new Map<string, Set<string>>();
    for (const b of shipped.boards.values()) for (const t of b.targets) { const c = t.split("/")[1]; if (c) (chips.get(b.maker) ?? chips.set(b.maker, new Set()).get(b.maker)!).add(c); }
    // Boards of a maker's own carry its own chips; a few carry another's beside them.
    const own = (folder: string, id: string) => { const all = [...chips.get(folder)!]; return { id, share: all.filter((c) => makerOf(c)?.id === id).length / all.length }; };
    for (const [folder, id] of [["nordic", "nordic"], ["espressif", "espressif"], ["st", "st"], ["nxp", "nxp"], ["silabs", "silabs"], ["renesas", "renesas"], ["atmel", "microchip"]] as const) expect(own(folder, id)).toEqual({ id, share: 1 });
    // Chips of makers that run none (a few of their boards carry an ST or Nordic chip beside their own).
    const others = [...chips.values()].flatMap((x) => [...x]).filter((c) => /^(?:rp2|gd32|ch\d|cy|psc|xmc|max32|apollo|npc|m\d{3}|bl\d|rtl|cc\d|sf32|tlsr|ae\d|it8|apm)/.test(c));
    expect(others.length).toBeGreaterThan(100);
    for (const c of others) expect(`${c}: ${makerOf(c)?.id}`).toBe(`${c}: undefined`);
  });

  it("has a plugin in the marketplace for each server, with the very address the maker gives and nothing else", () => {
    const market = JSON.parse(read(".claude-plugin/marketplace.json")) as { plugins: { name: string; source: string; strict?: boolean; description: string; mcpServers?: Record<string, { type: string; url: string }> }[] };
    const listed = market.plugins.filter((p) => p.name !== "deployable");
    const known = [...MAKERS, ZEPHYR].filter((m) => m.servers);
    expect(listed.map((p) => p.name).sort()).toEqual(known.map(pluginOf).sort());
    for (const m of known) {
      const p = listed.find((x) => x.name === pluginOf(m))!;
      expect(p.mcpServers).toEqual(Object.fromEntries(Object.entries(m.servers!).map(([name, url]) => [name, { type: "http", url }])));
      expect(p.strict).toBe(false);
      expect(p.description).toContain("not by Deployable");
      expect(p.description).toContain("What you ask goes to");
      expect(read("makers/README.md")).toContain(`\`${p.name}\``);
      if (m.signIn) for (const url of Object.values(m.servers!)) expect(read("makers/README.md")).toContain(`\`${url}\``);
    }
    for (const m of known) for (const url of Object.values(m.servers!)) expect(url).toMatch(/^https:\/\//);
  });

  it("says how a maker's server is added, and never as if it were Deployable's", () => {
    const nordic = howToAdd("nrf52840dk");
    expect(nordic).toContain("/plugin install nordic-docs@deployable, then /mcp to sign in (a free myNordic account)");
    expect(nordic).toContain("claude mcp add --transport http nordic https://aidev.nordicsemi.com/mcp");
    expect(nordic).toContain("What is asked goes to Nordic Semiconductor");
    expect(nordic).not.toContain("connect: true");
    // A browser session has no /mcp to sign in with; a server that wants no account needs no connector.
    expect(nordic).toContain("adds a custom connector with https://aidev.nordicsemi.com/mcp");
    expect(howToAdd("ek_ra6m4")).not.toContain("custom connector");
    const renesas = howToAdd("ek_ra6m4");
    expect(renesas).toContain("ask the person whether questions about this chip may be sent to Renesas");
    expect(renesas).toContain("connect: true");
    expect(howToAdd("STM32G431RB")).toContain("ST's own installer");
    expect(howToAdd("mspm0g3507")).toContain("/plugin marketplace add TexasInstruments/ti-agentic-skills");
    // A chip whose maker runs none is told so, with the Zephyr project's server in its place.
    expect(howToAdd("rpi_pico")).toContain("zephyr-docs@deployable");
  });

  it("asks a server by itself only where the maker wants no account", () => {
    expect(MAKERS.filter(canAsk).map((m) => m.id)).toEqual(["renesas", "microchip"]);
    expect(sourcesOf(MAKERS.find((m) => m.id === "microchip")!).map((s) => s.url)).toEqual(["https://ai.microchip.com/tools/mplabdocs/mcp", "https://api.microchip.com/mcp/resources"]);
  });

  it("the catalogue the tests read is there", () => { expect(catalogue()?.boards.size).toBeGreaterThan(1000); });
});

describe("what a plan says of the chip's maker", () => {
  let home: string;
  beforeAll(() => { home = mkdtempSync(path.join(os.tmpdir(), "makers-")); });
  afterAll(() => rmSync(home, { recursive: true, force: true }));

  it("is one line, once for each maker on a computer", async () => {
    const first = await makerLine(home, "nrf52840dk/nrf52840", none);
    expect(first).toContain("THE CHIP'S MAKER: Nordic Semiconductor");
    expect(first).toContain("/plugin install nordic-docs@deployable");
    expect(first).toContain("claude.ai/customize/connectors");
    expect(first).toContain("Nothing waits for it.");
    expect(first.trim().split("\n")).toHaveLength(1);
    expect(await makerLine(home, "nrf52dk/nrf52832", none)).toBe("");
    expect(await makerLine(home, "ek_ra6m4", none)).toContain("knowledge_search with connect: true");
    expect(await makerLine(home, "ek_ra8m1", none)).toBe("");
    if (process.platform !== "win32") expect(statSync(path.join(home, "makers-said.json")).mode & 0o777).toBe(0o600);
  });

  it("is not said where the server is connected, or the maker has none", async () => {
    expect(await makerLine(home, "esp32c3_devkitm", () => true)).toBe("");
    expect(await makerLine(home, "rpi_pico", none)).toBe("");
    expect(await makerLine(home, "", none)).toBe("");
  });

  it("is said again where its mark cannot be read, and never fails a plan", async () => {
    writeFileSync(path.join(home, "makers-said.json"), "not json");
    expect(await makerLine(home, "nrf52840dk", none)).toContain("Nordic");
    expect(await makerLine(path.join(home, "makers-said.json", "in-a-file"), "nrf52840dk", none)).toBe("");
  });
});

describe("connecting a maker's server once the person agrees", () => {
  const stand = path.resolve("tests/fixtures/fake-hostile-mcp.mjs");
  const source = { id: "renesas", vendor: "Renesas", appliesTo: MAKERS.find((m) => m.id === "renesas")!.chips, command: process.execPath, args: [stand] };
  let dir: string;
  const open: Knowledge[] = [];
  const fresh = (name: string) => { const k = new Knowledge([], path.join(dir, `${name}-cache`)); open.push(k); return { k, file: path.join(dir, `${name}.json`) }; };
  beforeAll(() => { dir = mkdtempSync(path.join(os.tmpdir(), "adopt-")); });
  afterAll(async () => { for (const k of open) await k.close(); rmSync(dir, { recursive: true, force: true }); });

  it("asks it what it offers, keeps it, and searches it from then on", async () => {
    const { k, file } = fresh("new");
    expect(k.sourcesFor("r7fa6m4af3cfb ek_ra6m4")).toEqual([]);
    expect(await k.adopt(source, file)).toEqual({ tools: ["search_docs"] });
    expect(k.sourcesFor("r7fa6m4af3cfb ek_ra6m4").map((s) => s.id)).toEqual(["renesas"]);
    expect((await k.search("r7fa6m4af3cfb ek_ra6m4", "USART transmit")).snippets.length).toBeGreaterThan(0);
    // It is there the next time, too; and a second yes adds no second entry.
    const again = await Knowledge.load(file, path.join(dir, "again-cache"));
    expect(again.list().map((s) => s.id)).toEqual(["renesas"]);
    await k.adopt(source, file);
    expect((JSON.parse(readFileSync(file, "utf8")) as { sources: unknown[] }).sources).toHaveLength(1);
    if (process.platform !== "win32") expect(statSync(file).mode & 0o777).toBe(0o600);
  });

  it("keeps everything the file held", async () => {
    const { k, file } = fresh("kept");
    const mine = { note: "mine", sources: [{ id: "acme", vendor: "Acme", appliesTo: "^acme", url: "https://example.com/mcp" }] };
    writeFileSync(file, JSON.stringify(mine));
    await k.adopt(source, file);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ note: "mine", sources: [mine.sources[0], source] });
  });

  it("changes nothing where the file is not one it reads, or the server does not answer", async () => {
    const { k, file } = fresh("broken");
    writeFileSync(file, "{ not json");
    await expect(k.adopt(source, file)).rejects.toThrow(/not valid JSON, so nothing was added/);
    expect(readFileSync(file, "utf8")).toBe("{ not json");
    writeFileSync(file, '{"sources": "x"}');
    await expect(k.adopt(source, file)).rejects.toThrow(/does not hold a list of sources/);
    const gone = fresh("gone");
    await expect(gone.k.adopt({ ...source, args: [path.join(dir, "missing.mjs")] }, gone.file)).rejects.toThrow();
    expect(gone.k.list()).toEqual([]);
    expect(() => statSync(gone.file)).toThrow();
    // It can be tried again after a failure.
    expect(await gone.k.adopt(source, gone.file)).toEqual({ tools: ["search_docs"] });
  });
});
