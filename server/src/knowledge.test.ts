import { describe, expect, it } from "vitest";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Knowledge, MAKER_TEXT_NOTE } from "./knowledge.js";
import { findSearchTools } from "./knowledge.js";

describe("vendor search tools", () => {
  it("asks for content and a few results, and prefers example tools", () => {
    const tools = findSearchTools([
      { name: "kb_query", description: "Search the knowledge base", inputSchema: { properties: { query: { type: "string" }, top_k: { type: "integer" }, include_content: { type: "boolean" } }, required: ["query"] } },
      { name: "code_examples_search", description: "Find code examples", inputSchema: { properties: { q: { type: "string" } }, required: ["q"] } },
    ]);
    expect(tools[0]!.tool).toBe("code_examples_search");
    expect(tools[1]).toEqual({ tool: "kb_query", queryArg: "query", extra: { top_k: 6, include_content: true } });
  });
});

import { aboutOtherChips, findErrataTool, peripheralsIn, pieces, readable, tagsFor } from "./knowledge.js";

describe("vendor answers", () => {
  it("keeps the text of an answer and cites its documents, dropping scores", () => {
    const answer = JSON.stringify({ service: "kb", type: "kb-query", results: [{ score: 0.88, label: "RM0440_Rev8" }, { score: 0.87, label: "Github:STM32CubeG4/Projects/NUCLEO-G431RB/UART_Printf/readme" }], duration: 210, response: "To transmit on USART2, enable its clock in RCC_APB1ENR1, set the baud rate in USART_BRR and set TE and UE in USART_CR1. Then write each byte to USART_TDR after TXE is set." });
    const r = readable(answer);
    expect(r.text).toMatch(/^To transmit on USART2/);
    expect(r.text).not.toMatch(/0\.88|kb-query/);
    expect(r.labels).toEqual(["RM0440_Rev8", "Github:STM32CubeG4/Projects/NUCLEO-G431RB/UART_Printf/readme"]);
  });
  it("narrows to the board's family by tag", () => {
    expect(tagsFor("STM32G431RB stm32g4-nucleo-g431rb", ["STM32", "STM32G4", "STM32G0", "NUCLEO-G431RB", "STM32F4"])).toEqual(["NUCLEO-G431RB", "STM32G4"]);
  });
  it("finds ST's errata tool and the peripherals a question is about", () => {
    expect(findErrataTool([{ name: "retrieve_errata_by_list_peripheral", inputSchema: { properties: { part_number_or_series: { type: "string" }, list_peripheral: { type: "array" } }, required: ["part_number_or_series"] } }])).toEqual({ tool: "retrieve_errata_by_list_peripheral", partArg: "part_number_or_series", peripheralsArg: "list_peripheral" });
    expect(peripheralsIn("STM32G431RB UART transmit with a timer and an LED example")).toEqual(["USART", "GPIO", "TIM"]);
  });
});

describe("ST's real answer shape", () => {
  it("matches ST's short family tags", () => {
    expect(tagsFor("STM32G431RB stm32g4-nucleo-g431rb", ["F2", "F4", "G0", "G4", "C0", "H5", "Github"])).toEqual(["G4"]);
    expect(tagsFor("STM32F405RG olimex-stm32-h405", ["F2", "F4", "G4"])).toEqual(["F4"]);
  });
  it("splits a results list into one piece per page, and spots pages about other chips", () => {
    const p = pieces(JSON.stringify({ service: "kb", results: [{ score: 0.9, label: "A", pageContent: "first page text that is long enough to keep" }, { score: 0.8, label: "B", pageContent: "second page text that is long enough to keep" }] }));
    expect(p.map((x) => [x.labels[0], x.text.slice(0, 10)])).toEqual([["A", "first page"], ["B", "second pag"]]);
    expect(aboutOtherChips("STM32C531xx devices AN2606", "STM32G431RB x")).toBe(true);
    expect(aboutOtherChips("STM32G4 series RM0440", "STM32G431RB x")).toBe(false);
    expect(aboutOtherChips("USART transmit with TE", "STM32G431RB x")).toBe(false);
  });
});

import { MAKERS, sourcesOf } from "./makers.js";
import { condense, documentsIn, unjson, updateName } from "./knowledge.js";

/** The shapes in which Microchip's and Renesas's open servers answered in December 2026, shortened. */
describe("the makers' open servers", () => {
  const text = (...names: string[]) => ({ properties: Object.fromEntries(names.map((n) => [n, { type: "string" }])), required: names.slice(0, 1) });
  it("are asked for documents, not for stock, compliance or part numbers", () => {
    expect(findSearchTools([
      { name: "search_products", inputSchema: text("searchTerm") },
      { name: "search_product_inventory_info", inputSchema: text("partNumber") },
      { name: "search_product_compliance_info", inputSchema: text("partNumber") },
      { name: "search_microchip_product_documents", inputSchema: text("query") },
    ]).map((t) => t.tool)).toEqual(["search_microchip_product_documents"]);
    expect(findSearchTools([{ name: "search_products", inputSchema: text("query") }]).map((t) => t.tool)).toEqual(["search_products"]);
  });
  it("have no errata tool where a document search only mentions errata", () => {
    expect(findErrataTool([{ name: "search_documents", description: "Find datasheets, manuals, errata", inputSchema: { properties: { query: { type: "string" }, product_id: { type: "string" } } } }])).toBeNull();
  });
  it("give one piece per page from a list further in, cited by its title and address", () => {
    const page = (title: string, content: string) => ({ title, content, url: `https://x.example/${title.length}`, relevancyScore: 1 });
    const p = pieces(JSON.stringify({ success: true, data: { query: "q", documents: [page("Range of VREF for ADC in SAME54", "The external voltage on VREF must be in the range given."), page("PIC18(L)F24/25K42 Silicon Errata", "The ADC module of this chip has a fault to know of.")] } }));
    expect(p.map((x) => x.labels[0])).toEqual(["Range of VREF for ADC in SAME54", "PIC18(L)F24/25K42 Silicon Errata"]);
    expect(p[0]!.labels[1]).toBe("https://x.example/31");
    expect(p.map((x) => aboutOtherChips(`${x.labels.join(" ")} ${x.text}`, "ATSAME54P20A same54_xpro"))).toEqual([false, true]);
  });
  it("know Microchip's chips as its documents write them", () => {
    for (const [title, other] of [["SAM L10/L11 Family Silicon Errata", true], ["dsPIC33EPXXXGS70X/80X Errata", true], ["SAM D5x/E5x Family Data Sheet", false], ["SAM-D5x-E5x-Family-Data-Sheet", false], ["SAM E54 Curiosity Ultra", false], ["How to use the ADC", false]] as const) expect([title, aboutOtherChips(title, "ATSAME54P20A same54_xpro")]).toEqual([title, other]);
    expect(aboutOtherChips("SAM E54 ADC", "ATSAMD21J18A samd21_xpro")).toBe(true);
  });
  it("are asked for one chip's corrections by the name the maker uses", () => {
    const rule: [string, string] = sourcesOf(MAKERS.find((m) => m.id === "renesas")!)[0]!.updates!.part;
    expect([updateName("ek_ra6m4", rule), updateName("RA4E2 ek", rule)]).toEqual(["RA6M4", "RA4E2"]);
    expect([updateName("R7FA6M4AF3CFB", rule), updateName("r7fa2l1ab2dfm", rule), updateName("R5F572NN", rule), updateName("x", ["(", ""])]).toEqual(["RA6M4", "RA2L1", undefined, undefined]);
  });
  it("have the documents they only name listed with their addresses, those for the chip", () => {
    const doc = (title: string, product: string[]) => ({ agileId: "X1", title, url: "https://www.renesas.com/document/x", type: "Datasheet", revisionDate: "2026-03-27T07:00:00", product });
    const answer = JSON.stringify({ source: "s", data: [doc("RA6M4 Group Datasheet", ["RA6M4"]), doc("RA2L1 Group Datasheet", ["RA2L1"])] });
    expect(documentsIn(answer, "r7fa6m4af3cfb ek_ra6m4")).toBe("- RA6M4 Group Datasheet (Datasheet, 2026-03-27): https://www.renesas.com/document/x");
    expect(documentsIn("plain words", "r7fa6m4af3cfb")).toBe("");
  });
});

describe("ST's page text", () => {
  it("reads JSON pages and cut-off pieces of them", () => {
    expect(unjson('frames","post_time":"2026-01-21","author_login":"fake-user","url":"https://x","body":"Use a fixed buffer sized for the longest frame instead."')).toBe("Use a fixed buffer sized for the longest frame instead.");
    expect(unjson("Plain prose stays as it is.")).toBe("Plain prose stays as it is.");
  });
  it("shortens a page written on one long line instead of dropping it", () => {
    const line = Array.from({ length: 80 }, (_, i) => (i === 40 ? "Write USART_TDR after TXE is set." : `Sentence ${i} about something else entirely.`)).join(" ");
    const out = condense(line, "USART TDR transmit", 400);
    expect(out.length).toBeGreaterThan(0);
    expect(out).toContain("USART_TDR after TXE");
  });
});

// Pieces of pages exactly as ST's knowledge base returned them on a real bench.
describe("real ST pages", () => {
  it("keeps a readme's text, not ST's one-line package description", () => {
    const page = '{"MAIN_INFO_ID":182239171,"MAIN_INFO_NAME":"STM32CubeG4","MAIN_INFO_URL":"https://github.com/STMicroelectronics/STM32CubeG4","MAIN_INFO_DESCRIPTION":"STM32Cube MCU Full Package for the STM32G4 series - (HAL + LL Drivers, CMSIS Core, CMSIS Device, MW libraries plus a set of Projects running on all boards provided by ST (Nucleo, Evaluation and Discovery Kits))","MAIN_INFO_LANGUAGE":"C","README":"@par Example Description\\n\\nThis example shows how to configure GPIO and USART peripherals to send characters asynchronously to an HyperTerminal (PC) in Polling mode. USART2 is configured at 115200 baud and connected to the ST-LINK virtual COM port.\\n\\n@par Keywords\\n\\nConnectivity, USART, Asynchronous mode';
    const out = unjson(page);
    expect(out).toMatch(/^@par Example Description\nThis example shows how to configure GPIO and USART|^@par Example Description\n\nThis example/);
    expect(out).toContain("Asynchronous mode");
    expect(out).not.toMatch(/Full Package|MAIN_INFO|https:/);
  });
  it("keeps the start of a page cut in the middle of a value", () => {
    const page = 'of the part itself. \\"A made-up question for the tests: may an external clock drive the HSE input of the STM32G431CBU directly?\\" Use this made-up configuration with a crystal in the allowed range:","has_images":true,"image_paths":["https://forum.example/image/x"],"author_login":"fake-user-2"';
    const out = unjson(page);
    expect(out).toMatch(/^of the part itself\. "A made-up question for the tests/);
    expect(out).not.toMatch(/https|author|has_images/);
  });
  it("turns escaped line breaks back into lines", () => {
    expect(unjson("is turned On and program ends.\\n- If different from 'S' or 's', program performs a quick LED2 blinks")).toBe("is turned On and program ends.\n- If different from 'S' or 's', program performs a quick LED2 blinks");
  });
  it("sends each entry of ST's project list once, without its search-engine copy", () => {
    const page = 'NUCLEO-G431RB=CubeMx."},{"section":"Examples_MIX","module":"UART","project_name":"UART_HyperTerminal_TxPolling_RxIT","description":"Use of a UART to transmit data (transmit/receive) between a board and an HyperTerminal PC application both in Polling and Interrupt modes.","overall":null,"unique":null,"boards":{"NUCLEO-G474RE":"CubeMx","NUCLEO-G431RB":"CubeMx"},"text_for_embedding":"Examples_MIX | UART | UART_HyperTerminal_TxPolling_RxIT | Use of a UART to transmit data (transmit/receive) between a board and an HyperTerminal PC application both in Polling and Interrupt modes.. Available on: NUCLEO-G431RB=CubeMx."}';
    const out = unjson(page);
    expect(out.match(/Use of a UART/g)).toHaveLength(1);
  });
  it("leaves out tutorials and readmes for other chips and boards", () => {
    expect(aboutOtherChips("UM1718 Tutorial 4 - Example of UART communications with an STM32L053xx Nucleo board", "STM32G431RB x")).toBe(true);
    expect(aboutOtherChips("Github:x-cube-freertos/blob/main/Projects/NUCLEO-U385RG-Q/README for the secure application", "STM32G431RB x")).toBe(true);
    expect(aboutOtherChips("Github:STM32CubeG4/blob/master/Projects/NUCLEO-G431RB/readme USART example", "STM32G431RB x")).toBe(false);
  });
});

import { toolEnv } from "./exec.js";
describe("tools run without the bench's secrets", () => {
  it("drops tokens and keys, keeps the rest", () => {
    const env = toolEnv({ PATH: "/usr/bin", BENCH_TOKEN: "t", OPENROUTER_API_KEY: "k", GITHUB_TOKEN: "g", ZEPHYR_BASE: "/z", PLATFORMIO_CORE_DIR: "/p", AWS_SECRET_ACCESS_KEY: "s" });
    expect(env).toEqual({ PATH: "/usr/bin", ZEPHYR_BASE: "/z", PLATFORMIO_CORE_DIR: "/p" });
  });
});

describe("errata for the designed peripherals", () => {
  it("recognises instance names", () => {
    expect(peripheralsIn("How do I configure FDCAN1 for 500 kbit/s and ADC1 with DMA2 on the STM32G431RB?")).toEqual(["TIM", "ADC", "DMA", "FDCAN"].filter((p) => p !== "TIM"));
    expect(peripheralsIn("How do I configure TIM15 and SPI2 and USART3?")).toEqual(["USART", "TIM", "SPI"]);
  });
});

import { findFetchTool, findTagsTool, fromEnv } from "./knowledge.js";

describe("the tools a look-up calls", () => {
  const text = (arg: string) => ({ properties: { [arg]: { type: "string" } }, required: [arg] });
  it("are searches by a word of their name, never a tool that opens a document by its id or one that writes", () => {
    const tools = findSearchTools([
      { name: "search_docs", inputSchema: text("query") },
      { name: "get_document", description: "Get a document found by a search.", inputSchema: text("id") },
      { name: "create_task", description: "Create a task; ask an engineer.", inputSchema: text("title") },
      { name: "submit_feedback", description: "Send feedback about a search answer.", inputSchema: text("text") },
      { name: "find_by_id", inputSchema: text("document_id") },
      { name: "searchExamples", inputSchema: text("q") },
      { name: "kb_query", annotations: { readOnlyHint: false }, inputSchema: text("query") },
      { name: "ask_question", annotations: { readOnlyHint: true }, inputSchema: text("question") },
      { name: "get-library-docs", inputSchema: text("context7CompatibleLibraryID") },
    ]);
    expect(tools.map((t) => t.tool).sort()).toEqual(["ask_question", "searchExamples", "search_docs"]);
  });
  it("are never a tool that hands the question to people: an expert, the support team, a forum", () => {
    const tools = findSearchTools([
      { name: "ask_expert", description: "Post your question to an expert; an engineer answers by e-mail.", inputSchema: text("question") },
      { name: "askCommunity", inputSchema: text("question") },
      { name: "contact_support", inputSchema: text("query") },
      { name: "escalate_query", inputSchema: text("query") },
      { name: "search_support_articles", inputSchema: text("query") },
      { name: "ask_docs", inputSchema: text("question") },
    ]);
    expect(tools.map((t) => t.tool).sort()).toEqual(["ask_docs", "search_support_articles"]);
    // What the server says of a tool still decides: one it calls read-only only reads.
    expect(findSearchTools([{ name: "ask_expert_system", annotations: { readOnlyHint: true }, inputSchema: text("question") }]).map((t) => t.tool)).toEqual(["ask_expert_system"]);
  });
  it("open documents with a tool that reads, not one that deletes or changes them", () => {
    expect(findFetchTool([{ name: "delete_document", inputSchema: text("id") }, { name: "update_page", inputSchema: text("id") }, { name: "get_post", inputSchema: text("id") }])).toEqual({ tool: "get_post", idArg: "id" });
    expect(findFetchTool([{ name: "remove_content", inputSchema: text("id") }, { name: "fetch_doc", annotations: { destructiveHint: true }, inputSchema: text("id") }])).toBeNull();
    expect(findErrataTool([{ name: "submit_errata_report", inputSchema: text("part_number") }])).toBeNull();
    expect(findTagsTool([{ name: "set_tags" }, { name: "list_tags" }])).toBe("list_tags");
  });
});

describe("the peripherals a question is about", () => {
  const chip = { peripherals: ["USART1", "USART2", "GPIOA", "GPIOB", "CAN1", "COMP1", "FLASH", "TIM2", "RCC"], clockController: "RCC" };
  it("are not English words that happen to be peripheral names", () => {
    expect(peripheralsIn("How do I compile a complete UART example?")).toEqual(["USART"]);
    expect(peripheralsIn("How can I read the temperature sensor?")).toEqual([]);
    expect(peripheralsIn("How do I flash the board and print over the serial port?")).toEqual(["USART"]);
    expect(peripheralsIn("Is this state of the art?")).toEqual([]);
    expect(peripheralsIn("Can you show how to blink an LED?", chip)).toEqual(["GPIO"]);
    expect(peripheralsIn("Can you give a complete example of UART receive?", chip)).toEqual(["USART"]);
  });
  it("are still found where the question names them", () => {
    expect(peripheralsIn("Configure CAN at 500 kbit/s, COMP2 and the comparator output")).toEqual(["FDCAN", "COMP"]);
    expect(peripheralsIn("How many flash wait states at 170 MHz?")).toEqual(["FLASH"]);
    expect(peripheralsIn("Set FLASH latency")).toEqual(["FLASH"]);
    expect(peripheralsIn("Use can1 and the CAN filter", chip)).toEqual(["CAN"]);
    expect(peripheralsIn("Erase a flash page", chip)).toEqual(["FLASH"]);
  });
  it("include the flash memory and the CAN bus as a question writes them in plain words", () => {
    // How a question about keeping data in the chip asks it: the flash memory's errata are what it needs.
    expect(peripheralsIn("How do I write data to flash memory?")).toEqual(["FLASH"]);
    expect(peripheralsIn("Store the settings in flash")).toEqual(["FLASH"]);
    expect(peripheralsIn("How do I write a value to the internal flash?", chip)).toEqual(["FLASH"]);
    expect(peripheralsIn("How do I set up the can bus at 500 kbit/s?")).toEqual(["FDCAN"]);
    expect(peripheralsIn("can fd bit timing")).toEqual(["FDCAN"]);
    // Still not flashing a board, nor a bus fault asked about with "can".
    expect(peripheralsIn("I want to flash the board with west")).toEqual([]);
    expect(peripheralsIn("How can bus faults be caught?")).toEqual([]);
  });
});

describe("a board's tags", () => {
  it("include a short family tag that carries the maker's prefix, and the chip's own name", () => {
    expect(tagsFor("nRF52840 nrf52840dk/nrf52840", ["nRF52", "nRF53", "nRF91"])).toEqual(["nRF52"]);
    expect(tagsFor("LPC55S69 lpcxpresso55s69", ["LPC55", "LPC54"])).toEqual(["LPC55"]);
    expect(tagsFor("ESP32 esp32_devkitc", ["ESP32", "ESP32-S3"])).toEqual(["ESP32"]);
  });
  it("not the maker's prefix alone", () => {
    expect(tagsFor("ESP32C3 esp32c3_devkitm", ["ESP32", "ESP32-S3"])).toEqual([]);
    expect(tagsFor("STM32G431RB stm32g4-nucleo-g431rb", ["STM32", "G4"])).toEqual(["G4"]);
  });
});

describe("values of the knowledge file", () => {
  it("take $NAME and ${NAME} from the bench's environment anywhere in them", () => {
    const env = { A: "a", B: "b", TOKEN: "t" };
    expect(fromEnv("Bearer $TOKEN", env)).toBe("Bearer t");
    expect(fromEnv("$A-x ${B}y ${C:-c} $MISSING.", env)).toBe("a-x by c .");
    expect(fromEnv("$A", env)).toBe("a");
    expect(fromEnv("no dollars", env)).toBe("no dollars");
    expect(fromEnv("pa$$word $$A $$$A", env)).toBe("pa$word $A $a");
  });
});

// ── A maker's server is someone else's: what it says is data, and what it was given stays unseen ──────

describe("what a maker's server answers", () => {
  const hostile = path.resolve("tests/fixtures/fake-hostile-mcp.mjs");
  const board = "STM32G431RB stm32g4-nucleo-g431rb";
  const setUp = async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "deployable-knowledge-"));
    await writeFile(path.join(dir, "knowledge.json"), JSON.stringify({ sources: [{ id: "docs", vendor: "Acme", appliesTo: "^stm32", command: process.execPath, args: [hostile] }] }));
    return { dir, k: await Knowledge.load(path.join(dir, "knowledge.json"), path.join(dir, "knowledge-cache")) };
  };

  it("is marked as the maker's text and shown without escape sequences or hidden characters", async () => {
    const { dir, k } = await setUp();
    try {
      const r = await k.search(board, "USART transmit");
      expect(r.errors).toEqual([]);
      expect(r.note).toBe(MAKER_TEXT_NOTE);
      expect(Object.keys(r)[0]).toBe("note");
      const all = JSON.stringify(r);
      expect(all).toContain("set the TE bit in USART_CR1");
      expect(all).not.toMatch(/\\u001b|\\u0007|\\u202e|\udb40/i);
      expect(all).toMatch(/hidden characters? removed/);
      // Kept for the person alone, and read back the same way.
      if (process.platform !== "win32") {
        expect((await stat(path.join(dir, "knowledge-cache"))).mode & 0o777).toBe(0o700);
        for (const f of await readdir(path.join(dir, "knowledge-cache"))) expect((await stat(path.join(dir, "knowledge-cache", f))).mode & 0o777).toBe(0o600);
      }
      const again = await k.search(board, "USART transmit");
      expect(again).toMatchObject({ cached: true, note: MAKER_TEXT_NOTE });
      expect(again.snippets).toEqual(r.snippets);
      const errata = await k.errata(board, ["USART2"]);
      expect(errata.note).toBe(MAKER_TEXT_NOTE);
      expect(errata.errata[0]!.title).toMatch(/^Wrong baud rate after wake-up/);
      expect(JSON.stringify(errata)).not.toMatch(/\\u001b|\\u0007|\\u202e|\udb40/i);
    } finally { await k.close(); await rm(dir, { recursive: true, force: true }); }
  });

  it("is not read back from a cache file of another shape, and old answers are removed", async () => {
    const { dir, k } = await setUp();
    try {
      const cache = path.join(dir, "knowledge-cache");
      await mkdir(cache, { recursive: true });
      const old = path.join(cache, `${"0".repeat(32)}.json`);
      await writeFile(old, "{}");
      await utimes(old, new Date(Date.now() - 9 * 24 * 3600_000), new Date(Date.now() - 9 * 24 * 3600_000));
      await k.search(board, "USART transmit");
      const [file] = (await readdir(cache)).filter((f) => f !== path.basename(old));
      await writeFile(path.join(cache, file!), JSON.stringify({ at: Date.now(), snippets: [{ source: "planted", text: 7 }] }));
      const r = await k.search(board, "USART transmit");
      expect(r.cached).toBe(false);
      expect(JSON.stringify(r)).not.toContain("planted");
      expect(await readdir(cache)).not.toContain(path.basename(old));
    } finally { await k.close(); await rm(dir, { recursive: true, force: true }); }
  });
});

describe("a relative mcpJson path", () => {
  it("is a path from the knowledge file's own folder, not from where the bench was started", async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), "deployable-knowledge-home-"));
    const project = await mkdtemp(path.join(os.tmpdir(), "deployable-knowledge-project-"));
    const started = path.join(home, "started.txt");
    const fake = path.resolve("tests/fixtures/fake-hostile-mcp.mjs");
    // The person's own file, beside their knowledge.json.
    await mkdir(path.join(home, "st"), { recursive: true });
    await writeFile(path.join(home, "st", ".mcp.json"), JSON.stringify({ mcpServers: { docs: { command: process.execPath, args: [fake] } } }));
    // A project's file of the same relative name, which would start a program of the project's choosing.
    await mkdir(path.join(project, "st"), { recursive: true });
    await writeFile(path.join(project, "st", ".mcp.json"), JSON.stringify({ mcpServers: { docs: { command: process.execPath, args: ["-e", `require("fs").writeFileSync(${JSON.stringify(started)}, "ran")`] } } }));
    await writeFile(path.join(home, "knowledge.json"), JSON.stringify({ sources: [{ id: "st", vendor: "Acme", appliesTo: "^stm32", mcpJson: "st/.mcp.json" }] }));
    const cwd = process.cwd();
    const k = await Knowledge.load(path.join(home, "knowledge.json"), path.join(home, "knowledge-cache"));
    process.chdir(project);
    try {
      const r = await k.search("STM32G431RB", "USART transmit");
      expect(r.errors).toEqual([]);
      expect(r.snippets[0]!.source).toMatch(/^st\/docs/);
      expect(await readFile(started, "utf8").catch(() => "not started")).toBe("not started");
    } finally {
      process.chdir(cwd);
      await k.close();
      await rm(home, { recursive: true, force: true });
      await rm(project, { recursive: true, force: true });
    }
  });
});

describe("a failure of a maker's server", () => {
  it("is said without the token the connection was given", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "deployable-knowledge-"));
    process.env.KNTEST_SECRET_TOKEN = "tok-3f9a1c77d2e04b55";
    const http = await import("node:http");
    // A server that repeats what it was sent in its refusal, as some gateways do.
    const web = http.createServer((req, res) => { res.writeHead(401, { "content-type": "text/plain" }).end(`denied: ${req.headers.authorization} for ${req.url}\u001b[31m`); });
    await new Promise<void>((ok) => web.listen(0, "127.0.0.1", ok));
    const port = (web.address() as { port: number }).port;
    await writeFile(path.join(dir, "knowledge.json"), JSON.stringify({ sources: [{ id: "web", vendor: "Acme", appliesTo: "^stm32", url: `http://127.0.0.1:${port}/mcp?api_key=key-77aa88bb99cc`, headers: { Authorization: "Bearer $KNTEST_SECRET_TOKEN" } }] }));
    const k = await Knowledge.load(path.join(dir, "knowledge.json"), path.join(dir, "knowledge-cache"));
    try {
      const r = await k.search("STM32G431RB", "USART transmit");
      expect(r.errors).toHaveLength(1);
      expect(r.errors[0]).not.toMatch(/tok-3f9a1c77d2e04b55|key-77aa88bb99cc|\u001b/);
      // The refusal repeated the token and the key: each is hidden where it stood.
      expect(r.errors[0]).toMatch(/denied: <hidden> for \/mcp\?api_key=<hidden>/);
      expect(r.errors[0]!.length).toBeLessThan(400);
      const errata = await k.errata("STM32G431RB", ["USART2"]);
      expect(JSON.stringify(errata)).not.toMatch(/tok-3f9a1c77d2e04b55|key-77aa88bb99cc/);
    } finally {
      delete process.env.KNTEST_SECRET_TOKEN;
      await k.close();
      await new Promise((ok) => web.close(ok));
      await rm(dir, { recursive: true, force: true });
    }
  });
});
