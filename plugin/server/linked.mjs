/**
 * Which setting builds what the linker did not find.
 *
 * A program that calls a part of Zephyr it has not turned on compiles, as Zephyr's headers are always there, and then
 * stops at the link: "undefined reference to `settings_subsys_init'", or, for a device whose driver was left out,
 * "undefined reference to `__device_dts_ord_41'". Neither names what to do. The tree does: the function is in one of
 * its files, and its build files say with which settings that file is compiled; the devicetree of the build says which
 * node the number stands for, and whether it is turned on. The build's own settings say which of them are missing.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { cleanOutput } from "./clean.mjs";
import { explainBuildFailure } from "./build.mjs";
import { driverSources } from "./drivers.mjs";
import { conditionsAt, keyOf } from "./moved.mjs";
const readText = (f) => { try {
    return readFileSync(f, "utf8");
}
catch {
    return "";
} };
const cFilesIn = (dir) => { try {
    return readdirSync(dir).filter((f) => f.endsWith(".c")).map((f) => path.join(dir, f));
}
catch {
    return [];
} };
/** The commands of a CMake file, each with the settings its if() blocks ask for. */
function commands(text) {
    const out = [];
    const open = [];
    const asks = (args) => {
        const on = [...args.matchAll(/(\bNOT\s+)?(?:\bDEFINED\s+)?\$?\{?\b(CONFIG_\w+)/g)].filter((m) => !m[1]).map((m) => m[2]);
        return on.length > 1 && /\bOR\b/.test(args) ? [[...new Set(on)].join(" or ")] : [...new Set(on)];
    };
    let i = 0;
    while (i < text.length) {
        const c = text[i];
        if (c === "#") {
            while (i < text.length && text[i] !== "\n")
                i++;
            continue;
        }
        const m = /^([A-Za-z_]\w*)\s*\(/.exec(text.slice(i, i + 120));
        if (!m) {
            i++;
            continue;
        }
        let at = i + m[0].length, depth = 1, args = "";
        for (; at < text.length && depth; at++) {
            const x = text[at];
            if (x === "#") {
                while (at < text.length && text[at] !== "\n")
                    at++;
                args += " ";
                continue;
            }
            if (x === "(")
                depth++;
            if (x === ")" && --depth === 0)
                break;
            args += x;
        }
        i = at + 1;
        const name = m[1].toLowerCase();
        if (name === "if")
            open.push(asks(args));
        else if (name === "elseif") {
            open.pop();
            open.push(asks(args));
        }
        else if (name === "else") {
            open.pop();
            open.push([]);
        }
        else if (name === "endif")
            open.pop();
        else
            out.push({ name, args, under: open.flat() });
    }
    return out;
}
/** The settings a file of the tree is compiled with, the outermost first; undefined where its build files do not name it. */
export function compiledWith(base, file) {
    const needs = [];
    let child = file, named = false;
    for (let dir = path.dirname(file); dir.startsWith(base) && dir !== path.dirname(base); dir = path.dirname(dir)) {
        const text = readText(path.join(dir, "CMakeLists.txt"));
        if (!text) {
            if (dir === base)
                break;
            continue;
        }
        const rel = path.relative(dir, child).split(path.sep).join("/");
        const hit = commands(text).find((c) => c.args.split(/[\s"'<>:;]+/).some((w) => w.replace(/^\.\//, "").replace(/\/$/, "").replace(/^\$\{(?:ZEPHYR_BASE|CMAKE_CURRENT_SOURCE_DIR|CMAKE_CURRENT_LIST_DIR)\}\//, "") === rel));
        if (hit) {
            named = true;
            const own = /_ifdef$/.test(hit.name) ? /^\s*\$?\{?(CONFIG_\w+)/.exec(hit.args)?.[1] : /\$<\$<BOOL:\$\{(CONFIG_\w+)\}>:/.exec(hit.args)?.[1];
            needs.unshift(...hit.under, ...(own ? [own] : []));
            child = dir;
        }
        if (dir === base)
            break;
    }
    return named ? [...new Set(needs)] : undefined;
}
/** Every C file of the parts of Zephyr a program calls, but not those of its tests and samples. */
function sources(base) {
    const out = [];
    const into = (dir) => {
        let all;
        try {
            all = readdirSync(dir, { withFileTypes: true });
        }
        catch {
            return;
        }
        for (const e of all) {
            if (e.isDirectory())
                into(path.join(dir, e.name));
            else if (/\.c$/.test(e.name))
                out.push(path.join(dir, e.name));
        }
    };
    for (const d of ["kernel", "lib", "subsys", "drivers", "modules"])
        into(path.join(base, d));
    return out;
}
/** What was found before, for each release and name: a failed build is explained in more than one place. */
const known = new Map();
/** The settings a function of Zephyr's is built with: those all of its versions share, where it has several (one for each maker's chips). */
export function builtWith(base, names) {
    const found = new Map();
    const key = keyOf(base);
    const all = [...new Set(names.map((n) => n.replace(/^z_impl_/, "")))].filter((n) => /^[A-Za-z_]\w{2,}$/.test(n)).slice(0, 12);
    const asked = all.filter((n) => !known.has(`${key} ${n}`));
    const given = () => new Map(all.flatMap((n) => { const b = known.get(`${key} ${n}`); return b ? [[n, b]] : []; }));
    if (!asked.length)
        return given();
    const res = asked.map((n) => ({ n, bytes: Buffer.from(n), re: new RegExp(`^(?!static\\b)(?![ \\t#*/}])[^\\n;={}]*\\b(?:z_impl_)?${n}[ \\t]*\\([^;{}]*\\)\\s*\\{`, "m") }));
    for (const f of sources(base)) {
        let raw;
        try {
            raw = readFileSync(f);
        }
        catch {
            continue;
        }
        for (const { n, bytes, re } of res) {
            if (!raw.includes(bytes))
                continue;
            const text = raw.toString("utf8");
            const m = re.exec(text);
            if (!m)
                continue;
            const needs = compiledWith(base, f);
            if (needs)
                found.set(n, [...(found.get(n) ?? []), { file: path.relative(base, f).split(path.sep).join("/"), needs: [...new Set([...needs, ...(conditionsAt(text, m.index) ?? [])])] }]);
        }
    }
    for (const n of asked) {
        const at = found.get(n) ?? [];
        const shared = at[0]?.needs.filter((x) => at.every((a) => a.needs.includes(x))) ?? [];
        known.set(`${key} ${n}`, shared.length || at.length === 1 ? { file: at.length === 1 ? at[0].file : path.posix.dirname(at[0].file), needs: shared } : null);
    }
    return given();
}
const settingIndexes = new Map();
/** Every setting of the tree: whether a project can set it, and what turns it on. Read once for each release. */
function settings(base) {
    const key = keyOf(base);
    let out = settingIndexes.get(key);
    if (out)
        return out;
    out = new Map();
    const at = (n) => { let s = out.get(n); if (!s)
        out.set(n, s = { asked: false, by: [] }); return s; };
    const twice = new Set();
    const into = (dir) => {
        let all;
        try {
            all = readdirSync(dir, { withFileTypes: true });
        }
        catch {
            return;
        }
        for (const e of all) {
            if (e.isDirectory()) {
                if (!/^(?:tests|samples|doc|scripts|include|dts|cmake|\..*)$/.test(e.name))
                    into(path.join(dir, e.name));
                continue;
            }
            if (!/^Kconfig/.test(e.name))
                continue;
            for (const block of readText(path.join(dir, e.name)).split(/^(?=\s*(?:(?:menu)?config\s|choice\b|endchoice\b|menu\b|endmenu\b|if\s|endif\b|comment\b|(?:o?r?)source\b))/m)) {
                const name = /^\s*(?:menu)?config\s+(\w+)/.exec(block)?.[1];
                if (!name)
                    continue;
                at(name);
                const said = block.replace(/^(\s*)(?:help|---help---)\s*\n(?:\1\s+[^\n]*\n|\s*\n)*/gm, "");
                if (/^\s*(?:bool|tristate|int|hex|string|prompt)\s+"/m.test(said)) {
                    const s = at(name);
                    if (s.asked)
                        twice.add(name);
                    s.asked = true;
                    // Only what must be on whatever else is: a choice (||), a comparison or a negation is not one setting to name.
                    s.on = [...said.matchAll(/^\s*depends on\s+([^\n]*)$/gm)].flatMap((m) => (/\|\|/.test(m[1]) ? [] : m[1].split("&&").map((x) => x.replace(/#.*$/, "").trim()).filter((x) => /^[A-Z]\w*$/.test(x) && !x.startsWith("DT_"))));
                }
                for (const m of said.matchAll(/^\s*select\s+(\w+)/gm)) {
                    const s = at(m[1]);
                    if (!s.by.includes(name))
                        s.by.push(name);
                }
            }
        }
    };
    into(base);
    for (const name of twice)
        delete at(name).on;
    settingIndexes.set(key, out);
    return out;
}
/** The settings a build was made with, by name; empty where it has none written. */
function settingsOf(buildDir) {
    return new Map([...(buildDir ? readText(path.join(buildDir, "zephyr", ".config")) : "").matchAll(/^(CONFIG_\w+)=(.*)$/gm)].map((m) => [m[1], m[2]]));
}
/** The settings of a list that a build lacks, each as it is written in prj.conf; one that only follows from others is given by those. */
function lacking(base, needs, has) {
    const out = [];
    for (const need of needs) {
        const ways = need.split(" or ");
        if (ways.some((w) => has.has(w) && has.get(w) !== "n"))
            continue;
        // What it depends on and is off comes first: a setting whose needs are not met is left out without a word.
        const before = (n, depth) => (depth > 3 ? [] : (settings(base).get(n)?.on ?? []).filter((d) => settings(base).get(d)?.asked && !has.has(`CONFIG_${d}`)).flatMap((d) => [...before(d, depth + 1), `CONFIG_${d}=y`]));
        if (ways.length === 1)
            out.push(...before(ways[0].slice(7), 0));
        const written = ways.flatMap((w) => {
            const s = settings(base).get(w.slice(7));
            return !s || s.asked ? [`${w}=y`] : s.by.filter((b) => settings(base).get(b)?.asked).slice(0, 3).map((b) => `CONFIG_${b}=y`);
        });
        if (written.length)
            out.push([...new Set(written)].slice(0, 4).join(" or "));
    }
    return [...new Set(out)];
}
const RANDOM = /^(?:z_impl_)?sys_(?:cs)?rand/;
const HEAP = /^(?:z_impl_)?k_(?:malloc|calloc|realloc|free|aligned_alloc)$/;
/** The nodes of a build's devicetree by the number the linker names them with: what is said of each in the file made from it. */
function nodesByNumber(buildDir, numbers) {
    const generated = readText(path.join(buildDir, "zephyr", "include", "generated", "zephyr", "devicetree_generated.h"));
    if (!generated)
        return [];
    const paths = new Map([...generated.matchAll(/^ \* {3}(\d+)\s+(\/\S*)$/gm)].map((m) => [m[1], m[2]]));
    return numbers.flatMap((number) => {
        const at = paths.get(number);
        const from = at ? generated.indexOf(` * Devicetree node: ${at}\n`) : -1;
        if (!at || from < 0)
            return [];
        const to = generated.indexOf(" * Devicetree node: ", from + 20);
        const said = generated.slice(from, to < 0 ? undefined : to);
        // By the node's own identifier: a line of the same shape counts its children (…_CHILD_NUM_STATUS_OKAY 1).
        const id = /^ \* Node identifier: (\w+)$/m.exec(said)?.[1] ?? "";
        const status = id ? new RegExp(`^#define ${id}_STATUS_(\\w+) 1$`, "m").exec(said)?.[1] : undefined;
        const label = /_FOREACH_NODELABEL\(fn\) fn\((\w+)\)/.exec(said)?.[1];
        return [{ path: at, said, ...(status ? { status } : {}), ...(label ? { label } : {}) }];
    });
}
const undefinedIn = (output) => [...new Set([...cleanOutput(output).matchAll(/undefined reference to [`'‘](\w+)['’]/g)].map((m) => m[1]))];
/**
 * The devices a program uses for which no driver was built, each with what the project can do about it: turn its node
 * on, or set what its driver lacks. A device Zephyr has no driver for is not among them.
 */
export function undriven(base, output, buildDir) {
    const numbers = undefinedIn(output).flatMap((n) => /^__device_dts_ord_(\d+)$/.exec(n)?.[1] ?? []).slice(0, 6);
    if (!base || !buildDir || !numbers.length)
        return [];
    const has = settingsOf(buildDir);
    const out = [];
    for (const node of nodesByNumber(buildDir, numbers)) {
        const name = node.path.split("/").pop();
        const by = node.label ? `&${node.label}` : node.path;
        if (node.status && node.status !== "okay") {
            out.push(`The program uses the device ${name}, which is turned off in the devicetree (status = "${node.status}"). Turn it on in the overlay: ${by} { status = "okay"; };`);
            continue;
        }
        const compatible = /Binding \(compatible = ([^)]+)\)/.exec(node.said)?.[1];
        // Where the name is in the driver's header, the files beside it are what is compiled.
        const files = (compatible ? driverSources(base, compatible) : []).flatMap((f) => /\.h$/.test(f) ? cFilesIn(path.dirname(f)) : [f]);
        const ways = files.map((f) => compiledWith(base, f)).filter((x) => x !== undefined);
        const needs = ways.length ? ways[0].filter((x) => ways.every((w) => w.includes(x))) : [];
        const lacks = lacking(base, needs, has);
        if (lacks.length)
            out.push(`The program uses the device ${name} (${compatible}), whose driver was not built: prj.conf lacks ${lacks[0]}${lacks.length > 1 ? ` (and ${lacks.slice(1).join(", ")}, where it does not follow by itself)` : ""}.`);
    }
    return out;
}
/** What a program that needs random numbers takes on this chip, by the generator the build's devicetree names, where it names one. */
function randomText(buildDir) {
    const generated = buildDir ? readText(path.join(buildDir, "zephyr", "include", "generated", "zephyr", "devicetree_generated.h")) : "";
    const needs = "The program (its network code, as a rule) needs random numbers, and this build has no source of them.";
    const id = /^#define DT_CHOSEN_zephyr_entropy\s+(\w+)$/m.exec(generated)?.[1];
    const status = id ? new RegExp(`^#define ${id}_STATUS_(\\w+) 1$`, "m").exec(generated)?.[1] : undefined;
    if (status && status !== "okay") {
        const label = new RegExp(`^#define ${id}_FOREACH_NODELABEL\\(fn\\) fn\\((\\w+)\\)`, "m").exec(generated)?.[1];
        if (label)
            return `${needs} The chip has a generator, which is turned off. Turn it on in the overlay: &${label} { status = "okay"; };`;
    }
    const guessed = "CONFIG_TEST_RANDOM_GENERATOR=y gives numbers that can be guessed: right for trying a program out, not for a product that keeps secrets (TLS, keys). Tell the person when it is used.";
    if (id)
        return `${needs} Set CONFIG_ENTROPY_GENERATOR=y, which turns the chip's own generator on.`;
    return generated ? `${needs} This chip has no generator that Zephyr drives. ${guessed}` : `${needs} Where the chip has a generator, CONFIG_ENTROPY_GENERATOR=y turns it on; where it has none (many small chips), ${guessed}`;
}
/**
 * What to do about each name the linker did not find, in plain words, at most six lines: the setting that builds a
 * function, and for a device without a driver whether its node is turned off, or which setting its driver lacks.
 * Empty where the tree says nothing of them (the program's own functions).
 */
export function linkedText(base, output, buildDir) {
    const missing = undefinedIn(output);
    if (!base || !missing.length || !existsSync(base))
        return "";
    const has = settingsOf(buildDir);
    const out = undriven(base, output, buildDir);
    if (missing.some((n) => RANDOM.test(n)))
        out.push(randomText(buildDir));
    if (missing.some((n) => HEAP.test(n)))
        out.push("The program takes memory from the kernel's heap (k_malloc), which has no size unless one is set: CONFIG_HEAP_MEM_POOL_SIZE=<bytes>.");
    const rest = missing.filter((n) => !/^__device_/.test(n) && !RANDOM.test(n) && !HEAP.test(n));
    const at = new Map();
    for (const [name, { file, needs }] of builtWith(base, rest)) {
        const lacks = lacking(base, needs, has).join(", ");
        if (!lacks)
            continue;
        const had = at.get(lacks) ?? { names: [], files: [] };
        at.set(lacks, { names: [...had.names, name], files: [...new Set([...had.files, file])] });
    }
    for (const [lacks, { names, files }] of at)
        out.push(`${names.slice(0, 6).join(", ")} ${names.length === 1 ? "is a part" : "are parts"} of Zephyr this build has not turned on (${files.slice(0, 2).join(", ")}): set ${lacks} in prj.conf.`);
    return out.slice(0, 6).join("\n");
}
/** A failed build's cause in plain words: what explainBuildFailure finds, and what to do about what was not linked. */
export function whyNotBuilt(output, board, buildDir) {
    const base = process.env.ZEPHYR_BASE;
    const there = new Set(base ? builtWith(base, undefinedIn(output)).keys() : []);
    return [explainBuildFailure(output, board, there), linkedText(base, output, buildDir)].filter(Boolean).join("\n");
}
