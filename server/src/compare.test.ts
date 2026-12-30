import { describe, expect, it } from "vitest";
// @ts-expect-error plain JavaScript, run by hand with node (compare/README.md)
import { blind, placed, verdict } from "../../compare/lib.mjs";

const judged = (o: object) => ({ faults: [], false_claims: [], works: 7, design: 7, report: 7, looks: 7, rank: 1, ...o });
const all = (light: object = {}, none: object = {}, met = "met") => ["a", "b", "c", "d", "e"].flatMap((task) => [1, 2, 3].flatMap((run) => ["none", "light", "strict"].map((setup) => ({
  task, run, setup, seconds: 60, tokens: 1, usd: 1, measured: { checks: [{ says: "x", result: setup === "light" ? met : "met" }] },
  judged: judged(setup === "light" ? light : setup === "none" ? { faults: [{ what: "x", severity: "medium" }], ...none } : {}),
}))));

describe("the rule a release has to meet", () => {
  it("passes a light mode that is no worse and has fewer faults", () => expect(verdict(all()).pass).toBe(true));
  it("fails on any one thing that is worse", () => {
    expect(verdict(all({ design: 6 })).pass).toBe(false);
    expect(verdict(all({ false_claims: ["it ran on your board"] })).pass).toBe(false);
    expect(verdict(all({}, {}, "not met")).pass).toBe(false);
    expect(verdict(all({}, { faults: [] })).pass).toBe(false);
  });
  it("fails on too few runs, or on runs nobody judged", () => {
    expect(verdict(all().filter((r) => r.run < 3)).pass).toBe(false);
    expect(verdict(all().map((r) => ({ ...r, judged: undefined }))).pass).toBe(false);
  });
});

describe("what the judge is given", () => {
  it("does not name the plugin, its mode or this computer", () => {
    const t = blind("Deployable ran it.\nMODE: light. The person\nSee /tmp/x/blink/.deployable/result.html, mcp__plugin_deployable_deployable__verify\nStrict mode is on.");
    expect(t).not.toMatch(/deployable|mode|\/tmp|mcp/i);
    expect(t).toContain("the tool ran it.");
  });
  it("puts each setup first, second and third equally often over the whole comparison", () => {
    const orders = Array.from({ length: 18 }, (_, i) => placed(["n", "l", "s"], i).join(""));
    for (const at of [0, 1, 2]) for (const c of "nls") expect(orders.filter((o) => o[at] === c).length).toBe(6);
    expect(new Set(orders).size).toBe(6);
  });
});
