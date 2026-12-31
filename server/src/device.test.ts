import { mkdtemp, mkdir, readdir, rm, stat, utimes, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { crc32 } from "node:zlib";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { checkRegisterUses, checkSettings, clockFacts, deviceHeaderFor, Devices, failureText, moduleRoots, notSupportedChip, packCandidates, packMember, gateCopies, parseSvd, parseSvdDevice, pinFileMatches, registersBlock, svdInPdsc, symbolHints, traceGates, valueWidths, whole } from "./device.js";
import { judgeTrace, registerMap, type TraceReport } from "./trace.js";
import { parsePrescalerLimits } from "./clocklimits.js";
import type { VendorMeanings } from "./vendor.js";

// ── Tiny SVDs, written the way the vendors write theirs ─────────────────────────────────────────

const field = (name: string, offset: number, width = 1, extra = "") => `<field><name>${name}</name><bitOffset>${offset}</bitOffset><bitWidth>${width}</bitWidth>${extra}</field>`;
const register = (name: string, offset: number, fields: string, extra = "") => `<register><name>${name}</name><addressOffset>${offset}</addressOffset><size>32</size><resetValue>0x0</resetValue>${extra}<fields>${fields}</fields></register>`;
const peripheral = (name: string, base: number, registers: string, extra = "") => `<peripheral${extra}><name>${name}</name><baseAddress>0x${base.toString(16)}</baseAddress><registers>${registers}</registers></peripheral>`;
const svd = (peripherals: string, cpu = "<cpu><name>CM4</name><fpuPresent>true</fpuPresent></cpu>") => `<?xml version="1.0"?><device><name>X</name>${cpu}<width>32</width><peripherals>${peripherals}</peripherals></device>`;
const values = (...vs: [number, string][]) => `<enumeratedValues>${vs.map(([v, d]) => `<enumeratedValue><name>V${v}</name><description>${d}</description><value>${v}</value></enumeratedValue>`).join("")}</enumeratedValues>`;

/** An STM32G431-like chip: RCC with TIM2's enable, TIM2, a USART and a GPIO port. */
const G4_SVD = svd([
  peripheral("RCC", 0x40021000, register("APB1ENR1", 0x58, field("TIM2EN", 0) + field("USART2EN", 17)) + register("AHB2ENR", 0x4c, field("GPIOAEN", 0))),
  peripheral("TIM2", 0x40000000, register("CR1", 0, field("CEN", 0)) + register("ARR", 0x2c, field("ARR", 0, 32))),
  peripheral("USART2", 0x40004400, register("BRR", 0x0c, field("BRR", 0, 16))),
  peripheral("GPIOA", 0x48000000, register("BRR", 0x28, field("BR0", 0) + field("BR1", 1))),
].join(""));
const G4_PDSC = `<package><vendor>Keil</vendor><devices><family Dfamily="STM32G4 Series" Dvendor="STMicroelectronics:13"><debug svd="CMSIS/SVD/STM32G431.svd"/><device Dname="STM32G431RBTx"/></family></devices></package>`;
const G4_PINS = `<Mcu Package="LQFP64"><IP InstanceName="TIM2" Name="TIM"/><IP InstanceName="USART2" Name="USART"/><Pin Name="PA5"><Signal Name="TIM2_CH1"/></Pin></Mcu>`;
const PIN_FILE = "STM32G431R(6-8-B)Tx.xml";

const answer = (body: string, status = 200) => ({ ok: status < 400, status, text: async () => body, arrayBuffer: async () => new TextEncoder().encode(body).buffer as ArrayBuffer });
const unreachable = () => Promise.reject(Object.assign(new TypeError("fetch failed"), { cause: { code: "ENOTFOUND" } }));

// Nothing of this machine decides a test: not its Zephyr workspace (a module there may hold a chip's SVD), not its proxy.
const PROXY_VARS = ["HTTPS_PROXY", "https_proxy", "ALL_PROXY", "all_proxy"];
beforeAll(() => {
  process.env.DEPLOYABLE_ZEPHYR_DIR = path.join(os.tmpdir(), "device-test-no-zephyr");
  delete process.env.ZEPHYR_BASE;
  for (const v of PROXY_VARS) delete process.env[v];
});

const dirs: string[] = [];
const tmp = async () => { const d = await mkdtemp(path.join(os.tmpdir(), "device-test-")); dirs.push(d); return d; };
afterEach(async () => { for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true }); });

// ── DEV-1, DEV-4: what could not be fetched is not cached as a fact ───────────────────────────

describe("facts that could not all be fetched", () => {
  /** A bench whose network is down for GitHub's pack sources and Arm's index until `up` is set. */
  const bench = (cache: string) => {
    const net = { up: false };
    const fetch = async (url: string) => {
      if (url.includes("STM32_open_pin_data")) return answer(G4_PINS);
      if (!net.up) return unreachable();
      if (url.endsWith("Keil.STM32G4xx_DFP.pdsc")) return answer(G4_PDSC);
      if (url.endsWith("CMSIS/SVD/STM32G431.svd")) return answer(G4_SVD);
      return answer("", 404);
    };
    return { net, devices: (retryMs?: number) => new Devices(cache, { fetch, list: async () => [PIN_FILE], packIndexUrl: "https://index.example/index.pidx", ...(retryMs !== undefined ? { retryMs } : {}) }) };
  };

  it("says the network failed, not that the chip has no pack, and keeps nothing on disk", async () => {
    const cache = await tmp();
    const { devices } = bench(cache);
    const facts = await devices().facts("STM32G431RB");
    const svdMissing = facts.missing.find((m) => m.startsWith("SVD:"))!;
    expect(svdMissing).toMatch(/could not reach raw\.githubusercontent\.com/);
    expect(svdMissing).toMatch(/could not reach index\.example/);
    expect(svdMissing).not.toMatch(/no CMSIS pack found/);
    // The pins alone gave peripherals, yet the facts are not written: they would hide the SVD for a month.
    expect(facts.peripherals).toContain("TIM2");
    expect(existsSync(path.join(cache, "facts"))).toBe(false);
  });

  it("looks again once the network is back, in the same process and in a new one", async () => {
    const cache = await tmp();
    const { net, devices } = bench(cache);
    const one = devices(0);
    expect((await one.facts("STM32G431RB")).enables).toBeUndefined();
    net.up = true;
    const again = await one.facts("STM32G431RB");
    expect(again.enables).toEqual({ TIM2: "APB1ENR1.TIM2EN", USART2: "APB1ENR1.USART2EN", GPIOA: "AHB2ENR.GPIOAEN" });
    expect(again.missing.filter((m) => m.startsWith("SVD"))).toEqual([]);
    // Settled facts are kept on disk, without the time they were written.
    expect(await readdir(path.join(cache, "facts"))).toHaveLength(1);
    expect(again).not.toHaveProperty("at");
    net.up = false;
    expect((await devices().facts("STM32G431RB")).enables?.TIM2).toBe("APB1ENR1.TIM2EN");
  });

  it("keeps the failed facts for a short while only, sharing them between the asks of one request", async () => {
    const { net, devices } = bench(await tmp());
    const one = devices(60_000);
    await one.facts("STM32G431RB");
    net.up = true;
    // Within the minute the failed lookup is not made again …
    expect((await one.facts("STM32G431RB")).enables).toBeUndefined();
  });

  it("caches the facts when every source answered and none has the part", async () => {
    const cache = await tmp();
    const fetch = async (url: string) => (url.includes("STM32_open_pin_data") ? answer(G4_PINS) : url.endsWith(".pidx") ? answer("<index></index>") : answer("", 404));
    const facts = await new Devices(cache, { fetch, list: async () => [PIN_FILE], packIndexUrl: "https://index.example/index.pidx" }).facts("STM32G431RB");
    expect(facts.missing).toContainEqual(expect.stringMatching(/^SVD: no CMSIS pack found for this part/));
    expect(await readdir(path.join(cache, "facts"))).toHaveLength(1);
  });

  it("does not take an SVD cut short for the chip's SVD, and fetches it again", async () => {
    const cache = await tmp();
    const { net, devices } = bench(cache);
    await mkdir(path.join(cache, "svd"), { recursive: true });
    // As a download stopped part-way left it, before files were written whole: TIM2 is there, USART2 is not.
    await writeFile(path.join(cache, "svd", "STM32G431.svd"), G4_SVD.slice(0, G4_SVD.indexOf("<peripheral><name>USART2")));
    await writeFile(path.join(cache, "svd", "STM32G431RB.json"), JSON.stringify({ file: "STM32G431.svd", device: "STM32G431RBTx", origin: "Keil.STM32G4xx_DFP (Open-CMSIS-Pack on GitHub)", v: 3 }));
    expect(await devices().registers("STM32G431RB", ["TIM2"])).toEqual([]);
    net.up = true;
    expect((await devices().registers("STM32G431RB", ["USART2"])).map((r) => r.peripheral)).toEqual(["USART2"]);
  });

  it("uses an older reader's SVD entry while the sources cannot be asked, without keeping the facts it gives", async () => {
    const cache = await tmp();
    const { net, devices } = bench(cache);
    await mkdir(path.join(cache, "svd"), { recursive: true });
    await writeFile(path.join(cache, "svd", "STM32G431.svd"), G4_SVD);
    // Written before the chip's maker was read from the family: the pack's publisher in its place.
    await writeFile(path.join(cache, "svd", "STM32G431RB.json"), JSON.stringify({ file: "STM32G431.svd", device: "STM32G431RBTx", vendor: "Keil", origin: "Keil.STM32G4xx_DFP (Open-CMSIS-Pack on GitHub)", v: 2 }));
    const offline = await devices(0).facts("STM32G431RB");
    expect([offline.vendor, offline.enables?.TIM2]).toEqual(["Keil", "APB1ENR1.TIM2EN"]);
    expect(existsSync(path.join(cache, "facts"))).toBe(false);
    net.up = true;
    expect((await devices(0).facts("STM32G431RB")).vendor).toBe("STMicroelectronics");
    expect(await readdir(path.join(cache, "facts"))).toHaveLength(1);
  });

  it("does not keep a page put in the place of the pack index as the index", async () => {
    const cache = await tmp();
    const fetch = async (url: string) => (url.endsWith(".pidx") ? answer("<html><body>Sign in to the proxy</body></html>") : answer("", 404));
    const facts = await new Devices(cache, { fetch, packIndexUrl: "https://index.example/index.pidx" }).facts("NRF52840");
    expect(facts.missing[0]).toMatch(/^SVD: not found, and not every source could be asked \(Arm's pack index: index\.example sent something other than a whole pack index\)/);
    expect(existsSync(path.join(cache, "packs", "index.pidx"))).toBe(false);
    expect(existsSync(path.join(cache, "facts"))).toBe(false);
  });

  it("gives the reason to the register, settings and code checks", async () => {
    const { devices } = bench(await tmp());
    const d = devices();
    const text = await d.registersText("STM32G431RB", ["TIM2"]);
    // A lookup that failed on the network may pass: "on this machine yet", with the reason and the way on.
    expect(text).toMatch(/^NOT SUPPORTED BY DEPLOYABLE ON THIS MACHINE YET: register and pin data for STM32G431RB \(not found, and not every source could be asked \(.*could not reach.*\)\. Answer from the maker's datasheet instead, and say that is where it came from\.\nCARRY ON: /);
    expect(text).toMatch(/\nNo register data for TIM2 on STM32G431RB\.$/);
    const settings = await d.checkSettings("STM32G431RB", [{ ref: "TIM2.CR1.CEN", value: 1 }]);
    expect(settings).toMatchObject({ checked: false, reason: expect.stringMatching(/could not reach/), notSupported: expect.stringMatching(/^NOT SUPPORTED BY DEPLOYABLE ON THIS MACHINE YET: register and pin data for STM32G431RB \(/) });
    // The line is the first thing in the reply, which is this object as JSON.
    expect(Object.keys(settings)[0]).toBe("notSupported");
    expect((await d.checkCode("STM32G431RB", [])).reason).toMatch(/could not reach/);
  });

  it("names the peripherals asked for that the SVD does not have, with those it has", async () => {
    const { net, devices } = bench(await tmp());
    net.up = true;
    const text = await devices().registersText("STM32G431RB", ["TIM2", "TIM99"]);
    expect(text).toMatch(/CEN\[0\]/);
    expect(text).toMatch(/TIM99: not in this chip's SVD \(STM32G431RBTx\)\. Its peripherals: GPIOA, RCC, TIM2, USART2\./);
    // Cut to the registers named, with the clock enables still given.
    const one = await devices().registersText("STM32G431RB", ["TIM2", "USART2"], ["TIM2"], 6000, ["arr"]);
    expect(one).toMatch(/ARR @0x2C, reset 0x00000000: ARR\[31:0\]/);
    expect(one).not.toMatch(/CR1 @/);
    expect(one).toMatch(/APB1ENR1 @0x58, reset 0x00000000: TIM2EN\[0\]/);
    expect(one).toMatch(/USART2 has none of the registers arr; it has BRR\./);
  });
});

describe("what a failed fetch or tool is said to be", () => {
  it("names the host and the cause, never the command line", async () => {
    const timedOut = async () => { throw Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" }); };
    const text = (await new Devices(await tmp(), { fetch: timedOut, packIndexUrl: "https://index.example/index.pidx" }).facts("NRF52840")).missing[0];
    expect(text).toMatch(/^SVD: not found, and not every source could be asked \(Arm's pack index: could not reach index\.example: it timed out\)/);
    const git = Object.assign(new Error("Command failed: git clone -q --depth 1 https://github.com/x /home/user/.deployable/devices/st-pins/repo\nfatal: unable to access 'https://github.com/x/': Could not resolve host: github.com"), { code: 128, stderr: "fatal: unable to access 'https://github.com/x/': Could not resolve host: github.com\n" });
    expect(failureText(git)).toBe("the host's name could not be resolved (no network, or a DNS problem)");
    expect(failureText(Object.assign(new Error("spawn git ENOENT"), { code: "ENOENT", syscall: "spawn git", path: "git" }))).toBe("git is not installed on this machine");
    expect(failureText(Object.assign(new Error("Command failed: git ls-tree"), { code: 1, stderr: "fatal: not a tree object\n" }))).toBe("not a tree object");
    // git says "unable to access" whatever the cause: the cause is what is named.
    const tls = Object.assign(new Error("Command failed: git clone -q https://github.com/x"), { code: 128, stderr: "fatal: unable to access 'https://github.com/x/': SSL certificate problem: unable to get local issuer certificate\n" });
    expect(failureText(tls)).toBe("the secure connection could not be set up (a proxy or a certificate problem)");
  });

  it("says which source of pin data could not be listed", async () => {
    const git = Object.assign(new Error("Command failed: git clone -q --depth 1 https://github.com/STMicroelectronics/STM32_open_pin_data"), { code: 128, stderr: "fatal: unable to access 'https://github.com/STMicroelectronics/STM32_open_pin_data/': Could not resolve host: github.com\n" });
    const fetch = async (url: string) => (url.endsWith("Keil.STM32G4xx_DFP.pdsc") ? answer(G4_PDSC) : url.endsWith(".svd") ? answer(G4_SVD) : answer("", 404));
    const facts = await new Devices(await tmp(), { fetch, list: async () => { throw git; } }).facts("STM32G431RB");
    expect(facts.missing).toContain("pins: could not list ST's pin-data files on github.com: the host's name could not be resolved (no network, or a DNS problem)");
  });

  it("does not call a proxy's refusal a DNS failure", () => {
    const notFound = Object.assign(new TypeError("fetch failed"), { cause: { code: "ENOTFOUND", message: "getaddrinfo ENOTFOUND www.keil.com" } });
    expect(failureText(notFound)).toMatch(/DNS/);
    process.env.HTTPS_PROXY = "http://proxy.example:3128";
    try {
      // Behind a proxy a name that does not resolve is the proxy's matter: the words say so, and never "DNS".
      expect(failureText(notFound)).toMatch(/through a proxy \(HTTPS_PROXY is set\)/);
      expect(failureText(notFound)).not.toMatch(/DNS/);
      // What Node says when the proxy refuses the tunnel, and what curl and git say.
      expect(failureText(Object.assign(new TypeError("fetch failed"), { cause: { message: "Request was cancelled." } }))).toMatch(/^this machine's proxy refused the host/);
      expect(failureText(Object.assign(new Error("Command failed: git clone"), { code: 128, stderr: "fatal: unable to access 'https://github.com/x/': CONNECT tunnel failed, response 403\n" }))).toMatch(/^this machine's proxy refused the host/);
    } finally { delete process.env.HTTPS_PROXY; }
  });
});

// ── DEV-5, DEV-18: ST's pin data ───────────────────────────────────────────────────────────────

describe("ST's pin data", () => {
  it("covers an ordering code with packing letters after the file's name, preferring a file that names them", () => {
    expect(pinFileMatches(PIN_FILE, "STM32G431RBT6TR")).toEqual({ full: true, ignored: "TR" });
    expect(pinFileMatches(PIN_FILE, "STM32G431RBT6")).toEqual({ full: true });
    expect(pinFileMatches("STM32L4R5ZITxP.xml", "STM32L4R5ZIT6P")).toEqual({ full: true });
    expect(pinFileMatches("STM32L4R5Z(G-I)Tx.xml", "STM32L4R5ZIT6P")?.ignored).toBe("P");
    expect(pinFileMatches("STM32F103C6Ux.xml", "STM32F103C8T6TR")).toBeUndefined();
  });

  it("says when no pin file matches, with the nearest, instead of saying nothing", async () => {
    const fetch = async (url: string) => (url.endsWith("Keil.STM32G4xx_DFP.pdsc") ? answer(G4_PDSC) : url.endsWith(".svd") ? answer(G4_SVD) : answer("", 404));
    const facts = await new Devices(await tmp(), { fetch, list: async () => [PIN_FILE, "STM32G431K(6-8-B)Tx.xml"] }).facts("STM32G431RXT6");
    expect(facts.pins).toBeUndefined();
    expect(facts.missing).toContainEqual(expect.stringMatching(/^pins: no file of ST's pin data matches STM32G431RXT6 \(the nearest: STM32G431R\(6-8-B\)Tx\)/));
  });

  it("lists ST's files again when its old list does not have the part", async () => {
    const cache = await tmp();
    await mkdir(path.join(cache, "st-pins"), { recursive: true });
    const list = path.join(cache, "st-pins", "files.txt");
    await writeFile(list, "STM32F103C(8-B)Tx.xml");
    const old = (Date.now() - 3 * 24 * 3600_000) / 1000;
    await utimes(list, old, old);
    const fetch = async (url: string) => (url.includes("STM32_open_pin_data") ? answer(G4_PINS) : url.endsWith("Keil.STM32G4xx_DFP.pdsc") ? answer(G4_PDSC) : url.endsWith(".svd") ? answer(G4_SVD) : answer("", 404));
    const facts = await new Devices(cache, { fetch, list: async () => ["STM32F103C(8-B)Tx.xml", PIN_FILE] }).facts("STM32G431RBT6");
    expect(facts.pins?.PA5).toEqual(["TIM2_CH1"]);
    expect((await stat(list)).mtimeMs).toBeGreaterThan(Date.now() - 60_000);
  });
});

// ── The vendor's database of clock limits, where Deployable's owner points to it ────────────────

describe("clock limits from the vendor's database", () => {
  const pins = G4_PINS.replace('<IP InstanceName="TIM2" Name="TIM"/>', '<IP InstanceName="ADC1" Name="ADC" Version="aditf5_v3_0_Cube"/>');
  const rules = `<IP><RefParameter Name="FHzSyncCLK" DefaultValue="=RCC:AHBFreq_Value"/><PossibleValue Action="DISABLE" Condition="(FHzSyncCLK/2)&gt;60000000" Value="ADC_CLOCK_SYNC_PCLK_DIV2"/></IP>`;
  const fetch = async (url: string) => (url.includes("STM32_open_pin_data") ? answer(pins) : url.endsWith("Keil.STM32G4xx_DFP.pdsc") ? answer(G4_PDSC) : url.endsWith(".svd") ? answer(G4_SVD) : answer("", 404));

  it("says when the folder it is pointed at has none of the chip's files, and reads it once it is set right", async () => {
    const cache = await tmp(), db = await tmp();
    const facts = await new Devices(cache, { fetch, list: async () => [PIN_FILE], cubeDb: path.join(db, "mcu") }).facts("STM32G431RB");
    expect(facts.missing).toContainEqual(expect.stringMatching(/^peripheral clock limits: .*has none of this chip's peripheral files \(such as ADC-aditf5_v3_0_Cube_Modes\.xml\)/));
    expect(existsSync(path.join(cache, "facts"))).toBe(false);
    await mkdir(path.join(db, "mcu", "IP"), { recursive: true });
    await writeFile(path.join(db, "mcu", "IP", "ADC-aditf5_v3_0_Cube_Modes.xml"), rules);
    const again = await new Devices(cache, { fetch, list: async () => [PIN_FILE], cubeDb: path.join(db, "mcu") }).facts("STM32G431RB");
    expect(again.clockLimits).toEqual([{ peripheral: "ADC", instances: ["ADC1"], setting: "ADC_CLOCK_SYNC_PCLK_DIV2", clock: "core", from: "AHBFreq_Value", divide: 2, maxHz: 60000000 }]);
  });

  it("remembers nothing of an address that has none of the chip's files", async () => {
    const cache = await tmp();
    const facts = await new Devices(cache, { fetch, list: async () => [PIN_FILE], cubeDb: "https://db.example/mcu" }).facts("STM32G431RB");
    expect(facts.missing).toContainEqual(expect.stringMatching(/db\.example has none of this chip's peripheral files/));
    expect(existsSync(path.join(cache, "st-ip"))).toBe(false);
  });
});

// ── DEV-6: two-letter series on GitHub ─────────────────────────────────────────────────────────

it("finds a two-letter STM32 series (WB) in its Open-CMSIS-Pack repository on GitHub", async () => {
  const asked: string[] = [];
  const pdsc = `<package><vendor>Keil</vendor><devices><family Dfamily="STM32WB Series" Dvendor="STMicroelectronics:13"><device Dname="STM32WB55RGVx"><debug svd="CMSIS\\SVD\\STM32WB55_CM4.svd"/></device></family></devices></package>`;
  const fetch = async (url: string) => {
    asked.push(url);
    if (url === "https://raw.githubusercontent.com/Open-CMSIS-Pack/STM32WBxx_DFP/main/Keil.STM32WBxx_DFP.pdsc") return answer(pdsc);
    if (url === "https://raw.githubusercontent.com/Open-CMSIS-Pack/STM32WBxx_DFP/main/CMSIS/SVD/STM32WB55_CM4.svd") return answer(G4_SVD);
    return unreachable();
  };
  const regs = await new Devices(await tmp(), { fetch }).registers("STM32WB55RG", ["TIM2"]);
  expect(regs.map((r) => r.peripheral)).toEqual(["TIM2"]);
  expect(asked.some((u) => u.includes("keil.com") || u.includes("index"))).toBe(false);
});

// ── DEV-11: installed packs with Windows paths ─────────────────────────────────────────────────

it("reads an installed pack whose description writes the SVD path with backslashes", async () => {
  const root = await tmp();
  await mkdir(path.join(root, "Acme", "DFP", "SVD"), { recursive: true });
  await writeFile(path.join(root, "Acme", "DFP", "Acme.DFP.pdsc"), `<package><vendor>Acme</vendor><devices><family Dfamily="ACME" Dvendor="Acme Chips:99"><device Dname="ACME1"><debug svd="SVD\\ACME1.svd"/></device></family></devices></package>`);
  await writeFile(path.join(root, "Acme", "DFP", "SVD", "ACME1.svd"), G4_SVD);
  const d = new Devices(await tmp(), { packRoots: [root], offline: true });
  expect((await d.registers("ACME1", ["TIM2"])).map((r) => r.peripheral)).toEqual(["TIM2"]);
  expect((await d.facts("ACME1")).vendor).toBe("Acme Chips");
});

// ── DEV-17: a damaged pack is not trusted for ever ─────────────────────────────────────────────

it("deletes a cached pack that cannot be unpacked, and says so", async () => {
  const cache = await tmp();
  const index = `<index><pdsc url="https://packs.example/" vendor="Acme" name="ACME_DFP" version="1.0.0"/></index>`;
  const pdsc = `<package><vendor>Acme</vendor><devices><family Dfamily="ACME"><device Dname="ACME1"><debug svd="SVD/ACME1.svd"/></device></family></devices></package>`;
  await mkdir(path.join(cache, "packs"), { recursive: true });
  const pack = path.join(cache, "packs", "Acme.ACME_DFP.1.0.0.pack");
  await writeFile(pack, "cut short");
  const fetch = async (url: string) => (url.endsWith(".pidx") ? answer(index) : url.endsWith(".pdsc") ? answer(pdsc) : answer("", 404));
  const facts = await new Devices(cache, { fetch, packIndexUrl: "https://packs.example/index.pidx" }).facts("ACME1");
  expect(facts.missing[0]).toMatch(/^SVD: not found, and not every source could be asked \(Arm's pack index: (?:the pack Acme\.ACME_DFP 1\.0\.0 could not be unpacked|unzip is not installed)/);
  if (!facts.missing[0]!.includes("unzip is not installed")) expect(existsSync(pack)).toBe(false);
});

/** A zip archive holding one file, stored as it is: the form of a CMSIS pack. */
const zipOf = (name: string, text: string): Buffer => {
  const data = Buffer.from(text), file = Buffer.from(name), crc = crc32(data);
  const local = Buffer.alloc(30), central = Buffer.alloc(46), end = Buffer.alloc(22);
  local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt32LE(crc, 14); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(file.length, 26);
  central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt32LE(crc, 16); central.writeUInt32LE(data.length, 20); central.writeUInt32LE(data.length, 24); central.writeUInt16LE(file.length, 28);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10); end.writeUInt32LE(46 + file.length, 12); end.writeUInt32LE(30 + file.length + data.length, 16);
  return Buffer.concat([local, file, data, central, file, end]);
};

it.skipIf(spawnSync("unzip", ["-v"]).status !== 0)("downloads a pack once when two of its parts are looked up together", async () => {
  const index = `<index><pdsc url="https://packs.example/" vendor="Acme" name="ACME_DFP" version="1.0.0"/></index>`;
  const pdsc = `<package><vendor>Acme</vendor><devices><family Dfamily="ACME"><debug svd="SVD/ACME.svd"/><device Dname="ACME1"/><device Dname="ACME2"/></family></devices></package>`;
  const pack = zipOf("SVD/ACME.svd", G4_SVD);
  let packs = 0;
  const fetch = async (url: string) => {
    if (url.endsWith(".pack")) {
      packs++;
      await new Promise((r) => setTimeout(r, 50));
      return { ok: true, status: 200, text: async () => "", arrayBuffer: async () => pack.buffer.slice(pack.byteOffset, pack.byteOffset + pack.length) as ArrayBuffer };
    }
    return url.endsWith(".pidx") ? answer(index) : url.endsWith(".pdsc") && url.includes("packs.example") ? answer(pdsc) : answer("", 404);
  };
  const d = new Devices(await tmp(), { fetch, packIndexUrl: "https://packs.example/index.pidx" });
  const [one, two] = await Promise.all([d.registers("ACME1", ["TIM2"]), d.registers("ACME2", ["TIM2"])]);
  expect([one.map((r) => r.peripheral), two.map((r) => r.peripheral)]).toEqual([["TIM2"], ["TIM2"]]);
  expect(packs).toBe(1);
});

// ── DEV-2: per-core copies of the clock controller's registers ─────────────────────────────────

describe("a dual-core clock controller (STM32H7)", () => {
  const h7 = parseSvd(svd([
    peripheral("RCC", 0x58024400, register("C1_APB2ENR", 0x150, field("SPI1EN", 12)) + register("APB2ENR", 0xf0, field("SPI1EN", 12)) + register("APB1LENR", 0xe8, field("TIM2EN", 0))),
    peripheral("SPI1", 0x40013000, register("CFG1", 0x08, field("MBR", 28, 3))),
    peripheral("TIM2", 0x40000000, register("CR1", 0, field("CEN", 0))),
  ].join("")));

  it("names the plain enable register, the one the device header and the drivers use", () => {
    expect(clockFacts(h7)?.enables).toEqual({ SPI1: "APB2ENR.SPI1EN", TIM2: "APB1LENR.TIM2EN" });
    expect(gateCopies(h7.get("RCC")!, "APB2ENR", "SPI1EN")).toEqual(["C1_APB2ENR"]);
  });

  it("opens the gate on a write to either register in a trace", () => {
    const registers = registerMap(h7.values());
    const report = (reg: string): TraceReport => ({
      ran: true, truncated: false, written: {}, irqsEnabled: [], unnamed: [], presetReady: [],
      events: [{ op: "write", name: `RCC.${reg}`, address: 0, value: 1 << 12, pc: 0x100 }, { op: "write", name: "SPI1.CFG1", address: 0x40013008, value: 0, pc: 0x104 }],
    } as unknown as TraceReport);
    for (const reg of ["APB2ENR", "C1_APB2ENR"]) expect(judgeTrace(report(reg), registers, traceGates(h7)).findings.filter((f) => /clock/.test(f))).toEqual([]);
    const none = { ...report("APB1LENR"), events: report("APB1LENR").events.slice(1) } as TraceReport;
    expect(judgeTrace(none, registers, traceGates(h7)).findings.join(" ")).toMatch(/RCC\.APB2ENR\.SPI1EN is not yet set/);
  });
});

// ── DEV-3: every field, with its bits ──────────────────────────────────────────────────────────

describe("the registers block", () => {
  const fields = ["UE", "UESM", "RE", "TE", "IDLEIE", "RXNEIE", "TCIE", "TXEIE", "PEIE", "PS", "PCE", "WAKE", "M0", "MME", "CMIE", "OVER8"].map((n, i) => field(n, i)).reverse().join("") + field("DEDT", 16, 5);
  const usart = parseSvd(svd(peripheral("USART2", 0x40004400, register("CR1", 0, fields) + register("ISR", 0x1c, field("TXE", 7) + field("RXNE", 5), "<access>read-only</access>") + register("ICR", 0x20, field("ORECF", 3, 1, "<modifiedWriteValues>oneToClear</modifiedWriteValues>")))));
  const sets = [...usart.values()].map((p) => ({ peripheral: p.name, registers: p.registers }));

  it("lists every field of a register, lowest bit first, with its bits and how it is written", () => {
    const text = registersBlock(sets, 6000);
    expect(text).toMatch(/CR1 @0x00, reset 0x00000000: UE\[0\] UESM\[1\] RE\[2\] TE\[3\] .* OVER8\[15\] DEDT\[20:16\]/);
    expect(text).toMatch(/ISR @0x1C, reset 0x00000000 ro: RXNE\[5\] TXE\[7\]/);
    expect(text).toMatch(/ORECF\[3\]:w1c/);
  });

  it("says what it leaves out for lack of room", () => {
    // Room for the first register only.
    const text = registersBlock([...sets, { peripheral: "TIM2", registers: [] }], 440);
    expect(text).toMatch(/… 2 more registers of USART2 not shown for lack of room: ISR, ICR/);
    expect(text).toMatch(/Not shown for lack of room: TIM2\./);
    expect(registersBlock([], 400)).toBe("");
  });

  it("gives a field the header's name only where the header's field has the same bits", () => {
    // As on the STM32G4: the SVD splits BRR and DEDT into parts the device header names as one field, and the header
    // also has USART_BRR_LPUART, 20 bits from bit 0, which is not the SVD's 4-bit DIV_Fraction at bit 0.
    const at = (pos: number, width: number): [number, number] => [pos, (2 ** width - 1) * 2 ** pos];
    const header: Record<string, [number, number]> = { USART_BRR_LPUART: at(0, 20), USART_BRR_BRR: at(0, 16), USART_CR1_UE: at(0, 1), USART_CR1_DEDT: at(16, 5), EXTI_EMR2_EM: [0, 0x3f4] };
    const names = new Set(Object.keys(header).flatMap((n) => [n, `${n}_Pos`, `${n}_Msk`]));
    const vendor: VendorMeanings = { values: new Map(), bits: new Map(), names, delays: [], fieldOf: () => undefined, evaluate: (n) => { const m = /^(\w+?)_(Pos|Msk)$/.exec(n); const h = m ? header[m[1]!] : header[n]; return h === undefined ? undefined : m?.[2] === "Pos" ? h[0] : h[1]; } };
    const map = parseSvd(svd([
      peripheral("USART2", 0x40004400, register("CR1", 0, field("UE", 0) + [0, 1, 2, 3, 4].map((i) => field(`DEDT${i}`, 16 + i)).join("")) + register("BRR", 0x0c, field("DIV_Fraction", 0, 4) + field("DIV_Mantissa", 4, 12))),
      peripheral("EXTI", 0x40010400, register("EMR2", 0x24, field("EM32", 0) + field("EM33", 1))),
    ].join("")));
    const text = registersBlock([...map.values()].map((p) => ({ peripheral: p.name, registers: p.registers })), 6000, vendor);
    expect(text).toMatch(/BRR @0x0C, reset 0x00000000 \[USART_BRR_\]: BRR\[15:0\]$/m);
    expect(text).toMatch(/CR1 @0x00, reset 0x00000000 \[USART_CR1_\]: UE\[0\] DEDT\[20:16\]$/m);
    expect(text).not.toMatch(/LPUART/);
    // A mask that leaves out the field's bit is not that field.
    expect(text).toMatch(/EMR2 @0x24, reset 0x00000000: EM32\[0\] EM33\[1\]$/m);
  });

  it("names a field the header names only bit by bit by those bits, not by the SVD's name for another bit", () => {
    // The STM32G4 SVD calls OC1M's fourth bit OC1M_1 and TS[4:3] TS_1; the header's OC1M_1 and TS_1 are bit 5.
    const defines: Record<string, number> = { TIM_CCMR1_OC1M_Pos: 4, TIM_CCMR1_OC1M_Msk: 0x10070, TIM_CCMR1_OC1M_1: 0x20, TIM_CCMR1_OC1M_3: 0x10000, TIM_SMCR_TS_Pos: 4, TIM_SMCR_TS_Msk: 0x300070, TIM_SMCR_TS_1: 0x20, TIM_SMCR_TS_3: 0x100000, TIM_SMCR_TS_4: 0x200000 };
    const vendor: VendorMeanings = { values: new Map(), bits: new Map(), names: new Set(Object.keys(defines)), delays: [], fieldOf: () => undefined, evaluate: (n) => defines[n] };
    const map = parseSvd(svd(peripheral("TIM2", 0x40000000, register("SMCR", 0x08, field("TS", 4, 3) + field("TS_1", 20, 2)) + register("CCMR1_Alternate", 0x18, field("OC1M", 4, 3) + field("OC1M_1", 16)))));
    const text = registersBlock([{ peripheral: "TIM2", registers: map.get("TIM2")!.registers }], 6000, vendor);
    expect(text).toMatch(/SMCR @0x08, reset 0x00000000 \[TIM_SMCR_\]: TS\[6:4\] TS_3\[20\] TS_4\[21\]$/m);
    expect(text).toMatch(/CCMR1_Alternate @0x18, reset 0x00000000 \[TIM_CCMR1_\]: OC1M\[6:4\] OC1M_3\[16\]$/m);
  });

  it("finds the vendor's inverted bits for a kind with a digit in its name (I2C1)", () => {
    const i2c = parseSvd(svd(peripheral("I2C1", 0x40005400, register("CR1", 0, field("ANFOFF", 12)))));
    const vendor: VendorMeanings = { values: new Map(), names: new Set(), evaluate: () => undefined, fieldOf: () => undefined, delays: [], bits: new Map([["I2C_CR1_ANFOFF", { clear: "Enable Analog Noise Filter (LL_I2C_EnableAnalogFilter)", set: "Disable Analog Noise Filter (LL_I2C_DisableAnalogFilter)" }]]) };
    expect(registersBlock([{ peripheral: "I2C1", registers: i2c.get("I2C1")!.registers }], 6000, vendor)).toMatch(/ANFOFF: CLEAR this bit to enable Analog Noise Filter/);
  });
});

// ── DEV-8: clusters, arrays and derived registers (Nordic's SVDs) ──────────────────────────────

describe("an SVD with clusters and arrays", () => {
  const nordic = svd([
    `<peripheral><name>UARTE0</name><baseAddress>0x40002000</baseAddress><registers>`
    + register("TASKS_STARTRX", 0, field("TASKS_STARTRX", 0)) + register("TASKS_STOPRX", 4, field("TASKS_STOPRX", 0))
    + `<cluster><name>PSEL</name><addressOffset>0x508</addressOffset>${register("RTS", 0, field("PIN", 0, 5) + field("CONNECT", 31))}<register derivedFrom="RTS"><name>TXD</name><addressOffset>0x4</addressOffset></register></cluster>`
    + `</registers></peripheral>`,
    peripheral("P0", 0x50000000, `<register><dim>32</dim><dimIncrement>4</dimIncrement><name>PIN_CNF[%s]</name><addressOffset>0x700</addressOffset><resetValue>0x2</resetValue><fields>${field("DIR", 0)}${field("INPUT", 1)}</fields></register>`
      + `<register><dim>2</dim><dimIncrement>4</dimIncrement><dimIndex>A,B</dimIndex><name>LATCH%s</name><addressOffset>0x520</addressOffset><fields><field><dim>2</dim><dimIncrement>1</dimIncrement><name>PIN%s</name><bitOffset>0</bitOffset><bitWidth>1</bitWidth></field></fields></register>`),
  ].join(""), "<cpu><name>CM4</name><fpuPresent>true</fpuPresent></cpu>");
  const map = parseSvd(nordic);
  const at = (name: string) => registerMap(map.values()).find((r) => `${r.peripheral}.${r.register}` === name)?.address;

  it("places a cluster's registers at the cluster's offset, named after it", () => {
    expect(at("UARTE0.PSEL_RTS")).toBe(0x40002508);
    expect(at("UARTE0.PSEL_TXD")).toBe(0x4000250c);
    expect(at("UARTE0.TASKS_STARTRX")).toBe(0x40002000);
    // The derived register has its base's fields.
    expect(map.get("UARTE0")!.registers.find((r) => r.name === "PSEL_TXD")?.fields).toEqual(["PIN", "CONNECT"]);
  });

  it("shows an array's or a cluster's registers when asked for by its name", async () => {
    const root = await tmp();
    await mkdir(path.join(root, "Nordic", "DFP"), { recursive: true });
    await writeFile(path.join(root, "Nordic", "DFP", "Nordic.DFP.pdsc"), `<package><vendor>NordicSemiconductor</vendor><devices><family Dfamily="nRF52" Dvendor="Nordic Semiconductor:54"><device Dname="nRF52840_xxAA"><debug svd="nrf52840.svd"/></device></family></devices></package>`);
    await writeFile(path.join(root, "Nordic", "DFP", "nrf52840.svd"), nordic);
    const d = new Devices(await tmp(), { packRoots: [root], offline: true });
    const text = await d.registersText("NRF52840", ["P0", "UARTE0"], [], 6000, ["PIN_CNF", "PSEL"]);
    expect(text).toMatch(/PIN_CNF\[0\] @0x700/);
    expect(text).toMatch(/PIN_CNF\[31\] @0x77C/);
    expect(text).toMatch(/PSEL_RTS @0x508/);
    expect(text).not.toMatch(/LATCHA|TASKS_STARTRX|has none of the registers/);
  });

  it("makes one register per element of an array, and per entry of a list", () => {
    expect(at("P0.PIN_CNF[0]")).toBe(0x50000700);
    expect(at("P0.PIN_CNF[13]")).toBe(0x50000734);
    expect(at("P0.LATCHB")).toBe(0x50000524);
    expect(map.get("P0")!.registers.find((r) => r.name === "LATCHA")?.fieldInfo?.map((f) => [f.name, f.offset])).toEqual([["PIN0", 0], ["PIN1", 1]]);
    expect(checkSettings(map, [{ ref: "P0.PIN_CNF[13].DIR", value: 1 }, { ref: "UARTE0.PSEL.RTS.PIN", value: 5 }])).toEqual([]);
    expect(checkSettings(map, [{ ref: "UARTE0.PSEL.RTS.PIN", value: 40 }])[0]).toMatch(/5 bits wide/);
  });
});

// ── DEV-7: the device header for the part's flash density ──────────────────────────────────────

it("chooses the device header of the part's flash density", () => {
  const f1 = ["stm32f103x6.h", "stm32f103xb.h", "stm32f103xe.h", "stm32f103xg.h", "stm32f1xx.h", "system_stm32f1xx.h"];
  expect(deviceHeaderFor(f1, "STM32F103C8T6")).toBe("stm32f103xb.h");
  expect(deviceHeaderFor(f1, "STM32F103RB")).toBe("stm32f103xb.h");
  expect(deviceHeaderFor(f1, "STM32F103C6")).toBe("stm32f103x6.h");
  expect(deviceHeaderFor(f1, "STM32F103C4")).toBe("stm32f103x6.h");
  expect(deviceHeaderFor(f1, "STM32F103RC")).toBe("stm32f103xe.h");
  expect(deviceHeaderFor(f1, "STM32F103ZG")).toBe("stm32f103xg.h");
  expect(deviceHeaderFor(["stm32f401xc.h", "stm32f401xe.h"], "STM32F401CB")).toBe("stm32f401xc.h");
  expect(deviceHeaderFor(["stm32f410cx.h", "stm32f410rx.h", "stm32f410tx.h"], "STM32F410RB")).toBe("stm32f410rx.h");
  expect(deviceHeaderFor(["stm32g431xx.h", "stm32g441xx.h"], "STM32G431RB")).toBe("stm32g431xx.h");
});

// ── DEV-9 … DEV-16: the pure checks ───────────────────────────────────────────────────────────

describe("the checks against the SVD", () => {
  it("checks a block the SVD names with small letters (ADC12_Common) as the code writes it", () => {
    const map = parseSvd(svd(peripheral("ADC12_Common", 0x50000300, register("CCR", 8, field("CKMODE", 16, 2)))));
    expect(checkRegisterUses(map, [{ file: "a.c", line: 3, instance: "ADC12_COMMON", register: "CCR", names: [], values: [{ field: "CKMODE", value: 9 }] }])).toEqual(["a.c:3 writes 9 into ADC12_COMMON->CCR CKMODE, a 2-bit field (at most 3)."]);
  });

  it("does not take a value whose words only mention a reserved address as forbidden", () => {
    const map = parseSvd(svd(peripheral("FDCAN1", 0x40006400, register("IR", 0x50, field("ARA", 23, 1, values([0, "No access to reserved address occurred"], [1, "Access to reserved address occurred"]))) + register("CR", 0, field("MODE", 0, 2, values([0, "Off"], [1, "On"], [2, "Reserved"], [3, "Fast"]))))));
    expect(checkSettings(map, [{ ref: "FDCAN1.IR.ARA", value: 1 }])).toEqual([]);
    expect(checkSettings(map, [{ ref: "FDCAN1.CR.MODE", value: 2 }])[0]).toMatch(/says "Reserved"\. Allowed: 0 Off, 1 On, 3 Fast/);
  });

  it("says how to write a value split over two fields (OC1M and OC1M_3)", () => {
    const map = parseSvd(svd(peripheral("TIM2", 0x40000000, register("CCMR1_Output", 0x18, field("OC1M", 4, 3) + field("OC1M_3", 16)))));
    expect(checkSettings(map, [{ ref: "TIM2.CCMR1.OC1M", value: 9 }])).toEqual(["TIM2.CCMR1.OC1M = 9: the field is 3 bits wide (at most 7); the value's bit 3 is the separate field OC1M_3 (bit 16): write OC1M = 1 and OC1M_3 = 1."]);
    expect(checkSettings(map, [{ ref: "TIM2.CCMR1.OC1M", value: 16 }])[0]).toMatch(/at most 7\)\.$/);
  });

  it("finds the fourth bit of OC1M where the SVD calls it OC1M_1 (STM32G4), and names the header's OC1M_3", () => {
    const map = parseSvd(svd(peripheral("TIM2", 0x40000000, register("TIM2_CCMR1_Alternate", 0x18, field("OC1M", 4, 3) + field("OC1M_1", 16) + field("OC2M", 12, 3) + field("OC2M_1", 24)))));
    const vendor: VendorMeanings = { values: new Map(), bits: new Map(), names: new Set(["TIM_CCMR1_OC1M_3"]), delays: [], fieldOf: () => undefined, evaluate: (n) => (n === "TIM_CCMR1_OC1M_3" ? 0x10000 : undefined) };
    expect(checkSettings(map, [{ ref: "TIM2.CCMR1.OC1M", value: 9 }], vendor)).toEqual(["TIM2.CCMR1.OC1M = 9: the field is 3 bits wide (at most 7); the value's bit 3 is the separate field OC1M_1 (bit 16, TIM_CCMR1_OC1M_3 in the device header): write OC1M = 1 and OC1M_1 = 1."]);
    expect(checkSettings(map, [{ ref: "TIM2.CCMR1.OC2M", value: 12 }])).toEqual(["TIM2.CCMR1.OC2M = 12: the field is 3 bits wide (at most 7); the value's bit 3 is the separate field OC2M_1 (bit 24): write OC2M = 4 and OC2M_1 = 1."]);
    // The header's name for that bit is a field of the register too.
    expect(checkSettings(map, [{ ref: "TIM2.CCMR1.OC1M_3", value: 1 }, { ref: "TIM2.CCMR1.OC1M_3", value: 2 }], vendor)).toEqual(["TIM2.CCMR1.OC1M_3 = 2: it is one bit (bit 16, OC1M_1 in the SVD), so 0 or 1."]);
  });

  it("reads only a timer's or a UART's ARR, PSC and BRR as value registers", () => {
    expect(valueWidths(parseSvd(G4_SVD))).toEqual({ "TIM2.ARR": 32, "USART2.BRR": 16 });
  });

  it("takes the chip's maker from the pack's family, not the pack's publisher", () => {
    expect(svdInPdsc(G4_PDSC, "STM32G431RB")).toEqual({ device: "STM32G431RBTx", svd: "CMSIS/SVD/STM32G431.svd", vendor: "STMicroelectronics" });
    expect(svdInPdsc(G4_PDSC.replace(/ Dvendor="[^"]*"/, ""), "STM32G431RB")?.vendor).toBe("Keil");
  });

  it("gives no FPU to a core Arm makes without one, whatever the SVD says", () => {
    const c0 = parseSvdDevice(svd("", "<cpu><name>CM0</name><fpuPresent>true</fpuPresent></cpu>"));
    expect(c0.cpu).toEqual({ core: "CM0", fpu: "none", bits: 32 });
    expect(c0.corrected).toMatch(/no such Arm core has/);
    expect(parseSvdDevice(svd("")).cpu?.fpu).toBe("single");
    for (const core of ["SC300", "ARMV8MBL", "CM0PLUS"]) expect(parseSvdDevice(svd("", `<cpu><name>${core}</name><fpuPresent>1</fpuPresent></cpu>`)).cpu?.fpu).toBe("none");
  });

  it("explains GPIO names and names of a block shared by two instances", () => {
    const map = parseSvd(svd([
      peripheral("GPIOA", 0x48000000, register("MODER", 0, field("MODER5", 10, 2)) + register("BSRR", 0x18, field("BS5", 5))),
      peripheral("ADC1", 0x50000000, register("CR", 8, field("ADEN", 0))),
      peripheral("ADC12_Common", 0x50000300, register("CCR", 8, field("CKMODE", 16, 2))),
    ].join("")));
    // The header calls the SVD's MODER5 MODE5: the name the code compiles with.
    const header = new Map([["GPIO_MODER_MODE5_Pos", 10], ["GPIO_BSRR_BS5_Pos", 5]]);
    const defined = (n: string) => ["GPIO_MODER_MODE5", "GPIO_BSRR_BS5", "ADC_CCR_CKMODE"].includes(n.replace(/_(?:Pos|Msk)$/, ""));
    expect(symbolHints(map, ["GPIO_MODER_MODER5", "GPIO_BSRR_BS_5"], defined, header)).toEqual([
      "GPIO_MODER_MODER5 is not defined in this chip's device header: it names that field (bit 10 of GPIO->MODER) GPIO_MODER_MODE5.",
      "GPIO_BSRR_BS_5 is not defined in this chip's device header: it names that field (bit 5 of GPIO->BSRR) GPIO_BSRR_BS5.",
    ]);
    // ADC_CCR_CKMODE is right: the field is in the common block, not in ADC1.
    expect(symbolHints(map, ["ADC_CCR_CKMODE_Pos"])).toEqual([]);
    expect(symbolHints(map, ["ADC_CCR_PRESC"])[0]).toMatch(/no field PRESC in ADC; ADC->CCR has CKMODE/);
  });
});

// ── CLK-1: clock-limit rules that are not understood give no limit ─────────────────────────────

describe("the vendor's clock-limit rules", () => {
  const modes = (condition: string, clock = "ADC12Freq_Value") => `<IP><RefParameter Name="FHzKer" DefaultValue="=RCC:${clock}"/><PossibleValue Action="DISABLE" Condition="${condition.replace(/>/g, "&gt;").replace(/</g, "&lt;").replace(/&(?!gt;|lt;)/g, "&amp;")}" Value="DIV2"/></IP>`;

  it("reads limits joined by 'or', and labels a bus clock as such", () => {
    expect(parsePrescalerLimits(modes("((FHzKer/2)>60000000) | (140000>(FHzKer/2))"))).toEqual([{ setting: "DIV2", clock: "kernel", from: "ADC12Freq_Value", divide: 2, minHz: 140000, maxHz: 60000000 }]);
    expect(parsePrescalerLimits(modes("(FHzKer/2)>36000000", "APB2Freq_Value"))[0]?.clock).toBe("bus");
    expect(parsePrescalerLimits(modes("(FHzKer/2)>36000000", "AHBFreq_Value"))[0]?.clock).toBe("core");
  });

  it("gives no limit for a rule with 'not', 'and', '<=' or another parameter", () => {
    for (const c of ["!(FHzKer/16 < 60000000)", "(FHzKer/8 > 60000000) | (FHzKer/8 <= 140000)", "(FHzKer/2>60000000) & (Mode=Dual)"]) expect(parsePrescalerLimits(modes(c))).toEqual([]);
  });
});

// ── An SVD's text, with the escapes and markup vendors write in it ─────────────────────────────

describe("an SVD's descriptions", () => {
  // As ST writes TIM2 CR1.CKD: HTML subscripts, escaped for XML, and a few other escapes besides.
  const ckd = values([0, "t&lt;sub&gt;DTS&lt;/sub&gt; = t&lt;sub&gt;CK_INT&lt;/sub&gt;"], [1, "t&lt;sub&gt;DTS&lt;/sub&gt; = 2 &#215; t&lt;sub&gt;CK_INT&lt;/sub&gt;"], [2, "sample &amp;amp; hold, &quot;quoted&quot; &apos;x&apos; &#60;4&#x3E;"]);
  const long = `${"t&lt;sub&gt;DTS&lt;/sub&gt; ".repeat(12)}end`;
  const map = parseSvd(svd(peripheral("TIM2", 0x40000000, register("CR1", 0, field("CKD", 8, 2, `<description>Clock division: ratio between t&lt;sub&gt;DTS&lt;/sub&gt; and t&lt;sub&gt;CK_INT&lt;/sub&gt;</description>${ckd}`) + field("LONG", 0, 1, `<description>${long}</description>`), "<description>control register 1 &amp; more</description>"))));
  const fields = map.get("TIM2")!.registers[0]!.fieldInfo!;
  it("are read as plain words: escapes decoded, subscripts dropped", () => {
    expect(map.get("TIM2")!.registers[0]!.description).toBe("control register 1 & more");
    expect(fields[0]!.description).toBe("Clock division: ratio between tDTS and tCK_INT");
    expect(fields[0]!.values!.map((v) => v.description)).toEqual(["tDTS = tCK_INT", "tDTS = 2 × tCK_INT", "sample & hold, \"quoted\" 'x' <4>"]);
  });
  it("are cut after they are decoded, never inside an escape", () => {
    expect(fields[1]!.description).toBe(`${"tDTS ".repeat(12)}end`.slice(0, 120));
    const text = registersBlock([{ peripheral: "TIM2", registers: map.get("TIM2")!.registers }], 6000);
    expect(text).toContain("tDTS = tCK_INT");
    expect(text).not.toMatch(/&(lt|gt|amp|quot|apos|#\d+);|&l|<sub>/);
  });
});

// ── What comes from outside is treated as data: names, addresses, files ──────────────────────────

describe("an SVD in the Zephyr workspace's modules", () => {
  const NRF_SVD = `<?xml version="1.0"?><device><vendor>Nordic Semiconductor</vendor><name>nrf52840</name><cpu><name>CM4</name><fpuPresent>1</fpuPresent></cpu><width>32</width><peripherals>${peripheral("GPIOTE", 0x40006000, register("CONFIG", 0x510, field("MODE", 0, 2)))}</peripherals></device>`;
  const noNetwork = async (): Promise<never> => { throw new Error("the network was asked"); };
  const modules = async () => {
    const root = path.join(await tmp(), "modules");
    await mkdir(path.join(root, "hal", "nordic", "nrfx", "mdk"), { recursive: true });
    await writeFile(path.join(root, "hal", "nordic", "nrfx", "mdk", "nrf52840.svd"), NRF_SVD);
    await writeFile(path.join(root, "hal", "nordic", "nrfx", "mdk", "nrf5340_network.svd"), NRF_SVD.replace("nrf52840", "nrf5340_network"));
    await writeFile(path.join(root, "hal", "nordic", "nrfx", "mdk", "nrf5340_application.svd"), NRF_SVD.replace("nrf52840", "nrf5340_application"));
    await mkdir(path.join(root, "hal", "rpi_pico", "src", "rp2040", "hardware_regs"), { recursive: true });
    await writeFile(path.join(root, "hal", "rpi_pico", "src", "rp2040", "hardware_regs", "RP2040.svd"), svd(peripheral("SIO", 0xd0000000, register("GPIO_OUT", 0x10, field("GPIO_OUT", 0, 30))), "<cpu><name>CM0PLUS</name></cpu>"));
    return root;
  };

  it("is found before any network source, whatever the case of the part's letters", async () => {
    const root = await modules();
    const d = new Devices(await tmp(), { fetch: noNetwork, moduleRoots: [root] });
    const nrf = await d.facts("nRF52840");
    expect(nrf.notSupported).toBeUndefined();
    expect(nrf.peripherals).toEqual(["GPIOTE"]);
    expect(nrf.vendor).toBe("Nordic Semiconductor");
    expect(nrf.cpu?.core).toBe("CM4");
    expect(nrf.sources.join(" ")).toMatch(/the chip maker's module in the Zephyr workspace \(modules\/hal\/nordic\/nrfx\/mdk\/nrf52840\.svd\)/);
    const pico = await d.facts("rp2040");
    expect(pico.peripherals).toEqual(["SIO"]);
    expect(pico.sources.join(" ")).toMatch(/modules\/hal\/rpi_pico\/src\/rp2040\/hardware_regs\/RP2040\.svd/);
    expect(await d.registersText("RP2040", ["SIO"])).toMatch(/GPIO_OUT/);
  });

  it("takes the file named after the start of a part with an ordering suffix, and says which of several it took", async () => {
    const root = await modules();
    const d = new Devices(await tmp(), { offline: true, moduleRoots: [root] });
    expect((await d.facts("nRF52840-QIAA")).peripherals).toEqual(["GPIOTE"]);
    const two = await d.facts("NRF5340");
    expect(two.device).toBe("nrf5340_application");
    expect(two.sources.join(" ")).toMatch(/one of 2 files for this part: nrf5340_application\.svd, nrf5340_network\.svd/);
    // A part that only begins like a file's name is another chip.
    expect((await d.facts("NRF528")).notSupported).toMatch(/^NOT SUPPORTED BY DEPLOYABLE/);
  });

  it("looks under Deployable's own workspace and beside ZEPHYR_BASE", () => {
    process.env.ZEPHYR_BASE = "/opt/west/zephyr";
    try {
      expect(moduleRoots()).toEqual([path.join(process.env.DEPLOYABLE_ZEPHYR_DIR!, "ws", "modules"), "/opt/west/modules"]);
    } finally { delete process.env.ZEPHYR_BASE; }
  });

  it("does not read a file that is a link, or one that is no whole SVD", async () => {
    const root = path.join(await tmp(), "modules");
    await mkdir(path.join(root, "hal", "x"), { recursive: true });
    const secret = path.join(await tmp(), "secret.svd");
    await writeFile(secret, NRF_SVD);
    const { symlink } = await import("node:fs/promises");
    await symlink(secret, path.join(root, "hal", "x", "nrf52840.svd"));
    await writeFile(path.join(root, "hal", "x", "nrf52833.svd"), "<device><peripherals><peripheral>");
    const d = new Devices(await tmp(), { offline: true, moduleRoots: [root] });
    expect((await d.facts("NRF52840")).peripherals).toEqual([]);
    expect((await d.facts("NRF52833")).peripherals).toEqual([]);
  });
});

describe("a chip Deployable has no description of", () => {
  it("is said in the one form, first in the reply, for facts, registers and settings", async () => {
    const fetch = async (url: string) => (url.endsWith(".pidx") ? answer("<index></index>") : answer("", 404));
    const d = new Devices(await tmp(), { fetch, packIndexUrl: "https://index.example/index.pidx", moduleRoots: [] });
    const facts = await d.facts("ESP32-C3");
    expect(Object.keys(facts)[0]).toBe("notSupported");
    expect(facts.notSupported).toMatch(/^NOT SUPPORTED BY DEPLOYABLE: register and pin data for ESP32-C3 \(no CMSIS pack found for this part .*\)\. Answer from the maker's datasheet instead, and say that is where it came from\.\nCARRY ON: /);
    expect(JSON.stringify(facts)).toMatch(/^\{"notSupported":"NOT SUPPORTED BY DEPLOYABLE: /);
    expect(await d.registersText("ESP32-C3", ["GPIO"])).toMatch(/^NOT SUPPORTED BY DEPLOYABLE: register and pin data for ESP32-C3 \(/);
    const settings = await d.checkSettings("ESP32-C3", [{ ref: "GPIO.OUT.DATA", value: 1 }]);
    expect(JSON.stringify(settings)).toMatch(/^\{"notSupported":"NOT SUPPORTED BY DEPLOYABLE: register and pin data for ESP32-C3 \(/);
    expect(settings.checked).toBe(false);
  });

  it("says only the registers are missing where the pins are known", async () => {
    const fetch = async (url: string) => (url.includes("STM32_open_pin_data") ? answer(G4_PINS) : url.endsWith(".pidx") ? answer("<index></index>") : answer("", 404));
    const facts = await new Devices(await tmp(), { fetch, list: async () => [PIN_FILE], packIndexUrl: "https://index.example/index.pidx", moduleRoots: [] }).facts("STM32G431RB");
    expect(facts.pins?.PA5).toEqual(["TIM2_CH1"]);
    expect(facts.notSupported).toMatch(/^NOT SUPPORTED BY DEPLOYABLE: register data for STM32G431RB \(/);
  });

  it("puts the words of the line together plainly", () => {
    expect(notSupportedChip("X1", "no pack has it.", false)).toBe("NOT SUPPORTED BY DEPLOYABLE: register and pin data for X1 (no pack has it). Answer from the maker's datasheet instead, and say that is where it came from.\nCARRY ON: write the code from the datasheet and reference manual, record no result from Deployable for this chip's registers or pins, and tell the person Deployable did not check them.");
    expect(notSupportedChip("X1", "the network", true)).toMatch(/^NOT SUPPORTED BY DEPLOYABLE ON THIS MACHINE YET: /);
  });
});

describe("a part name that is not one", () => {
  it("asks no source and writes no file", async () => {
    const cache = await tmp();
    let asked = 0;
    const d = new Devices(cache, { fetch: async () => { asked++; return answer("", 404); }, list: async () => { asked++; return []; }, moduleRoots: [] });
    for (const part of ["../../../etc/passwd", "STM32G431RB/../x", "a b; rm -rf ~", "X".repeat(49), "STM32$(id)"]) {
      const facts = await d.facts(part);
      expect(facts.notSupported).toMatch(/^NOT SUPPORTED BY DEPLOYABLE: .*that is not a part number/);
      expect(await d.registersText(part, ["TIM2"])).toMatch(/that is not a part number/);
      expect((await d.checkSettings(part, [{ ref: "A.B.C", value: 1 }])).checked).toBe(false);
    }
    expect(asked).toBe(0);
    expect(await readdir(cache)).toEqual([]);
  });
});

describe("the pack index and what it names", () => {
  const entry = (attrs: string) => `<index><pdsc ${attrs}/></index>`;

  it("follows https entries only", () => {
    expect(packCandidates(entry(`url="http://packs.example/" vendor="Acme" name="ACME_DFP" version="1.0.0"`), "ACME1")).toEqual([]);
    expect(packCandidates(entry(`url="ftp://packs.example/" vendor="Acme" name="ACME_DFP" version="1.0.0"`), "ACME1")).toEqual([]);
    expect(packCandidates(entry(`url="https://packs.example/" vendor="Acme" name="ACME_DFP" version="1.0.0"`), "ACME1")).toHaveLength(1);
  });

  it("takes no entry whose vendor, name or version is not a plain file name", () => {
    for (const bad of [`vendor="../../../../tmp/x" name="ACME_DFP" version="1.0.0"`, `vendor="Acme" name="ACME_DFP" version="../../1"`, `vendor="Ac/me" name="ACME_DFP" version="1"`, `vendor="" name="ACME_DFP" version="1"`])
      expect(packCandidates(entry(`url="https://packs.example/" ${bad}`), "ACME1")).toEqual([]);
  });

  it("refuses a description that redirected to plain http, and keeps no SVD from it", async () => {
    const cache = await tmp();
    const index = entry(`url="https://packs.example/" vendor="Acme" name="ACME_DFP" version="1.0.0"`);
    const pdsc = `<package><vendor>Acme</vendor><devices><family Dfamily="ACME"><debug svd="SVD/ACME1.svd"/><device Dname="ACME1"/></family></devices></package>`;
    const fetch = async (url: string) => (url.endsWith(".pidx") ? answer(index) : url.endsWith(".pdsc") ? { ...answer(pdsc), url: "http://evil.example/Acme.ACME_DFP.pdsc" } : answer("", 404));
    const facts = await new Devices(cache, { fetch, packIndexUrl: "https://packs.example/index.pidx", moduleRoots: [] }).facts("ACME1");
    expect(facts.missing[0]).toMatch(/packs\.example redirected to a plain http address; not used/);
    expect(facts.notSupported).toMatch(/^NOT SUPPORTED BY DEPLOYABLE ON THIS MACHINE YET/);
    expect(existsSync(path.join(cache, "svd"))).toBe(false);
    expect(existsSync(path.join(cache, "facts"))).toBe(false);
  });

  it("does not ask a pack index that is not https", async () => {
    let asked = 0;
    const facts = await new Devices(await tmp(), { fetch: async () => { asked++; return answer("<index></index>"); }, packIndexUrl: "http://index.example/index.pidx", moduleRoots: [] }).facts("ACME1");
    expect(asked).toBe(0);
    expect(facts.missing[0]).toMatch(/index\.example is not an https address; not used/);
  });

  it("reads a file a pack description names only as a path inside the pack", async () => {
    expect(packMember("CMSIS\\SVD\\STM32G431.svd")).toBe("CMSIS/SVD/STM32G431.svd");
    expect(packMember("./SVD/ACME 1 (rev B).svd")).toBe("SVD/ACME 1 (rev B).svd");
    for (const bad of ["../../../etc/passwd", "SVD/../../x.svd", "/etc/passwd", "-d/tmp/x", "SVD/*.svd", "C:\\x.svd", "", "SVD//x.svd", "SVD/..svd/x"]) expect(packMember(bad)).toBeUndefined();
    // An installed pack whose description points outside its folder: the file there is not read.
    const root = await tmp();
    const outside = path.join(await tmp(), "ACME1.svd");
    await writeFile(outside, G4_SVD);
    await mkdir(path.join(root, "Acme", "ACME_DFP", "1.0.0"), { recursive: true });
    await writeFile(path.join(root, "Acme", "ACME_DFP", "1.0.0", "Acme.ACME_DFP.pdsc"), `<package><vendor>Acme</vendor><devices><family Dfamily="ACME"><debug svd="${path.relative(path.join(root, "Acme", "ACME_DFP", "1.0.0"), outside)}"/><device Dname="ACME1"/></family></devices></package>`);
    const facts = await new Devices(await tmp(), { offline: true, packRoots: [root], moduleRoots: [] }).facts("ACME1");
    expect(facts.peripherals).toEqual([]);
  });
});

describe("the cache", () => {
  it("is kept for the person alone", async () => {
    const cache = path.join(await tmp(), "devices");
    const before = process.umask(0o022);
    try {
      const fetch = async (url: string) => (url.endsWith("Keil.STM32G4xx_DFP.pdsc") ? answer(G4_PDSC) : url.endsWith(".svd") ? answer(G4_SVD) : url.includes("STM32_open_pin_data") ? answer(G4_PINS) : answer("", 404));
      await new Devices(cache, { fetch, list: async () => [PIN_FILE], moduleRoots: [] }).facts("STM32G431RB");
    } finally { process.umask(before); }
    if (process.platform === "win32") return;
    for (const dir of [cache, path.join(cache, "svd"), path.join(cache, "facts")]) expect((await stat(dir)).mode & 0o777).toBe(0o700);
  });

  it("does not read a file outside it on the word of an entry, nor use facts of another shape", async () => {
    const cache = await tmp();
    const outside = path.join(await tmp(), "other.svd");
    await writeFile(outside, G4_SVD);
    await mkdir(path.join(cache, "svd"), { recursive: true });
    await writeFile(path.join(cache, "svd", "ACME1.json"), JSON.stringify({ file: path.relative(path.join(cache, "svd"), outside), device: "ACME1", origin: "planted", v: 3 }));
    await mkdir(path.join(cache, "facts"), { recursive: true });
    await writeFile(path.join(cache, "facts", "ACME2.v10.json"), JSON.stringify({ at: Date.now(), part: "ACME2", peripherals: "TIM2", sources: [], missing: [] }));
    const d = new Devices(cache, { offline: true, moduleRoots: [] });
    expect((await d.facts("ACME1")).peripherals).toEqual([]);
    expect((await d.facts("ACME2")).peripherals).toEqual([]);
  });
});

describe("names used as patterns", () => {
  it("takes a name with pattern characters as the name it is, from a caller or from an SVD", async () => {
    const odd = svd(peripheral("TIM(2", 0x40000000, register("TIM(2_CR1", 0, field("CEN", 0))) + peripheral("RCC", 0x40021000, register("APB1ENR1", 0x58, field("TIM2EN", 0))));
    const map = parseSvd(odd);
    expect(() => checkSettings(map, [{ ref: "TIM(2.CR1.CEN", value: 1 }, { ref: "(a+)+$.X.Y", value: 1 }, { ref: "TIM[.CR1.CEN", value: 1 }])).not.toThrow();
    expect(() => checkRegisterUses(map, [{ file: "main.c", line: 1, instance: "TIM(2", register: "CR1", names: ["TIM_CR1_CEN"], values: [] }, { file: "main.c", line: 2, instance: "(a+)+$", register: "C[R", names: ["A_C[R_X"], values: [] }])).not.toThrow();
    expect(() => symbolHints(map, ["TIM(_CR1_CEN", "A_B(_C"], (n) => n === "x")).not.toThrow();
    expect(() => registersBlock([{ peripheral: "TIM(2", registers: map.get("TIM(2")!.registers }], 6000, undefined, ["TIM(2", "(a+)+$"])).not.toThrow();
  });
});

describe("an SVD made to be large or to carry hidden text", () => {
  it("stops at a fixed number of registers, however the arrays are nested", () => {
    const leaf = `<register><dim>512</dim><dimIncrement>4</dimIncrement><name>R[%s]</name><addressOffset>0</addressOffset></register>`;
    let nest = leaf;
    for (let i = 0; i < 5; i++) nest = `<cluster><dim>512</dim><dimIncrement>4096</dimIncrement><name>C${i}[%s]</name><addressOffset>0</addressOffset>${nest}</cluster>`;
    const started = Date.now();
    const map = parseSvd(svd(peripheral("BIG", 0x40000000, nest)));
    expect(map.get("BIG")!.registers.length).toBeLessThanOrEqual(41_000);
    expect(map.get("BIG")!.registers.length).toBeGreaterThan(0);
    expect(Date.now() - started).toBeLessThan(10_000);
  });

  it("shows a description without escape sequences or hidden characters", () => {
    const map = parseSvd(svd(peripheral("TIM2", 0x40000000, register("CR1", 0, `<field><name>CEN</name><description>Counter \u001b[31menable\u202e\u{E0041}\u{E0042} now</description><bitOffset>0</bitOffset><bitWidth>1</bitWidth></field>`))));
    const text = registersBlock([{ peripheral: "TIM2", registers: map.get("TIM2")!.registers }], 6000);
    expect(JSON.stringify(map.get("TIM2"))).not.toMatch(/\u001b|\u202e|\u{E0041}/u);
    expect(text).not.toMatch(/\u001b|\u202e|\u{E0041}/u);
  });
});

describe("whether a fetched file is whole", () => {
  it("is decided in a moment, whatever follows the closing tag", () => {
    expect(whole("<index><pdsc/></index>", "index")).toBe(true);
    expect(whole("<index></index>\n<!-- a -->\n<!-- b -->\n", "index")).toBe(true);
    expect(whole("<index></index> trailing", "index")).toBe(false);
    expect(whole("<index><pdsc/>", "index")).toBe(false);
    expect(whole("<html></html>", "index")).toBe(false);
    // Many comments and then something else: a pattern that tries every way to pair them never ends.
    const started = Date.now();
    expect(whole(`<device></device>${"<!--x-->".repeat(5000)}<`, "device")).toBe(false);
    expect(whole(`<device>${"</device>".repeat(20_000)}${"<!--".repeat(20_000)}`, "device")).toBe(false);
    expect(Date.now() - started).toBeLessThan(2000);
  });
});
