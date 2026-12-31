/** Library entry point: the engine and the canvas, for embedding in other front ends such as the VS Code extension. */
export * from "./canvas.js";
export { Engine, type ActionContext, type ActionResult, type BuildParams, type EngineOptions, type SimulateParams } from "./engine.js";
export { BUILD_SYSTEMS, detectBuildSystem, detectToolchains, findZephyr, type BuildAction, type BuildSystem } from "./build.js";
export { pickAnalyzer, type Analyzer } from "./analyze.js";
export { listSerialPorts, validPort, type PortInfo } from "./serial.js";
export { parseInstrument, type Instrument } from "./scpi.js";
export { pickQemuMachine, qemuMachines, type SimEngine } from "./simulate.js";
export { resolveCommand } from "./exec.js";
export { selfTest } from "./selftest.js";
export { BOARD_PACKS, PACK_CHECK_MAIN, ZEPHYR_CHECK_MAIN, findPack, packCheck, type BoardPack } from "./packs.js";
export { createShare, readShare, renderSharePage } from "./share.js";
export { summarize } from "./build.js";
export { createBridge } from "./bridge.js";
export { BRIDGE_VERSION, buildMcp, type BridgeOptions } from "./server.js";
export { MAX_LIFETIME_S, SESSION_PREFIX, sessionOk, signSession } from "./session.js";
