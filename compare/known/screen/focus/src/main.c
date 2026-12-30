#include <lvgl.h>
#include <zephyr/device.h>
#include <zephyr/drivers/display.h>
#include <zephyr/input/input.h>
#include <zephyr/kernel.h>

static atomic_t taps, holds;
static int64_t down;
static void touched(struct input_event *e, void *u)
{
	if (e->code != INPUT_BTN_TOUCH) {
		return;
	}
	if (e->value && !down) {
		down = k_uptime_get();
	} else if (!e->value && down) {
		atomic_inc(k_uptime_get() - down >= 800 ? &holds : &taps);
		down = 0;
	}
}
INPUT_CALLBACK_DEFINE(NULL, touched, NULL);

int main(void)
{
	const struct device *d = DEVICE_DT_GET(DT_CHOSEN(zephyr_display));
	lv_obj_t *l = lv_label_create(lv_screen_active());
	int64_t left = 1500000, last = k_uptime_get();
	bool running = false, work = true;

	lv_obj_set_style_text_font(l, &lv_font_montserrat_48, 0);
	lv_obj_center(l);
	display_blanking_off(d);
	while (1) {
		int64_t now = k_uptime_get();

		if (running) {
			left -= now - last;
		}
		last = now;
		if (atomic_set(&taps, 0) & 1) {
			running = !running;
		}
		if (atomic_set(&holds, 0)) {
			running = false;
			work = true;
			left = 1500000;
		}
		if (left <= 0) {
			work = !work;
			left += work ? 1500000 : 300000;
		}
		int s = (left + 999) / 1000;

		lv_label_set_text_fmt(l, "%s\n%02d:%02d", !running ? "Paused" : work ? "Focus" : "Break", s / 60, s % 60);
		lv_timer_handler();
		k_msleep(20);
	}
}
