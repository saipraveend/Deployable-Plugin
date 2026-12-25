import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { modulePlaces } from "./build.js";
import { askText, closedFiles, fetchedText, isThere, needNoYes, openLicence } from "./closed.js";

const ZLIB = "zlib License\n\nThis software is provided 'as-is', without any express or implied\nwarranty.\n2. Altered source versions must be plainly marked as such.\n";
const BSD = `Copyright 2022 Acme.
Redistribution and use in source and binary forms, with or without modification,
are permitted provided that the following conditions are met:
1. Redistributions of source code must retain the above copyright notice.
THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS "AS IS".
`;
let ws: string;
let base: string;
const put = (file: string, text: string) => { const f = path.join(ws, file); mkdirSync(path.dirname(f), { recursive: true }); writeFileSync(f, text); };
beforeAll(() => {
  ws = mkdtempSync(path.join(os.tmpdir(), "closed-"));
  base = path.join(ws, "zephyr");
  put("zephyr/west.yml", `manifest:
  defaults:
    remote: upstream
  remotes:
    - name: upstream
      url-base: https://github.com/zephyrproject-rtos
  projects:
    - name: hal_espressif
      revision: abc123
      path: modules/hal/espressif
    - name: hal_nxp
      revision: def456
      path: modules/hal/nxp
    - name: hal_absent
      revision: 0
      path: modules/hal/absent
`);
  const blob = (p: string, sum: string, licence: string, about: string) => `  - path: ${p}\n    sha256: ${sum}\n    license-path: ${licence}\n    url: https://example.com/${p}\n    description: "${about}"\n`;
  put("modules/hal/espressif/zephyr/module.yml", `name: hal_espressif\nblobs:\n${blob("lib/a.a", createHash("sha256").update("a").digest("hex"), "zephyr/blobs/license.txt", "Radio libraries")}${blob("lib/b.a", "00", "zephyr/blobs/license.txt", "Radio libraries")}`);
  put("modules/hal/espressif/zephyr/blobs/license.txt", ZLIB);
  put("modules/hal/nxp/zephyr/module.yml", `name: hal_nxp\nblobs:\n${blob("w/fw.bin", "11", "zephyr/blobs/own.txt", "Bluetooth firmware")}${blob("w/other.bin", "22", "zephyr/blobs/bsd.txt", "Something else")}`);
  put("modules/hal/nxp/zephyr/blobs/own.txt", "LA_OPT_NXP_Software_License v56 April 2024\nIMPORTANT. Read this.\n");
  put("modules/hal/nxp/zephyr/blobs/bsd.txt", BSD);
});
afterAll(() => rmSync(ws, { recursive: true, force: true }));

/** As a report shows CMake's message: broken into lines, a mark before each. */
const said = (file: string, module = "") => `  | CMake Error at extensions.cmake:2482 (message):\n  |   Blob for path\n  |   "${path.join(ws, file)}"\n  |   missing.  Update with: west blobs fetch${module && ` ${module}`}\n  | Call Stack (most recent call first):\n`;

describe("what a licence is", () => {
  it("is an open one only where nothing of the maker's is added", () => {
    expect(openLicence(ZLIB)).toBe("the zlib licence");
    expect(openLicence(BSD)).toBe("the BSD licence");
    expect(openLicence(`${BSD}2. It must only be used with an Acme integrated circuit.`)).toBeUndefined();
    expect(openLicence(`${BSD}2. No reverse engineering.`)).toBeUndefined();
    expect(openLicence("Apache License Version 2.0, January 2004 (see the web)")).toBeUndefined();
    expect(openLicence("")).toBeUndefined();
  });
});

describe("the closed files a build stopped for", () => {
  it("are all of the module's where the build asks for the module, and need no yes under an open licence", () => {
    const c = closedFiles(base, said("modules/hal/espressif/zephyr/blobs/lib/a.a", "hal_espressif"))!;
    expect(c).toMatchObject({ module: "hal_espressif", maker: "Espressif", count: 2, about: "Radio libraries" });
    expect(c.only).toBeUndefined();
    expect(needNoYes(c)).toBe(true);
    expect(fetchedText(c, false)).toContain("under the zlib licence.");
    expect(isThere(c)).toBe(false);
    put("modules/hal/espressif/zephyr/blobs/lib/a.a", "not it");
    expect(isThere(c)).toBe(false);
    put("modules/hal/espressif/zephyr/blobs/lib/a.a", "a");
    expect(isThere(c)).toBe(true);
  });
  it("are one file where the build names no module, and wait for the person under the maker's own licence", () => {
    const c = closedFiles(base, said("modules/hal/nxp/zephyr/blobs/w/fw.bin"))!;
    expect(c).toMatchObject({ module: "hal_nxp", only: "w/fw.bin", count: 1 });
    expect(needNoYes(c)).toBe(false);
    const ask = askText(c, {});
    expect(ask).toContain("LA_OPT_NXP_Software_License v56 April 2024 (https://github.com/zephyrproject-rtos/hal_nxp/blob/def456/zephyr/blobs/own.txt)");
    expect(ask).toContain('Once they have said yes, call build again with maker_files: "hal_nxp"');
    expect(askText(c, { command: "west blobs fetch hal_nxp" })).toContain("the command is west blobs fetch hal_nxp");
    // The whole module holds both kinds: one that needs a yes is enough to ask, and only that one is named.
    const all = closedFiles(base, said("modules/hal/nxp/zephyr/blobs/w/other.bin", "hal_nxp"))!;
    expect(needNoYes(all)).toBe(false);
    expect(askText(all, {})).not.toContain("BSD");
  });
  it("are none where the build failed for something else, or names a file no module lists", () => {
    expect(closedFiles(base, "main.c:1: error: x")).toBeUndefined();
    expect(closedFiles(base, said("elsewhere/x.bin"))).toBeUndefined();
    expect(closedFiles(base, said("modules/hal/nxp/zephyr/blobs/w/unlisted.bin"))).toBeUndefined();
  });
  it("are looked for in the modules that are on this computer", () => expect(modulePlaces(base).map((m) => m.name)).toEqual(["hal_espressif", "hal_nxp"]));
});
