#include <math.h>
#include <zephyr/kernel.h>
#include <zephyr/sys/util.h>

#include "coin.h"
#include "faces.h"

#define THICKNESS 0.11f		/* of the radius */
#define RELIEF    0.045f	/* how steep the height maps are taken */
#define RIDGES    46.0f		/* milled ridges, per radian of the edge */
#define SHADOW_STEPS 64

/*
 * The relief's slope at each point of a face, as a number for one of SLOPES x SLOPES slopes. Small
 * slopes are kept finer than steep ones. The colour of each is worked out once per picture, so most
 * pixels of the coin cost one look-up: the processor then keeps up with the screen.
 */
#define SLOPES 64
static uint16_t slopes[2][FACE_N][FACE_N];
static uint16_t shades[SLOPES * SLOPES];

static int slope_number(float slope)
{
	float n = sqrtf(MIN(fabsf(slope), 2.0f) * 0.5f) * (SLOPES / 2 - 1);

	return SLOPES / 2 + (int)(slope < 0.0f ? -n - 0.5f : n + 0.5f);
}

static float slope_of(int number)
{
	float n = (float)(number - SLOPES / 2) / (SLOPES / 2 - 1);

	return 2.0f * n * fabsf(n);
}

/* The light comes from the upper left, towards the person looking. */
static const float light[3] = {-0.44f, -0.56f, 0.70f};
/* Half way between the light and the eye: where the metal shines. */
static const float shine[3] = {-0.239f, -0.304f, 0.922f};

void coin_init(void)
{
	const uint8_t (*const height[2])[FACE_N] = {heads, tails};

	for (int f = 0; f < 2; f++) {
		for (int y = 0; y < FACE_N; y++) {
			for (int x = 0; x < FACE_N; x++) {
				int l = MAX(x - 1, 0), n = MIN(x + 1, FACE_N - 1);
				int o = MAX(y - 1, 0), u = MIN(y + 1, FACE_N - 1);
				float du = (height[f][y][n] - height[f][y][l]) * 0.5f * RELIEF;
				float dv = (height[f][u][x] - height[f][o][x]) * 0.5f * RELIEF;

				slopes[f][y][x] = slope_number(dv) * SLOPES + slope_number(du);
			}
		}
	}
}

/* How bright a surface facing (x, y, z) is: the main light, a weak one from below, and the room. */
static inline float lit(float x, float y, float z)
{
	float key = x * light[0] + y * light[1] + z * light[2];
	float fill = 0.30f * x + 0.75f * y + 0.58f * z;

	return 0.10f + 0.80f * MAX(key, 0.0f) + 0.26f * MAX(fill, 0.0f);
}

/* Gold under a light of strength d, with a highlight s. */
static inline uint32_t gold(float d, float s)
{
	float r = 66.0f + 196.0f * d + 190.0f * s;
	float g = 40.0f + 150.0f * d + 185.0f * s;
	float b = 16.0f + 66.0f * d + 150.0f * s;
	uint32_t ri = r > 255.0f ? 255 : (uint32_t)r;
	uint32_t gi = g > 255.0f ? 255 : (uint32_t)g;
	uint32_t bi = b > 255.0f ? 255 : (uint32_t)b;

	return ri << 16 | gi << 8 | bi;
}

static inline uint16_t mix(uint16_t under, uint32_t over, float cover)
{
	int a = (int)(cover * 256.0f);
	int r = (under >> 11 & 31) << 3, g = (under >> 5 & 63) << 2, b = (under & 31) << 3;

	r += ((int)(over >> 16) - r) * a >> 8;
	g += ((int)(over >> 8 & 255) - g) * a >> 8;
	b += ((int)(over & 255) - b) * a >> 8;
	return (uint16_t)((r >> 3) << 11 | (g >> 2) << 5 | b >> 3);
}

void rows_around(float y, float reach, int *top, int *bottom)
{
	*top = CLAMP((int)(y - reach) - 2, 0, SCREEN_H);
	*bottom = CLAMP((int)(y + reach) + 3, 0, SCREEN_H);
}

/* How much of a pixel lies inside an oval, given its centre distance in the oval's own terms. */
static inline float oval_cover(float x, float y, float rx, float ry)
{
	float q = x * x / (rx * rx) + y * y / (ry * ry);
	float gx = x / (rx * rx), gy = y / (ry * ry);
	float slope = 2.0f * sqrtf(gx * gx + gy * gy);

	if (slope < 1e-6f) {
		return 1.0f;
	}
	return CLAMP(0.5f + (1.0f - q) / slope, 0.0f, 1.0f);
}

static inline uint16_t pack(uint32_t rgb)
{
	return (uint16_t)((rgb >> 19) << 11 | (rgb >> 10 & 63) << 5 | (rgb >> 3 & 31));
}

/* What one picture of the coin needs at every pixel. */
struct pose {
	float r, face_ry;	/* the face is seen as an oval of r by face_ry */
	float half;		/* how far its centre is seen from the coin's own: the coin is thick */
	float c, s, ca, sa;
};

/* The colour of every slope for a coin in this pose. */
static void shade(const struct pose *p)
{
	for (int j = 0; j < SLOPES; j++) {
		for (int i = 0; i < SLOPES; i++) {
			float nu = -slope_of(i), nw = -slope_of(j);
			float len = 1.0f / sqrtf(1.0f + nu * nu + nw * nw);
			/* along the axis and across it, turned with the coin, then on the screen */
			float na = nu * p->ca + nw * p->sa, across = nw * p->ca - nu * p->sa;
			float nc = across * p->c - p->s, nz = (p->c + across * p->s) * len;
			float nx = (na * p->ca - nc * p->sa) * len, ny = (na * p->sa + nc * p->ca) * len;
			float glint = MAX(nx * shine[0] + ny * shine[1] + nz * shine[2], 0.0f);

			glint *= glint;
			glint *= glint;
			glint *= glint;
			glint *= glint;
			shades[j * SLOPES + i] = pack(gold(lit(nx, ny, nz), glint * 0.42f));
		}
	}
}

/* The milled edge at x along the axis: a drum, whose normal lies in the coin's own plane. */
static uint32_t edge_colour(const struct pose *p, float x)
{
	float a = CLAMP(x / p->r, -1.0f, 1.0f), z = sqrtf(1.0f - a * a);
	float n_x = a + 0.30f * sinf(asinf(a) * RIDGES), n_y = (p->s > 0.0f ? z : -z) * p->c;
	float d = lit(n_x * p->ca - n_y * p->sa, n_x * p->sa + n_y * p->ca, z * fabsf(p->s));

	return gold(d, d * d * d * d * 0.35f);
}

/* The edge's colours from end to end, two to a pixel: worked out once per picture. */
#define EDGE_HALF 400
static uint32_t edge[2 * EDGE_HALF];

void coin_draw(uint16_t *frame, const struct coin_view *v)
{
	/* Seen from behind, the coin is the other face turned half way round. */
	const int face = cosf(v->spin) < 0.0f;
	const float r = v->radius;
	struct pose p = {.r = r, .c = fabsf(cosf(v->spin)), .s = face ? -sinf(v->spin) : sinf(v->spin),
			 .ca = cosf(v->axis), .sa = sinf(v->axis)};
	int top, bottom, left, right;

	p.face_ry = MAX(r * p.c, 0.35f);
	p.half = -0.5f * THICKNESS * r * p.s;
	shade(&p);
	for (int i = MAX(EDGE_HALF - (int)(2.0f * r) - 4, 0); i < MIN(EDGE_HALF + (int)(2.0f * r) + 4, 2 * EDGE_HALF); i++) {
		edge[i] = edge_colour(&p, (i - EDGE_HALF) * 0.5f);
	}
	rows_around(v->y, r + 1.0f, &top, &bottom);
	left = CLAMP((int)(v->x - r) - 2, 0, SCREEN_W);
	right = CLAMP((int)(v->x + r) + 3, 0, SCREEN_W);

	/* From the screen to the face's own map, in 1/65536 of a map point. */
	const float inv_c = 1.0f / MAX(p.c, 0.02f), k = 0.5f * (FACE_N - 3) / r * 65536.0f;
	const float ux = (p.ca * p.ca + p.sa * p.sa * inv_c) * k, uy = p.ca * p.sa * (1.0f - inv_c) * k;
	const float wx = uy, wy = (p.sa * p.sa + p.ca * p.ca * inv_c) * k;
	/* The oval that is surely inside the face: its pixels need no edge smoothing. */
	const float in_rx = r - 1.5f, in_ry = p.face_ry - 1.5f;
	const float ia = 1.0f / (in_rx * in_rx), ib = in_ry > 1.0f ? 1.0f / (in_ry * in_ry) : 0.0f;
	const float qa = p.ca * p.ca * ia + p.sa * p.sa * ib;

	for (int py = top; py < bottom; py++) {
		uint16_t *row = &frame[py * SCREEN_W];
		float dy = py + 0.5f - v->y;
		int in_from = right, in_to = right;

		if (ib > 0.0f) {
			float o = dy * p.ca - p.half;
			float qb = dy * p.sa * p.ca * ia - o * p.sa * ib;
			float qc = dy * dy * p.sa * p.sa * ia + o * o * ib - 1.0f;
			float disc = qb * qb - qa * qc;

			if (disc > 0.0f) {
				float root = sqrtf(disc) / qa, mid = v->x - qb / qa - 0.5f;

				in_from = CLAMP((int)ceilf(mid - root), left, right);
				in_to = CLAMP((int)floorf(mid + root) + 1, in_from, right);
			}
		}
		if (in_to > in_from) {
			/* a point of the face lies at (dx, dy) less the face's own shift across the axis */
			float dx = in_from + 0.5f - v->x + p.half * p.sa, ey = dy - p.half * p.ca;
			int32_t u = (int32_t)(ux * dx + uy * ey) + FACE_N * 32768;
			int32_t w = (int32_t)(wx * dx + wy * ey) + FACE_N * 32768;
			const int32_t du = (int32_t)ux, dw = (int32_t)wx;
			const uint16_t *map = &slopes[face][0][0];

			for (uint16_t *out = &row[in_from], *end = &row[in_to]; out < end; out++) {
				*out = shades[map[(w >> 16) * FACE_N + (u >> 16)]];
				u += du;
				w += dw;
			}
		}
		for (int px = left; px < right; px++) {
			float dx, x, y, cover, under_cover = 0.0f, wide;
			uint32_t under = 0;

			if (px == in_from && in_to > in_from) {
				px = in_to;
				if (px >= right) {
					break;
				}
			}
			dx = px + 0.5f - v->x;
			x = dx * p.ca + dy * p.sa;	/* along the axis */
			y = dy * p.ca - dx * p.sa;	/* across it */
			if (fabsf(x) > r + 1.0f || fabsf(y) > p.face_ry + fabsf(p.half) + 1.0f) {
				continue;
			}
			wide = r * r - x * x;
			if (wide > 0.0f) {
				float reach = p.face_ry * sqrtf(wide) / r + fabsf(p.half);

				under_cover = CLAMP(reach - fabsf(y) + 0.5f, 0.0f, 1.0f);
			}
			cover = oval_cover(x, y - p.half, r, p.face_ry);
			if (cover <= 0.0f && under_cover <= 0.0f) {
				continue;
			}
			if (cover < 1.0f) {
				under = edge[CLAMP((int)(x * 2.0f + EDGE_HALF + 0.5f), 0, 2 * EDGE_HALF - 1)];
				row[px] = mix(row[px], under, MAX(under_cover, cover));
			}
			if (cover > 0.0f) {
				float ex = dx + p.half * p.sa, ey = dy - p.half * p.ca;
				int mu = CLAMP((int)((ux * ex + uy * ey) / 65536.0f + FACE_N * 0.5f), 0, FACE_N - 1);
				int mw = CLAMP((int)((wx * ex + wy * ey) / 65536.0f + FACE_N * 0.5f), 0, FACE_N - 1);
				uint16_t f = shades[slopes[face][mw][mu]];

				row[px] = mix(row[px], (f >> 11) << 19 | (f >> 5 & 63) << 10 | (f & 31) << 3, cover);
			}
		}
	}
}

/* Spreads what 5 or 6 bits cannot hold over neighbouring pixels, so a soft shadow shows no bands. */
static const uint8_t bayer[4][4] = {{0, 8, 2, 10}, {12, 4, 14, 6}, {3, 11, 1, 9}, {15, 7, 13, 5}};

void coin_shadow(uint16_t *frame, float x, float y, float rx, float ry, float strength, uint16_t table)
{
	static uint16_t dark[SHADOW_STEPS][16];
	int top, bottom;

	for (int i = 0; i < SHADOW_STEPS; i++) {
		float q = (i + 0.5f) / SHADOW_STEPS, keep = 1.0f - strength * q * (2.0f - q);

		for (int j = 0; j < 16; j++) {
			float dither = (bayer[j >> 2][j & 3] + 0.5f) / 16.0f;

			dark[i][j] = (uint16_t)((int)((table >> 11) * keep + dither) << 11 |
						(int)((table >> 5 & 63) * keep + dither) << 5 |
						(int)((table & 31) * keep + dither));
		}
	}
	rows_around(y, ry, &top, &bottom);
	for (int py = top; py < bottom; py++) {
		float v = (py + 0.5f - y) / ry, w = 1.0f - v * v;
		int from, to;

		if (w <= 0.0f) {
			continue;
		}
		from = CLAMP((int)ceilf(x - rx * sqrtf(w) - 0.5f), 0, SCREEN_W);
		to = CLAMP((int)(x + rx * sqrtf(w) - 0.5f) + 1, 0, SCREEN_W);
		/* the depth of the shadow is a parabola along the row: stepped, not worked out anew */
		float u = (from + 0.5f - x) / rx, step = 1.0f / rx;
		int32_t q = (int32_t)((w - u * u) * SHADOW_STEPS * 65536.0f);
		int32_t dq = (int32_t)(-(2.0f * u * step + step * step) * SHADOW_STEPS * 65536.0f);
		const int32_t ddq = (int32_t)(-2.0f * step * step * SHADOW_STEPS * 65536.0f);
		uint16_t *out = &frame[py * SCREEN_W];

		for (int px = from; px < to; px++) {
			out[px] = dark[CLAMP(q >> 16, 0, SHADOW_STEPS - 1)][(py & 3) << 2 | (px & 3)];
			q += dq;
			dq += ddq;
		}
	}
}
