import { describe, expect, it } from "vitest";
import { preprocess, vendorMeanings } from "./vendor.js";

const kept = (text: string, known: string[] = [], values?: Map<string, string>) => preprocess(text, new Set(known), values).split("\n").filter((l) => /VALUE/.test(l)).map((l) => l.trim());

describe("the lines of a driver header compiled for a chip", () => {
  it("follow a condition on a number the headers define", () => {
    const header = ["#define DAC_TRIG_BITS 4U", "#if (DAC_TRIG_BITS == 3U)", "#define VALUE 1", "#else", "#define VALUE 2", "#endif"].join("\n");
    expect(kept(header)).toEqual(["#define VALUE 2"]);
    // The number may come from the chip's own header, read before.
    const values = new Map<string, string>();
    const known = new Set<string>();
    preprocess("#define RTC_TAMP_NB 3U /*!< three tamper inputs */", known, values);
    expect(preprocess("#if (RTC_TAMP_NB > 2U)\n#define VALUE_3\n#elif (RTC_TAMP_NB == 2U)\n#define VALUE_2\n#endif", known, values).trim()).toBe("#define VALUE_3");
  });
  it("take what is known to decide what is not: a name not defined makes \"&&\" false whatever follows", () => {
    const header = ["#if defined(FOO) && (BAR > 1)", "#define VALUE 1", "#elif defined(BAZ)", "#define VALUE 2", "#else", "#define VALUE 3", "#endif"].join("\n");
    expect(kept(header, ["BAZ"])).toEqual(["#define VALUE 2"]);
    expect(kept("#if defined(BAZ) || (BAR > 1)\n#define VALUE 1\n#else\n#define VALUE 2\n#endif", ["BAZ"])).toEqual(["#define VALUE 1"]);
  });
  it("keep every branch a condition that cannot be worked out could choose", () => {
    const header = ["#if (UNKNOWN_SETTING == 3U)", "#define VALUE_A 1", "#elif defined(BAZ)", "#define VALUE_B 2", "#else", "#define VALUE_C 3", "#endif"].join("\n");
    expect(kept(header)).toEqual(["#define VALUE_A 1", "#define VALUE_C 3"]);
    expect(kept(header, ["BAZ"])).toEqual(["#define VALUE_A 1", "#define VALUE_B 2"]);
  });
  it("read C's operators and numbers, and run nothing", () => {
    expect(kept("#define W 0x10UL\n#if ((W << 1) == 32) && !(W & 0x01) && (W % 3 == 1) && (W / 4 >= 4) && (~0U > W) && (010 == 8)\n#define VALUE 1\n#endif")).toEqual(["#define VALUE 1"]);
    expect(kept("#define X (1)\n#if X ? 1 : 0\n#define VALUE 1\n#else\n#define VALUE 2\n#endif")).toEqual(["#define VALUE 1", "#define VALUE 2"]);
    expect(kept("#if process.exit(1)\n#define VALUE 1\n#endif")).toEqual(["#define VALUE 1"]);
  });
});

describe("values of a selection field", () => {
  it("are the variant's the chip compiles, where the variant is chosen by a number", () => {
    const cmsis = ["#define DAC_CR_TSEL1_Pos (2U)", "#define DAC_CR_TSEL1_Msk (0xFUL << DAC_CR_TSEL1_Pos)", "#define DAC_CR_TSEL1 DAC_CR_TSEL1_Msk", "#define DAC_CR_TSEL1_0 (0x1UL << DAC_CR_TSEL1_Pos)", "#define DAC_CR_TSEL1_1 (0x2UL << DAC_CR_TSEL1_Pos)", "#define DAC_TRIG_BITS 4U"].join("\n");
    const ll = [
      "#if (DAC_TRIG_BITS == 3U)",
      "#define LL_DAC_TRIG_EXT_TIM2_TRGO (DAC_CR_TSEL1_1) /*!< TIM2 TRGO, on the three-bit variant */",
      "#else",
      "#define LL_DAC_TRIG_EXT_TIM2_TRGO (DAC_CR_TSEL1_0) /*!< TIM2 TRGO, on the four-bit variant */",
      "#endif",
      "#define LL_DAC_TRIG_SOFTWARE 0x00000000UL /*!< Software trigger */",
      "/**",
      "  * @brief  Set the conversion trigger source.",
      "  * @param  DACx DAC instance",
      "  * @param  TriggerSource This parameter can be one of the following values:",
      "  *         @arg @ref LL_DAC_TRIG_SOFTWARE",
      "  *         @arg @ref LL_DAC_TRIG_EXT_TIM2_TRGO",
      "  * @retval None",
      "  */",
      "__STATIC_INLINE void LL_DAC_SetTriggerSource(DAC_TypeDef *DACx, uint32_t TriggerSource)",
      "{",
      "  MODIFY_REG(DACx->CR, DAC_CR_TSEL1, TriggerSource);",
      "}",
    ].join("\n");
    const m = vendorMeanings(cmsis, [ll]);
    expect(m.values.get("DAC_CR_TSEL1")?.map((v) => [v.name, v.value])).toEqual([["LL_DAC_TRIG_SOFTWARE", 0], ["LL_DAC_TRIG_EXT_TIM2_TRGO", 1]]);
  });
});

describe("a header's expressions", () => {
  it("are worked out by reading them, never run as code", async () => {
    const { evaluator: evaluate, parseDefines: defines } = await import("./vendor.js");
    const marker = "__deployable_vendor_test_ran";
    const e = evaluate(defines([
      "#define A_Pos (4U)",
      "#define A_Msk (0x7UL << A_Pos)",
      "#define HIGH (0xE0000000UL)",
      "#define HIGH_DOWN ((uint32_t)((HIGH >> 16U) | 0x1U))",
      `#define RUNS (globalThis.${marker} = 1)`,
      `#define CALLS (1)(2)`,
      "#define DEEP " + "(".repeat(50_000) + "1" + ")".repeat(50_000),
      "#define COMPARES (1 < 2)",
    ].join("\n")));
    expect(e("A_Msk")).toBe(0x70);
    // An unsigned value shifted down stays unsigned, as the compiler has it.
    expect(e("HIGH_DOWN")).toBe(0xe001);
    for (const name of ["RUNS", "CALLS", "DEEP", "COMPARES"]) expect(e(name)).toBeUndefined();
    expect((globalThis as Record<string, unknown>)[marker]).toBeUndefined();
  });

  it("shows a header's words without escape sequences or hidden characters", async () => {
    const { vendorDelays: delays } = await import("./vendor.js");
    const got = delays(["#define LL_ADC_DELAY_VREFINT_STAB_US (12U) /*!< Delay for \u001b[31mreference‮ voltage \u{E0041} stabilization */"]);
    expect(got).toHaveLength(1);
    expect(got[0]!.text).not.toMatch(/\u001b|‮|\u{E0041}/u);
    expect(got[0]!.text).toMatch(/^Delay for reference/);
  });
});
