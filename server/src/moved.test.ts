import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { declaredNow, movedIn, movedText, plainRst, settingsNear, stoppedAt } from "./moved.js";

/** A small Zephyr with what the lookup reads: its release, two migration guides, release notes, a few headers and settings. */
let base: string;
const put = (file: string, text: string) => { const f = path.join(base, file); mkdirSync(path.dirname(f), { recursive: true }); writeFileSync(f, text); };
beforeAll(() => {
  base = path.join(mkdtempSync(path.join(tmpdir(), "deployable-moved-")), "zephyr");
  // A library beside the tree, with settings of its own.
  put("../modules/lib/gui/lvgl/Kconfig", "menu \"LVGL configuration\"\nconfig LV_USE_LABEL\n\tbool \"Label\"\nconfig LV_FONT_MONTSERRAT_14\n\tbool \"14\"\nendmenu\n");
  put("../modules/hal/st/zephyr/Kconfig", "config HAL_ST_THING\n\tbool \"x\"\n");
  put("../modules/hal/st/sensor/deep/Kconfig", "config NOT_READ_THING\n\tbool \"x\"\n");
  put("VERSION", "VERSION_MAJOR = 4\nVERSION_MINOR = 5\nPATCHLEVEL = 1\n");
  put("doc/releases/migration-guide-4.5.rst", `:orphan:

Migration guide to Zephyr v4.5.0
################################

Device Drivers and Devicetree
*****************************

Serial
======

* The return type of :c:func:\`uart_irq_update\` is now \`\`void\`\` instead of \`\`int\`\`.
  (:github:\`1234\`)

* The \`\`brcm,aux-uart\`\` binding has been removed.

Bluetooth HCI
=============

* The driver's \`\`close()\`\` documents its contract: call :c:func:\`bt_hci_send\` on an open transport only, to bind it.

State Machine Framework
=======================

* :c:func:\`smf_set_handled\` has been removed.
* State run actions now return an :c:enum:\`smf_state_result\` value.

CAN
===

* Removed :kconfig:option:\`CONFIG_CAN_MAX_FILTER\`. It is replaced by the following:

  * :kconfig:option:\`CONFIG_CAN_LOOPBACK_MAX_FILTERS\` for the loopback driver
  * :kconfig:option:\`CONFIG_CAN_MCAN_MAX_FILTERS\` for MCAN

* Names of partitions:

  +------------------------------+-----------------------+
  | :c:macro:\`FIXED_PARTITION_ID\` | :c:macro:\`PARTITION_ID\` |
  +------------------------------+-----------------------+
`);
  put("doc/releases/migration-guide-4.2.rst", `Networking
**********

* The API signature of \`\`net_mgmt\`\` event handler :c:type:\`net_mgmt_event_handler_t\` has changed: the event is a \`\`uint64_t\`\`.
* :c:func:\`uart_irq_update\` was documented.
`);
  put("doc/releases/release-notes-4.4.rst", `Zephyr 4.4.0
############

Removed APIs and options
========================

* Bluetooth

  * Host

    * \`\`BT_LE_ADV_CONN\`\` was removed: use :c:macro:\`BT_LE_ADV_CONN_FAST_1\`

New APIs and options
====================

* :c:func:\`smf_new_thing\`
`);
  put("include/zephyr/kernel.h", "#ifndef K_H_\n#define K_H_\n#endif\n");
  put("include/zephyr/drivers/gpio.h", "");
  put("include/zephyr/posix/sys/socket.h", "#ifndef S_H_\n#define S_H_\nint socket(int family, int type, int proto);\nint bind(int s, const struct sockaddr *a, socklen_t l);\n#endif\n");
  put("include/zephyr/posix/poll.h", "#define pollfd zsock_pollfd\n#define POLLIN ZSOCK_POLLIN\n");
  put("include/zephyr/net/net_compat.h", "#define socket zsock_socket\n");
  put("include/zephyr/bluetooth/conn.h", `#if defined(CONFIG_BT_CONN)
struct bt_conn_cb {
	/** Called at the end. */
	void (*disconnected)(struct bt_conn *conn, uint8_t reason);
	uint8_t flags : 3;
	struct { int a; } inner;
	char name[8];
};
int bt_conn_disconnect(struct bt_conn *conn, uint8_t reason);
#endif
#ifdef CONFIG_X
int either(void);
#else
static inline int either(void) { return 0; }
#endif
enum bt_state {
	BT_STATE_UP, /* it runs */
	BT_STATE_DOWN = 4,
};
typedef void (*bt_ready_cb_t)(int err);
`);
  put("subsys/x/Kconfig", "config ZVFS_FDTABLE\n\tbool\nmenuconfig NET_DHCPV4\n\tbool\nconfig PWM\n\tbool\nconfig BT\n\tbool\n");
  put("tests/x/Kconfig", "config FDTABLE_TEST\n\tbool\n");
  put("dts/bindings/usb/zephyr,hid-device.yaml", "description: HID\n\ncompatible: \"zephyr,hid-device\"\n\nproperties:\n  label:\n    type: string\n  in-report-size:\n    type: int\n    required: true\n");
});
afterAll(() => rmSync(path.dirname(base), { recursive: true, force: true }));

describe("the names a failed build stopped at", () => {
  it("are read from the compiler's, the linker's, Kconfig's and the devicetree's own words, each once", () => {
    const names = stoppedAt([
      "src/main.c:3:5: error: implicit declaration of function 'socket'; did you mean 'socklen_t'? [-Wimplicit-function-declaration]",
      "src/main.c:4:5: error: implicit declaration of function ‘socket’",
      "src/main.c:9:9: error: 'BT_LE_ADV_CONN' undeclared (first use in this function)",
      "src/main.c:9:9: error: unknown type name 'kscan_callback_t'",
      "src/main.c:9:9: error: array type has incomplete element type 'struct pollfd'",
      "src/main.c:9:9: error: 'struct spi_config' has no member named 'cs_gpios'",
      "src/main.c:9:9: error: too few arguments to function 'mqtt_disconnect'",
      "src/main.c:9:9: error: passing argument 2 of 'net_mgmt_init_event_callback' from incompatible pointer type",
      "net_mgmt.h:263:60: note: expected 'net_mgmt_event_handler_t' {aka 'void (*)(int)'} but argument is of type 'void (*)(char)'",
      "src/main.c:2:10: fatal error: drivers/gpio.h: No such file or directory",
      "/ld.bfd: main.c:(.text+0x2): undefined reference to `adc_read'",
      "prj.conf:4: warning: attempt to assign the value 'y' to the undefined symbol FDTABLE",
      "devicetree error: 'interface-name' appears in /hid in a.dts.pre, but is not declared in 'properties:' in b.yaml",
    ].join("\n"));
    expect(names.map((x) => x.name)).toEqual(["socket", "BT_LE_ADV_CONN", "kscan_callback_t", "pollfd", "cs_gpios", "mqtt_disconnect", "net_mgmt_init_event_callback", "net_mgmt_event_handler_t", "drivers/gpio.h", "adc_read", "CONFIG_FDTABLE", "interface-name"]);
    expect(names[4]).toEqual({ name: "cs_gpios", also: "spi_config", kind: "member" });
  });
  it("include the call whose value is gone, which only the line of code shows", () => {
    expect(stoppedAt("src/main.c:20:16: error: void value not ignored as it ought to be\n   20 |         while (uart_irq_update(dev) && uart_irq_rx_ready(dev)) {\n      |                ^~~~~~~~~~~~~~~").map((x) => x.name)).toEqual(["uart_irq_update"]);
  });
  it("leave out what stands for a device or a name of the board, which is said in other words", () => {
    expect(stoppedAt("a.c:1:1: error: '__device_dts_ord_DT_N_ALIAS_x_ORD' undeclared\na.c:1:1: error: 'DT_N_ALIAS_led9_P_gpios' undeclared\nld: undefined reference to `__device_dts_ord_41'")).toEqual([]);
  });
});

describe("what Zephyr's own documents say of a name", () => {
  it("comes from the newest release's guide first, without its links and issue numbers", () => {
    const found = movedIn(base, "uart_irq_update");
    expect(found.map((x) => x.release)).toEqual(["4.5", "4.2"]);
    expect(found[0]).toEqual({ release: "4.5", section: "Serial", text: "The return type of uart_irq_update() is now void instead of int." });
  });
  it("is the row of a table, the points a setting was split into, and what release notes list as removed", () => {
    expect(movedIn(base, "FIXED_PARTITION_ID")[0]!.text).toContain("FIXED_PARTITION_ID -> PARTITION_ID.");
    expect(movedIn(base, "CONFIG_CAN_MAX_FILTER")[0]!.text).toContain("CONFIG_CAN_MCAN_MAX_FILTERS for MCAN");
    expect(movedIn(base, "BT_LE_ADV_CONN")[0]).toEqual({ release: "4.4", section: "Bluetooth, Host", text: "BT_LE_ADV_CONN was removed: use BT_LE_ADV_CONN_FAST_1", gone: "removed" });
    expect(movedIn(base, "smf_new_thing")).toEqual([]);
  });
  it("goes on to the next point where the first says no more than that it was removed", () => {
    expect(movedIn(base, "smf_set_handled")[0]!.text).toBe("smf_set_handled() has been removed. State run actions now return an smf_state_result value.");
  });
  it("is not taken from a sentence that merely uses the word", () => {
    expect(movedIn(base, "bind")).toEqual([]);
    expect(movedIn(base, "close")).toHaveLength(1);
    expect(movedIn(base, "led")).toEqual([]);
  });
  it("is read afresh where an update put another release in the same folder", () => {
    expect(movedIn(base, "gone_later")).toEqual([]);
    put("doc/releases/migration-guide-4.6.rst", "Kernel\n******\n\n* :c:func:`gone_later` has been removed, use another.\n");
    put("VERSION", "VERSION_MAJOR = 4\nVERSION_MINOR = 6\nPATCHLEVEL = 0\n");
    expect(movedIn(base, "gone_later")[0]!.release).toBe("4.6");
    rmSync(path.join(base, "doc/releases/migration-guide-4.6.rst"));
    put("VERSION", "VERSION_MAJOR = 4\nVERSION_MINOR = 5\nPATCHLEVEL = 1\n");
  });
  it("is plain text", () => {
    expect(plainRst("Use :c:func:`k_sleep()` or :ref:`a guide <x-y>`, see `the site <https://a.b>`__ (:github:`12`, :github:`13`).")).toBe("Use k_sleep() or a guide, see the site.");
  });
});

describe("what the tree itself says of a name", () => {
  const says = (...names: Parameters<typeof declaredNow>[1]) => declaredNow(base, names).lines.join("\n");
  it("is the header that declares it, and what a POSIX one needs", () => {
    const text = says({ name: "socket", kind: "call" }, { name: "bind", kind: "call" }, { name: "pollfd", kind: "struct" }, { name: "POLLIN", kind: "value" }, { name: "my_own", kind: "call" });
    expect(text).toBe("This Zephyr declares socket, bind in <zephyr/posix/sys/socket.h> with CONFIG_POSIX_API=y; pollfd, POLLIN in <zephyr/posix/poll.h> with CONFIG_POSIX_API=y. The program includes those headers and prj.conf sets what is named with it, for them to be known.");
  });
  it("is the setting a declaration is compiled with, and none where there is one without it", () => {
    expect(says({ name: "bt_conn_disconnect", kind: "call" })).toContain("<zephyr/bluetooth/conn.h> with CONFIG_BT_CONN=y.");
    expect(says({ name: "either", kind: "call" })).toBe("This Zephyr declares either in <zephyr/bluetooth/conn.h>. The program includes that header, for it to be known.");
    expect(says({ name: "BT_STATE_UP", kind: "value" }, { name: "BT_STATE_DOWN", kind: "value" }, { name: "bt_ready_cb_t", kind: "type" })).toContain("BT_STATE_UP, BT_STATE_DOWN, bt_ready_cb_t in <zephyr/bluetooth/conn.h>.");
  });
  it("is what a struct has now", () => {
    expect(says({ name: "connected_cb", also: "bt_conn_cb", kind: "member" })).toBe("struct bt_conn_cb has no connected_cb in this Zephyr. It has: disconnected, flags, inner, name (<zephyr/bluetooth/conn.h>).");
  });
  it("is the settings of nearly that name, from Zephyr's own parts and not its tests", () => {
    expect(settingsNear(base, "FDTABLE")).toEqual(["ZVFS_FDTABLE"]);
    expect(settingsNear(base, "NET_DHCP4")).toEqual(["NET_DHCPV4"]);
    expect(settingsNear(base, "PWN")).toEqual(["PWM"]);
    expect(settingsNear(base, "SOMETHING_ELSE")).toEqual([]);
  });
  it("is those of a library fetched beside the tree as well", () => {
    expect(settingsNear(base, "LV_FONT_MONTSERAT_14")).toEqual(["LV_FONT_MONTSERRAT_14"]);
    expect(settingsNear(base, "HAL_ST_THINGS")).toEqual(["HAL_ST_THING"]);
    expect(settingsNear(base, "NOT_READ_THINGS")).toEqual([]);
  });
});

describe("what a failed build is told of the names it stopped at", () => {
  it("says the header of a name that is still there, and quotes the guide for one that changed", () => {
    const text = movedText(base, "a.c:1:1: error: implicit declaration of function 'socket'\na.c:2:1: error: implicit declaration of function 'uart_irq_update'\na.c:3:1: error: implicit declaration of function 'my_own'");
    expect(text.split("\n")).toEqual([
      expect.stringMatching(/^This Zephyr declares socket in <zephyr\/posix\/sys\/socket\.h> with CONFIG_POSIX_API=y\./),
      "Zephyr 4.5 changed uart_irq_update. Its migration guide (Serial): The return type of uart_irq_update() is now void instead of int.",
    ]);
  });
  it("says where the headers of an old project are now", () => {
    expect(movedText(base, "a.c:1:10: fatal error: drivers/gpio.h: No such file or directory")).toBe("The header <drivers/gpio.h> is <zephyr/drivers/gpio.h> in this Zephyr, as all of its headers are: put zephyr/ in front of each.");
    expect(movedText(base, "a.c:1:10: fatal error: zephyr.h: No such file or directory")).toContain("<zephyr/kernel.h>");
  });
  it("says what a devicetree node can be given", () => {
    const binding = path.join(base, "dts/bindings/usb/zephyr,hid-device.yaml");
    expect(movedText(base, `devicetree error: 'interface-name' appears in /hid_dev_0 in /b/zephyr.dts.pre, but is not declared in 'properties:' in ${binding}`)).toBe("/hid_dev_0 cannot be given interface-name: what is described for it (zephyr,hid-device.yaml) has label, in-report-size.");
  });
  it("is nothing where the tree says nothing, and without a tree", () => {
    expect(movedText(base, "a.c:3:1: error: implicit declaration of function 'my_own'")).toBe("");
    expect(movedText(base, "a.c:3:1: error: expected ';' before '}' token")).toBe("");
    expect(movedText(undefined, "a.c:1:1: error: implicit declaration of function 'socket'")).toBe("");
  });
});
