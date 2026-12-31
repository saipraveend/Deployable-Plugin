# Board test: Arduino GIGA R1 with the GIGA Display Shield

About 10 minutes. You need the board with the shield on, a USB-C cable that carries data, and the file `giga-test-v1.0.html`.
It replaces the program now on the board. You can load that one again afterwards.

## Install

- **Any computer:** Chrome or Edge. Nothing else.
- **Windows, first time only:** a one-time driver setting in Device Manager. The page shows the steps when you open it. If you did it before,
  skip it.
- **Mac:** nothing more.
- **Linux, first time only:** one command, shown on the page.

## Do

1. Save the file to your computer and open it from there in Chrome or Edge. Do not use the preview inside Claude.
2. Plug the board in.
3. Press the board's RST button twice, quickly. A light fades in and out. Do not hold BOOT0.
4. On the page, press **Put it on your board**, then **Load the board**. Choose the board in the list and press **Connect**.
5. Wait until the page says it is done. Do not unplug the board before that.
6. Look at the board for 10 seconds, then tap **TAP ME** three times.
7. Unplug the board and plug it in again.

## You should see

| | Expected |
|---|---|
| Page | The bar fills, then it says that it is done |
| Light | The board's red light goes on and off once a second |
| Screen | Blue, upright, with "Board test", "Code: BLUE 42", a number that counts seconds, and a blue button |
| Taps | "Taps: 3" after three taps |
| After step 7 | It starts again by itself, from 0 s and 0 taps |

## Send back

1. Your computer and browser, such as "Windows 11, Chrome".
2. For each row above: yes, no, or what you saw instead.
3. The code on the screen.
4. One photo of the screen.
5. If loading stopped: press **Copy the details for Claude** on the page and paste the text.

This tests loading, the light, the screen and touch. It does not test Deployable's own `flash` and `serial_capture` tools: they need Claude
Code to run on the computer that the board is plugged into.
