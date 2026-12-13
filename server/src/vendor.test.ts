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
