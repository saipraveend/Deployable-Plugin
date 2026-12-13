import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it, vi } from "vitest";
import { forwardable, usesPaidModel } from "./llm.js";

describe("the model relay and prompt caching", () => {
  const system = { role: "system", content: [{ type: "text", text: "the long system prompt", cache_control: { type: "ephemeral" } }] };
  const messages = [system, { role: "user", content: "go" }];

  it("forwards a system prompt marked for the cache exactly as it was given, with the reasoning effort", () => {
    const sent = { model: "anthropic/claude-haiku-5.5", stream: true, stream_options: { include_usage: true }, messages, reasoning: { effort: "medium" } };
    const r = forwardable(JSON.parse(JSON.stringify(sent)), ["anthropic/claude-haiku-5.5"]);
    expect(r.error).toBeUndefined();
    expect(r.body).toEqual(sent);
    expect(JSON.stringify(r.body!.messages)).toBe(JSON.stringify(messages));
  });

  it("forwards it for a free model too, and still drops what could spend money", () => {
    const r = forwardable({ model: "qwen/qwen3-coder:free", messages, cache_control: { type: "ephemeral", ttl: "1h" }, plugins: [{ id: "web" }], provider: { order: ["x"] } });
    expect(r.body!.messages).toEqual(messages);
    expect(Object.keys(r.body!).sort()).toEqual(["messages", "model"]);
  });
});

describe("the daily cap on paid model calls", () => {
  it("counts a request as paid when any of its models costs money, fallbacks included", () => {
    expect(usesPaidModel({ model: "qwen/qwen3-coder:free" })).toBe(false);
    expect(usesPaidModel({ model: "qwen/qwen3-coder:free", models: ["meta/llama:free"] })).toBe(false);
    expect(usesPaidModel({ model: "anthropic/claude-opus" })).toBe(true);
    expect(usesPaidModel({ model: "nonexistent/x:free", models: ["meta/llama:free", "anthropic/claude-opus"] })).toBe(true);
  });

  it("stops a paid model put among the fallbacks of a free one once the day's calls are used", async () => {
    const seen: unknown[] = [];
    const upstream = createServer((req, res) => {
      let b = "";
      req.on("data", (c) => (b += c)).on("end", () => {
        seen.push(JSON.parse(b));
        res.writeHead(200, { "content-type": "application/json" }).end("{}");
      });
    });
    await new Promise<void>((r) => upstream.listen(0, "127.0.0.1", r));
    // The upstream's address is read when the module loads: a fresh copy of it, with a fresh count of the day's calls.
    vi.stubEnv("DEPLOYABLE_MODEL_UPSTREAM", `http://127.0.0.1:${(upstream.address() as AddressInfo).port}/`);
    vi.stubEnv("BENCH_PAID_MODELS", "anthropic/claude-opus");
    vi.stubEnv("BENCH_PAID_DAILY_CALLS", "1");
    vi.resetModules();
    const { relayChat } = await import("./llm.js");
    const relay = createServer((req, res) => void relayChat(req, res, "key"));
    await new Promise<void>((r) => relay.listen(0, "127.0.0.1", r));
    const url = `http://127.0.0.1:${(relay.address() as AddressInfo).port}/`;
    const send = (body: object) => fetch(url, { method: "POST", body: JSON.stringify({ messages: [{ role: "user", content: "hi" }], ...body }) });
    const ask = (body: object) => send(body).then((r) => r.status);
    try {
      const hidden = { model: "nonexistent/x:free", models: ["anthropic/claude-opus"] };
      expect(await ask(hidden)).toBe(200);
      // Refused, and the reason names the paid fallback: "use free models" alone would puzzle someone who asked for one.
      const refused = await send(hidden);
      expect(refused.status).toBe(429);
      expect(((await refused.json()) as { error: { message: string } }).error.message).toMatch(/asks for a free model, but names one that costs money among its fallbacks \(models\)/);
      const paid = await send({ model: "anthropic/claude-opus" });
      expect(paid.status).toBe(429);
      expect(((await paid.json()) as { error: { message: string } }).error.message).not.toMatch(/fallbacks/);
      // Free models are not counted and not stopped.
      expect(await ask({ model: "nonexistent/x:free", models: ["meta/llama:free"] })).toBe(200);
      expect(seen).toHaveLength(2);
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
      await new Promise((r) => relay.close(r));
      await new Promise((r) => upstream.close(r));
    }
  });
});
