/**
 * The files a chip maker gives only compiled, without their source: a radio's firmware, a Bluetooth stack, a graphics
 * library. Zephyr lists them in the maker's module (zephyr/module.yml, "blobs") and never fetches them by itself,
 * because each comes under a licence of its maker's choosing.
 *
 * Where that is one of the open licences anybody may use a file under (Apache 2.0, zlib, BSD, MIT), there is nothing
 * to agree to: they are fetched as a library is, and the reply says what they are. Where it is the maker's own, the
 * person decides, once, with its text to hand.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { field, items, modulePlaces, parseYaml, text } from "./build.js";

export interface Licence { name: string; file: string; link?: string; open: boolean }

export interface ClosedFiles {
  /** The module that lists them (hal_espressif): the name the person's yes is given for. */
  module: string;
  maker: string;
  /** Set where the build asked for this one file by itself, not for all the module's: its path in the module's list. */
  only?: string;
  /** Where the file the build stopped at belongs, and the checksum (SHA-256) the module gives for it. */
  missing: string;
  sum: string;
  count: number;
  /** What the file the build stopped at is, in the module's words. */
  about: string;
  licences: Licence[];
}

const MAKER: Record<string, string> = {
  hal_espressif: "Espressif", hal_stm32: "STMicroelectronics", hal_st: "STMicroelectronics", hal_nxp: "NXP", hal_silabs: "Silicon Labs", hal_infineon: "Infineon",
  hal_renesas: "Renesas", hal_realtek: "Realtek", hal_nordic: "Nordic Semiconductor", nrf_wifi: "Nordic Semiconductor", hal_microchip: "Microchip", hal_bouffalolab: "Bouffalo Lab",
};

const read = (file: string): string => { try { return readFileSync(file, "utf8"); } catch { return ""; } };

/**
 * The open licence a text is, where it is one word for word as far as it matters: complete, and with nothing added.
 * Makers build licences of their own on the BSD text ("only on our chips", "no reverse engineering"); those are not.
 */
export function openLicence(licence: string): string | undefined {
  const t = licence.replace(/\s+/g, " ").trim();
  if (/\bApache License,? Version 2\.0, January 2004\b/.test(t) && /END OF TERMS AND CONDITIONS/.test(t) && t.length < 12_500) return "the Apache License 2.0";
  if (/This software is provided 'as-is', without any express or implied warranty\./.test(t) && /Altered source versions must be plainly marked as such/i.test(t) && t.length < 1_300) return "the zlib licence";
  if (/Permission is hereby granted, free of charge, to any person obtaining a copy/.test(t) && /THE SOFTWARE IS PROVIDED "AS IS"/.test(t) && t.length < 1_400) return "the MIT licence";
  const own = /integrated circuit|reverse|solely|exclusively|manufactured|semiconductor products|may only|must only|only (?:be )?(?:used|for use|permitted)|in connection with|export|third part/i;
  if (/Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met:/.test(t) && /\bAS IS\b/.test(t) && !own.test(t) && t.length < 1_800) return "the BSD licence";
  return undefined;
}

/** What a licence of a maker's own is called: how its text begins, or its file's name where that says nothing. */
function titleOf(licence: string, file: string): string {
  const lines = licence.split("\n").map((l) => l.replace(/[#*_=]{2,}|^[#*\s]+|[:*\s]+$/g, "").trim()).filter(Boolean).slice(0, 3);
  const at = lines.findIndex((l) => /^[A-Z0-9]/.test(l) && /licen[cs]e/i.test(l) && l.length > 12 && l.length < 90);
  if (at < 0) return path.basename(file).replace(/\.\w+$/, "");
  const before = at > 0 && lines[at - 1]!.length < 40 && /\d/.test(lines[at - 1]!) ? `${lines[at - 1]}, ` : "";
  return before + lines[at]!;
}

/** The closed files a failed build stopped for, from its output: "Blob for path "…" missing. Update with: west blobs fetch hal_espressif". */
export function closedFiles(base: string, output: string): ClosedFiles | undefined {
  // CMake breaks its message into lines, and a report puts a mark before each.
  const flat = output.replace(/\n[ \t]*\|?/g, " ").replace(/\s+/g, " ");
  const m = /Blob for path "([^"]+)" (?:missing|isn't valid)\. Update with: west blobs fetch(?: (?!Call Stack)([\w-]+))?/.exec(flat);
  if (!m) return undefined;
  const missing = m[1]!;
  const places = modulePlaces(base);
  const module = places.find((p) => p.name === m[2]) ?? places.find((p) => missing.startsWith(p.dir + path.sep));
  if (!module) return undefined;
  const all = items(field(parseYaml(read(path.join(module.dir, "zephyr", "module.yml"))), "blobs"))
    .map((b) => ({ path: text(field(b, "path")), sum: text(field(b, "sha256")), about: text(field(b, "description")), licence: text(field(b, "license-path")) })).filter((b) => b.path);
  const inList = path.relative(path.join(module.dir, "zephyr", "blobs"), missing).split(path.sep).join("/");
  const asked = all.find((b) => b.path === inList);
  const wanted = m[2] ? all : asked ? [asked] : [];
  if (!wanted.length) return undefined;
  const licences = [...new Set(wanted.map((b) => b.licence))].map((l): Licence => {
    const file = path.join(module.dir, l);
    const words = l ? read(file) : "";
    const open = openLicence(words);
    return { name: open ?? (words ? titleOf(words, file) : "one whose text the maker's module does not hold"), file: words ? file : "", open: Boolean(open), ...(words && module.web ? { link: `${module.web}/${l}` } : {}) };
  }).filter((l, i, them) => them.findIndex((x) => x.name === l.name) === i);
  return { module: module.name, maker: MAKER[module.name] ?? module.name, ...(m[2] ? {} : { only: inList }), missing, sum: (asked ?? wanted[0]!).sum, count: wanted.length, about: (asked ?? wanted[0]!).about, licences };
}

/** Whether the files may be fetched without asking anybody: every one is under an open licence. */
export const needNoYes = (c: ClosedFiles): boolean => c.licences.length > 0 && c.licences.every((l) => l.open);

/** Whether the file a build stopped at is there now, and is the one the module means. */
export function isThere(c: ClosedFiles): boolean {
  try { return createHash("sha256").update(readFileSync(c.missing)).digest("hex") === c.sum.toLowerCase(); } catch { return false; }
}

const files = (c: ClosedFiles): string => `${c.count === 1 ? "a file" : `${c.count} files`} that ${c.maker} gives only compiled, without the source${c.about ? ` ("${c.about}")` : ""}`;

/** What is told of files that were fetched for a build. */
export function fetchedText(c: ClosedFiles, agreed: boolean): string {
  const names = [...new Set(c.licences.map((l) => l.name))].join(", ");
  return `MAKER'S FILES: this program uses ${files(c)}, fetched for it (once for this computer) under ${names}${agreed ? ", which the person agreed to" : ""}. Tell the person once, in a sentence.`;
}

/** What to ask the person before files under a maker's own licence are fetched, and what to do with the answer. */
export function askText(c: ClosedFiles, own: { command?: string }): string {
  const mine = c.licences.filter((l) => !l.open);
  const list = mine.map((l) => `${l.name}${l.link || l.file ? ` (${l.link ?? l.file})` : ""}`).join("; ");
  return `This build needs ${files(c)}, under the maker's own licence: ${list}. Nothing in the code is wrong. Whether to take them is the person's decision: say in a sentence what they are for, give the licence's name and link, and ask whether they agree to it. ${own.command
    ? `Once they have, the command is ${own.command}, and then the build again.`
    : `Once they have said yes, call build again with maker_files: "${c.module}", and Deployable fetches them (once for this computer) and builds.`} If they say no, that part of the chip cannot be used: say so.`;
}
