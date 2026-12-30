# Making a part checkable

Advice, not rules. The pretend board has the parts below. Code that reaches a part this way runs on it and on the real
board alike. Where another way makes a better product (the chip's own library, raw I2C, an interrupt-driven sensor), take
that way and list the part under `notChecked`. In a program that is only partly simulated, keep such a part behind
`#if DT_HAS_ALIAS(name)` … `#endif` (`DT_HAS_CHOSEN` for a chosen node) if that costs nothing: the rest still runs.

## Zephyr

| Part | Name on the pretend board | Reached by |
|---|---|---|
| Outputs | `led0` to `led3` | `GPIO_DT_SPEC_GET(DT_ALIAS(led0), gpios)` |
| Buttons | `sw0`, `sw1` | the same |
| Analogue in, 0 to 3300 mV | `ain0`, `ain1` | `ADC_DT_SPEC_GET_BY_IDX(DT_PATH(zephyr_user), 0)` and `1` |
| PWM out, servos | `pwm_led0` to `pwm_led3` | `PWM_DT_SPEC_GET(DT_ALIAS(pwm_led0))` |
| Sensors | `ambient_temp0`, `die_temp0`, `humidity0`, `pressure0`, `light0`, `distance0`, `accel0`, `gyro0`, `magn0`; `sensor0`, `sensor1` for others | the sensor API on `DEVICE_DT_GET(DT_ALIAS(ambient_temp0))`, polled; triggers never fire here |
| Screen | `zephyr,display` | the display API, the character framebuffer or LVGL on `DEVICE_DT_GET(DT_CHOSEN(zephyr_display))` |
| Touch panel | `zephyr,touch` | `INPUT_CALLBACK_DEFINE`, or LVGL's own input |
| LED strip (WS2812, SK6812, APA102) | `led_strip` | `led_strip_update_rgb` on `DEVICE_DT_GET(DT_ALIAS(led_strip))` |
| Typed commands | `zephyr,console` | interrupt-driven UART calls, `uart_poll_in`, or the shell; not the UART async API |
| Printed lines | | `printk`, `LOG_INF`: each line is timed |

- The screen takes its size from the shield or the project's overlay, else it is a 128x64 one-colour OLED (320x240 in colour
  for LVGL). `verify`'s `screen` gives another.
- On the person's board the same alias must point at the real part: the board's devicetree may have it, else it goes in
  `boards/<board>.overlay`. `part_driver` writes that for a named part and says which pins to wire.
- A project with its own `app.overlay` or `boards/native_sim_native_64.overlay` has only the pins that file declares, and no
  pretend sensors or typed console.

## Arduino

One folder with a `.ino` of the folder's own name. The sketch is compiled for this computer as it is.

- Checks and inputs take a pin (`D13`, `A0`) or the sketch's own constant for it (`const int ledPin = 13;`).
- Libraries that run here: Adafruit_SSD1306, LiquidCrystal, LiquidCrystal_I2C, Adafruit_NeoPixel, FastLED, Servo, EEPROM, and DHT
  (it reads `ambient_temp0` and `humidity0`). `pulseIn` on an ultrasonic sensor gives the echo of `distance0`, in metres. Others go
  in the sketch's `lib` folder, and may need hardware that is not here.
- Not run here: touch libraries, Wi-Fi, Bluetooth, other I2C and SPI devices, a board's own video library.
- The build for the board needs `arduino-cli` (or `pio`) and the board's core. Where one is missing the reply lists the commands: show
  them, do not run them unasked. The Arduino IDE builds and uploads the same sketch.

## Not on the pretend board at all

A bus device that is not a sensor read through the sensor API, a second serial port, CAN, USB, Bluetooth, Wi-Fi or a network, a motor's
movement, sound, memory kept across resets, sleep modes, a watchdog, an encoder; times under 0.1 ms or over 600 s. A
pretend sensor shows what the program does with a reading, and a pretend screen what it draws. The chip, its driver, its wiring and
how fast it draws are checked only on the board.
