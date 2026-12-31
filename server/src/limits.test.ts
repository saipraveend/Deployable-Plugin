import { describe, expect, it } from "vitest";
import { QUERY_CHARS, shortQuery } from "./knowledge.js";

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
