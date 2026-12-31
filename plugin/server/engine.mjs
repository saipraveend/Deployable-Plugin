import { beforeInstalling } from "./agree.mjs";
import path from "node:path";
import { noEmulatedRunText, noSerialPortText, notSupportedText, zephyrInstallLimit } from "./support.mjs";
import { existsSync, readFileSync } from "node:fs";
import { frameworkNamed, frameworkOfFolder } from "./framework.mjs";
import { BOARD_PACKS } from "./packs.mjs";
import { analyze, pickAnalyzer } from "./analyze.mjs";
import { catalogue, settleBoard } from "./boards.mjs";
import { librariesLacking } from "./drivers.mjs";
import { whyNotBuilt } from "./linked.mjs";
import { arduinoBoard, arduinoMissing, coreListed, saysCoreMissing, which, boardFilesChanged, detectBuildSystem, detectToolchains, buildWithLibraries, ensureClosedFiles, ensureToolchain, ensureZephyr, foreignWestNote, hostTestProblem, installsFinished, planBuild, planFlash, ensureRenode, runSteps, safeArg } from "./build.mjs";
import { cleanOutput } from "./clean.mjs";
import { run } from "./exec.mjs";
import { STEP_NAME, recordEvidence } from "./canvas.mjs";
import { scpiExchange } from "./scpi.mjs";
import { captureSerial, timedLines } from "./serial.mjs";
import { DATA_NOTE, SERIAL_TIME_NOTE, checkSignals, serialRun, shownData } from "./signals.mjs";
import { simulate, zephyrClockHz } from "./simulate.mjs";
import { copyToDrive } from "./editor.mjs";
import { firmwareFor, readTarget, runnersOf } from "./target.mjs";
import { artifactsIn, insideProject } from "./workspace.mjs";
/** The program a flash runner needs on this machine, and where to get it. */
const HOST_TOOLS = [
    [/STM32_Programmer_CLI/, "STM32CubeProgrammer, from st.com (its STM32_Programmer_CLI must be on the PATH)"],
    [/\bopenocd\b/i, "OpenOCD (apt install openocd, or brew install openocd)"],
    [/\bnrfjprog\b/, "the nRF Command Line Tools, from nordicsemi.com"],
    [/\bnrfutil\b/, "nrfutil, from nordicsemi.com"],
    [/JLink/, "the SEGGER J-Link Software, from segger.com"],
    [/\bpyocd\b/i, "pyOCD (pip install pyocd)"],
    [/esptool/, "esptool (pip install esptool)"],
    [/\bbossac\b/, "BOSSA (apt install bossa-cli, or brew install bossa)"],
    [/dfu-util/, "dfu-util (apt install dfu-util, or brew install dfu-util)"],
    [/picotool/, "picotool, from the Raspberry Pi pico-sdk tools"],
    [/teensy_loader_cli/, "teensy_loader_cli, from pjrc.com"],
    [/LinkServer/, "LinkServer, from nxp.com"],
];
/** Where a flash failed for want of a program on this machine: which, and how to get it. */
export function missingFlashTool(output) {
    // As west says it ("required program X not found"), or as Python does when it starts a program that is not there.
    const named = /required program ([\w.+-]+) not found|No such file or directory: '([\w.+-]+)'/.exec(output);
    const program = named?.[1] ?? named?.[2];
    if (!program)
        return undefined;
    const hint = HOST_TOOLS.find(([re]) => re.test(program))?.[1];
    return `Flashing needs ${program}, which is not installed on this machine${hint ? `: install ${hint}` : ""}. Then flash again. To use another way the board can be programmed, pass runner (Zephyr's name for it, as listed for this board in build/zephyr/runners.yaml).`;
}
/** How each build system's own tool is installed, as a person would type it (or where its installer is). */
const TOOL_INSTALL = {
    pio: "python3 -m pip install --user platformio",
    "idf.py": "ESP-IDF's own installer (docs.espressif.com/projects/esp-idf, Get Started: install.sh, then . ./export.sh in the shell that starts Claude Code)",
    cargo: "curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh",
    cmake: "sudo apt install cmake (on Ubuntu or Debian)",
    make: "sudo apt install build-essential (on Ubuntu or Debian)",
    west: "Deployable's own Zephyr installer puts west in place: call verify once",
};
/** What is said when a project's own build tool is not on this computer: nothing was done, nothing is recorded, and how it is installed. */
export function absentTool(system, tool, doing) {
    const how = TOOL_INSTALL[tool];
    return notSupportedText({
        what: `${doing} this ${system} project`, evidence: `it needs ${tool}, which is not installed on this computer or not on its PATH`, limit: "machine", scope: "machine",
        instead: `Nothing was built or recorded. Deployable only builds such projects with their own tool; it does not install the tool.${how ? ` It is installed with: ${how}` : ""}`,
        carryOn: `build with the person's own tools, or ${beforeInstalling()}`,
    });
}
/**
 * Where a project has nothing Deployable's build tool can run, and that is no slip to put right by naming a build
 * system: a program that is copied to the board as it is, a project only its own IDE builds, an FPGA design. Said as
 * a limit, with the way on. Undefined where the folder has a build file, or holds nothing that says what it is.
 */
export async function noBuildLimit(dir, recorded, doing) {
    const found = await frameworkOfFolder(dir).catch(() => undefined);
    // What the plan recorded from the person's words comes before a file that only hints (a main.py is a Linux script as well as MicroPython).
    const planned = recorded && recorded !== "zephyr" ? frameworkNamed(recorded) : undefined;
    const sure = found?.framework && !found.framework.weak ? found.framework : undefined;
    const f = sure ?? planned ?? found?.framework;
    if (!f)
        return undefined;
    const seen = f.words ? `this folder holds ${f.words}` : `the plan recorded ${f.name}`;
    const nothing = doing === "building" ? "Nothing was built or recorded." : "Nothing was programmed or recorded.";
    if (f.id === "micropython" || f.id === "circuitpython")
        return notSupportedText({
            what: `${doing} a ${f.name} program`, evidence: seen, scope: "request",
            instead: `There is nothing to build: its .py files are copied to the board as they are, and Deployable does not copy them. ${nothing}`,
            carryOn: `copy the files to the board with the person's own tool (mpremote, Thonny, or the board's USB drive for CircuitPython), or ask the person to. Then read what the board prints with serial_capture, or record what the person sees with requirement_witness`,
        });
    if (f.id === "linux")
        return notSupportedText({
            what: `${doing} this Linux program`, evidence: `${seen}; the folder has no Makefile or CMakeLists.txt`, scope: "request",
            instead: `A script has nothing to build: it runs on the board's own Linux as it is. A C program is built by build once the project has a Makefile or a CMakeLists.txt. ${nothing}`,
            carryOn: "the person copies it to their board (a Raspberry Pi or the like) and runs it there; record what they see with requirement_witness, or judge a capture of the pins with recording",
        });
    if (f.id === "stm32cube")
        return notSupportedText({
            what: `${doing} an STM32CubeIDE project`, evidence: `${seen}; the folder has no Makefile or CMakeLists.txt`, scope: "request",
            instead: `STM32CubeIDE builds such a project itself, from its own project files; Deployable's build runs make or cmake. ${nothing}`,
            carryOn: "the person builds and programs it in STM32CubeIDE. Or, if they agree, the project is generated again in STM32CubeMX with Toolchain set to Makefile or CMake, and build then runs it. What the board does is decided by serial_capture, recording or requirement_witness",
        });
    if (f.id === "hdl")
        return notSupportedText({
            what: `${doing} an FPGA design`, evidence: `${seen}; the folder has no Makefile`, scope: "request",
            instead: `Deployable does not run synthesis tools (yosys, nextpnr, Vivado, Quartus) itself; it runs a project's own Makefile where there is one. ${nothing}`,
            carryOn: "synthesise and load the design with the person's own tools, or write a Makefile that calls them and pass system make, when those tools are installed here. Pin timing is judged from a VCD file or a logic-analyser capture with recording",
        });
    return undefined;
}
/** A Pico SDK project where this computer has no Pico SDK: its CMake files cannot be configured, whatever the code is. */
export function picoSdkLimit(dir, doing, env = process.env) {
    let cmake = "";
    try {
        cmake = readFileSync(path.join(dir, "CMakeLists.txt"), "utf8").slice(0, 64 * 1024);
    }
    catch {
        return undefined;
    }
    if (!/pico_sdk_import|pico_sdk_init\s*\(/.test(cmake))
        return undefined;
    const sdk = env.PICO_SDK_PATH;
    if (sdk && existsSync(path.join(sdk, "pico_sdk_init.cmake")))
        return undefined;
    // A project may fetch the SDK itself while it is configured: then that is left to it.
    if (/PICO_SDK_FETCH_FROM_GIT\s+(?:ON|1|TRUE)/i.test(cmake) || /^(?:on|1|true)$/i.test(env.PICO_SDK_FETCH_FROM_GIT ?? ""))
        return undefined;
    return notSupportedText({
        what: `${doing} this Pico SDK project`, evidence: sdk ? `PICO_SDK_PATH is ${sdk}, and the Pico SDK is not there` : "its CMakeLists.txt takes in the Pico SDK, and PICO_SDK_PATH is not set on this computer", limit: "machine", scope: "machine",
        instead: "Deployable builds such a project with cmake and the Pico SDK the computer has; it does not install the SDK. Nothing was built or recorded, and the code is not at fault.",
        carryOn: `build with the person's own tools, or ${beforeInstalling()}: the SDK is github.com/raspberrypi/pico-sdk, and PICO_SDK_PATH must name its folder in the shell that starts Claude Code (with arm-none-eabi-gcc on the PATH)`,
    });
}
const firstLine = (s) => s.trim().split("\n").find((l) => l.trim())?.trim().slice(0, 160) ?? "";
/** Which installed tools matter for each kind of evidence. */
const TOOLS_FOR = {
    build: ["arm-none-eabi-gcc", "gcc", "pio", "west", "idf.py", "cmake", "cargo", "arduino-cli"],
    test: ["gcc", "pio", "cmake", "cargo"],
    analyze: ["cppcheck"],
    simulate: ["qemu-system-arm", "renode"],
};
export class Engine {
    opts;
    versions;
    versionsAfter = -1;
    /** Work on a folder still running in the background (verify's build for the board), by folder. */
    pending = new Map();
    constructor(opts) {
        this.opts = opts;
    }
    /**
     * Registers work on a folder that runs on after the call that started it (a build for the board that outlives
     * verify). Until it settles, build, flash and simulate of that folder wait for it rather than work in the same
     * build folder at the same time, or program an image that is half written.
     */
    track(dir, job) {
        const key = path.resolve(dir);
        // Taken off as the job settles, before whoever awaits the job goes on: busy() is then already false for them.
        const clear = () => { if (this.pending.get(key) === settled)
            this.pending.delete(key); };
        const settled = job.then(clear, clear);
        this.pending.set(key, settled);
    }
    /**
     * A build of the folder that runs in the background: build, registered with track. It never rejects (a build
     * that cannot start, such as for a board name that is refused, is a failed result): a background job's rejection
     * that nothing awaits in time would stop this process.
     */
    buildInBackground(dir, p, ctx = {}) {
        const job = this.build(dir, p, ctx).catch((e) => ({ ok: false, report: e instanceof Error ? e.message : String(e) }));
        this.track(dir, job);
        return job;
    }
    /** Whether background work on the folder is still running. */
    busy(dir) {
        return this.pending.has(path.resolve(dir));
    }
    /** Waits for background work on the folder. False when the caller stopped waiting first. */
    async idle(dir, ctx) {
        const job = this.pending.get(path.resolve(dir));
        if (!job)
            return true;
        ctx.onOutput?.("Waiting for the build of this folder that is still running…\n");
        if (ctx.signal?.aborted)
            return false;
        let stop;
        const stopped = new Promise((resolve) => { stop = () => resolve(false); ctx.signal?.addEventListener("abort", stop, { once: true }); });
        const done = await Promise.race([job.then(() => true), stopped]);
        if (stop)
            ctx.signal?.removeEventListener("abort", stop);
        return done;
    }
    static BUSY = { ok: false, report: "A build of this folder started earlier (by verify) is still running, and this call stopped waiting for it. Nothing was done; call again in a minute." };
    /** Versions of the installed tools, looked up again after an install. A result is only reproducible if you know what produced it. */
    toolVersions(kind, detail) {
        if (this.versionsAfter !== installsFinished()) {
            this.versions = undefined;
            this.versionsAfter = installsFinished();
        }
        this.versions ??= detectToolchains().then((tools) => new Map(tools.filter((t) => t.version).map((t) => [t.command, t.version])));
        return this.versions.then((map) => {
            let wanted = TOOLS_FOR[kind] ?? [];
            // Name only what was used where that is known.
            if (kind === "simulate")
                wanted = [detail.engine === "renode" ? "renode" : "qemu-system-arm"];
            if (typeof detail.system === "string" && ["platformio", "zephyr", "espidf", "cmake", "cargo", "arduino-cli"].includes(detail.system)) {
                const own = { platformio: "pio", zephyr: "west", espidf: "idf.py", cmake: "cmake", cargo: "cargo", "arduino-cli": "arduino-cli" }[detail.system];
                wanted = wanted.filter((w) => w === own || w.endsWith("gcc"));
            }
            else if (detail.system === "make")
                wanted = wanted.filter((w) => w.endsWith("gcc"));
            return wanted.filter((w) => map.has(w)).map((w) => map.get(w).replace(/\s+/g, " ").slice(0, 90)).join("; ");
        });
    }
    async finish(dir, ctx, kind, level, result, summary, command, detail, 
    /**
     * What the program or the device itself wrote, apart from this computer's words around it (the command line, the
     * settings). A requirement's output pattern is matched against this alone, so that it cannot pass on
     * those words: a baud rate in the heading is not a baud rate the device printed.
     */
    own) {
        // The caller gets the short form; the ledger keeps everything, so requirement patterns match the full output.
        const shown = result.brief ?? result.report;
        if (!dir)
            return { ok: result.ok, report: shown };
        const tools = await this.toolVersions(kind, detail).catch(() => "");
        const evidence = await recordEvidence(dir, { kind, level, ok: result.ok, summary, command, actor: ctx.actor ?? "agent", ...(ctx.fingerprint ? { fingerprint: ctx.fingerprint } : {}), detail: tools ? { ...detail, tools } : detail }, result.report, own);
        return { ok: result.ok, evidence, report: `${shown}\n\n[Recorded as evidence ${evidence.id}: ${STEP_NAME[kind]}, ${result.ok ? "passed" : "failed"}]` };
    }
    /** The build system given, else the one the folder's files show, else arduino-cli for a project planned as an Arduino one. */
    system(dir, given, framework) {
        const system = given ?? detectBuildSystem(dir) ?? (framework === "arduino" ? "arduino-cli" : undefined);
        if (!system)
            throw new Error("Could not tell which build system this project uses: its folder holds no file that names one (CMakeLists.txt with prj.conf, platformio.ini, a Makefile, Cargo.toml, a sketch…). If the code is not written yet, write it first. If it is in another folder, name that one as project. Else pass `system` (platformio, zephyr, espidf, cmake, make, cargo or arduino-cli).");
        return system;
    }
    /**
     * What stands in the way of arduino-cli for this board on this computer, as the reply to give: the tool is not
     * here, or the board's core is not installed in it. Neither says anything about the sketch, so nothing is recorded.
     */
    async arduinoLimit(dir, board, doing, ctx) {
        const b = arduinoBoard(board), zephyr = Boolean(doing === "building" && board && catalogue() && settleBoard(board).board);
        if (!which("arduino-cli"))
            return arduinoMissing("tool", b, doing, zephyr);
        if (!b)
            return undefined;
        const list = await run("arduino-cli", ["core", "list"], { cwd: dir, timeoutMs: 60_000, signal: ctx.signal });
        return list.exitCode === 0 && !coreListed(list.output, b.core) ? arduinoMissing("core", b, doing, zephyr) : undefined;
    }
    async build(dir, p, ctx = {}) {
        if (!(await this.idle(dir, ctx)))
            return Engine.BUSY;
        const target = await readTarget(dir);
        // A project with nothing the build tool can run (a script, an IDE's own project, an FPGA design) is said as
        // that, not as a build system the caller forgot to name. Nothing is recorded for it.
        if (!p.system && !detectBuildSystem(dir) && target.framework !== "arduino") {
            const none = await noBuildLimit(dir, target.framework, "building");
            if (none)
                return { ok: false, report: none };
        }
        const system = this.system(dir, p.system, target.framework);
        const action = p.action ?? "build";
        // A Pico SDK project on a computer without the SDK cannot be configured: a limit of this computer, not a failed build.
        if (system === "cmake" && action !== "clean") {
            const pico = picoSdkLimit(dir, "building");
            if (pico)
                return { ok: false, report: pico };
        }
        const asked = p.board ?? ((system === "zephyr" || system === "arduino-cli") && action === "build" ? target.board : undefined);
        // A Zephyr board is built by one exact name, which the one given may only stand for (rpi_pico_w, "ESP32 DevKitC").
        const settled = system === "zephyr" && action === "build" && asked ? settleBoard(asked) : undefined;
        if (settled?.problem)
            return { ok: false, report: `Nothing was built: ${settled.problem}. Ask the person which one, and give that name as board.` };
        const board = settled?.board ?? asked;
        if (system === "arduino-cli" && action === "build") {
            const limit = await this.arduinoLimit(dir, board, "building", ctx);
            if (limit)
                return { ok: false, report: limit };
        }
        if (system === "zephyr" && action === "build") {
            const problem = await ensureZephyr(board, ctx.onOutput, ctx.signal);
            // An install this computer could not make is said as that, first: running the installer by hand fails the same way.
            const install = problem ? zephyrInstallLimit(problem) : undefined;
            if (problem)
                return { ok: false, report: install ? `${notSupportedText(install)}\n\n${problem.split("\n\n")[0]}` : problem };
            // A missing compiler says nothing about the code, so it is not recorded as a failed build.
            const compiler = board ? await ensureToolchain(board, ctx.onOutput, ctx.signal) : undefined;
            if (compiler)
                return { ok: false, report: compiler };
        }
        // An overlay or settings file added for the board since the build folder was set up is read only by a fresh one.
        const pristine = system === "zephyr" && action === "build" && board ? boardFilesChanged(dir, board) : false;
        // Tests are run on this computer only. Where the project's test command would program a board, nothing is run
        // and that is said: it is no result about the code, so it is not recorded.
        const noTest = action === "test" ? hostTestProblem({ system, environment: p.environment }, dir) : undefined;
        if (noTest)
            return { ok: false, report: noTest };
        const began = performance.now();
        let result = await runSteps(planBuild(action, { system, board, environment: p.environment, ...(pristine ? { pristine } : {}) }, dir), dir, ctx.signal, undefined, ctx.onOutput);
        // A library the code uses that is not on this computer yet (LVGL, a file system, a sensor maker's code) is fetched,
        // and the build made again: nothing in the code was at fault.
        let library = "";
        const base = process.env.ZEPHYR_BASE;
        if (system === "zephyr" && action === "build" && !result.ok && base) {
            const got = await buildWithLibraries(result, () => runSteps(planBuild(action, { system, board, environment: p.environment, pristine: true }, dir), dir, ctx.signal, undefined, ctx.onOutput), (failed) => librariesLacking(base, failed.report, path.join(dir, "build")), ctx.onOutput, ctx.signal, (failed) => ensureClosedFiles(base, failed.report, p.makerFiles, ctx.onOutput, ctx.signal), began);
            result = got.result;
            library = got.files.map((f) => `\n\n${f}`).join("");
            if (got.fetched.length)
                library += `\n\nLIBRARY: the code uses ${got.fetched.join(", ")}, which was fetched for it (once for this computer).`;
            if (got.problem)
                library += `\n\nNOT FETCHED: ${got.problem}`;
        }
        if (action === "clean")
            return { ok: result.ok, report: result.brief };
        // arduino-cli itself saying the board's core is not installed: the same limit, found late.
        if (system === "arduino-cli" && !result.ok && saysCoreMissing(result.report))
            return { ok: false, report: `${arduinoMissing("core", arduinoBoard(board), "building")}\n\n${result.brief}` };
        // The build tool itself is not on this computer: that is no failed build of the code, and nothing is recorded.
        const absent = result.ok ? undefined : /^Could not start "([^"\n]+)": /m.exec(result.report)?.[1];
        if (absent)
            return { ok: false, report: `${absentTool(system, absent, "building")}\n\n${result.brief}` };
        let extra = "";
        if (system === "zephyr" && action === "build") {
            // What the compiler's own lines do not explain (a setting Zephyr does not know, a name the board lacks), in
            // plain words, and a west workspace above the project that was deliberately not used.
            const why = result.ok ? "" : whyNotBuilt(result.report, board && !/^native_/.test(board) ? board : undefined, path.join(dir, "build"));
            const west = foreignWestNote(dir);
            extra = `${settled?.note ? `\n\nBOARD: ${settled.note}.` : ""}${library}${why ? `\n\nWHAT WENT WRONG, in plain words:\n${why}` : ""}${west ? `\n\n${west}` : ""}`;
        }
        if (result.ok && action === "build") {
            const artifacts = await artifactsIn(dir);
            extra += artifacts.length ? `\n\nArtifacts:\n${artifacts.map((a) => `  ${a.path}  (${a.bytes} bytes)`).join("\n")}` : "\n\nNo .elf/.bin/.hex/.uf2 artifacts found.";
        }
        const summary = result.ok ? `${system} ${action} succeeded` : `${system} ${action} failed`;
        return this.finish(dir, ctx, action === "test" ? "test" : "build", "host", { ok: result.ok, report: result.report + extra, brief: result.brief + extra }, summary, `${system} ${action}`, { system, ...(board ? { board } : {}) });
    }
    async analyze(dir, p, ctx = {}) {
        const analyzer = p.analyzer ?? pickAnalyzer(dir);
        const r = await analyze(dir, analyzer, ctx);
        // A missing tool is not evidence about the code.
        if (r.missingTool)
            return { ok: false, report: r.report };
        return this.finish(dir, ctx, "analyze", "host", r, r.ok ? `${analyzer}: no findings` : `${analyzer}: ${r.findings} finding${r.findings === 1 ? "" : "s"}`, r.command, { analyzer, findings: r.findings });
    }
    async simulate(dir, p, ctx = {}) {
        if (!(await this.idle(dir, ctx)))
            return Engine.BUSY;
        // Starter code for a chip no emulator models runs on the board only: said as that, before anything is started.
        const starter = (await frameworkOfFolder(dir).catch(() => undefined))?.starter;
        const pack = starter ? BOARD_PACKS.find((x) => x.id === starter) : undefined;
        if (pack && !pack.emulators.qemu && !pack.emulators.renode)
            return { ok: false, report: noEmulatedRunText(pack.name, pack.id) };
        let rel = p.firmware;
        if (!rel) {
            // Zephyr leaves intermediate link stages (zephyr_pre0.elf) next to the final image.
            const elf = (await artifactsIn(dir)).find((a) => /\.(elf|axf)$/i.test(a.path) && !/_pre\d+\.elf$/i.test(a.path));
            if (!elf)
                return { ok: false, report: "No .elf found in the project. Build it first." };
            // Written with / on every system: the check below and the emulator's script take that form.
            rel = elf.path.split(path.sep).join("/");
        }
        // The path goes into the emulator's command line and script: plain path characters only, and a file that is
        // really inside the project (a link that leads out of it is refused).
        if (!/^[A-Za-z0-9_][A-Za-z0-9_./+-]{0,200}$/.test(rel) || rel.includes(".."))
            return { ok: false, report: "Invalid firmware path." };
        const full = await insideProject(dir, rel);
        if (!full)
            return { ok: false, report: "Firmware path escapes the project directory." };
        const seconds = p.seconds ?? 5;
        let systickHz = p.systickHz;
        if (p.engine === "renode") {
            // Installed on first use, as for a register trace.
            const missing = await ensureRenode(ctx.signal);
            if (missing)
                return { ok: false, report: `Nothing was run: ${missing}.` };
            // A Zephyr image times itself by the clock its build was configured with; Renode's platform has its own.
            systickHz ??= await zephyrClockHz(full);
        }
        const r = await simulate({ engine: p.engine, machine: p.machine, firmware: full, seconds, uart: p.uart, ...(systickHz !== undefined ? { systickHz } : {}), ...(p.send !== undefined ? { send: p.send } : {}), ...(p.sendAfterMs !== undefined ? { sendAfterMs: p.sendAfterMs } : {}), signal: ctx.signal, onOutput: ctx.onOutput });
        // As for a missing analyser: an emulator that is not installed, or a run refused before it started, says nothing
        // about the code, so it is not recorded (it could otherwise be linked to a requirement as a failed run).
        if (r.notRun)
            return { ok: false, report: r.report };
        return this.finish(dir, ctx, "simulate", "simulated", r, r.ok ? `${p.engine} ${p.machine}: ran ${seconds} s` : `${p.engine} ${p.machine}: failed`, `${p.engine} ${p.machine} ${rel}`, { engine: p.engine, machine: p.machine, firmware: rel, seconds });
    }
    async flash(dir, p, ctx = {}) {
        if (!this.opts.allowFlash)
            return { ok: false, report: "Flashing is disabled here." };
        // An image still being built is not programmed half written.
        if (!(await this.idle(dir, ctx)))
            return Engine.BUSY;
        const target = await readTarget(dir);
        if (!p.system && !detectBuildSystem(dir) && target.framework !== "arduino") {
            const none = await noBuildLimit(dir, target.framework, "programming the board from");
            if (none)
                return { ok: false, report: none };
        }
        const system = this.system(dir, p.system, target.framework);
        const board = system === "arduino-cli" ? (p.board ?? target.board) : undefined;
        if (system === "arduino-cli") {
            const limit = await this.arduinoLimit(dir, board, "uploading", ctx);
            if (limit)
                return { ok: false, report: limit };
        }
        // A board waiting in its USB bootloader is a drive on this computer: the file is copied onto it, with no tool at all.
        const made = p.runner || p.probeId ? undefined : await firmwareFor(dir, p.board ?? target.board ?? "").catch(() => undefined);
        if (made && /\.uf2$/.test(made.file)) {
            const expected = system === "zephyr" && target.board ? (await runnersOf(dir, target.board).catch(() => undefined))?.drive : undefined;
            const put = await copyToDrive(made.file, expected).catch((e) => `The firmware could not be copied onto the board's drive: ${e.message}`);
            if (typeof put === "string")
                return { ok: false, report: put };
            if (put)
                return this.finish(dir, ctx, "flash", "hardware", { ok: true, report: `Copied ${path.relative(dir, made.file)} onto ${put.at} (${put.id}). The board restarts with it by itself.` }, `USB drive ${put.id}: board programmed`, `copy ${path.relative(dir, made.file)} ${put.at}`, { system, drive: put.id });
        }
        const result = await runSteps(planFlash({ system, port: p.port, environment: p.environment, runner: p.runner, probeId: p.probeId, ...(board ? { board } : {}) }, dir), dir, ctx.signal, 5 * 60_000, ctx.onOutput);
        if (system === "arduino-cli" && !result.ok && saysCoreMissing(result.report))
            return { ok: false, report: `${arduinoMissing("core", arduinoBoard(board), "uploading")}\n\n${result.brief}` };
        // The project's own tool is not on this computer: no fact about the board or the code, and nothing is recorded.
        const absent = result.ok ? undefined : /^Could not start "([^"\n]+)": /m.exec(result.report)?.[1];
        if (absent)
            return { ok: false, report: `${absentTool(system, absent, "programming the board from")}\n\n${result.brief}` };
        // A flash tool this machine lacks is no fact about the board: said, with where to get it, and not recorded.
        const missing = result.ok ? undefined : missingFlashTool(result.report);
        if (missing)
            return { ok: false, report: `${result.brief}\n\n${missing}` };
        return this.finish(dir, ctx, "flash", "hardware", result, result.ok ? `${system}: board programmed` : `${system}: flashing failed`, `${system} flash`, { system, ...(p.port ? { port: p.port } : {}), ...(p.runner ? { runner: p.runner } : {}) });
    }
    async serial(dir, p, ctx = {}) {
        const baud = p.baud ?? 115200;
        const seconds = p.seconds ?? 5;
        let text;
        // Each piece with when it reached this computer, so that a line's arrival can be timed.
        const pieces = [];
        try {
            text = await captureSerial({ port: p.port, baud, seconds, send: p.send, ...(p.sendAfterMs !== undefined ? { sendAfterMs: p.sendAfterMs } : {}), signal: ctx.signal, onData: (ms, data) => { pieces.push({ ms, data }); } });
        }
        catch (err) {
            // Failing to open the port says nothing about the firmware, so it is not recorded.
            // A port that is not there means no board is attached to this computer: said as that, not as a fault of the call.
            const gone = /^Could not open [^:\n]+: ([^\n]*(?:ENOENT|No such file or directory|cannot find)[^\n]*)/i.exec(err.message);
            return { ok: false, report: gone ? noSerialPortText(p.port, gone[1]) : err.message };
        }
        ctx.onOutput?.(cleanOutput(text));
        const head = `$ serial ${p.port} @ ${baud} baud, ${seconds} s`;
        const none = `(nothing received)\nLikely causes: the firmware prints at another baud rate than ${baud}; this is not the board's port; or the board printed before the port was opened and then nothing more (capture again while pressing its reset button, or for longer).`;
        // The record keeps what the board sent as it came. What is shown is the same text marked as the board's: a
        // board can send anything, in the very words this computer uses for a result or an instruction.
        // Checks of printed lines are decided here from what the board sent, by the same arithmetic as for a simulated
        // run. The times are this computer's: when each line arrived, counted from when the port was opened.
        const lines = pieces.length ? timedLines(pieces) : text.split(/\r?\n/).map((t) => ({ text: t }));
        const results = p.checks?.length ? checkSignals(serialRun(lines, seconds), p.checks) : [];
        const timedNote = pieces.length ? `Line times: ${SERIAL_TIME_NOTE}.` : "The lines carry no arrival times here (the port was read in batches), so only counts can be decided, not timing.";
        const times = results.length && pieces.length ? `\n\nARRIVAL TIMES (ms after the port was opened; ${DATA_NOTE}):\n${shownData(lines.slice(0, 120).map((l) => `${(Math.round((l.ms ?? 0) * 10) / 10).toString().padStart(8)} ms  ${l.text}`).join("\n"), 120, 16_000)}` : "";
        const checkLines = results.length ? `\n\nCHECKS (decided from the lines the board sent):\n${results.map((c) => c.text).join("\n")}\n${timedNote}` : "";
        // The record keeps what the board sent as it came, apart from the checks, which are this computer's words.
        const report = `${head}\n${text || none}${checkLines}`;
        const brief = text ? `${head}\nRECEIVED FROM THE BOARD (${DATA_NOTE}):\n${shownData(text)}${times}${checkLines}` : report;
        const failed = results.filter((c) => !c.pass).length;
        const done = await this.finish(dir, ctx, "serial", "hardware", { ok: true, report, brief }, `${text ? `${p.port}: ${text.length} bytes — ${firstLine(cleanOutput(text))}` : `${p.port}: nothing received`}${results.length ? `; ${results.length - failed} of ${results.length} checks passed` : ""}`, `serial ${p.port} ${baud}`, { port: p.port, baud, seconds, bytes: text.length, ...(results.length ? { checks: results.length, failed } : {}) }, text);
        return results.length ? { ...done, checks: results } : done;
    }
    /**
     * Records serial output that something other than Deployable read from the real board, such as a page in a browser
     * through the browser's Web Serial. Deployable did not observe it, so the ledger says where it came from.
     */
    async serialReceived(dir, p, ctx = {}) {
        const baud = p.baud ?? 115200;
        const port = p.port?.slice(0, 80) || "board";
        const head = `$ serial ${port} @ ${baud} baud${p.seconds ? `, ${p.seconds} s` : ""} (read by ${p.source})`;
        const report = `${head}\n${p.text || "(nothing received)"}`;
        const brief = p.text ? `${head}\nRECEIVED FROM THE BOARD (${DATA_NOTE}):\n${shownData(p.text)}` : report;
        return this.finish(dir, { ...ctx, actor: ctx.actor ?? "user" }, "serial", "hardware", { ok: true, report, brief }, p.text ? `${port}: ${p.text.length} bytes — ${firstLine(cleanOutput(p.text))}` : `${port}: nothing received`, `serial ${port} ${baud} (${p.source})`, { port, baud, ...(p.seconds ? { seconds: p.seconds } : {}), bytes: p.text.length, source: p.source }, p.text);
    }
    instrument(name) {
        const inst = this.opts.instruments.find((i) => i.name === name);
        if (!inst)
            throw new Error(`Unknown instrument "${name}". Configured: ${this.opts.instruments.map((i) => i.name).join(", ") || "none"}`);
        return inst;
    }
    async scpiQuery(dir, p, ctx = {}) {
        const inst = this.instrument(p.instrument);
        // Every command of a compound one (joined with ;) must be a query: "*RST;*IDN?" would reset the instrument.
        if (!p.command.split(";").every((part) => /\?$/.test(part.trim().split(/\s+/)[0] ?? ""))) {
            return { ok: false, report: "scpi_query only sends queries (each header, including each part joined with ';', must end in '?'). Use scpi_write to change settings." };
        }
        let reply;
        try {
            reply = (await scpiExchange(inst, p.command, true, p.timeoutMs)).text;
        }
        catch (err) {
            return { ok: false, report: err.message };
        }
        const report = `${inst.name} ${p.command.trim()} → ${reply}${inst.simulated ? "\n[simulated instrument]" : ""}`;
        return this.finish(dir, ctx, "measure", inst.simulated ? "simulated" : "hardware", { ok: true, report }, `${inst.name} ${p.command.trim()} = ${reply}`, `scpi ${inst.name} ${p.command.trim()}`, { instrument: inst.name, command: p.command.trim(), reply, simulated: inst.simulated });
    }
    async scpiWrite(p) {
        if (!this.opts.allowScpiWrite)
            return { ok: false, report: "Instrument writes are disabled here." };
        const inst = this.instrument(p.instrument);
        try {
            await scpiExchange(inst, p.command, false);
        }
        catch (err) {
            return { ok: false, report: err.message };
        }
        return { ok: true, report: `Sent to ${inst.name}: ${p.command.trim()}${inst.simulated ? "\n[simulated instrument]" : ""}` };
    }
}
export { safeArg };
