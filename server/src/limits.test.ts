import { describe, expect, it } from "vitest";
import { allowedPaidModels, forwardable, paidCallAllowed, paidCapMessage, paidDailyCalls, paidModels, relayBusy, relayBusyMessage, relayMaxBytes, relayPerMinute, relayTooLargeMessage } from "./llm.js";
import { QUERY_CHARS, shortQuery } from "./knowledge.js";

describe("the relay's limits say what they are, why, and what to do", () => {
  it("allows every paid model the owner lists, without cutting the list short", () => {
    const env = { BENCH_PAID_MODELS: "a/one, a/two, a/three, a/four, a/five, a/six:free, not a model" } as NodeJS.ProcessEnv;
    expect(paidModels(env)).toEqual(["a/one", "a/two", "a/three", "a/four", "a/five"]);
    expect(allowedPaidModels({ ...env, BENCH_STEP_MODELS: "review=b/strong" })).toHaveLength(6);
  });

  it("puts no limit on the number of messages in a conversation", () => {
    const messages = Array.from({ length: 500 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: "x" }));
    expect(forwardable({ model: "qwen/qwen3-coder:free", messages }).error).toBeUndefined();
    expect(forwardable({ model: "qwen/qwen3-coder:free", messages: [] }).error).toMatch(/no messages/);
  });

  it("reads each cap from the bench's environment, with the documented default", () => {
    expect([paidDailyCalls({}), relayPerMinute({}), relayMaxBytes({})]).toEqual([400, 40, 4 * 1024 * 1024]);
    expect([paidDailyCalls({ BENCH_PAID_DAILY_CALLS: "25" }), relayPerMinute({ BENCH_RELAY_PER_MINUTE: "300" }), relayMaxBytes({ BENCH_RELAY_MAX_MB: "8" })]).toEqual([25, 300, 8 * 1024 * 1024]);
    // Not a number, or empty: the default. Zero is raised to one, so a typing mistake cannot stop every request.
    expect([paidDailyCalls({ BENCH_PAID_DAILY_CALLS: "many" }), relayPerMinute({ BENCH_RELAY_PER_MINUTE: "" }), relayPerMinute({ BENCH_RELAY_PER_MINUTE: "0" })]).toEqual([400, 40, 1]);
  });

  it("stops at the owner's number of requests a minute and says when it is free again", () => {
    const env = { BENCH_RELAY_PER_MINUTE: "3" } as NodeJS.ProcessEnv;
    const t0 = 1_000_000_000;
    expect([relayBusy(env, t0), relayBusy(env, t0 + 1000), relayBusy(env, t0 + 2000)]).toEqual([0, 0, 0]);
    expect(relayBusy(env, t0 + 20_000)).toBe(40);
    expect(relayBusy(env, t0 + 61_000)).toBe(0);
  });

  it("stops paid calls at the owner's daily number and starts again the next day", () => {
    const env = { BENCH_PAID_DAILY_CALLS: "2" } as NodeJS.ProcessEnv;
    const day = new Date("2031-03-04T10:00:00Z");
    expect([paidCallAllowed(env, day), paidCallAllowed(env, day), paidCallAllowed(env, day)]).toEqual([true, true, false]);
    expect(paidCallAllowed(env, new Date("2031-03-05T00:00:01Z"))).toBe(true);
  });

  it("names the limit, the reason and the setting in each message", () => {
    expect(relayBusyMessage(40, 12)).toMatch(/at most 40 model requests a minute.*runaway loop.*12 s.*BENCH_RELAY_PER_MINUTE/);
    expect(relayTooLargeMessage(4 * 1024 * 1024)).toMatch(/larger than the 4 MB.*BENCH_RELAY_MAX_MB/);
    expect(paidCapMessage(400)).toMatch(/400 calls a day.*00:00 UTC.*free models.*BENCH_PAID_DAILY_CALLS/);
  });
});

describe("a long question to the knowledge search", () => {
  // The question a saved run was refused for ("Too big: expected string to have <=300 characters").
  const long = "How do I configure DMA2 for Stream 0 channel 3 carries SPI1 receive (peripheral to memory), stream 3 channel 3 carries SPI1 transmit (memory to peripheral), 16 bytes per transfer, memory increment on, peripheral increment off, transfer-complete interrupt on the receive stream, priority high, on the STM32F405RG? Show example code.";

  it("is shortened at a word instead of being refused", () => {
    expect(long.length).toBeGreaterThan(QUERY_CHARS);
    const q = shortQuery(long);
    expect(q.length).toBeLessThanOrEqual(QUERY_CHARS);
    expect(long.startsWith(q)).toBe(true);
    expect(long[q.length]).toMatch(/[\s,]/);
  });

  it("leaves a question of ordinary length as it is", () => {
    expect(shortQuery("  STM32G431RB  USART transmit configuration ")).toBe("STM32G431RB USART transmit configuration");
  });
});
