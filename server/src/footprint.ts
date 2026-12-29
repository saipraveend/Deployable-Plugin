// What a program takes on the chip it was built for: how full each memory is and what fills it. Read from what the
// build itself leaves (the linker's map, the ELF file, the board's description), never estimated.
import path from "node:path";
import { readRegular, readRegularBytes } from "./safefs.js";
import { insideProject } from "./workspace.js";

export type Owner = "app" | "drivers" | "system" | "libraries" | "other";
export interface Piece { name: string; owner: Owner; bytes: number }
export interface MemoryUse { name: string; kind: "flash" | "ram" | "outside"; used: number; size: number; owners: Partial<Record<Owner, number>>; pieces: Piece[] }
export interface Footprint { memories: MemoryUse[]; core?: string; hertz?: number }

interface Region { name: string; from: number; size: number }

/** Which sections of an ELF file take memory on the chip (ALLOC), and which of those are only reserved there, not stored (NOBITS). */
export function elfSections(elf: Buffer): Map<string, { stored: boolean }> {
  const out = new Map<string, { stored: boolean }>();
  if (elf.length < 64 || elf.readUInt32BE(0) !== 0x7f454c46 || elf[5] !== 1) return out;
  const wide = elf[4] === 2;
  const at = wide ? Number(elf.readBigUInt64LE(40)) : elf.readUInt32LE(32);
  const [each, count, names] = [0, 2, 4].map((i) => elf.readUInt16LE((wide ? 58 : 46) + i)) as [number, number, number];
  const head = (i: number) => { const h = at + i * each; return { name: elf.readUInt32LE(h), type: elf.readUInt32LE(h + 4), flags: wide ? Number(elf.readBigUInt64LE(h + 8)) : elf.readUInt32LE(h + 8), offset: wide ? Number(elf.readBigUInt64LE(h + 24)) : elf.readUInt32LE(h + 16) }; };
  if (at + count * each > elf.length || names >= count) return out;
  const text = head(names).offset;
  for (let i = 0; i < count; i++) {
    const h = head(i);
    if (!(h.flags & 2)) continue;
    const end = elf.indexOf(0, text + h.name);
    out.set(elf.toString("latin1", text + h.name, end), { stored: h.type !== 8 });
  }
  return out;
}

/** The things a program names in memory, from the ELF file's own list, by where they are. */
export function elfSymbols(elf: Buffer): { at: number; size: number; name: string }[] {
  if (elf.length < 64 || elf.readUInt32BE(0) !== 0x7f454c46 || elf[4] !== 1 || elf[5] !== 1) return [];
  const at = elf.readUInt32LE(32), each = elf.readUInt16LE(46), count = elf.readUInt16LE(48);
  if (at + count * each > elf.length) return [];
  const out: { at: number; size: number; name: string }[] = [];
  for (let i = 0; i < count; i++) {
    const h = at + i * each;
    if (elf.readUInt32LE(h + 4) !== 2) continue;
    const from = elf.readUInt32LE(h + 16), bytes = elf.readUInt32LE(h + 20), names = elf.readUInt32LE(at + elf.readUInt32LE(h + 24) * each + 16);
    for (let s = from; s + 16 <= Math.min(from + bytes, elf.length); s += 16) {
      const size = elf.readUInt32LE(s + 8);
      if (size < 256 || (elf[s + 12]! & 15) !== 1) continue;
      const n = names + elf.readUInt32LE(s);
      out.push({ at: elf.readUInt32LE(s + 4), size, name: elf.toString("latin1", n, elf.indexOf(0, n)).replace(/\.\d+$/, "") });
    }
  }
  return out;
}

const ownerOf = (file: string): Owner =>
  /^app\/|(?:^|\/)libapp\.a/.test(file) ? "app"
  : /(?:^|\/)drivers\/|(?:^|\/)modules\/hal_|(?:^|\/)soc\//.test(file) ? "drivers"
  : /^zephyr\//.test(file) ? "system"
  : /\.(?:a|o|obj)\b/.test(file) ? "libraries" : "other";

/** A piece by the name its author gave it, from the section and the file it is in. */
function pieceName(section: string, file: string): string {
  const source = (/\(?([\w.+-]+?)(?:\.c|\.cpp|\.S)?\.o(?:bj)?\)?$/.exec(file)?.[1] ?? path.basename(file)).replace(/\)$/, "");
  const inFile = /\.(?:c|cpp|S)\.o(?:bj)?\)?$/.exec(file) ? `${source}${/\.cpp\.o/.test(file) ? ".cpp" : /\.S\.o/.test(file) ? ".S" : ".c"}` : source;
  if (/\.str\d/.test(section)) return `texts in ${inFile}`;
  if (/WEST_TOPDIR|ZEPHYR_BASE|\/.+\.c(?:pp)?\.\d+$/.test(section)) return `stacks in ${inFile}`;
  const m = /^\.?(text|literal|rodata|srodata|bss|sbss|noinit|data|sdata|dram\d?|iram\d?)\w*\.(.+)$/.exec(section);
  if (!m) return inFile;
  const own = m[2]!.replace(/\.(?:\d+|constprop|isra|part|cold)(?:\.\d+)*$/, "");
  // Some makers number the sections they put in fast memory: a number is no name.
  if (/^[\d.]*$/.test(own)) return inFile;
  return /^(?:text|literal|iram)/.test(m[1]!) ? `${own}()` : own;
}

const OUTSIDE = /sdram|psram|extmem|ext_ram|qspi|ospi|xspi|fmc|semc/i;
/** Windows onto the flash (the ESP32's), and the linker's own scratch: no memory of their own. */
export const NOT_MEMORY = /^(?:irom|drom)\w*_seg$|^IDT_LIST$|^\*default\*$|_reserved_/;

/** Reads the linker's map: every memory something is in, how much of it is taken, and by what. */
export function footprintOfMap(map: string, sections: Map<string, { stored: boolean }>, symbols: { at: number; size: number; name: string }[] = []): MemoryUse[] {
  const start = map.indexOf("Linker script and memory map"), config = map.indexOf("Memory Configuration");
  if (start < 0 || config < 0) return [];
  const regions: Region[] = [...map.slice(config, start).matchAll(/^(\S+)\s+0x([0-9a-f]+)\s+0x([0-9a-f]+)/gm)].map((m) => ({ name: m[1]!, from: parseInt(m[2]!, 16), size: parseInt(m[3]!, 16) })).filter((r) => r.name !== "*default*" && r.name !== "IDT_LIST");
  const regionOf = (at: number) => regions.find((r) => at >= r.from && at < r.from + r.size);
  const uses = new Map<Region, { end: number; pieces: Map<string, Piece> }>();
  const into = (r: Region) => uses.get(r) ?? uses.set(r, { end: r.from, pieces: new Map() }).get(r)!;
  let section: { from: number; to: number; places: { region: Region; shift: number }[] } | undefined, held = "", listed: { at: number; size: number; name: string; file: string }[] = [];
  /*
   * Texts that are the same are kept once, and listed with the size they had before: what a piece really takes ends
   * where the next one begins, and of several at one place only one is there.
   */
  const settle = () => {
    if (section) {
      const starts = [...new Set(listed.map((p) => p.at))].sort((x, y) => x - y);
      starts.forEach((at, i) => {
        const here = listed.filter((p) => p.at === at), p = here.find((x) => !/\.str\d/.test(x.name)) ?? here[0]!;
        const bytes = Math.min(p.size, (starts[i + 1] ?? section!.to) - at), owner = ownerOf(p.file);
        // Things put in a memory by hand are listed as one, under that memory's name: the program's own list has what each is called.
        const said = pieceName(p.name, p.file), unnamed = !/^(?:texts|stacks) in |\(\)$/.test(said) && /\.\w+$/.test(said);
        let from = at;
        const inside = !unnamed ? [] : symbols.filter((x) => x.at >= at && x.at + x.size <= at + bytes).sort((x, y) => x.at - y.at || y.size - x.size).filter((x) => x.at >= from && (from = x.at + x.size));
        const known = inside.reduce((n, x) => n + x.size, 0), parts = known > bytes / 2 ? [...inside.map((x) => ({ name: x.name, bytes: x.size })), { name: said, bytes: bytes - known }] : [{ name: said, bytes }];
        for (const part of parts) if (part.bytes > 0) for (const { region } of section!.places) {
          const { pieces } = into(region), key = `${owner} ${part.name}`, had = pieces.get(key);
          if (had) had.bytes += part.bytes; else pieces.set(key, { name: part.name, owner, bytes: part.bytes });
        }
      });
    }
    section = undefined;
    listed = [];
  };
  for (const raw of map.slice(start).split("\n")) {
    // A long name stands on a line of its own, its figures on the next.
    const line = held && /^\s+0x/.test(raw) ? `${held} ${raw.trim()}` : raw;
    held = "";
    if (/^\s?\S+$/.test(raw)) { held = raw; continue; }
    const m = /^( ?)(\S+)\s+0x([0-9a-f]+)\s+0x([0-9a-f]+)(?:\s+(.*))?$/.exec(line);
    if (!m) continue;
    const at = parseInt(m[3]!, 16), size = parseInt(m[4]!, 16);
    if (!m[1]) {
      settle();
      const kind = sections.get(m[2]!);
      if (!kind || !size) continue;
      const load = kind.stored ? /load address 0x([0-9a-f]+)/.exec(m[5] ?? "")?.[1] : undefined;
      const places = [at, ...(load !== undefined && parseInt(load, 16) !== at ? [parseInt(load, 16)] : [])].flatMap((x) => { const region = regionOf(x); return region ? [{ region, shift: x - at }] : []; });
      for (const p of places) { const u = into(p.region); u.end = Math.max(u.end, at + p.shift + size); }
      section = { from: at, to: at + size, places };
    } else if (section && size && at >= section.from && at < section.to && m[2] !== "*fill*" && m[5]) listed.push({ at, size, name: m[2]!, file: m[5] });
  }
  settle();
  const out: MemoryUse[] = [];
  for (const [r, u] of uses) {
    if (NOT_MEMORY.test(r.name)) continue;
    const used = u.end - r.from, pieces = [...u.pieces.values()].sort((a, b) => b.bytes - a.bytes);
    if (!used) continue;
    const owners: MemoryUse["owners"] = {};
    for (const p of pieces) owners[p.owner] = (owners[p.owner] ?? 0) + p.bytes;
    // The linker's tables, and the gaps it leaves so that each piece starts where the chip wants it.
    const rest = used - pieces.reduce((n, p) => n + p.bytes, 0);
    if (rest > 0) owners.other = (owners.other ?? 0) + rest;
    out.push({ name: r.name, kind: OUTSIDE.test(r.name) ? "outside" : /flash|rom/i.test(r.name) ? "flash" : "ram", used, size: r.size, owners, pieces: pieces.filter((p) => p.bytes >= used / 200).slice(0, 5) });
  }
  const order = { flash: 0, ram: 1, outside: 2 };
  return out.sort((a, b) => order[a.kind] - order[b.kind] || b.used - a.used);
}

/** The totals arduino-cli or PlatformIO print: they say how much, not what. */
export function footprintOfLog(log: string): MemoryUse[] {
  const n = (m: RegExpExecArray | null, i: number) => Number(m?.[i]);
  const flash = /Sketch uses (\d+) bytes[^\n]*?Maximum is (\d+) bytes/.exec(log) ?? /^[\s|]*Flash:\s*\[.*?\(used (\d+) bytes from (\d+) bytes/m.exec(log);
  const ram = /Global variables use (\d+) bytes[^\n]*?Maximum is (\d+) bytes/.exec(log) ?? /^[\s|]*RAM:\s*\[.*?\(used (\d+) bytes from (\d+) bytes/m.exec(log);
  return [["flash", "Flash", flash], ["ram", "RAM", ram]].flatMap(([kind, name, m]) => (m && n(m as RegExpExecArray, 2) ? [{ name: name as string, kind: kind as "flash" | "ram", used: n(m as RegExpExecArray, 1), size: n(m as RegExpExecArray, 2), owners: {}, pieces: [] }] : []));
}

const CORES: [RegExp, (m: RegExpExecArray) => string][] = [
  [/^arm,cortex-([mra]\d+)(\+|plus)?/i, (m) => `Arm Cortex-${m[1]!.toUpperCase()}${m[2] ? "+" : ""}`],
  [/xtensa-(lx\d+)/i, (m) => `Xtensa ${m[1]!.toUpperCase()}`],
  [/riscv|rv32|qingke|hazard3|,e\d\d|neorv32|andestech/i, () => "RISC-V"],
];

/** The processor the program runs on, and its speed, as the board's description in the build gives them. */
export function coreOf(dts: string, config = ""): { core?: string; hertz?: number } {
  const cpu = /\bcpu@\w+ \{([\s\S]*?)\n\t*\};/.exec(dts)?.[1]?.split(/\n\s*(?:\w+: )*[\w,-]+(?:@\w+)? \{/)[0] ?? "";
  const names = [...(/^\s*compatible = ([^;]*);/m.exec(cpu)?.[1] ?? "").matchAll(/"([^"]+)"/g)].map((m) => m[1]!);
  const core = names.flatMap((s) => CORES.flatMap(([re, say]) => { const m = re.exec(s); return m ? [say(m)] : []; }))[0];
  // Where the description leaves the speed out: the one Arm's own timer, which runs with the processor, is set for.
  const hertz = Number(/^\s*clock-frequency = <\s*(\w+)\s*>/m.exec(cpu)?.[1] ?? (/^CONFIG_CORTEX_M_SYSTICK=y$/m.test(config) ? /^CONFIG_SYS_CLOCK_HW_CYCLES_PER_SEC=(\d+)$/m.exec(config)?.[1] : undefined));
  return { ...(core ? { core } : {}), ...(hertz >= 1e6 ? { hertz } : {}) };
}

/** What the image built for the board takes. `log`: what that build printed, which for a sketch is all there is. Undefined where nothing says. */
export async function footprintOf(dir: string, log: string, sketch: boolean): Promise<Footprint | undefined> {
  if (sketch) { const memories = footprintOfLog(log); return memories.length ? { memories } : undefined; }
  const text = async (name: string, most: number) => { const f = await insideProject(dir, `build/zephyr/${name}`); return f ? await readRegular(f, most).catch(() => undefined) : undefined; };
  const elf = await insideProject(dir, "build/zephyr/zephyr.elf");
  const map = (await text("zephyr.map", 64 * 1024 * 1024)) ?? (await text("zephyr_final.map", 64 * 1024 * 1024));
  if (!elf || !map) return undefined;
  const image = (await readRegularBytes(elf, 256 * 1024 * 1024).catch(() => undefined)) ?? Buffer.alloc(0);
  const memories = footprintOfMap(map, elfSections(image), elfSymbols(image));
  return memories.length ? { memories, ...coreOf((await text("zephyr.dts", 16 * 1024 * 1024)) ?? "", (await text(".config", 4 * 1024 * 1024)) ?? "") } : undefined;
}

// ── The picture of it ──

const OWNERS: [Owner, string][] = [["app", "Your program"], ["drivers", "Drivers for the chip and board"], ["system", "Zephyr"], ["libraries", "Libraries"], ["other", "Tables and gaps"]];
const TITLES = { flash: ["Program memory", "keeps the program without power"], ram: ["Working memory", "holds what changes while it runs"], outside: ["Extra memory", "is outside the main chip's own memory"] } as const;
/** 1,536,000 bytes as 1.5 MB, the way a data sheet counts: 1 KB is 1,024 bytes. */
export const inBytes = (n: number): string => (n < 1024 ? `${n} bytes` : n < 1024 * 1024 ? `${n < 10240 ? (n / 1024).toFixed(1).replace(/\.0$/, "") : Math.round(n / 1024)} KB` : `${(n / 1048576).toFixed(1).replace(/\.0$/, "")} MB`);
const share = (part: number, whole: number): string => { const p = (100 * part) / whole; return p > 0 && p < 1 ? "under 1 %" : `${Math.round(p)} %`; };

/** The section of the page: each memory as a bar as long as the memory, filled by what is in it, with its biggest pieces under it. */
export function footprintView(f: Footprint, chip: string, esc: (s: string) => string): string {
  // The memories that say something; a few bytes kept in a corner of the chip are named in one line.
  const main = f.memories.filter((m, i) => m.used >= 1024 || i < 2).slice(0, 4), rest = f.memories.filter((m) => !main.includes(m));
  const known = OWNERS.filter(([o]) => main.some((m) => m.owners[o]));
  const card = (m: MemoryUse) => {
    const [title, what] = TITLES[m.kind];
    const parts: [string, string, number][] = known.flatMap(([o, label]) => (m.owners[o] ? [[o, label, m.owners[o]!] as [string, string, number]] : []));
    if (!parts.length) parts.push(["app", "In use", m.used]);
    const biggest = m.pieces[0]?.bytes ?? 1;
    const said = `${inBytes(m.used)} of ${inBytes(m.size)} used: ${parts.map(([, l, b]) => `${l.toLowerCase()} ${inBytes(b)}`).join(", ")}`;
    return `<article class="mem"><header><h3>${title}</h3><small>${esc(m.name)}</small></header><p class="full"><b>${share(m.used, m.size)}</b> full</p><div class="fill" role="img" aria-label="${esc(said)}">${parts.map(([o, l, b]) => `<i class="o-${o}" style="flex:${b} 0 0" data-tip="${esc(`${l}: ${inBytes(b)}, ${share(b, m.size)} of this memory`)}"></i>`).join("")}<i class="free" style="flex:${Math.max(0, m.size - m.used)} 0 0" data-tip="${esc(`Free: ${inBytes(Math.max(0, m.size - m.used))}`)}"></i></div><p class="quiet">${inBytes(m.used)} of ${inBytes(m.size)}. ${m.used > m.size ? "" : `${inBytes(m.size - m.used)} free. `}It ${what}.</p>${m.pieces.length ? `<h4>Biggest pieces</h4><ul>${m.pieces.map((p) => `<li><span>${esc(p.name)}</span><i class="o-${p.owner}" style="width:${Math.max(1, (100 * p.bytes) / biggest).toFixed(1)}%"></i><b>${inBytes(p.bytes)}</b></li>`).join("")}</ul>` : ""}</article>`;
  };
  const about = [f.core, f.hertz ? `${Math.round(f.hertz / 1e5) / 10} MHz` : ""].filter(Boolean).join(" at ");
  const table = known.length ? `<details><summary>The same as a table</summary><div class="wide"><table><thead><tr><th>Memory</th>${known.map(([, l]) => `<th>${l}</th>`).join("")}<th>Used</th><th>Size</th></tr></thead><tbody>${f.memories.map((m) => `<tr><th>${esc(m.name)}</th>${known.map(([o]) => `<td>${m.owners[o] ? inBytes(m.owners[o]!) : "–"}</td>`).join("")}<td>${m.used.toLocaleString("en")} bytes</td><td>${inBytes(m.size)}</td></tr>`).join("")}</tbody></table></div></details>` : "";
  return `<section class="inside" id="inside"><h2>Inside your board</h2><p class="chipline"><b>${esc(chip)}</b>${about ? ` ${esc(about)}` : ""}</p>${known.length ? `<p class="who">${known.map(([o, l]) => `<span><i class="o-${o}"></i>${l}</span>`).join("")}<span><i class="free"></i>Free</span></p>` : ""}<div class="mems">${main.map(card).join("")}</div>${rest.length ? `<p class="quiet">Also: ${esc(rest.map((m) => `${inBytes(m.used)} of ${inBytes(m.size)} in ${m.name}`).join(", "))}.</p>` : ""}<p class="quiet">Counted from the file built for your board, not measured while it runs. Working memory includes the room set aside for each task.</p>${table}</section>`;
}

export const FOOTPRINT_CSS = `.inside>h2{font-size:22px;margin:0 0 4px}.inside{--o1:light-dark(#257de0,#338ced);--o2:light-dark(#f47230,#e76624);--o3:light-dark(#00b894,#00a888);--o4:light-dark(#f2a600,#d28e05);--o5:light-dark(#7d8a91,#8a979e);margin-top:18px}
.o-app{background:var(--o1)}.o-drivers{background:var(--o2)}.o-system{background:var(--o3)}.o-libraries{background:var(--o4)}.o-other{background:var(--o5)}.inside .free{background:light-dark(#dbe3e6,#2a343a)}
.chipline{font-size:17px;color:var(--mute)}.chipline b{color:var(--ink);font-family:var(--mono);font-size:16px;margin-right:6px}
.who{display:flex;flex-wrap:wrap;gap:4px 18px;margin:12px 0;font-size:14px}.who i{display:inline-block;width:11px;height:11px;border-radius:3px;margin-right:7px;vertical-align:-1px}
.mems{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,300px),1fr));gap:14px;margin-bottom:12px}
.mem{background:var(--soft);border-radius:14px;padding:16px 18px;display:grid;gap:8px;align-content:start}.mem header{display:flex;align-items:baseline;gap:8px}.mem header small{font:12px var(--mono);color:var(--mute)}
.mem .full b{font:700 30px/1.1 var(--sans)}.fill{display:flex;gap:2px;height:28px}.fill i{display:block;border-radius:4px;min-width:3px}
.mem h4{margin:6px 0 0;font-size:14px}.mem ul{list-style:none;margin:0;padding:0;display:grid;gap:7px}.mem li{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:2px 12px;font-size:14px}.mem li span{font:13px var(--mono);overflow-wrap:anywhere}.mem li b{grid-area:1/2;font-weight:600;font-variant-numeric:tabular-nums}.mem li i{grid-column:1/-1;height:8px;border-radius:0 4px 4px 0}
.inside details{margin-top:10px}.inside summary{cursor:pointer;min-height:32px;font-size:15px}.wide{overflow-x:auto}.inside table{border-collapse:collapse;font-size:14px;font-variant-numeric:tabular-nums}.inside th,.inside td{text-align:left;padding:7px 16px 7px 0;border-top:1px solid var(--line);white-space:nowrap}
#tip{position:fixed;z-index:9;pointer-events:none;background:var(--ink);color:var(--bg);font-size:13px;padding:5px 9px;border-radius:7px;max-width:min(90vw,320px)}
@media(prefers-reduced-motion:no-preference){.fill{animation:grow .8s cubic-bezier(.2,.7,.2,1) both;transform-origin:left}@keyframes grow{from{clip-path:inset(0 100% 0 0)}to{clip-path:inset(0)}}}`;

/** The figure of the part under the pointer. */
export const FOOTPRINT_JS = `{const tip=document.createElement("div");tip.id="tip";tip.hidden=true;document.body.append(tip);
addEventListener("pointermove",(e)=>{const t=e.target.closest?.("[data-tip]");tip.hidden=!t;if(t){tip.textContent=t.dataset.tip;const w=tip.offsetWidth;tip.style.left=Math.max(6,Math.min(innerWidth-w-6,e.clientX-w/2))+"px";tip.style.top=Math.max(6,e.clientY-40)+"px"}})}`;
