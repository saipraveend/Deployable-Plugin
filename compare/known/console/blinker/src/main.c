#include <stdlib.h>
#include <string.h>
#include <zephyr/drivers/gpio.h>
#include <zephyr/drivers/uart.h>
#include <zephyr/kernel.h>

static const struct gpio_dt_spec led = GPIO_DT_SPEC_GET(DT_ALIAS(led0), gpios);
static const struct gpio_dt_spec button = GPIO_DT_SPEC_GET(DT_ALIAS(sw0), gpios);
static const struct device *const uart = DEVICE_DT_GET(DT_CHOSEN(zephyr_console));
K_MSGQ_DEFINE(lines, 32, 8, 1);
static struct gpio_callback cb;
static int rate = 1000;
static bool running = true;

static void blink(struct k_timer *t) { gpio_pin_toggle_dt(&led); }
K_TIMER_DEFINE(timer, blink, NULL);

static void apply(void)
{
	gpio_pin_set_dt(&led, running);
	if (running) {
		k_timer_start(&timer, K_USEC(rate * 500), K_USEC(rate * 500));
	} else {
		k_timer_stop(&timer);
	}
}

static void settled(struct k_work *w)
{
	static int before;
	int now = gpio_pin_get_dt(&button);

	if (now && !before) {
		running = !running;
		apply();
	}
	before = now;
}
K_WORK_DELAYABLE_DEFINE(debounce, settled);
static void edge(const struct device *d, struct gpio_callback *c, uint32_t p) { k_work_reschedule(&debounce, K_MSEC(20)); }

static void rx(const struct device *d, void *u)
{
	static char line[32];
	static size_t n;
	uint8_t c;

	uart_irq_update(d);
	while (uart_irq_rx_ready(d) && uart_fifo_read(d, &c, 1) == 1) {
		if (c != '\r' && c != '\n') {
			if (n < sizeof(line) - 1) {
				line[n++] = c;
			}
		} else if (n) {
			line[n] = 0;
			k_msgq_put(&lines, line, K_NO_WAIT);
			n = 0;
		}
	}
}

int main(void)
{
	char line[32];

	gpio_pin_configure_dt(&led, GPIO_OUTPUT_INACTIVE);
	gpio_pin_configure_dt(&button, GPIO_INPUT);
	gpio_pin_interrupt_configure_dt(&button, GPIO_INT_EDGE_BOTH);
	gpio_init_callback(&cb, edge, BIT(button.pin));
	gpio_add_callback(button.port, &cb);
	uart_irq_callback_user_data_set(uart, rx, NULL);
	uart_irq_rx_enable(uart);
	apply();
	while (k_msgq_get(&lines, line, K_FOREVER) == 0) {
		if (strncmp(line, "rate ", 5) == 0) {
			char *end;
			long v = strtol(line + 5, &end, 10);

			if (end == line + 5 || *end || v < 100 || v > 5000) {
				printk("ERR\n");
				continue;
			}
			rate = v;
			if (running) {
				apply();
			}
		} else if (strcmp(line, "stop") == 0 || strcmp(line, "start") == 0) {
			running = line[2] == 'a';
			apply();
		} else if (strcmp(line, "status") == 0) {
			printk("rate=%d %s\n", rate, running ? "running" : "stopped");
			continue;
		} else {
			printk("ERR\n");
			continue;
		}
		printk("OK\n");
	}
	return 0;
}
