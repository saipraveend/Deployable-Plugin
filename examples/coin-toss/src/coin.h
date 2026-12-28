/* Draws one coin in 3D: two faces in relief, a milled edge, one light. */
#ifndef COIN_H
#define COIN_H

#include <stdint.h>

#define SCREEN_W 480
#define SCREEN_H 800

struct coin_view {
	float x, y;	/* centre on the screen */
	float radius;	/* in pixels */
	float spin;	/* turned about its axis, radians: 0 shows heads, pi shows tails */
	float axis;	/* tilt of that axis against the horizontal, radians */
};

/* Works out the relief's slopes from the height maps. Once, at the start. */
void coin_init(void);

/* Draws the coin into a frame of SCREEN_W x SCREEN_H RGB565 pixels. */
void coin_draw(uint16_t *frame, const struct coin_view *v);

/* A soft oval shadow on a table of one colour; strength 0 to 1. */
void coin_shadow(uint16_t *frame, float x, float y, float rx, float ry, float strength,
		 uint16_t table);

/* The rows a coin or a shadow can touch: top to bottom - 1. */
void rows_around(float y, float reach, int *top, int *bottom);

#endif
