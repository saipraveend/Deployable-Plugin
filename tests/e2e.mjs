// Runs the plugin's server the way Claude Code does, on real toolchains. Usage: node tests/e2e.mjs [plugin folder]
// Correct firmware must pass, faulty firmware must fail, and a bare-metal program must keep time in both emulators.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const plugin = path.resolve(process.argv[2] ?? "plugin");
const root = mkdtempSync(path.join(os.tmpdir(), "deployable-e2e-"));
const results = [];
const check = (name, ok, detail) => { results.push(ok); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `\n${detail}`}`); };

async function session(name, work) {
  const cwd = path.join(root, name);
  mkdirSync(cwd);
  const client = new Client({ name: "e2e", version: "1" });
  try {
    const mcp = JSON.parse(readFileSync(path.join(plugin, ".mcp.json"), "utf8")).mcpServers.deployable;
    await client.connect(new StdioClientTransport({ command: mcp.command, args: mcp.args.map((a) => a.replace("${CLAUDE_PLUGIN_ROOT}", plugin)), cwd, env: { ...process.env, DEPLOYABLE_DOWNLOADS: "yes" }, stderr: "ignore" }));
    await work(async (tool, args) => {
      const r = await client.callTool({ name: tool, arguments: args }, undefined, { timeout: 15 * 60_000 });
      return { ok: !r.isError, text: r.content.map((c) => c.text).join("\n") };
    }, cwd, client);
  } catch (e) { check(name, false, String(e)); }
  await client.close();
}

const blink = (name, halfMs, board) => session(name, async (call, cwd) => {
  const plan = await call("plan", {
    folder: "blinky", request: "Blink the LED twice a second and print a counter once a second.",
    stated: ['S1 | "Blink the LED twice a second" | 2 Hz', 'S2 | "print a counter once a second" | 1 s'],
    values: [{ name: "BLINK_HZ", value: "2", unit: "Hz", from: "S1" }, { name: "COUNT_S", value: "1", unit: "s", from: "S2" }],
    requirements: [
      { title: "LED blinks", statement: "The LED blinks BLINK_HZ full cycles a second.", from: "S1", method: "simulate" },
      { title: "Counter", statement: "A counter is printed every COUNT_S.", from: "S2", method: "simulate" },
    ],
    ...board,
  });
  check(`${name}: the plan is accepted`, plan.ok, plan.text);
  const dir = path.join(cwd, "blinky");
  mkdirSync(path.join(dir, "src"));
  writeFileSync(path.join(dir, "CMakeLists.txt"), "cmake_minimum_required(VERSION 3.20.0)\nfind_package(Zephyr REQUIRED HINTS $ENV{ZEPHYR_BASE})\nproject(blinky)\ntarget_sources(app PRIVATE src/main.c)\n");
  writeFileSync(path.join(dir, "prj.conf"), "CONFIG_GPIO=y\nCONFIG_PRINTK=y\n");
  writeFileSync(path.join(dir, "src/main.c"), `#include <zephyr/kernel.h>
#include <zephyr/drivers/gpio.h>
static const struct gpio_dt_spec led = GPIO_DT_SPEC_GET(DT_ALIAS(led0), gpios);
int main(void)
{
	int64_t t = k_uptime_get();
	unsigned int n = 0;

	gpio_pin_configure_dt(&led, GPIO_OUTPUT_ACTIVE);
	for (unsigned int i = 0;; i++) {
		if (i % ${1000 / halfMs} == 0) {
			printk("count %u\\n", n++);
		}
		t += ${halfMs};
		k_sleep(K_TIMEOUT_ABS_MS(t));
		gpio_pin_toggle_dt(&led);
	}
}
`);
  const args = { seconds: 5, open: false, checks: [{ requirement: "R1", pin: "led0", measure: "period_ms", expect: 500 }, { requirement: "R2", line: "^count \\d+$", measure: "interval_ms", expect: 1000 }] };
  let v = await call("verify", args);
  if (/still running/.test(v.text)) v = await call("verify", args);
  const wanted = halfMs === 250 ? "pass" : "fail";
  check(`${name}: the blink is judged ${wanted}`, v.text.includes(`R1: ${wanted}, decided by rule`) && v.text.includes("R2: pass, decided by rule"), v.text);
  if (!board) return;
  check(`${name}: it builds for ${board.board}`, v.text.includes(`BUILD for ${board.board}: succeeded`), v.text);
  let page = await call("result_page", { open: false });
  for (let i = 0; i < 4 && /still (?:running|being made)/.test(page.text); i++) page = await call("result_page", { open: false });
  check(`${name}: the program can be tried on the page, and the checks pass there too`, /TRY IT: the page now runs/.test(v.text + page.text) && !/came out differently/.test(v.text + page.text) && existsSync(path.join(dir, ".deployable", "live.js")), v.text + page.text);
  const one = /^FIRMWARE FOR THE PERSON: (.+\.html)$/m.exec(v.text)?.[1], html = one ? readFileSync(one, "utf8") : "";
  check(`${name}: one page has the program to try, the firmware and what it takes on the chip`, html.includes("globalThis.DEPLOYABLE_LIVE = {") && html.includes('id="ld-go"') && /Program memory[\s\S]*Working memory/.test(html) && /For Nucleo G431RB/.test(html), `${one}\n${v.text}`);
  const stuck = await call("result_page", { stuck: "unknown" }), loading = /ON ANY COMPUTER: |- Windows: [\s\S]*- Mac: [\s\S]*- Linux: /;
  check(`${name}: what each kind of computer needs is said only where the person is stuck`, loading.test(stuck.text) && /one next step only/.test(stuck.text) && !loading.test(v.text + page.text), stuck.text);
  check(`${name}: Renode traces the chip's registers`, /The image wrote registers of: .*GPIO/.test(page.text), page.text);
});

// Light mode, the default: no plan. The figures decide, and nothing is asked of a requirement list.
const light = () => session("light", async (call, cwd) => {
  const dir = path.join(cwd, "blink");
  mkdirSync(dir);
  writeFileSync(path.join(dir, "blink.ino"), "void setup(){pinMode(13,OUTPUT);Serial.begin(9600);}\nvoid loop(){digitalWrite(13,HIGH);delay(250);digitalWrite(13,LOW);delay(250);}\n");
  const ask = (expect) => ({ project: "blink", seconds: 4, open: false, checks: [{ says: "twice a second", pin: "D13", measure: "period_ms", expect }], notChecked: [{ says: "over Wi-Fi", why: "Wi-Fi is not simulated" }] });
  const bad = await call("verify", ask(400));
  check("light: a wrong figure fails, and the page is not pushed", /FAILED \(1\)\n- twice a second:/.test(bad.text) && /no need to show it now/.test(bad.text) && /PASSED \(0\)/.test(bad.text), bad.text);
  const v = await call("verify", ask(500));
  check("light: no plan is wanted, and what was not checked is said", /PASSED \(1\)\n- twice a second:/.test(v.text) && /NOT CHECKED \(1\)\n- over Wi-Fi/.test(v.text) && /MODE: light/.test(v.text) && !/call plan|requirements? pass/.test(v.text), v.text);
  check("light: the reply ends with the END BLOCK, made from the record, and with no table", /\nEND BLOCK[^\n]*\n## Blink v1\.0: ready to try\nTested in simulation, not on a real board\.\n\n\*\*Next:\*\* open [^\n]*blink-v1\.0\.html[^\n]*\n\*\*Checks:\*\* 1 passed · 0 failed · 1 needs a real board \(over Wi-Fi\) *\n\*\*Keep:\*\* [^\n|]+$/.test(v.text), v.text);
});

const bareMetal = () => session("bare metal", async (call, cwd, client) => {
  const at = path.join(plugin, "skills/firmware");
  const skill = [path.join(at, "SKILL.md"), ...readdirSync(path.join(at, "references")).map((f) => path.join(at, "references", f))].map((f) => readFileSync(f, "utf8")).join("\n");
  const tools = (await client.listTools()).tools.map((t) => t.name);
  const lost = ["plan", "verify", "starter", "build", "simulate", "trace", "flash", "recording", "serial_capture", "requirement_link", "requirement_witness", "part_driver", "device_facts", "device_registers", "device_settings_check"].filter((t) => !tools.includes(t) || !new RegExp(`\\b${t}\\b`).test(skill));
  check("the skill and the server name the same tools", lost.length === 0, lost.join(", "));
  await call("starter", { board: "stm32f405-baremetal" });
  mkdirSync(path.join(cwd, "src"));
  writeFileSync(path.join(cwd, "src/main.c"), '#include <stdio.h>\n#include "board.h"\nint main(void)\n{\n\tboard_init();\n\tfor (unsigned n = 0;; n++) {\n\t\tprintf("count %u\\n", n);\n\t\tdelay_ms(500);\n\t}\n}\n');
  const built = await call("build", {});
  check("bare metal: it builds", built.ok, built.text);
  // 500 ms apart for 3 s: 6 lines, or 7 where the last falls on the end.
  for (const [engine, args] of [["renode", { machine: "platforms/cpus/stm32f4.repl", uart: "sysbus.usart1" }], ["qemu", { machine: "olimex-stm32-h405" }]]) {
    const r = await call("simulate", { engine, seconds: 3, ...args });
    const n = (r.text.match(/^(?:  \| )?count \d+$/gm) ?? []).length;
    check(`bare metal: ${engine} runs it in time`, r.ok && n >= 5 && n <= 7, `${n} lines\n${r.text}`);
  }
});

await Promise.all([bareMetal(), blink("correct-blink", 250, { board: "nucleo_g431rb", part: "STM32G431RB" })]);
// After the first, so that two sessions never install Zephyr at once.
await Promise.all([light(), blink("faulty-blink", 500), blink("a folder with spaces", 250)]);
const failed = results.filter((ok) => !ok).length;
console.log(`\n${results.length - failed} of ${results.length} passed`);
if (failed) console.log(`Projects kept in ${root}`); else rmSync(root, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
