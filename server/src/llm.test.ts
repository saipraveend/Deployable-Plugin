import { describe, expect, it } from "vitest";
import { forwardable } from "./llm.js";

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
