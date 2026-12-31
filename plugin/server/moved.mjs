/**
 * What changed in Zephyr since the code was written, in Zephyr's own words.
 *
 * Each release renames some calls, settings and devicetree properties and takes others away. Code written for an
 * earlier release (a project of last year, a sample from the web, a call recalled from memory) then fails to build,
 * and the compiler's message says that a name is unknown, not what took its place. Every Zephyr tree carries the
 * migration guides and the release notes of its last releases (doc/releases), which say exactly that. They are
 * searched for the names a failed build stopped at, and the entry is quoted. A name that is only missing its header, a
 * struct's or a node's present members, and a setting of nearly that name are read from the tree itself.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { cleanOutput } from "./clean.mjs";
/** reStructuredText as plain words: a function as it is written in code, a setting by its name, no issue numbers. */
export function plainRst(s) {
    return s
        .replace(/\s*\(\s*(?::github:`[^`]*`(?:,\s*)?)+\s*\)/g, "")
        .replace(/:github:`[^`]*`/g, "")
        .replace(/:c:func:`~?([^`<]*?)(?:\(\))?(?:\s*<[^>]*>)?`/g, "$1()")
        .replace(/:[\w:-]+:`~?([^`<]+?)\s*<[^>]*>`/g, "$1")
        .replace(/:[\w:-]+:`~?([^`]*)`/g, "$1")
        .replace(/``([^`]*)``/g, "$1")
        .replace(/`([^`<]+?)\s*<[^>]*>`_+/g, "$1")
        .replace(/\*\*([^*]+)\*\*/g, "$1")
        .replace(/\.\. (?:code-block|note|warning|important|list-table|table)::[^\n]*\n(?:\s*:[\w-]+:[^\n]*\n)*/g, "")
        .replace(/\s+/g, " ").replace(/ ([.,;])/g, "$1").trim();
}
const guides = new Map();
/** A tree is known by its folder and its release: an update puts another release in the same folder. */
export const keyOf = (base) => `${base} ${readText(path.join(base, "VERSION"))}`;
const readText = (f) => { try {
    return readFileSync(f, "utf8");
}
catch {
    return "";
} };
/** The entries of every migration guide in a tree and what its release notes list as removed or deprecated, the newest release's first; none where the tree has no documentation. */
function entries(base) {
    const key = keyOf(base);
    let out = guides.get(key);
    if (out)
        return out;
    out = [];
    const dir = path.join(base, "doc", "releases");
    let names = [];
    try {
        names = readdirSync(dir).filter((f) => /^(?:migration-guide|release-notes)-\d+\.\d+\.rst$/.test(f));
    }
    catch { /* a tree without its documentation */ }
    const release = (f) => /(\d+)\.(\d+)/.exec(f).slice(1).map(Number);
    names.sort((a, b) => release(b)[0] - release(a)[0] || release(b)[1] - release(a)[1] || (a < b ? -1 : 1));
    for (const f of names) {
        let text = "";
        try {
            text = readFileSync(path.join(dir, f), "utf8");
        }
        catch {
            continue;
        }
        const lines = text.split(/\r?\n/);
        const at = release(f).join(".");
        const notes = f.startsWith("release-notes");
        let section = "", gone;
        let cur;
        let prose = [];
        // Release notes list names under headings that are points themselves (Bluetooth, Host): the way down to a point.
        let above = [];
        const told = () => { const raw = prose.join("\n").trim(); if (!notes && raw)
            out.push({ release: at, section, raw, prose: true }); prose = []; };
        const done = () => { if (cur)
            out.push({ release: at, section: notes ? above.slice(0, -1).map((x) => x.text).join(", ") : section, raw: cur.join("\n").trimEnd(), ...(gone ? { gone } : {}) }); cur = undefined; };
        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            if (/^([*=\-~^#"'])\1{2,}\s*$/.test(lines[i + 1] ?? "") && line.trim() && !/^\s/.test(line)) {
                done();
                told();
                section = plainRst(line);
                gone = notes ? (/^removed /i.test(section) ? "removed" : /^deprecated /i.test(section) ? "deprecated" : undefined) : undefined;
                above = [];
                i++;
                continue;
            }
            if (notes && !gone)
                continue;
            const point = (notes ? /^(\s*)[*-] (.*)$/ : /^()[*-] (.*)$/).exec(line);
            if (point) {
                done();
                cur = [point[2]];
                above = [...above.filter((x) => x.depth < point[1].length), { depth: point[1].length, text: plainRst(point[2]) }];
            }
            else if (cur && (/^\s/.test(line) || !line.trim()))
                cur.push(line);
            else {
                if (line.trim())
                    done();
                if (!notes)
                    prose.push(line);
            }
        }
        done();
        told();
    }
    guides.set(key, out);
    return out;
}
const escaped = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Whether a document says a name. One that is a word as well (send, poll, bind) counts only where it is written as code. */
const holds = (text, name) => new RegExp(/^[a-z]+$/.test(name) ? `[\`~]${name}(?:\\(\\))?\`|(?<![\\w-])${name}\\(\\)` : `(?<![\\w-])${escaped(name)}(?![\\w-])`).test(text);
const short = (said) => (said.length <= 700 ? said : `${said.slice(0, 700).replace(/\s+\S*$/, "")} …`);
/** An entry cut to what it says of one name: its opening words, and of the points below them only those that name it. */
function about(e, name, also) {
    const raw = e.raw;
    if (e.prose)
        return short(plainRst(raw.replace(/^\s*[*-] (.*)$/gm, "$1,")).replace(/,(?= (?:[A-Z][a-z]+ [\w ]*:|$))/g, ".").replace(/,$/, "."));
    // A table of old names and new ones: the row with this one.
    const row = raw.split("\n").find((l) => /^\s*\|/.test(l) && holds(l, name))?.split("|").slice(1, -1).map((c) => plainRst(c));
    const lines = raw.split("\n").filter((l) => !/^\s*[+|]/.test(l));
    const first = lines.findIndex((l) => /^\s+[*-] /.test(l));
    const opening = (first < 0 ? lines : lines.slice(0, first)).join("\n");
    const points = [];
    if (first >= 0) {
        let cur = [];
        const depth = /^\s*/.exec(lines[first])[0].length;
        for (const l of lines.slice(first)) {
            if (/^\s+[*-] /.test(l) && /^\s*/.exec(l)[0].length <= depth) {
                if (cur.length)
                    points.push(cur.join("\n"));
                cur = [l.replace(/^\s+[*-] /, "")];
            }
            else
                cur.push(l);
        }
        if (cur.length)
            points.push(cur.join("\n"));
    }
    const named = points.filter((p) => holds(p, name) && (!also || holds(p, also)));
    // Example code in a guide (.. code-block::) says what to write: kept as it is, on one line.
    const said = plainRst([opening, ...(row ? [`${row.join(" -> ")}.`] : named.length ? named : holds(opening, name) ? points.slice(0, 3) : [])].join("\n"));
    return short(said);
}
/**
 * What the tree's guides and release notes say of a name, the most telling first and the newest release's before an
 * older one's; with `also`, only entries that name both (a member and the struct it was in). Nothing for a name too
 * short to be told from a word.
 */
export function movedIn(base, name, also) {
    if (name.length < 4)
        return [];
    const all = entries(base);
    const found = all.filter((e) => holds(e.raw, name) && (!also || holds(e.raw, also)));
    // An entry about the name comes before one that only mentions it in passing: named early, and as something that
    // went. One that only lists it as removed comes after a guide that says what to write in its place.
    const rank = (e) => {
        if (e.gone)
            return e.gone === "removed" ? 1 : 2;
        const said = plainRst(e.raw);
        const at = said.search(new RegExp(`(?<![\\w-])${escaped(name)}(?![\\w-])`));
        return (at >= 0 && at < 200 ? 0 : 2) + (/renamed|replace|removed|deprecated|instead|no longer|now /i.test(said) ? 0 : 1);
    };
    /** "X has been removed." alone says nothing of what to write: the point after it, under the same heading, as a rule does. */
    const said = (e) => {
        const text = about(e, name, also), next = all[all.indexOf(e) + 1];
        return !e.gone && !e.prose && text.length < 90 && /\bremoved\.?$/.test(text) && next && !next.gone && !next.prose && next.release === e.release && next.section === e.section ? short(`${text} ${plainRst(next.raw)}`) : text;
    };
    return found.sort((a, b) => rank(a) - rank(b)).slice(0, 2).map((e) => ({ release: e.release, section: e.section, text: said(e), ...(e.gone ? { gone: e.gone } : {}) }));
}
/** The names a failed build stopped at: calls, types, members, headers, settings and devicetree properties it does not know, or knows otherwise. */
export function stoppedAt(output) {
    const text = cleanOutput(output);
    const out = [];
    const add = (name, kind, also) => { if (name && !/^(?:DT_N_|__device_dts_ord|__DEVICE_|__syscall|z_impl_)/.test(name) && !out.some((x) => x.name === name))
        out.push({ name, ...(also ? { also } : {}), ...(kind ? { kind } : {}) }); };
    const Q = "[‘'`]", E = "[’']";
    for (const line of text.split("\n")) {
        let m;
        if ((m = new RegExp(`implicit declaration of function ${Q}(\\w+)${E}`).exec(line)))
            add(m[1], "call");
        else if ((m = new RegExp(`${Q}(\\w+)${E} (?:undeclared|was not declared)`).exec(line)))
            add(m[1], "value");
        else if ((m = new RegExp(`${Q}(\\w+)${E} is deprecated`).exec(line)))
            add(m[1]);
        else if ((m = new RegExp(`unknown type name ${Q}(\\w+)${E}`).exec(line)))
            add(m[1], "type");
        else if ((m = new RegExp(`(?:incomplete (?:element )?type|undefined type) ${Q}(?:const )?(?:struct |union |enum )(\\w+)${E}`).exec(line)))
            add(m[1], "struct");
        else if ((m = new RegExp(`note: expected ${Q}(\\w+_t)${E} \\{aka`).exec(line)))
            add(m[1]);
        else if ((m = new RegExp(`too (?:few|many) arguments to (?:function )?${Q}[^’']*?(\\w+)(?:\\([^’']*\\))?${E}`).exec(line)))
            add(m[1]);
        else if ((m = /macro "(\w+)" (?:requires|passed)/.exec(line)))
            add(m[1]);
        else if ((m = new RegExp(`passing argument \\d+ of ${Q}(\\w+)${E}`).exec(line)))
            add(m[1]);
        else if ((m = new RegExp(`${Q}(?:const )?(?:struct |union |enum )?(\\w+)[^’']*${E} has no member named ${Q}(\\w+)${E}`).exec(line)))
            add(m[2], "member", m[1]);
        else if ((m = /fatal error: ([\w./-]+\.h): No such file/.exec(line)))
            add(m[1]);
        else if ((m = new RegExp(`undefined reference to ${Q}(\\w+)${E}`).exec(line)))
            add(m[1]);
        else if ((m = /to the undefined symbol (\w+)/.exec(line)))
            add(`CONFIG_${m[1]}`);
        else if ((m = /'([\w,#-]+)' appears in \S+ in \S+, but is not declared in 'properties:'/.exec(line)))
            add(m[1]);
        else if ((m = /'([\w,#-]+)' is marked as required in 'properties:'/.exec(line)))
            add(m[1]);
    }
    // "void value not ignored": the call is in the line of code shown below the message, at the mark.
    for (const m of text.matchAll(/error: (?:void value not ignored as it ought to be|invalid use of void expression)\n\s*\d+ \|([^\n]*)\n\s*\|(\s*)[~^]/g))
        add(/^\W*(\w+)\s*\(/.exec(m[1].slice(m[2].length))?.[1] ?? /(\w+)\s*\(/.exec(m[1].slice(m[2].length))?.[1]);
    return out.slice(0, 24);
}
/** The headers of a tree a program may include, by the name it includes them by: not those only Zephyr's own parts take. */
function publicHeaders(base) {
    const root = path.join(base, "include", "zephyr");
    const out = [];
    const into = (dir) => {
        let all = [];
        try {
            all = readdirSync(path.join(root, dir), { withFileTypes: true });
        }
        catch {
            return;
        }
        for (const e of all) {
            const at = dir ? `${dir}/${e.name}` : e.name;
            if (e.isDirectory()) {
                if (!/^(?:dt-bindings|arch|linker|toolchain|internal|private)$/.test(e.name))
                    into(at);
            }
            else if (/\.h$/.test(e.name) && !/(?:_internal|_private|_priv|net_compat)\.h$/.test(e.name))
                out.push({ name: `zephyr/${at}`, file: path.join(root, ...at.split("/")) });
        }
    };
    into("");
    return out;
}
/** The settings a place in a header is compiled with (`#if defined(CONFIG_BT_CONN)`); undefined where the place is what is compiled without one (its #else). */
export function conditionsAt(text, at) {
    const open = [];
    for (const m of text.slice(0, at).matchAll(/^[ \t]*#[ \t]*(if|ifdef|ifndef|elif|else|endif)\b((?:\\\r?\n|[^\n])*)/gm)) {
        const on = /!\s*(?:defined|IS_ENABLED|CONFIG_|\()/.test(m[2]) ? [] : [...new Set(m[2].match(/\bCONFIG_\w+/g) ?? [])];
        // Any of several settings (||) is a choice the reader makes: said as one.
        const said = on.length > 1 && /\|\|/.test(m[2]) ? [on.join(" or ")] : on;
        if (m[1] === "if" || m[1] === "ifdef")
            open.push(said);
        else if (m[1] === "ifndef")
            open.push([]);
        else if (m[1] === "elif") {
            open.pop();
            open.push(said);
        }
        else if (m[1] === "else") {
            const was = open.pop();
            open.push(was?.length ? undefined : []);
        }
        else
            open.pop();
    }
    return open.some((x) => !x) ? undefined : [...new Set(open.flatMap((x) => x))];
}
/** How a header declares a name, by what the compiler took it for. */
function declarations(name, kind) {
    const macro = new RegExp(`^[ \\t]*#[ \\t]*define[ \\t]+${name}\\b`, "gm");
    const tag = new RegExp(`^(?:typedef[ \\t]+)?(?:struct|union|enum)[ \\t]+${name}\\s*\\{`, "gm");
    const type = new RegExp(`^(?:typedef\\b[^;{}]*[\\s*(]|\\}[ \\t]*)${name}\\)?[ \\t]*[(;[]`, "gm");
    if (kind === "call")
        return [new RegExp(`^(?![ \\t#*/]|return\\b|typedef\\b|else\\b)[^\\n;={}()]*[ \\t*]${name}[ \\t]*\\(`, "gm"), macro];
    if (kind === "struct" || kind === "member")
        return [tag, macro];
    if (kind === "type")
        return [type, tag, macro];
    // One of an enum is on a line of its own; a name in small letters that is not known is the program's own, most often.
    return /[A-Z]/.test(name) ? [macro, new RegExp(`^[ \\t]+${name}[ \\t]*(?:=[^\\n]*)?,?[ \\t]*(?:/[/*][^\\n]*)?$`, "gm")] : [macro];
}
/** The members a struct has now, read from its declaration. */
function membersOf(text, name) {
    const at = new RegExp(`\\b(?:struct|union)\\s+${name}\\s*\\{`).exec(text);
    if (!at)
        return [];
    let depth = 0, end = at.index;
    for (let i = at.index; i < text.length; i++) {
        if (text[i] === "{")
            depth++;
        else if (text[i] === "}" && --depth === 0) {
            end = i;
            break;
        }
    }
    const body = text.slice(at.index + at[0].length, end).replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, "").replace(/^[ \t]*#.*$/gm, "");
    const out = [];
    let level = 0, cur = "";
    for (const c of body) {
        if (c === "{")
            level++;
        if (c === "}")
            level--;
        if (c !== ";" || level) {
            cur += c;
            continue;
        }
        const one = cur.replace(/\{[\s\S]*\}/, " ").replace(/\[[^\]]*\]|:\s*\w+\s*$/g, "").trim();
        const member = /\(\s*\*\s*(\w+)\s*\)/.exec(one)?.[1] ?? /(\w+)\s*$/.exec(one)?.[1];
        if (member && !/^(?:struct|union|enum)$/.test(member))
            out.push(member);
        cur = "";
    }
    return out;
}
/**
 * What the tree's headers say of the names a build did not know: the header that declares each, with the setting it is
 * compiled with where there is one, and the members of a struct that has none of that name. `known` are the names it
 * found: such a name has not gone anywhere, the code only lacks its header or its setting.
 */
export function declaredNow(base, stops) {
    const asked = stops.filter((x) => x.kind && x.name.length > 2 && /^\w+$/.test(x.name)).map((x) => ({ ...x, look: x.kind === "member" ? x.also : x.name }));
    if (!asked.length)
        return { lines: [], known: new Set() };
    const any = new RegExp(`\\b(?:${[...new Set(asked.map((x) => x.look))].join("|")})\\b`);
    const best = new Map();
    for (const { name, file } of publicHeaders(base)) {
        const text = readText(file);
        if (!any.test(text))
            continue;
        for (const x of asked) {
            const ways = declarations(x.look, x.kind);
            const way = ways.findIndex((re) => { re.lastIndex = 0; return re.test(text); });
            if (way < 0)
                continue;
            ways[way].lastIndex = 0;
            const places = [...text.matchAll(ways[way])].map((m) => conditionsAt(text, m.index));
            const needs = places.some((p) => !p || !p.length) ? [] : places[0];
            // A header of Zephyr's own before the one that gives the same name for POSIX; the plainest way to declare it first.
            const rank = (name.startsWith("zephyr/posix/") ? 100 : 0) + way * 10 + name.split("/").length;
            const had = best.get(x.name);
            if (!had || rank < had.rank)
                best.set(x.name, { header: name, needs, rank, text });
        }
    }
    const lines = [];
    const known = new Set();
    const at = new Map();
    for (const x of asked) {
        const b = best.get(x.name);
        if (!b)
            continue;
        if (x.kind === "member") {
            const has = membersOf(b.text, x.also);
            if (has.length)
                lines.push(`struct ${x.also} has no ${x.name} in this Zephyr. It has: ${has.slice(0, 24).join(", ")}${has.length > 24 ? ", …" : ""} (<${b.header}>).`);
            continue;
        }
        known.add(x.name);
        const needs = [...new Set([...(b.header.startsWith("zephyr/posix/") ? ["CONFIG_POSIX_API"] : []), ...b.needs])].map((n) => `${n}=y`).join(", ");
        const where = `<${b.header}>${needs ? ` with ${needs}` : ""}`;
        at.set(where, [...(at.get(where) ?? []), x.name]);
    }
    const one = known.size === 1;
    if (at.size)
        lines.unshift(`This Zephyr declares ${[...at].slice(0, 6).map(([where, names]) => `${names.slice(0, 10).join(", ")} in ${where}`).join("; ")}. The program includes ${at.size === 1 ? "that header" : "those headers"}${[...at.keys()].some((w) => w.includes(" with ")) ? " and prj.conf sets what is named with it" : ""}, for ${one ? "it" : "them"} to be known.`);
    return { lines, known };
}
const dirsOf = (dir) => { try {
    return readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith(".")).map((e) => e.name);
}
catch {
    return [];
} };
const kconfigsOf = (dir) => { try {
    return readdirSync(dir).filter((f) => /^Kconfig/.test(f)).map((f) => path.join(dir, f));
}
catch {
    return [];
} };
const settingNames = new Map();
/** Settings of a tree that come near a name it does not have: the same words with one more in front or behind, or a letter or two off. */
export function settingsNear(base, name) {
    const key = keyOf(base);
    let all = settingNames.get(key);
    if (!all) {
        const found = new Set();
        const into = (dir) => {
            let entries = [];
            try {
                entries = readdirSync(dir, { withFileTypes: true });
            }
            catch {
                return;
            }
            for (const e of entries) {
                if (e.isDirectory()) {
                    if (!/^(?:tests|samples|doc|scripts|include|dts|cmake|\..*)$/.test(e.name))
                        into(path.join(dir, e.name));
                }
                else if (/^Kconfig/.test(e.name))
                    for (const m of readText(path.join(dir, e.name)).matchAll(/^\s*(?:menu)?config\s+([A-Z]\w*)/gm))
                        found.add(m[1]);
            }
        };
        into(base);
        // A library has settings of its own, in its own folder beside the tree (LVGL's are all LV_…).
        const beside = path.join(path.dirname(base), "modules");
        const libraries = (dir, depth) => {
            for (const e of dirsOf(dir)) {
                const at = path.join(dir, e);
                const own = [at, path.join(at, "zephyr")].flatMap((d) => kconfigsOf(d));
                for (const f of own)
                    for (const m of readText(f).matchAll(/^\s*(?:menu)?config\s+([A-Z]\w*)/gm))
                        found.add(m[1]);
                if (!own.length && depth < 3)
                    libraries(at, depth + 1);
            }
        };
        libraries(beside, 0);
        settingNames.set(key, all = [...found]);
    }
    const parts = name.split("_");
    const same = all.filter((x) => { const y = x.split("_"); return y.length <= parts.length + 2 && parts.every((w) => y.includes(w)); });
    const close = all.filter((x) => Math.abs(x.length - name.length) <= 2 && apart(x, name) <= (name.length > 8 ? 2 : 1));
    return [...new Set([...close, ...same])].sort((a, b) => a.length - b.length).slice(0, 3);
}
/** How many letters to add, take away or change to make one word of the other. */
function apart(a, b) {
    let row = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
        const next = [i];
        for (let j = 1; j <= b.length; j++)
            next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        row = next;
    }
    return row[b.length];
}
/** The properties a devicetree binding declares itself, where a node was refused for one it does not. */
function propertiesNow(output) {
    const m = /'([\w,#.+-]+)' appears in (\S+) in \S+, but is not declared in 'properties:' in (\S+\.yaml)/.exec(cleanOutput(output));
    const body = m ? /^properties:\s*\n((?:[ \t].*\n|\s*\n|#.*\n)*)/m.exec(`${readText(m[3])}\n`)?.[1] : undefined;
    const has = [...(body ?? "").matchAll(/^ {2}"?([\w,#.+-]+)"?:\s*$/gm)].map((x) => x[1]);
    return has.length ? `${m[2]} cannot be given ${m[1]}: what is described for it (${path.basename(m[3])}) has ${has.slice(0, 20).join(", ")}${has.length > 20 ? ", …" : ""}.` : "";
}
/** What became of the names a failed build stopped at, for the reader who has to change the code: at most four lines; empty where the tree says nothing of them. */
export function movedText(base, output, there) {
    if (!base)
        return "";
    const stops = stoppedAt(output);
    const { lines: now, known } = declaredNow(base, stops);
    const lines = [];
    const said = new Set();
    for (const { name, also } of stops) {
        if (lines.length === 3)
            break;
        if (known.has(name) || there?.has(name))
            continue;
        // Before Zephyr 3.4 its headers could be named without the zephyr/ in front: <drivers/gpio.h>, <zephyr.h>.
        if (/\.h$/.test(name) && !name.startsWith("zephyr/")) {
            const now = name === "zephyr.h" ? "kernel.h" : name;
            if (existsSync(path.join(base, "include", "zephyr", now))) {
                lines.push(`The header <${name}> is <zephyr/${now}> in this Zephyr, as all of its headers are: put zephyr/ in front of each.`);
                continue;
            }
        }
        const m = movedIn(base, name, also)[0] ?? (name.startsWith("CONFIG_") ? movedIn(base, name.slice(7))[0] : undefined);
        if (!m || said.has(m.text))
            continue;
        said.add(m.text);
        const where = m.section ? ` (${m.section})` : "";
        lines.push(m.gone ? `Zephyr ${m.release} ${m.gone} ${name}: its release notes${where} say "${m.text}".` : `Zephyr ${m.release} changed ${name}. Its migration guide${where}: ${m.text}`);
    }
    const node = propertiesNow(output);
    return [...now.slice(0, 2), ...(node ? [node] : []), ...lines].slice(0, 4).join("\n");
}
