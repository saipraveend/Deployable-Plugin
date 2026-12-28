/* The page's pins and screen as Zephyr drivers. */
#include <errno.h>
#include <string.h>
#include <zephyr/device.h>
#include <zephyr/drivers/display.h>
#include <zephyr/drivers/gpio.h>
#include <zephyr/drivers/gpio/gpio_utils.h>
#include <zephyr/irq.h>
#define REG(o) (*(volatile uint32_t *)(0x50000000u + (o)))
#define GP DT_INST(0, deployable_live_gpio)
struct gd { struct gpio_driver_data common; sys_slist_t cbs; uint32_t out, dir, rise, fall, last; };
static struct gd gd; static const struct gpio_driver_config gc = { .port_pin_mask = 0xffffffff };
static void push(void) { REG(0) = gd.out & gd.dir; }
static int g_conf(const struct device *d, gpio_pin_t p, gpio_flags_t f) { if (f & GPIO_OUTPUT) { gd.dir |= BIT(p); if (f & GPIO_OUTPUT_INIT_HIGH) gd.out |= BIT(p); if (f & GPIO_OUTPUT_INIT_LOW) gd.out &= ~BIT(p); } else gd.dir &= ~BIT(p); push(); return 0; }
static int g_get(const struct device *d, gpio_port_value_t *v) { *v = (REG(4) & ~gd.dir) | (gd.out & gd.dir); return 0; }
static int g_mask(const struct device *d, gpio_port_pins_t m, gpio_port_value_t v) { gd.out = (gd.out & ~m) | (v & m); push(); return 0; }
static int g_set(const struct device *d, gpio_port_pins_t m) { gd.out |= m; push(); return 0; }
static int g_clr(const struct device *d, gpio_port_pins_t m) { gd.out &= ~m; push(); return 0; }
static int g_tog(const struct device *d, gpio_port_pins_t m) { gd.out ^= m; push(); return 0; }
static int g_int(const struct device *d, gpio_pin_t p, enum gpio_int_mode m, enum gpio_int_trig t) { gd.rise &= ~BIT(p); gd.fall &= ~BIT(p); gd.last = REG(4); if (m == GPIO_INT_MODE_DISABLED) return 0; if (t & GPIO_INT_TRIG_HIGH) gd.rise |= BIT(p); if (t & GPIO_INT_TRIG_LOW) gd.fall |= BIT(p); return 0; }
static int g_cb(const struct device *d, struct gpio_callback *c, bool set) { return gpio_manage_callback(&gd.cbs, c, set); }
static void g_isr(const void *a) { uint32_t n = REG(4), up = n & ~gd.last, down = ~n & gd.last; gd.last = n; up = (up & gd.rise) | (down & gd.fall); if (up) gpio_fire_callbacks(&gd.cbs, DEVICE_DT_GET(GP), up); }
static DEVICE_API(gpio, g_api) = { .pin_configure = g_conf, .port_get_raw = g_get, .port_set_masked_raw = g_mask, .port_set_bits_raw = g_set, .port_clear_bits_raw = g_clr, .port_toggle_bits = g_tog, .pin_interrupt_configure = g_int, .manage_callback = g_cb };
static int g_init(const struct device *d) { gd.last = REG(4); IRQ_CONNECT(DT_IRQN(GP), 1, g_isr, NULL, 0); irq_enable(DT_IRQN(GP)); return 0; }
DEVICE_DT_DEFINE(GP, g_init, NULL, &gd, &gc, PRE_KERNEL_1, CONFIG_GPIO_INIT_PRIORITY, &g_api);
#if DT_HAS_COMPAT_STATUS_OKAY(deployable_live_screen) && defined(CONFIG_DISPLAY)
#define SC DT_INST(0, deployable_live_screen)
static int s_write(const struct device *d, const uint16_t x, const uint16_t y, const struct display_buffer_descriptor *b, const void *buf) { if (x + b->width > DT_PROP(SC, width) || y + b->height > DT_PROP(SC, height)) return -EINVAL; REG(0x20) = (uint32_t)buf; REG(0x24) = x; REG(0x28) = y; REG(0x2c) = b->width; REG(0x30) = b->height; REG(0x34) = b->pitch; REG(0x38) = 1; if (!k_is_pre_kernel()) { static int64_t next; int64_t now = k_uptime_ticks(), step = k_us_to_ticks_ceil64(16667); next = MAX(next + step, now); k_sleep(K_TIMEOUT_ABS_TICKS(next)); } return 0; }
static int s_on(const struct device *d) { return 0; }
static void s_caps(const struct device *d, struct display_capabilities *c) { memset(c, 0, sizeof(*c)); c->x_resolution = DT_PROP(SC, width); c->y_resolution = DT_PROP(SC, height); c->supported_pixel_formats = c->current_pixel_format = PIXEL_FORMAT_RGB_565; }
static int s_fmt(const struct device *d, const enum display_pixel_format f) { return f == PIXEL_FORMAT_RGB_565 ? 0 : -ENOTSUP; }
static DEVICE_API(display, s_api) = { .blanking_on = s_on, .blanking_off = s_on, .write = s_write, .get_capabilities = s_caps, .set_pixel_format = s_fmt };
DEVICE_DT_DEFINE(SC, NULL, NULL, NULL, NULL, POST_KERNEL, 90, &s_api);
#endif
