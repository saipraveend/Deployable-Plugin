import type { IncomingMessage, ServerResponse } from "node:http";
import { Readable } from "node:stream";

/**
 * Model relay: lets the studio use an OpenRouter key kept on the bench, so nobody types or
 * stores a key in a browser. Reachable only with the bench token or a pass (checked by the
 * caller), and it forwards only requests for free models, so the key cannot be used to spend
 * money even if a pass leaks. The key comes from the environment (OPENROUTER_API_KEY) and is
 * never returned.
 */

const UPSTREAM = process.env.DEPLOYABLE_MODEL_UPSTREAM || "https://openrouter.ai/api/v1/chat/completions";

/** A whole number from the bench's environment within sensible bounds, or the default when it is unset or not a number. */
const envNumber = (value: string | undefined, fallback: number, min: number, max: number) => {
  const n = Number(value);
  return value !== undefined && value.trim() !== "" && Number.isFinite(n) ? Math.max(min, Math.min(max, Math.floor(n))) : fallback;
};
/**
 * The largest model request relayed, in megabytes: BENCH_RELAY_MAX_MB, 4 unless set. A request is the whole
 * conversation as text; at about four characters a token, 4 MB is about a million tokens, as much as the largest
 * context any relayed model takes today. It stops the bench holding an endless upload in memory.
 */
export const relayMaxBytes = (env: NodeJS.ProcessEnv = process.env) => envNumber(env.BENCH_RELAY_MAX_MB, 4, 1, 64) * 1024 * 1024;
/**
 * A brake on the whole bench against a runaway loop: model requests relayed a minute, BENCH_RELAY_PER_MINUTE, 40
 * unless set. One run asks about once a minute (24 requests in 24 minutes in the longest saved run), so 40 is
 * many people at once; a bench with more people on it raises the number.
 */
export const relayPerMinute = (env: NodeJS.ProcessEnv = process.env) => envNumber(env.BENCH_RELAY_PER_MINUTE, 40, 1, 100_000);
/** Paid model calls a day, BENCH_PAID_DAILY_CALLS, 400 unless set: the bench owner's cap on what pass holders can spend. */
export const paidDailyCalls = (env: NodeJS.ProcessEnv = process.env) => envNumber(env.BENCH_PAID_DAILY_CALLS, 400, 1, 100_000);
let window = { start: 0, count: 0 };
/** Counts a relayed request; once the minute's allowance is used, the seconds until it is free again (0: go ahead). */
export function relayBusy(env: NodeJS.ProcessEnv = process.env, now = Date.now()): number {
  if (now - window.start > 60_000) window = { start: now, count: 0 };
  return ++window.count > relayPerMinute(env) ? Math.max(1, Math.ceil((window.start + 60_000 - now) / 1000)) : 0;
}

export const isFreeModel = (model: unknown) => typeof model === "string" && /^[\w.-]+\/[\w.:-]+:free$/.test(model);

/**
 * Whether a request can end up on a model that costs money: its model, or any of its fallbacks, is not free. The
 * upstream moves to a fallback when the first model fails or is busy (free ones often are), so a paid fallback behind a
 * free model is a paid call, and counts against the day's allowance like one.
 */
export const usesPaidModel = (body: { model?: unknown; models?: unknown }) =>
  !isFreeModel(body.model) || (Array.isArray(body.models) && body.models.some((m) => !isFreeModel(m)));

/**
 * Models that cost money, which the bench's owner has chosen to allow with their own key: exact ids in
 * BENCH_PAID_MODELS, separated by commas. None unless set; every model the owner lists is allowed (the list is
 * the owner's own choice, so it is not cut short). Everyone who holds a pass to this bench can then spend on
 * these models, so the number of such calls a day is capped (BENCH_PAID_DAILY_CALLS, 400).
 */
export function paidModels(env: NodeJS.ProcessEnv = process.env): string[] {
  return (env.BENCH_PAID_MODELS ?? "").split(",").map((m) => m.trim()).filter((m) => /^[\w.-]+\/[\w.:-]+$/.test(m) && !isFreeModel(m));
}
/** The steps of a project that call a model, as the studio names them. */
export const MODEL_STEPS = ["questions", "requirements", "second-look", "design", "code", "fix", "fix-again", "review"] as const;

/**
 * A model for particular steps, where the bench's owner wants one: BENCH_STEP_MODELS, as step=model pairs
 * separated by commas ("review=vendor/strong-model,code=vendor/strong-model"). A stronger model where it earns
 * its price (the review of the code, the code itself, a failure that came back) and the usual one for the rest
 * keeps a run's cost close to the cheap model's. Steps not named use BENCH_PAID_MODELS, or free models.
 */
export function stepModels(env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const out: Record<string, string> = {};
  for (const pair of (env.BENCH_STEP_MODELS ?? "").split(",")) {
    const [step, model] = pair.split("=").map((x) => x.trim());
    if (!step || !model || !(MODEL_STEPS as readonly string[]).includes(step) || !/^[\w.-]+\/[\w.:-]+$/.test(model)) continue;
    out[step] = model;
  }
  return out;
}

/** Every model that costs money which this bench relays: the general list and those chosen for steps. */
export function allowedPaidModels(env: NodeJS.ProcessEnv = process.env): string[] {
  return [...new Set([...paidModels(env), ...Object.values(stepModels(env)).filter((m) => !isFreeModel(m))])];
}

const allowedModel = (model: unknown, paid: string[]) => isFreeModel(model) || (typeof model === "string" && paid.includes(model));

const paidCalls = { day: "", n: 0 };
/** Counts a call to a paid model; false once the day's allowance is used. */
export function paidCallAllowed(env: NodeJS.ProcessEnv = process.env, now = new Date()): boolean {
  const day = now.toISOString().slice(0, 10);
  if (paidCalls.day !== day) { paidCalls.day = day; paidCalls.n = 0; }
  if (paidCalls.n >= paidDailyCalls(env)) return false;
  paidCalls.n++;
  return true;
}

/**
 * The fields of a chat request that are forwarded. Anything else is dropped: the upstream accepts fields that cost
 * money whatever the model (paid plugins such as web search, routing to other models or providers), and the key
 * must not be usable to spend, even by someone who holds a pass.
 *
 * `messages` are forwarded exactly as given, so a text part marked for the upstream's prompt cache
 * (`cache_control` on a part of the system message) reaches it unchanged; the marker lowers what a paid model's
 * repeated prompt costs and cannot raise spending beyond the prompt itself. The reply, with its usage block
 * (cached and reasoning token counts), is passed back as it comes.
 */
const FORWARDED = new Set(["model", "messages", "stream", "stream_options", "temperature", "top_p", "top_k", "max_tokens", "max_completion_tokens", "stop", "seed", "frequency_penalty", "presence_penalty", "repetition_penalty", "response_format", "tools", "tool_choice", "parallel_tool_calls", "reasoning", "usage", "user"]);

/** The request as it is sent on: only the allowed fields, and only free models, also among any fallbacks. */
export function forwardable(body: Record<string, unknown>, paid: string[] = allowedPaidModels()): { body?: Record<string, unknown>; error?: string } {
  if (!allowedModel(body.model, paid)) return { error: paid.length ? `This bench relays free models (ids ending in :free) and ${paid.join(", ")} only.` : "This bench relays free models only (model ids ending in :free)." };
  // A list of fallback models may only name allowed ones.
  if (body.models !== undefined) {
    if (!Array.isArray(body.models) || !body.models.every((m) => allowedModel(m, paid))) return { error: "Fallback models must all be free models (ids ending in :free) or models this bench allows." };
  }
  // No limit on the number of messages: a long conversation is bounded by the size of the request, not by its turns.
  if (!Array.isArray(body.messages) || body.messages.length === 0) return { error: "The request carries no messages: there is nothing to ask the model." };
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(body)) if (FORWARDED.has(k)) out[k] = v;
  if (Array.isArray(body.models)) out.models = body.models;
  return { body: out };
}

/** What a person reads when a limit of the relay stops a request: the limit, why it is there, and what to do. */
export const relayBusyMessage = (perMinute: number, waitS: number) =>
  `This bench relays at most ${perMinute} model requests a minute for everyone using it (a brake against a runaway loop), and that many were made in the last minute. It is free again in ${waitS} s; the studio waits and asks again by itself. The bench's owner can raise the number with BENCH_RELAY_PER_MINUTE.`;
export const relayTooLargeMessage = (maxBytes: number) =>
  `This request to the model is larger than the ${maxBytes / 1048576} MB this bench relays (the whole conversation and the project are sent each time). Start a new project, or remove large files from this one; the bench's owner can raise the size with BENCH_RELAY_MAX_MB.`;
/** `fallback`: the request asked for a free model, and only a paid one among its fallbacks made it a paid call. */
export const paidCapMessage = (perDay: number, fallback = false) =>
  `This bench's owner allows ${perDay} calls a day to models that cost money, and today's are used up. The count starts again at 00:00 UTC. Until then, wait or use free models${fallback ? " only: this request asks for a free model, but names one that costs money among its fallbacks (models), which makes it a paid call, so leave that one out" : ""}; the owner can raise the number with BENCH_PAID_DAILY_CALLS in the bench's .env.`;

export async function relayChat(req: IncomingMessage, res: ServerResponse, key: string, studio?: string): Promise<void> {
  const fail = (status: number, message: string) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: { message } }));
  };
  if (req.method !== "POST") return fail(405, "Method not allowed");

  const wait = relayBusy();
  if (wait) {
    res.setHeader("retry-after", String(wait));
    return fail(429, relayBusyMessage(relayPerMinute(), wait));
  }
  const maxBody = relayMaxBytes();

  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > maxBody) return fail(413, relayTooLargeMessage(maxBody));
    chunks.push(c as Buffer);
  }
  let body: { model?: unknown; [k: string]: unknown };
  try {
    body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return fail(400, "Body must be JSON");
  }
  const checked = forwardable(body);
  if (!checked.body) return fail(403, checked.error ?? "Not allowed.");
  if (usesPaidModel(checked.body) && !paidCallAllowed()) return fail(429, paidCapMessage(paidDailyCalls(), isFreeModel(checked.body.model)));
  body = checked.body;

  const abort = new AbortController();
  res.on("close", () => abort.abort());
  let up: Response;
  try {
    up = await fetch(UPSTREAM, {
      method: "POST",
      signal: abort.signal,
      headers: {
        authorization: `Bearer ${key}`,
        "content-type": "application/json",
        ...(studio ? { "http-referer": studio } : {}),
        "x-title": "Deployable",
      },
      body: JSON.stringify(body),
    });
  } catch (err) {
    if (abort.signal.aborted) return;
    return fail(502, `Could not reach OpenRouter: ${(err as Error).message}`);
  }
  const pass: Record<string, string> = { "content-type": up.headers.get("content-type") ?? "application/json", "cache-control": "no-store" };
  for (const h of ["retry-after", "x-ratelimit-reset", "x-ratelimit-remaining"]) {
    const v = up.headers.get(h);
    if (v) pass[h] = v;
  }
  res.writeHead(up.status, pass);
  if (!up.body) return void res.end();
  Readable.fromWeb(up.body as import("node:stream/web").ReadableStream).on("error", () => res.end()).pipe(res);
}
