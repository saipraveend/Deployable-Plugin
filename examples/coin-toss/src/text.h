#ifndef TEXT_H
#define TEXT_H
#include <stdint.h>

enum text_size { SMALL, BIG };

/* Writes s with its middle at x and its top at y. */
void text_draw(uint16_t *frame, enum text_size size, const char *s, int x, int y, uint16_t colour);

#endif
