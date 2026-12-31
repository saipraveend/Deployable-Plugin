/** The bench over HTTP: who may use it, and one MCP server for each request. Claude Code uses it over stdin and stdout instead (cli.ts). */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { timingSafeEqual } from "node:crypto";
import path from "node:path";
import { readFileSync } from "node:fs";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { Devices } from "./device.js";
import { paidModels, relayChat, stepModels } from "./llm.js";
import { SESSION_PREFIX, sessionOk, sessionExpired } from "./session.js";
import { createShare, readShare } from "./share.js";
import { WorkspaceStore } from "./workspace.js";
import { BENCH_PROTOCOL, BRIDGE_VERSION, buildMcp, type BridgeOptions } from "./server.js";

export interface BenchOptions extends BridgeOptions {
  /** An OpenRouter key held by the bench. When set, /llm/v1/chat/completions relays requests for free models with it, so the studio needs no key of its own. */
  modelKey?: string;
  /** The studio's address, sent to OpenRouter as the referring app. */
  studio?: string;
}

/**
 * The free models in the order measured on this bench (kept in model-ranking.json beside the workspace), shared with the
 * studio so every browser starts from what was measured rather than from a guess. Model ids only.
 */
export function modelRanking(workspaceDir: string): { ranking?: { requirements: string[]; code: string[]; at: string } } {
  try {
    const r = JSON.parse(readFileSync(path.join(path.dirname(workspaceDir), "model-ranking.json"), "utf8")) as { requirements?: unknown; code?: unknown; at?: unknown };
    const ids = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && /^[\w./:-]{3,100}$/.test(x)).slice(0, 12) : []);
    return { ranking: { requirements: ids(r.requirements), code: ids(r.code), at: String(r.at ?? "") } };
  } catch {
    return {};
  }
}

/** The bench token itself, or a short-lived pass signed with it (see session.ts). */
/**
 * A brake on guessing the token: after a run of wrong tokens from one address, that address waits. Held in memory,
 * bounded in size; the token is long and random, so this is a second line, not the first.
 */
const AUTH_WINDOW_MS = 10 * 60_000;
const AUTH_MAX_FAILURES = 20;
const AUTH_LOCKED_MESSAGE = `${AUTH_MAX_FAILURES} wrong bench tokens came from this address within ${AUTH_WINDOW_MS / 60_000} minutes, so the bench has stopped answering it (a brake on guessing the token). Wait ${AUTH_WINDOW_MS / 60_000} minutes, then connect again with the right token or a fresh pairing link.`;
const authFailures = new Map<string, { count: number; resetAt: number }>();
export function clientAddress(req: IncomingMessage, behindProxy = false): string {
  // Behind the bench's own proxy the last forwarded hop is the caller; a caller cannot set that entry itself. Without
  // that proxy the header is the caller's own word, and believing it would let one caller lock out another.
  const forwarded = behindProxy ? String(req.headers["x-forwarded-for"] ?? "").split(",").map((x) => x.trim()).filter(Boolean).pop() : undefined;
  return forwarded || req.socket.remoteAddress || "unknown";
}
export function authLocked(client: string, now = Date.now()): boolean {
  const f = authFailures.get(client);
  if (f && f.resetAt <= now) authFailures.delete(client);
  return (authFailures.get(client)?.count ?? 0) >= AUTH_MAX_FAILURES;
}
export function authFailed(client: string, now = Date.now()): void {
  if (authFailures.size > 10_000) for (const [k, v] of authFailures) if (v.resetAt <= now) authFailures.delete(k);
  if (authFailures.size > 20_000) authFailures.clear();
  const f = authFailures.get(client);
  if (f && f.resetAt > now) f.count++;
  else authFailures.set(client, { count: 1, resetAt: now + AUTH_WINDOW_MS });
}

/** An expired pass of this bench's own is not a guess, and does not count towards the brake. */
function honestlyExpired(header: string | undefined, token: string): boolean {
  return sessionExpired((header ?? "").replace(/^Bearer\s+/i, ""), token);
}

function tokenOk(header: string | undefined, token: string): boolean {
  const raw = (header ?? "").replace(/^Bearer\s+/i, "");
  if (raw.startsWith(`${SESSION_PREFIX}.`)) return sessionOk(raw, token);
  const given = Buffer.from(raw);
  const want = Buffer.from(token);
  return given.length === want.length && timingSafeEqual(given, want);
}

/** One request to the bench: a whole project is synced in one (the workspace takes 50 MB), plus the envelope. */
async function readBody(req: IncomingMessage, limit = 64 * 1024 * 1024): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > limit) throw new Error(`The request is larger than the ${Math.round(limit / 1048576)} MB this bench reads in one request (a whole project is 50 MB at most). Remove build output and binaries from the project and send it again.`);
    chunks.push(chunk as Buffer);
  }
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : undefined;
}

export function createBridge(given: BenchOptions): Server {
  // An empty token would let anyone who reaches the port build and flash: refused rather than served.
  if (!given.token || given.token.trim().length < 8) throw new Error("The bench needs a token of at least 8 characters (an empty one would accept every caller).");
  // One store and one set of device data for the life of the bridge: every request builds its own MCP server, and
  // must not read the vendor's files again or start a second download of them.
  const opts = { ...given, devices: (given as { devices?: Devices }).devices ?? new Devices(path.join(path.dirname(given.workspaceDir), "devices")) } as BenchOptions;
  opts.share = async (dir, title) => {
    const id = await createShare(opts.workspaceDir, dir, title);
    const host = opts.host === "0.0.0.0" ? "127.0.0.1" : opts.host === "::" ? "::1" : opts.host;
    return `${opts.publicUrl ?? `http://${host.includes(":") ? `[${host}]` : host}:${opts.port}`}/r/${id}`;
  };
  const store = new WorkspaceStore(opts.workspaceDir, opts.mounts);
  // Build folders of projects left idle are cleared, at start and once a day, so the disk does not fill.
  const keepDays = Number(process.env.BENCH_KEEP_BUILD_DAYS ?? 14);
  if (Number.isFinite(keepDays) && keepDays > 0) {
    const sweep = () => void store.sweep(keepDays).catch(() => undefined);
    setTimeout(sweep, 60_000).unref();
    setInterval(sweep, 24 * 3600_000).unref();
  }
  const allowedHosts = new Set([`127.0.0.1:${opts.port}`, `localhost:${opts.port}`, `[::1]:${opts.port}`, `${opts.host}:${opts.port}`]);
  if (opts.publicUrl) allowedHosts.add(new URL(opts.publicUrl).host);

  return createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const origin = req.headers.origin;
    const originOk = !origin || opts.origins.includes(origin);
    if (origin && originOk) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Methods", "POST, GET, DELETE, OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "authorization, content-type, accept, mcp-session-id, mcp-protocol-version, last-event-id");
      res.setHeader("Access-Control-Expose-Headers", "mcp-session-id");
      // Lets an https page reach this loopback server under Chrome's Private Network Access checks.
      res.setHeader("Access-Control-Allow-Private-Network", "true");
      res.setHeader("Access-Control-Max-Age", "600");
    }
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };

    // Reject DNS-rebinding: a hostile page can point its own hostname at 127.0.0.1, but cannot fake the Host header.
    if (opts.port !== 0 && !allowedHosts.has(req.headers.host ?? "")) return send(403, { error: "Unexpected Host header" });
    if (!originOk) return send(403, { error: `Origin ${origin} is not allowed. Restart the bridge with --origin ${origin}` });
    if (req.method === "OPTIONS") {
      res.writeHead(204);
      return res.end();
    }
    const route = (req.url ?? "/").split("?")[0];
    const client = clientAddress(req, Boolean(opts.publicUrl));
    // Only a token presented and wrong is a guess. A request with none (a page's image tag can make one, and cannot
    // add a header) is refused without counting, so no page can lock the studio out.
    const guessed = (h: string | undefined) => Boolean(h?.trim()) && !honestlyExpired(h, opts.token);
    if (route === "/health") return send(200, { name: "deployable-bridge", version: BRIDGE_VERSION, protocol: BENCH_PROTOCOL, ...(paidModels().length ? { paid: paidModels() } : {}), ...(Object.keys(stepModels()).length ? { steps: stepModels() } : {}), ...(/^[0-9a-f]{6,40}$/.test(process.env.DEPLOYABLE_COMMIT ?? "") ? { commit: process.env.DEPLOYABLE_COMMIT } : {}), ...(opts.modelKey ? { models: "free", ...modelRanking(opts.workspaceDir) } : {}) });
    if (route === "/llm/v1/chat/completions") {
      if (!opts.modelKey) return send(404, { error: { message: "This bench has no model key." } });
      if (authLocked(client)) return send(429, { error: { message: AUTH_LOCKED_MESSAGE } });
      if (!tokenOk(req.headers.authorization, opts.token)) { if (guessed(req.headers.authorization)) authFailed(client); return send(401, { error: { message: "Missing or wrong bridge token" } }); }
      return relayChat(req, res, opts.modelKey, opts.studio);
    }
    // Shared result pages are public by design: the unguessable id is the only key, and the page is static text.
    if (req.method === "GET" && route?.startsWith("/r/")) {
      const page = await readShare(opts.workspaceDir, route.slice(3));
      if (!page) return send(404, { error: "No such shared page" });
      res.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
        "x-content-type-options": "nosniff",
        "referrer-policy": "no-referrer",
        "cache-control": "public, max-age=300",
      });
      return res.end(page);
    }
    if (route !== "/mcp") return send(404, { error: "Not found" });
    if (authLocked(client)) return send(429, { error: AUTH_LOCKED_MESSAGE });
    if (!tokenOk(req.headers.authorization, opts.token)) { if (guessed(req.headers.authorization)) authFailed(client); return send(401, { error: "Missing or wrong bridge token" }); }
    if (req.method !== "POST") return send(405, { jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed" }, id: null });

    try {
      const body = await readBody(req);
      // Stateless: a fresh server and transport per request, so restarts and many tabs just work.
      const mcp = buildMcp(opts, store);
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      res.on("close", () => {
        void transport.close();
        void mcp.close();
      });
      await mcp.connect(transport);
      await transport.handleRequest(req, res, body);
    } catch (err) {
      if (!res.headersSent) send(400, { jsonrpc: "2.0", error: { code: -32700, message: (err as Error).message }, id: null });
    }
  });
}
