/**
 * The lowest and highest clock a peripheral may be given, where the vendor publishes them in a form a program can
 * read. A datasheet states them in a table of a PDF; the same numbers are also in the vendor's own configuration
 * tool, as the rule that greys out a prescaler setting when the resulting clock would be out of range. That rule
 * is read here, so no limit is typed in by hand.
 *
 * One form is read, the one ST's STM32CubeMX database uses in a peripheral's "Modes" file
 * (mcu/IP/<NAME>-<VERSION>_Modes.xml): a parameter that takes its value from the clock tree
 * (`<RefParameter Name="FHzSyncCLK" DefaultValue="=RCC:AHBFreq_Value"/>`), and settings that are disabled by a
 * comparison of that parameter, divided by a number, with a constant
 * (`<PossibleValue Action="DISABLE" Condition="((FHzSyncCLK/2)>60000000) | (140000>(FHzSyncCLK/2))"
 * Value="ADC_CLOCK_SYNC_PCLK_DIV2"/>`). Nothing in the reading knows a peripheral, a family or a number: whatever
 * peripheral's file holds such rules gives limits, and a file without them gives none.
 *
 * That database is part of STM32CubeMX, which ST distributes under its own licence and does not publish openly
 * (its open repository, STM32_open_pin_data, holds the pin files only). So the bench reads it only from where its
 * owner points it: DEPLOYABLE_CUBEMX_DB, a folder (the db/mcu folder of an installed STM32CubeMX) or the address
 * of a copy. Without that setting no limits are given and the conductor says the check was not made.
 */

export interface ClockLimit {
  /** The peripheral kind as the vendor's file names it: "ADC". */
  peripheral: string;
  /** The chip's instances of it the file is for: ADC1, ADC2. */
  instances: string[];
  /** The vendor's name of the setting: ADC_CLOCK_SYNC_PCLK_DIV1. */
  setting: string;
  /** The vendor's words for it: "Synchronous clock mode divided by 1". */
  text?: string;
  /**
   * The clock the setting divides: the core clock (AHB, HCLK), a peripheral bus clock (APB, PCLK), or another clock
   * of the tree (the peripheral's kernel clock).
   */
  clock: "core" | "bus" | "kernel";
  /** The vendor's name of that clock in its clock tree: AHBFreq_Value, ADC12Freq_Value. */
  from: string;
  divide: number;
  minHz?: number;
  maxHz?: number;
}

export type SettingLimit = Omit<ClockLimit, "peripheral" | "instances">;

const unescape = (s: string) => s.replace(/&gt;/g, ">").replace(/&lt;/g, "<").replace(/&amp;/g, "&").replace(/&quot;/g, '"');
const attr = (tag: string, name: string) => new RegExp(`\\b${name}="([^"]*)"`).exec(tag)?.[1];

/** The settings a vendor's "Modes" file disables by the clock they would give, each with the limits of that rule. */
export function parsePrescalerLimits(xml: string): SettingLimit[] {
  const text = xml.replace(/<!--[\s\S]*?-->/g, "");
  // Parameters that hold a clock of the tree: FHzSyncCLK = RCC:AHBFreq_Value.
  const clocks = new Map<string, string>();
  for (const m of text.matchAll(/<RefParameter\b[^>]*>/g)) {
    const name = attr(m[0], "Name");
    const from = /^=\s*\w+:(\w*Freq\w*)$/i.exec(attr(m[0], "DefaultValue") ?? "")?.[1];
    if (name && from) clocks.set(name, from);
  }
  if (!clocks.size) return [];
  const names = [...clocks.keys()].map((n) => n.replace(/[$]/g, "\\$")).join("|");
  const operand = `\\(?\\s*(${names})\\b\\s*(?:/\\s*(\\d+))?\\s*\\)?`;
  const above = new RegExp(`${operand}\\s*>\\s*(\\d+)|(\\d+)\\s*<\\s*${operand}`, "g");
  const below = new RegExp(`(\\d+)\\s*>\\s*${operand}|${operand}\\s*<\\s*(\\d+)`, "g");
  const found = new Map<string, SettingLimit | null>();
  for (const m of text.matchAll(/<PossibleValue\b[^>]*>/g)) {
    const tag = m[0];
    const setting = attr(tag, "Value");
    const condition = unescape(attr(tag, "Condition") ?? "");
    if (!setting || !condition || attr(tag, "Action") !== "DISABLE") continue;
    // Only a rule made of comparisons of one clock with constants, joined by "or", is read: with "and", "not", "<=",
    // ">=" or another parameter in it, the setting is greyed out under other conditions too, and the limits read
    // from its comparisons alone would be wrong. Such a setting gives no limit at all.
    const understood = /^[\s()|]*$/.test(condition.replace(above, " ").replace(below, " "));
    const seen: { name: string; divide: number; min?: number; max?: number }[] = [];
    for (const c of condition.matchAll(above)) seen.push(c[1] ? { name: c[1], divide: Number(c[2] ?? 1), max: Number(c[3]) } : { name: c[5]!, divide: Number(c[6] ?? 1), max: Number(c[4]) });
    for (const c of condition.matchAll(below)) seen.push(c[2] ? { name: c[2], divide: Number(c[3] ?? 1), min: Number(c[1]) } : { name: c[4]!, divide: Number(c[5] ?? 1), min: Number(c[6]) });
    if (!seen.length) continue;
    // One clock, one divider, one lowest and one highest value in the rule; anything else is not understood.
    const maxes = [...new Set(seen.filter((s) => s.max !== undefined).map((s) => s.max!))];
    const mins = [...new Set(seen.filter((s) => s.min !== undefined).map((s) => s.min!))];
    const from = [...new Set(seen.map((s) => clocks.get(s.name)!))];
    const divides = [...new Set(seen.map((s) => s.divide))];
    const one = understood && from.length === 1 && divides.length === 1 && divides[0]! > 0 && maxes.length <= 1 && mins.length <= 1;
    const comment = attr(tag, "Comment");
    const limit: SettingLimit | null = one
      ? { setting, ...(comment ? { text: unescape(comment) } : {}), clock: /^(?:AHB|HCLK)/i.test(from[0]!) ? "core" : /^(?:APB|PCLK)/i.test(from[0]!) ? "bus" : "kernel", from: from[0]!, divide: divides[0]!, ...(mins.length ? { minHz: mins[0]! } : {}), ...(maxes.length ? { maxHz: maxes[0]! } : {}) }
      : null;
    const before = found.get(setting);
    if (before === undefined) { found.set(setting, limit); continue; }
    // The same setting under another condition of the file: kept where the rule is the same, dropped where it is not.
    const same = before && limit && before.clock === limit.clock && before.divide === limit.divide && before.minHz === limit.minHz && before.maxHz === limit.maxHz;
    if (!same) found.set(setting, null);
  }
  return [...found.values()].filter((l): l is SettingLimit => l !== null);
}

/** The peripherals of a chip as its vendor pin file lists them: each file of rules ("ADC-<version>") with the instances it is for. */
export function ipFilesOf(mcuXml: string): { file: string; peripheral: string; instances: string[] }[] {
  const out = new Map<string, { file: string; peripheral: string; instances: string[] }>();
  for (const m of mcuXml.matchAll(/<IP\b[^>]*>/g)) {
    const name = attr(m[0], "Name"), version = attr(m[0], "Version"), instance = attr(m[0], "InstanceName");
    if (!name || !version || !instance || !/^[\w.-]+$/.test(`${name}${version}`)) continue;
    const file = `${name}-${version}_Modes.xml`;
    const entry = out.get(file) ?? { file, peripheral: name, instances: [] };
    entry.instances.push(instance);
    out.set(file, entry);
  }
  return [...out.values()];
}
