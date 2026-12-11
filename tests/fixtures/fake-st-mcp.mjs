// A stand-in that answers as ST's servers did on a real bench (knowledge probe, November 2026):
// tags are UUIDs from kb_get_tags; each result's pageContent may be JSON or a cut-off piece of it;
// the errata tool knows only full part numbers, and lists them when given a series.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { appendFileSync } from "node:fs";
import { z } from "zod";

const log = (o) => process.env.FAKE_ST_LOG && appendFileSync(process.env.FAKE_ST_LOG, JSON.stringify(o) + "\n");
const G4 = "1047a1b9-cc54-4195-946e-634c575b6767";
const server = new McpServer({ name: "fake-st", version: "1.0.0" });
server.registerTool("kb_query", { description: "This tool lets you query the Knowledge Base data. Tags (optional) can be used to filter/narrow the query results.", inputSchema: { query: z.string(), tags: z.array(z.string().uuid()).optional().describe("Optional tag UUIDs used to filter the Knowledge Base search. Pass tag IDs, not tag labels; use kb_get_tags to retrieve them."), limit: z.number().int().min(1).max(50).optional() } }, async (args) => {
  log({ tool: "kb_query", ...args });
  const results = args.tags?.includes(G4)
    ? [
        { pageContent: '{"MAIN_INFO_NAME":"STM32CubeG4","MAIN_INFO_URL":"https://github.com/STMicroelectronics/STM32CubeG4","README":"UART_Printf example for the NUCLEO-G431RB: HAL_UART_Init(&hlpuart1) configures LPUART1 at 115200 baud on PA2/PA3, routed to the ST-LINK virtual COM port. Then HAL_UART_Transmit(&hlpuart1, (uint8_t *)msg, len, 0xFFFF); sends each line.","MAIN_INFO_LICENSE":"Other"}', score: 0.9, label: "Github:STM32CubeG4/Projects/NUCLEO-G431RB/Examples/UART/UART_Printf/readme" },
        { pageContent: "RM0440 reference manual for the STM32G4 series. USART transmitter: the TE bit in USART_CR1 enables the transmitter. Data written to USART_TDR is moved to the shift register when TXE is set. The TC flag signals that the last frame has been transmitted completely.", score: 0.88, label: "RM0440_Rev8" },
      ]
    : [
        { pageContent: 'bytes","post_time":"2026-01-21","author_login":"gbm","is_solved":false,"url":"https://community.st.com/t5/x","body":"I would first suggest to get rid of dynamic allocation which is not useful in your case and could lead to serious errors. Simply declare the array for the maximum possible size of data."', score: 0.89, label: "STCommunityTopic#serial-communication-limited-to-512-bytes" },
        { pageContent: '{"MAIN_INFO_NAME":"STM32CubeG0","MAIN_INFO_DESCRIPTION":"STM32Cube MCU Full Package for the STM32G0 series - (HAL + LL Drivers, CMSIS Core, CMSIS Device, MW libraries plus a set of Projects running on all boards provided by ST)"}', score: 0.88, label: "Github:STM32CubeG0/blob/master/Projects/NUCLEO-G071RB/readme" },
      ];
  return { content: [{ type: "text", text: JSON.stringify({ service: "kb", type: "kb-query", results: results.slice(0, args.limit ?? 10), duration: 194, responseId: "x" }) }] };
});
server.registerTool("kb_get_tags", { description: "The tool lists all available tags for this Knowledge Base." }, async () => ({ content: [{ type: "text", text: JSON.stringify({ tags: [{ id: "ea6a72fa-c5da-44c5-98d2-123e9edf0d82", label: "G0" }, { id: G4, label: "G4" }, { id: "6f6c3ddc-b800-4a5b-994c-e7652a22e873", label: "F4" }, { id: "c0f61b0e-44f4-41b3-9a5b-3b048db88457", label: "G5" }] }) }] }));
server.registerTool("retrieve_errata_by_list_peripheral", { description: "Retrieve hardware errata for an STM32 part number. A series returns its part numbers in matched_part_numbers.", inputSchema: { part_number_or_series: z.string().regex(/^[A-Za-z0-9+]+$/), list_peripheral: z.array(z.string()).optional() } }, async (args) => {
  log({ tool: "errata", ...args });
  const p = args.part_number_or_series.toUpperCase();
  const none = { input_matched: false, matched_part_numbers: [], matched_peripherals: [], unmatched_terms: [p], results: [] };
  if (p === "STM32G4") return { content: [{ type: "text", text: JSON.stringify({ input_matched: true, matched_part_numbers: ["STM32G431C6T6", "STM32G431RBT6", "STM32G431RBT6TR", "STM32G474RET6"], matched_peripherals: [], unmatched_terms: [], results: [] }) }] };
  if (p !== "STM32G431RBT6") return { content: [{ type: "text", text: JSON.stringify(none) }] };
  const wanted = args.list_peripheral ?? [];
  const all = [
    { peripheral: "USART", title: "Anticipated end-of-transmission signaling in SPI slave mode", description: "In SPI slave mode the USART may signal the end of transmission before the last bit is shifted out.", workaround: "Wait for the TC flag rather than TXE before disabling the peripheral." },
    { peripheral: "FDCAN", title: "Desynchronization under specific condition with edge filtering enabled", description: "FDCAN may desynchronize when edge filtering is enabled in specific bus conditions.", workaround: "Disable edge filtering." },
  ];
  const results = all.filter((x) => !wanted.length || wanted.some((w) => x.peripheral.startsWith(w.replace("*", ""))));
  return { content: [{ type: "text", text: JSON.stringify({ input_matched: true, matched_part_numbers: [p], matched_peripherals: wanted, unmatched_terms: [], results }) }] };
});
await server.connect(new StdioServerTransport());
