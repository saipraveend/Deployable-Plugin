#include <stddef.h>
#include <zephyr/sys/util.h>

#include "coin.h"
#include "text.h"

struct letter {
	char c;
	uint8_t width;
	uint16_t at;
};
struct font {
	const struct letter *letters;
	size_t count;
	const uint8_t *data;
	int height;
};
#include "letters.h"

static const struct letter *find(const struct font *f, char c)
{
	for (size_t i = 0; i < f->count; i++) {
		if (f->letters[i].c == c) {
			return &f->letters[i];
		}
	}
	return NULL;
}

/* One colour channel: from under towards over, by cover / 255. */
static inline int blend(int under, int over, int cover)
{
	return under + (over - under) * cover / 255;
}

void text_draw(uint16_t *frame, enum text_size size, const char *s, int x, int y, uint16_t colour)
{
	const struct font *f = size == BIG ? &big : &small;
	const struct letter *l;
	int width = 0;

	for (const char *p = s; *p != '\0'; p++) {
		l = find(f, *p);
		width += l != NULL ? l->width : 0;
	}
	x -= width / 2;
	for (; *s != '\0'; s++) {
		l = find(f, *s);
		if (l == NULL) {
			continue;
		}
		for (int v = 0; v < f->height; v++) {
			for (int u = 0; u < l->width; u++) {
				int cover = f->data[l->at + v * l->width + u];
				uint16_t *out = &frame[(y + v) * SCREEN_W + x + u];

				if (cover == 0 || x + u < 0 || x + u >= SCREEN_W) {
					continue;
				}
				*out = blend(*out >> 11, colour >> 11, cover) << 11 |
				       blend(*out >> 5 & 63, colour >> 5 & 63, cover) << 5 |
				       blend(*out & 31, colour & 31, cover);
			}
		}
		x += l->width;
	}
}
