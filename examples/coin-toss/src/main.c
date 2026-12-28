/*
 * Coin toss for the Arduino GIGA R1 WiFi with the GIGA Display Shield.
 *
 * Press the board's button (marked BOOT0) or tap the screen: the coin flies up, turning, lands,
 * bounces and settles on heads or tails. The hardware random number generator decides which,
 * before the coin leaves the table; the screen keeps count.
 */
#include <math.h>
#include <zephyr/device.h>
#include <zephyr/drivers/display.h>
#include <zephyr/drivers/gpio.h>
#include <zephyr/input/input.h>
#include <zephyr/kernel.h>
#include <zephyr/random/random.h>

#include "coin.h"
#include "text.h"

#define PI_F        3.14159265f
#define DEBOUNCE_MS 20
#define SIM_FRAME_MS 16

#define REST_X      240.0f
#define REST_Y      430.0f	/* the coin's centre when it lies on the table */
#define REST_RADIUS 150.0f
#define RISE        250.0f	/* how far up the screen it flies */
#define GROW        0.18f	/* how much nearer, so larger, it is at the top */

#define FLIGHT_MS   1300
#define BOUNCE_1_MS 320
#define BOUNCE_2_MS 180
#define TOSS_MS     (FLIGHT_MS + BOUNCE_1_MS + BOUNCE_2_MS)

#define RGB(r, g, b) (((r) >> 3) << 11 | ((g) >> 2) << 5 | (b) >> 3)
#define TABLE RGB(28, 74, 84)
#define CREAM RGB(250, 243, 224)
#define SAND  RGB(170, 200, 196)

static const struct gpio_dt_spec button = GPIO_DT_SPEC_GET(DT_ALIAS(sw0), gpios);
static const struct device *const screen = DEVICE_DT_GET(DT_CHOSEN(zephyr_display));

/* ---- Two frames: one on the screen, one being drawn ---- */

#if DT_NODE_EXISTS(DT_NODELABEL(sdram1))
#define FRAME_MEMORY Z_GENERIC_SECTION(SDRAM1)
#else
#define FRAME_MEMORY
#endif
static uint16_t frames[2][SCREEN_W * SCREEN_H] FRAME_MEMORY __aligned(32);
static int back;
static int used_top[2], used_bottom[2] = {SCREEN_H, SCREEN_H};	/* rows to wipe before drawing again */

static int heads_count, tails_count;

static void show(void)
{
	const struct display_buffer_descriptor whole = {
		.buf_size = sizeof(frames[0]),
		.width = SCREEN_W,
		.height = SCREEN_H,
		.pitch = SCREEN_W,
	};

	/* On the board this returns when the screen has taken the frame, so nothing tears. */
	(void)display_write(screen, 0, 0, &whole, frames[back]);
	back ^= 1;
}

/* One picture: height 0 on the table to 1 at the top, the coin's turn, and what stands above and below. */
static void picture(float height, float spin, float axis, const char *title, bool prompt)
{
	uint16_t *frame = frames[back];
	struct coin_view coin = {
		.x = REST_X,
		.y = REST_Y - RISE * height,
		.radius = REST_RADIUS * (1.0f + GROW * height),
		.spin = spin,
		.axis = axis,
	};
	float flat = 0.30f + 0.70f * fabsf(cosf(spin));
	char line[24];
	int top, bottom, shadow_top, shadow_bottom;

	/* two pixels at a time */
	for (uint32_t *w = (uint32_t *)&frame[used_top[back] * SCREEN_W], *end = (uint32_t *)&frame[used_bottom[back] * SCREEN_W];
	     w < end; w++) {
		*w = TABLE * 0x10001u;
	}

	/* The higher the coin, the wider, fainter and further away its shadow. */
	coin_shadow(frame, REST_X + 10.0f + 34.0f * height, REST_Y + 14.0f + 60.0f * height,
		    REST_RADIUS * (1.07f + 0.10f * height), REST_RADIUS * (1.07f + 0.10f * height) * flat,
		    0.62f - 0.40f * height, TABLE);
	rows_around(REST_Y + 14.0f + 60.0f * height, REST_RADIUS * 1.2f, &shadow_top, &shadow_bottom);
	if (title != NULL) {
		text_draw(frame, BIG, title, SCREEN_W / 2, 150, CREAM);
	}
	coin_draw(frame, &coin);
	rows_around(coin.y, coin.radius, &top, &bottom);

	snprintk(line, sizeof(line), "HEADS %d", heads_count);
	text_draw(frame, SMALL, line, 130, 690, SAND);
	snprintk(line, sizeof(line), "TAILS %d", tails_count);
	text_draw(frame, SMALL, line, 350, 690, SAND);
	if (prompt) {
		text_draw(frame, SMALL, "PRESS TO TOSS", SCREEN_W / 2, 748, CREAM);
	}

	used_top[back] = MIN(MIN(top, shadow_top), title != NULL ? 150 : SCREEN_H);
	used_bottom[back] = SCREEN_H;
	show();
}

/* ---- Start signal: the button, or a tap on the shield's touch panel ---- */

static K_SEM_DEFINE(toss_asked, 0, 1);

static void button_settled(struct k_work *work)
{
	static bool down;
	bool now = gpio_pin_get_dt(&button) > 0;

	if (now && !down) {
		k_sem_give(&toss_asked);
	}
	down = now;
}
static K_WORK_DELAYABLE_DEFINE(settle_work, button_settled);

static void button_edge(const struct device *port, struct gpio_callback *cb, uint32_t pins)
{
	k_work_reschedule(&settle_work, K_MSEC(DEBOUNCE_MS));
}

#if DT_HAS_CHOSEN(zephyr_touch)
static void touched(struct input_event *event, void *user_data)
{
	static bool down;

	if (event->code == INPUT_BTN_TOUCH) {
		if (event->value != 0 && !down) {
			k_sem_give(&toss_asked);
		}
		down = event->value != 0;
	}
}
INPUT_CALLBACK_DEFINE(DEVICE_DT_GET(DT_CHOSEN(zephyr_touch)), touched, NULL);
#endif

/* ---- The toss ---- */

/* The path of something thrown: 0 at both ends, 1 half way. */
static float arc(float t)
{
	return 4.0f * t * (1.0f - t);
}

/* Tosses from one face to the other or the same; each is 0 for heads, 1 for tails. */
static void toss(int from, int to)
{
	/* Five to seven half turns more than the result needs, about an axis a little off level. */
	int half_turns = 2 * (3 + sys_rand32_get() % 2) + (to - from + 2) % 2;
	float axis = ((int)(sys_rand32_get() % 41) - 20) * (PI_F / 180.0f);
	float start = from * PI_F, end = start + half_turns * PI_F;
	int64_t began = k_uptime_get();
	int frames_drawn = 0;

	while (true) {
		int t = (int)(k_uptime_get() - began);

		if (t >= TOSS_MS) {
			break;
		}
		if (t < FLIGHT_MS) {
			float p = (float)t / FLIGHT_MS;
			/* The axis levels out in the last part of the fall, so the face lands upright. */
			float level = CLAMP((1.0f - p) * 4.0f, 0.0f, 1.0f);

			picture(arc(p), start + (end - start) * p, axis * level, NULL, false);
		} else {
			bool first = t < FLIGHT_MS + BOUNCE_1_MS;
			float p = first ? (float)(t - FLIGHT_MS) / BOUNCE_1_MS
					: (float)(t - FLIGHT_MS - BOUNCE_1_MS) / BOUNCE_2_MS;
			float rock = (first ? 0.42f : -0.18f) * sinf(PI_F * p);

			picture((first ? 0.12f : 0.03f) * arc(p), end + rock, 0.0f, NULL, false);
		}
		frames_drawn++;
		if (IS_ENABLED(CONFIG_BOARD_NATIVE_SIM)) {
			k_msleep(SIM_FRAME_MS);	/* the board waits for its screen instead */
		}
	}
	printk("%s (%d pictures)\n", to == 0 ? "heads" : "tails", frames_drawn);
}

int main(void)
{
	int side = 0;

	if (!device_is_ready(screen) || !gpio_is_ready_dt(&button)) {
		printk("the screen or the button is not ready\n");
		return 0;
	}
	if (display_set_pixel_format(screen, PIXEL_FORMAT_RGB_565) != 0) {
		struct display_capabilities can;

		display_get_capabilities(screen, &can);
		if (can.current_pixel_format != PIXEL_FORMAT_RGB_565) {
			printk("the screen does not take RGB565\n");
			return 0;
		}
	}
	coin_init();
	picture(0.0f, 0.0f, 0.0f, NULL, true);
	display_blanking_off(screen);

	static struct gpio_callback edge;

	gpio_pin_configure_dt(&button, GPIO_INPUT);
	gpio_init_callback(&edge, button_edge, BIT(button.pin));
	gpio_add_callback(button.port, &edge);
	gpio_pin_interrupt_configure_dt(&button, GPIO_INT_EDGE_BOTH);
	printk("ready\n");

	while (true) {
		int result;

		k_sem_take(&toss_asked, K_FOREVER);
		result = sys_rand32_get() & 1;
		toss(side, result);
		side = result;
		if (result == 0) {
			heads_count++;
		} else {
			tails_count++;
		}
		picture(0.0f, side * PI_F, 0.0f, side == 0 ? "HEADS" : "TAILS", true);
		k_sem_reset(&toss_asked);	/* presses during the toss do not count */
	}
	return 0;
}
