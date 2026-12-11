import { describe, expect, it } from "vitest";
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

import { condense, unjson } from "./knowledge.js";

describe("ST's page text", () => {
  it("reads JSON pages and cut-off pieces of them", () => {
    expect(unjson('bytes","post_time":"2026-01-21","author_login":"gbm","url":"https://x","body":"Declare the array for the maximum possible size of data instead."')).toBe("Declare the array for the maximum possible size of data instead.");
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
    const page = 'characteristic itself. \\"I want to feed this clock directly to the HSE input of my STM32G431CBU in order to achieve a 100MHz HCLK clock, which should be ok given that the maximum acceptable frequency is 170MHz.\\" Use this configuration over PLL with a crystal in the allowed range of HSE input:","has_images":true,"image_paths":["https://community.st.com/t5/image/x"],"author_login":"mƎALLEm"';
    const out = unjson(page);
    expect(out).toMatch(/^characteristic itself\. "I want to feed this clock/);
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
