# Coin toss

A gold coin that spins, lands and settles on heads or tails, for the Arduino GIGA R1 WiFi with the GIGA Display Shield.
Zephyr 4.5. Press the board's button (marked BOOT0) or tap the screen.

- `src/coin.c` draws the coin in 3D: two faces in relief, a milled edge, one light.
- `src/main.c` is the toss: flight, two bounces, the count. The chip's random number generator picks the side.
- `tools/` makes the faces and letters (Python with numpy and Pillow). Only needed to change the artwork.

Checked in simulation: a toss starts within 50 ms of the press and settles within 2 s, with a new picture at least every
20 ms. **Not checked:** the tap on the screen, and how fast the real board draws.
