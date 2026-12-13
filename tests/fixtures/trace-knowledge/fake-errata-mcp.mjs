// A maker's knowledge server whose back end can fail for a moment. Each call reads the mode from the file named by
// FAKE_ERRATA_MODE_FILE, so a test can make it fail and then recover without restarting it:
//   ok             answers as ST's errata tool does (it knows STM32G431RBT6, and lists the series' parts)
//   errata-error   the part checks answer; every errata query answers with an error (isError)
//   series-error   the series' list of parts answers with an error
//   part-error     every errata tool call answers with an error
//   search-error   the document search answers with an error; the errata tool answers
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { readFileSync } from "node:fs";
import { z } from "zod";

const mode = () => readFileSync(process.env.FAKE_ERRATA_MODE_FILE, "utf8").trim();
const failed = { isError: true, content: [{ type: "text", text: "503 Service Unavailable: the errata back end is down" }] };
const answer = (o) => ({ content: [{ type: "text", text: JSON.stringify(o) }] });
const server = new McpServer({ name: "fake-errata", version: "1.0.0" });
server.registerTool("kb_query", { description: "Query the knowledge base.", inputSchema: { query: z.string() } }, async () => mode() === "search-error" ? failed : answer({ results: [{ label: "RM0440_Rev8", pageContent: "RM0440 reference manual for the STM32G4 series. USART transmitter: the TE bit in USART_CR1 enables the transmitter. Data written to USART_TDR is moved to the shift register when TXE is set." }] }));
server.registerTool("retrieve_errata_by_list_peripheral", { description: "Retrieve hardware errata for an STM32 part number.", inputSchema: { part_number_or_series: z.string(), list_peripheral: z.array(z.string()).optional() } }, async (args) => {
  const m = mode();
  const p = args.part_number_or_series.toUpperCase();
  const check = args.list_peripheral?.length === 1 && args.list_peripheral[0] === "NONE";
  if (m === "part-error") return failed;
  if (p === "STM32G4") return m === "series-error" ? failed : answer({ input_matched: true, matched_part_numbers: ["STM32G431RBT6", "STM32G474RET6"], matched_peripherals: [], unmatched_terms: [], results: [] });
  if (p !== "STM32G431RBT6") return answer({ input_matched: false, matched_part_numbers: [], matched_peripherals: [], unmatched_terms: [p], results: [] });
  if (check) return answer({ input_matched: true, matched_part_numbers: [p], matched_peripherals: [], unmatched_terms: ["NONE"], results: [] });
  if (m === "errata-error") return failed;
  const results = [{ peripheral: "USART", title: "Anticipated end-of-transmission signaling in SPI slave mode", description: "In SPI slave mode the USART may signal the end of transmission before the last bit is shifted out.", workaround: "Wait for the TC flag rather than TXE before disabling the peripheral." }];
  return answer({ input_matched: true, matched_part_numbers: [p], matched_peripherals: args.list_peripheral ?? [], unmatched_terms: [], results: results.filter((x) => !args.list_peripheral || args.list_peripheral.some((w) => x.peripheral.startsWith(w))) });
});
await server.connect(new StdioServerTransport());
