import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { coreOf, elfSections, elfSymbols, footprintOf, footprintOfLog, footprintOfMap, footprintView, inBytes } from "./footprint.js";

/** A 32-bit ELF file with these sections, and one symbol for each thing named. */
function elfOf(sections: { name: string; stored: boolean; alloc?: boolean }[], symbols: { name: string; at: number; size: number }[] = []): Buffer {
  const names = ["", ...sections.map((s) => s.name), ".symtab", ".strtab"], text = Buffer.from(names.join("\0") + "\0"), at = (n: string) => text.indexOf(`${n}\0`, n ? 1 : 0);
  const strings = Buffer.from(["", ...symbols.map((s) => s.name)].join("\0") + "\0");
  const table = Buffer.concat(symbols.map((s) => { const b = Buffer.alloc(16); b.writeUInt32LE(strings.indexOf(s.name), 0); b.writeUInt32LE(s.at, 4); b.writeUInt32LE(s.size, 8); b[12] = 1; return b; }));
  const count = names.length + 1, heads = Buffer.alloc(40 * count), body = 52 + heads.length;
  const head = (i: number, name: string, type: number, flags: number, offset: number, size: number, link = 0) => { [at(name), type, flags, 0, offset, size, link].forEach((v, k) => heads.writeUInt32LE(v, i * 40 + 4 * k)); };
  sections.forEach((s, i) => head(i + 1, s.name, s.stored ? 1 : 8, s.alloc === false ? 0 : 2, 0, 0));
  const n = sections.length + 1;
  head(n, ".symtab", 2, 0, body + text.length + strings.length, table.length, n + 1);
  head(n + 1, ".strtab", 3, 0, body + text.length, strings.length);
  head(n + 2, "", 3, 0, body, text.length);
  const e = Buffer.alloc(52); e.writeUInt32BE(0x7f454c46); e[4] = 1; e[5] = 1; e.writeUInt32LE(52, 32); e.writeUInt16LE(40, 46); e.writeUInt16LE(count, 48); e.writeUInt16LE(n + 2, 50);
  return Buffer.concat([e, heads, text, strings, table]);
}

const MAP = `
Memory Configuration

Name             Origin             Length             Attributes
FLASH            0x08040000         0x00010000         xr
RAM              0x24000000         0x00008000         xw
SDRAM1           0xc0000000         0x00800000         rw
IDT_LIST         0xffff7fff         0x00008000         xw
*default*        0x00000000         0xffffffff

Linker script and memory map

text            0x08040000     0x1000
 .text.main     0x08040000      0x800 app/libapp.a(main.c.obj)
 .text.z_impl_k_sleep
                0x08040800      0x400 zephyr/kernel/libkernel.a(sched.c.obj)
 .text.vfprintf 0x08040c00      0x3f0 /sdk/arm-zephyr-eabi/lib/libc.a(vfprintf.c.o)
 *fill*         0x08040ff0       0x10 
rodata          0x08041000     0x4010
 .rodata.main.str1.4
                0x08041000      0x93b app/libapp.a(main.c.obj)
                                 0x10 (size before relaxing)
 .rodata.other.str1.4
                0x08041010       0x86 app/libapp.a(other.c.obj)
 .rodata.faces  0x08041010     0x4000 app/libapp.a(main.c.obj)
bss             0x24000000     0x2000 load address 0x08045010
 .bss.table.0   0x24000000     0x1800 app/libapp.a(main.c.obj)
 .noinit."WEST_TOPDIR/zephyr/kernel/init.c".0
                0x24001800      0x800 zephyr/kernel/libkernel.a(init.c.obj)
data            0x24002000       0x20 load address 0x08045010
 .data.gain     0x24002000       0x20 modules/hal_stm32/lib..__modules__hal__stm32.a(gain.c.obj)
SDRAM1          0xc0000000   0x177000
 SDRAM1         0xc0000000   0x177000 app/libapp.a(main.c.obj)
.debug_info     0x00000000    0x90000
 .debug_info    0x00000000    0x90000 app/libapp.a(main.c.obj)
`;
const SECTIONS = [{ name: "text", stored: true }, { name: "rodata", stored: true }, { name: "bss", stored: false }, { name: "data", stored: true }, { name: "SDRAM1", stored: false }, { name: ".debug_info", stored: true, alloc: false }];
const ELF = elfOf(SECTIONS, [{ name: "frames", at: 0xc0000000, size: 0x177000 }]);

describe("what a program takes on its chip", () => {
  const [flash, ram, outside, ...more] = footprintOfMap(MAP, elfSections(ELF), elfSymbols(ELF));
  it("counts each memory as the linker does", () => {
    // What starts with a value is in the flash too; what starts empty is not; what is for a debugger is nowhere.
    expect([flash, ram, outside].map((m) => [m!.kind, m!.name, m!.used, m!.size])).toEqual([["flash", "FLASH", 0x5030, 0x10000], ["ram", "RAM", 0x2020, 0x8000], ["outside", "SDRAM1", 0x177000, 0x800000]]);
    expect(more).toEqual([]);
    for (const m of [flash!, ram!, outside!]) expect(Object.values(m.owners).reduce((a, b) => a + b, 0)).toBe(m.used);
  });
  it("names what fills them, and whose it is", () => {
    // A text kept once is not counted twice.
    expect(flash!.owners).toEqual({ app: 0x800 + 0x10 + 0x4000, system: 0x400, libraries: 0x3f0, drivers: 0x20, other: 0x10 });
    expect(flash!.pieces.map((p) => p.name)).toEqual(["faces", "main()", "z_impl_k_sleep()", "vfprintf()"]);
    expect(ram!.pieces.map((p) => [p.name, p.owner])).toEqual([["table", "app"], ["stacks in init.c", "system"]]);
    expect(outside!.pieces).toEqual([{ name: "frames", owner: "app", bytes: 0x177000 }]);
  });
  it("names each of several things put in one memory by hand, and what is left under the memory's name", () => {
    const many = elfOf(SECTIONS, [{ name: "layer", at: 0xc0100000, size: 0x70000 }, { name: "frames", at: 0xc0000000, size: 0x100000 }, { name: "alias", at: 0xc0000000, size: 0x80000 }]);
    const m = footprintOfMap(MAP, elfSections(many), elfSymbols(many)).find((x) => x.name === "SDRAM1")!;
    expect(m.pieces.map((p) => [p.name, p.bytes])).toEqual([["frames", 0x100000], ["layer", 0x70000], ["main.c", 0x7000]]);
    expect(m.owners).toEqual({ app: 0x177000 });
  });
  it("reads what arduino-cli and PlatformIO say", () => {
    expect(footprintOfLog("Sketch uses 1024 bytes (3%) of program storage space. Maximum is 32256 bytes.\nGlobal variables use 9 bytes (0%) of dynamic memory, leaving 2039 bytes for local variables. Maximum is 2048 bytes.").map((m) => [m.kind, m.used, m.size])).toEqual([["flash", 1024, 32256], ["ram", 9, 2048]]);
    expect(footprintOfLog("RAM:   [=         ]   6.6% (used 21560 bytes from 327680 bytes)\nFlash: [==        ]  20.1% (used 263000 bytes from 1310720 bytes)").map((m) => m.used)).toEqual([263000, 21560]);
    expect(footprintOfLog("nothing")).toEqual([]);
  });
  it("says which processor, and how fast, only where the build says", () => {
    expect(coreOf('cpus {\n\t\tcpu0: cpu@0 {\n\t\t\tcompatible = "espressif,xtensa-lx7";\n\t\t\tclock-frequency = < 0xe4e1c00 >;\n\t\t};\n')).toEqual({ core: "Xtensa LX7", hertz: 240e6 });
    const m7 = '\t\tcpu@0 {\n\t\t\tcompatible = "arm,cortex-m7";\n\t\t\tmpu: mpu@e000ed90 {\n\t\t\t\tclock-frequency = < 0x7fffffff >;\n\t\t\t};\n\t\t};\n';
    expect(coreOf(m7, "CONFIG_CORTEX_M_SYSTICK=y\nCONFIG_SYS_CLOCK_HW_CYCLES_PER_SEC=480000000\n")).toEqual({ core: "Arm Cortex-M7", hertz: 480e6 });
    expect(coreOf(m7, "CONFIG_SYS_CLOCK_HW_CYCLES_PER_SEC=32768\n")).toEqual({ core: "Arm Cortex-M7" });
    expect(coreOf("")).toEqual({});
  });
  it("finds them in a build, and draws them", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "foot-")), z = path.join(dir, "build", "zephyr");
    expect(await footprintOf(dir, "", false)).toBeUndefined();
    await mkdir(z, { recursive: true });
    await writeFile(path.join(z, "zephyr.map"), MAP.replace(/faces/g, "<b>")); await writeFile(path.join(z, "zephyr.elf"), ELF);
    const f = await footprintOf(dir, "", false);
    const html = footprintView(f!, "STM32H747", (t) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;"));
    expect(html).toContain("<b>31 %</b> full");
    expect(html).toContain("&lt;b>");
    expect(html).toContain("1.5 MB of 8 MB");
    // The same figures for those who do not see the bars.
    expect(html).toMatch(/aria-label="20 KB of 64 KB used: your program 18 KB/);
    expect(html).toContain("20,528 bytes");
  });
  it("counts as data sheets do", () => {
    expect([12, 1024, 1536, 263880, 1536000].map(inBytes)).toEqual(["12 bytes", "1 KB", "1.5 KB", "258 KB", "1.5 MB"]);
  });
});
