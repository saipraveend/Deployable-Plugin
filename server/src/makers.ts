/**
 * The chip makers' own servers for coding agents (MCP): their data sheets, reference manuals and SDK documentation,
 * which a person's agent can ask once the person adds them.
 *
 * Each is run by its maker and reached at the address the maker gives; Deployable carries only that address. Nothing
 * is sent to any of them before the person has said yes: a server that wants an account is added by the person (a
 * plugin of this marketplace that holds nothing but the address, then /mcp to sign in), and one that wants none can
 * be asked by Deployable itself from then on (knowledge_search with connect).
 */
import path from "node:path";
import { catalogue, settleBoard } from "./boards.js";
import type { SourceConfig } from "./knowledge.js";
import { privateDir, readRegular, writePrivate } from "./safefs.js";

export interface Maker {
  id: string;
  name: string;
  /** Its chips, by how their names begin (a pattern, as a knowledge source's appliesTo is). */
  chips: string;
  /** What can be asked there. */
  has: string;
  /** Its servers' addresses, by the name each gets. None where the maker installs its own way. */
  servers?: Record<string, string>;
  /** How its server lists what was corrected or warned of for one chip, where it does. */
  updates?: SourceConfig["updates"];
  /** What signing in takes, where it asks for that. */
  signIn?: string;
  /** What the maker says of its use: limits and terms. */
  terms?: string;
  /** The maker's own way to add it. */
  own?: string;
  /** The maker's page about it. */
  page: string;
}

/** A name that begins so, wherever in the words it stands: "ek_ra6m4" and "RA6M4" alike. */
const starts = (names: string) => `(?:^|[^a-z0-9])(?:${names})`;

/** What each maker publishes, read on the pages named here in December 2026. */
export const MAKERS: Maker[] = [
  {
    id: "nordic", name: "Nordic Semiconductor", chips: starts("nrf\\d"), has: "its chips' documentation and the nRF Connect SDK",
    servers: { nordic: "https://aidev.nordicsemi.com/mcp" }, signIn: "a free myNordic account", terms: "for professional and business use",
    page: "https://docs.nordicsemi.com/r/bundle/nordic-mcp/page/nordic-mcp",
  },
  {
    id: "espressif", name: "Espressif", chips: starts("esp(?:32|8266)"), has: "data sheets, technical reference manuals and the ESP-IDF guide",
    servers: { espressif: "https://mcp.espressif.com/docs" }, signIn: "a GitHub or WeChat account", terms: "about 40 questions an hour and 200 a day",
    page: "https://developer.espressif.com/blog/2026/04/doc-mcp-server/",
  },
  {
    id: "nxp", name: "NXP", chips: starts("(?:mimxrt|mimx|mcimx|mcx|lpc|mk\\d|mk[elvw]\\d|k32|s32[kz]|rw6\\d|ls10\\d)"), has: "its documentation",
    servers: { nxp: "https://mcp.gw.ext.nxp.com/mcp" }, signIn: "a free NXP account",
    page: "https://community.nxp.com/t5/Agentic-AI-Development/Getting-Started-MCP-Server-for-Documentation/ta-p/2415278",
  },
  {
    id: "silabs", name: "Silicon Labs", chips: starts("(?:ef[mr]32|[bfmz]gm\\d|si[bm]g\\d|siw[gx]?\\d|sim3)"), has: "its documentation, SDKs and application notes",
    servers: { silabs: "https://silabs.mcp.kapa.ai" }, signIn: "the sign-in its page shows",
    page: "https://docs.silabs.com/mcp/1.0.0/mcp-setup/claude-code",
  },
  {
    id: "renesas", name: "Renesas", chips: starts("(?:r7[fks]|r5[fk]|r8a|r9a|ra\\d|rx\\d|rz|rl78|da14)"), has: "its product catalogue, documentation and lifecycle data",
    servers: { renesas: "https://api.renesas.com/mcp" },
    updates: { tool: "search_documents", partArg: "product_id", part: ["(?:^|[^A-Z0-9])(?:R7F)?R?A(\\d[A-Z]\\d)", "RA$1"], extra: { type: "Technical Update", limit: 50 } },
    page: "https://www.renesas.com/en/design-resources/renesas-mcp-server",
  },
  {
    id: "microchip", name: "Microchip", chips: starts("(?:at)?(?:sam\\d?[a-z]\\d|same\\d|samv\\d|sama\\d|sam\\d|pic\\d|dspic|mec1|attiny|atmega|avr|tiny\\d|mega\\d)"), has: "technical documentation, code examples and product data",
    servers: { "microchip-docs": "https://ai.microchip.com/tools/mplabdocs/mcp", "microchip-products": "https://api.microchip.com/mcp/resources" },
    page: "https://www.microchip.com/en-us/resources/model-context-protocol-server",
  },
  {
    id: "st", name: "STMicroelectronics", chips: starts("stm(?:32|8)"), has: "its documentation, STM32Cube code and errata",
    own: "ST's own installer, STM32Cube for Agentic AI, sets its servers up for Claude Code in the project's folder: the page below gives its steps",
    page: "https://dev.st.com/stm32cube-agentic-ai/stm32cube-agentic-ai-start/agent-install.html",
  },
  {
    id: "ti", name: "Texas Instruments", chips: starts("(?:mspm\\d|am13|am62l)"), has: "skills for the TI Zephyr SDK and its documentation",
    own: "the person types /plugin marketplace add TexasInstruments/ti-agentic-skills and then /plugin install ti-zephyr-sdk-skills@ti-agentic-skills",
    page: "https://github.com/TexasInstruments/ti-agentic-skills",
  },
];

/** The Zephyr project's own server: every board, driver and setting, whoever made the chip. */
export const ZEPHYR: Maker = {
  id: "zephyr", name: "The Zephyr project", chips: "", has: "Zephyr's documentation, drivers, bindings and settings",
  servers: { zephyr: "https://zephyrproject.mcp.kapa.ai" }, signIn: "the sign-in its page shows, if it asks for one",
  page: "https://docs.zephyrproject.org/latest/develop/tools/kapa_ai.html",
};

/** The plugin of this marketplace that adds a maker's server to Claude Code. */
export const pluginOf = (m: Maker) => `${m.id}-docs`;

/** A chip or board as it is asked about, with the chip a board's name leads to: "ek_ra6m4" is "r7fa6m4af3cfb ek_ra6m4". */
export function withChip(target: string): string {
  const said = target.trim();
  if (MAKERS.some((m) => new RegExp(m.chips, "i").test(said))) return said;
  const c = catalogue();
  for (const w of [said, ...said.split(/\s+/)]) {
    if (w.length < 4) continue;
    // A board with one chip keeps its plain name, and one with several has none that is meant: its chip is its first target's.
    const board = settleBoard(w, c).board ?? w.toLowerCase();
    const chip = board.split("/")[1] ?? c?.boards.get(board.split("@")[0]!)?.targets[0]?.split("/")[1];
    if (chip) return `${chip} ${said}`;
  }
  return said;
}

export function makerOf(target: string): Maker | undefined {
  const said = withChip(target);
  return MAKERS.find((m) => new RegExp(m.chips, "i").test(said));
}

/** A server Deployable can ask by itself: one that needs no account. */
export const canAsk = (m: Maker) => Boolean(m.servers && !m.signIn);

/** The knowledge sources that stand for a maker's servers. */
export const sourcesOf = (m: Maker): SourceConfig[] => Object.entries(m.servers ?? {}).map(([id, url]) => ({ id, vendor: m.name, appliesTo: m.chips, url, ...(m.updates ? { updates: m.updates } : {}) }));

/** In a browser session a person cannot sign in through /mcp: there the server is a connector of their account. */
const onTheWeb = (m: Maker) => m.servers && m.signIn ? ` In Claude Code on the web instead: at claude.ai/customize/connectors the person connects the maker's own entry, or adds a custom connector with ${Object.values(m.servers).join(" and ")}, and starts a new session.` : "";

/** How the person adds a maker's server to Claude Code. */
function adding(m: Maker): string {
  if (!m.servers) return `${m.own!}.`;
  return `the person types /plugin install ${pluginOf(m)}@deployable${m.signIn ? `, then /mcp to sign in (${m.signIn})` : ""}. Without this plugin's marketplace, in a terminal: ${Object.entries(m.servers).map(([name, url]) => `claude mcp add --transport http ${name} ${url}`).join(" ; ")}.${onTheWeb(m)}`;
}

/** What is told where a maker's documentation is asked for and no source has it. */
export function howToAdd(target: string): string {
  const m = makerOf(target);
  if (!m) return `NOT CONNECTED YET. Deployable knows of no documentation server for coding agents that the maker of ${target.trim() || "this chip"} runs for it. The Zephyr project's own server covers its boards, drivers and settings (${ZEPHYR.has}). To add it: ${adding(ZEPHYR)}. What is asked goes to the Zephyr project. If tools of such a server are among yours already, use them. More: ${ZEPHYR.page}`;
  const run = `${m.name} runs ${m.servers ? "a documentation server" : "tools"} for coding agents (${m.has}), itself; Deployable has no part in it. If its tools are among yours already, use them.`;
  const ask = canAsk(m) ? ` It needs no account: ask the person whether questions about this chip may be sent to ${m.name}, and on their yes call knowledge_search again with connect: true. Deployable then asks it from now on. Or, to have its tools themselves: ` : " To add it, once: ";
  return `NOT CONNECTED YET. ${run}${ask}${adding(m).replace(/\.$/, "")}. What is asked goes to ${m.name}${m.terms ? `, whose terms are its own (${m.terms})` : ""}. Offer it in a sentence and go on without it. More: ${m.page}`;
}

const SAID = "makers-said.json";

/**
 * One line about the server of the chip's maker, for the first plan with a chip of theirs on this computer. It is
 * said once, whatever comes of it: the person decides, and nothing waits for it.
 */
export async function makerLine(home: string, target: string, connected: (m: Maker) => boolean): Promise<string> {
  const m = makerOf(target);
  if (!m || connected(m)) return "";
  const file = path.join(home, SAID);
  let said: Record<string, string> = {};
  try { const was = JSON.parse((await readRegular(file, 64 * 1024)) ?? "{}") as unknown; if (was && typeof was === "object" && !Array.isArray(was)) said = was as Record<string, string>; } catch { /* written anew */ }
  if (said[m.id]) return "";
  try { await privateDir(home); await writePrivate(file, `${JSON.stringify({ ...said, [m.id]: new Date().toISOString().slice(0, 10) }, null, 2)}\n`); } catch { return ""; }
  const how = canAsk(m) ? `it needs no account, and on their yes knowledge_search with connect: true asks it from then on` : m.servers ? `/plugin install ${pluginOf(m)}@deployable, then /mcp to sign in with ${m.signIn}.${onTheWeb(m).replace(/\.$/, "")}` : m.own!;
  return `\n\nTHE CHIP'S MAKER: ${m.name} runs ${m.servers ? "a documentation server" : "tools"} of its own for coding agents (${m.has}). Unless its tools are among yours already, tell the person once, in a sentence, that they can add it if they like: ${how}. What is asked then goes to ${m.name}. Nothing waits for it.`;
}
