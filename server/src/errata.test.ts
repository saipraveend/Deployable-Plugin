import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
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
