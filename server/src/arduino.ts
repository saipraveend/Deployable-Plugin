/**
 * The Arduino core of the simulated run: Arduino.h and the few libraries nearly every sketch uses, written on top of
 * the pretend pins. A sketch is compiled unchanged against these files; what it does to its pins, its serial port, a
 * servo, an LED strip or a small OLED is recorded like any other program's (see signals.ts, screen.ts).
 *
 * It behaves as a board does where that decides what a sketch does: a pin that was never made an output drives
 * nothing, Serial prints nothing before Serial.begin, and reading a pin or the clock takes a few microseconds, so a
 * sketch that waits in a loop reaches the end of its wait.
 *
 * All of it is Deployable's own. Libraries it does not hold are the real ones, compiled as they are (sketch.ts).
 */

const ARDUINO_H = String.raw`/* Written by Deployable: Arduino's functions on the simulated board. Not part of the sketch. */
#pragma once
#include <stdint.h>
#include <stddef.h>
#include <stdbool.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include <math.h>
#include <stdio.h>
#include <ctype.h>
#ifndef ARDUINO
#define ARDUINO 10819
#endif
#include "deployable_board.h"
#include "binary.h"

typedef uint8_t byte;
typedef bool boolean;
typedef unsigned int word;

#define HIGH 1
#define LOW 0
#define INPUT 0
#define OUTPUT 1
#define INPUT_PULLUP 2
#define INPUT_PULLDOWN 3
#define CHANGE 1
#define FALLING 2
#define RISING 3
#define LSBFIRST 0
#define MSBFIRST 1
#define DEC 10
#define HEX 16
#define OCT 8
#define BIN 2
#define DEFAULT 1
#define EXTERNAL 0
#define INTERNAL 3
#define INTERNAL1V1 2
#define NOT_AN_INTERRUPT -1
#define PI 3.1415926535897932384626433832795
#define HALF_PI 1.5707963267948966192313216916398
#define TWO_PI 6.283185307179586476925286766559
#define DEG_TO_RAD 0.017453292519943295769236907684886
#define RAD_TO_DEG 57.295779513082320876798154814105
#define F_CPU 16000000UL

#define PROGMEM
#define PGM_P const char *
#define PGM_VOID_P const void *
#define PSTR(s) (s)
#define IRAM_ATTR
#define ICACHE_RAM_ATTR
#define DRAM_ATTR
#define pgm_read_byte(p) (*(const uint8_t *)(p))
#define pgm_read_byte_near(p) (*(const uint8_t *)(p))
#define pgm_read_word(p) (*(const uint16_t *)(p))
#define pgm_read_word_near(p) (*(const uint16_t *)(p))
#define pgm_read_dword(p) (*(const uint32_t *)(p))
#define pgm_read_float(p) (*(const float *)(p))
#define pgm_read_ptr(p) (*(const void *const *)(p))
#define pgm_read_pointer(p) ((void *)*(const void *const *)(p))
#define memcpy_P memcpy
#define strcpy_P strcpy
#define strncpy_P strncpy
#define strcat_P strcat
#define strcmp_P strcmp
#define strlen_P strlen
#define sprintf_P sprintf
#define snprintf_P snprintf

#define lowByte(w) ((uint8_t)((w) & 0xff))
#define highByte(w) ((uint8_t)((w) >> 8))
#define bitRead(value, bit) (((value) >> (bit)) & 0x01)
#define bitSet(value, bit) ((value) |= (1UL << (bit)))
#define bitClear(value, bit) ((value) &= ~(1UL << (bit)))
#define bitToggle(value, bit) ((value) ^= (1UL << (bit)))
#define bitWrite(value, bit, b) ((b) ? bitSet(value, bit) : bitClear(value, bit))
#define bit(b) (1UL << (b))
#define _BV(b) (1 << (b))
#define constrain(amt, low, high) ((amt) < (low) ? (low) : ((amt) > (high) ? (high) : (amt)))
#define radians(deg) ((deg) * DEG_TO_RAD)
#define degrees(rad) ((rad) * RAD_TO_DEG)
#define sq(x) ((x) * (x))
#define digitalPinToInterrupt(p) (p)
#define clockCyclesPerMicrosecond() (F_CPU / 1000000L)

template <class T, class U> constexpr auto min(const T &a, const U &b) -> decltype(a < b ? a : b) { return b < a ? b : a; }
template <class T, class U> constexpr auto max(const T &a, const U &b) -> decltype(a < b ? a : b) { return a < b ? b : a; }

void pinMode(int pin, int mode);
void digitalWrite(int pin, int level);
int digitalRead(int pin);
int analogRead(int pin);
void analogWrite(int pin, int value);
void analogReference(int type);
void analogReadResolution(int bits);
void analogWriteResolution(int bits);
unsigned long millis(void);
unsigned long micros(void);
void delay(unsigned long ms);
void delayMicroseconds(unsigned int us);
void yield(void);
void interrupts(void);
void noInterrupts(void);
#define sei() interrupts()
#define cli() noInterrupts()
void attachInterrupt(int pin, void (*isr)(void), int mode);
void detachInterrupt(int pin);
void tone(int pin, unsigned int frequency, unsigned long duration = 0);
void noTone(int pin);
unsigned long pulseIn(int pin, int level, unsigned long timeout = 1000000UL);
unsigned long pulseInLong(int pin, int level, unsigned long timeout = 1000000UL);
void shiftOut(int data, int clock, int order, uint8_t value);
uint8_t shiftIn(int data, int clock, int order);
long random(long howbig);
long random(long howsmall, long howbig);
void randomSeed(unsigned long seed);
long map(long x, long in_min, long in_max, long out_min, long out_max);
char *itoa(int value, char *s, int base);
char *ltoa(long value, char *s, int base);
char *utoa(unsigned int value, char *s, int base);
char *ultoa(unsigned long value, char *s, int base);
char *dtostrf(double value, signed char width, unsigned char prec, char *s);
inline bool isDigit(int c) { return isdigit(c); }
inline bool isAscii(int c) { return c >= 0 && c < 128; }
inline bool isControl(int c) { return iscntrl(c); }
inline bool isGraph(int c) { return isgraph(c); }
inline bool isAlpha(int c) { return isalpha(c); }
inline bool isAlphaNumeric(int c) { return isalnum(c); }
inline bool isSpace(int c) { return isspace(c); }
inline bool isWhitespace(int c) { return isblank(c); }
inline bool isUpperCase(int c) { return isupper(c); }
inline bool isLowerCase(int c) { return islower(c); }
inline bool isPunct(int c) { return ispunct(c); }
inline bool isPrintable(int c) { return isprint(c); }
inline bool isHexadecimalDigit(int c) { return isxdigit(c); }

/* The ESP32 core's PWM calls, in both of its versions. */
bool ledcAttach(int pin, uint32_t frequency, uint8_t resolution);
uint32_t ledcSetup(uint8_t channel, uint32_t frequency, uint8_t resolution);
void ledcAttachPin(int pin, uint8_t channel);
void ledcWrite(int pinOrChannel, uint32_t duty);

class __FlashStringHelper;
#define F(s) (reinterpret_cast<const __FlashStringHelper *>(s))
#define FPSTR(s) (reinterpret_cast<const __FlashStringHelper *>(s))

class String {
	char *b = nullptr;
	unsigned int n = 0, cap = 0;
	void take(const char *s, unsigned int len);
	void number(unsigned long long v, bool minus, int base);
public:
	String(const char *s = "") { take(s ? s : "", s ? strlen(s) : 0); }
	String(const char *s, unsigned int len) { take(s, len); }
	String(const String &o) { take(o.c_str(), o.n); }
	String(const __FlashStringHelper *s) : String(reinterpret_cast<const char *>(s)) {}
	explicit String(char c) { take(&c, 1); }
	explicit String(unsigned char v, int base = 10) { number(v, false, base); }
	explicit String(int v, int base = 10) { number(base == 10 && v < 0 ? -(long long)v : (unsigned int)v, base == 10 && v < 0, base); }
	explicit String(unsigned int v, int base = 10) { number(v, false, base); }
	explicit String(long v, int base = 10) { number(base == 10 && v < 0 ? -(long long)v : (unsigned long)v, base == 10 && v < 0, base); }
	explicit String(unsigned long v, int base = 10) { number(v, false, base); }
	explicit String(float v, int decimals = 2) : String((double)v, decimals) {}
	explicit String(double v, int decimals = 2);
	~String() { free(b); }
	String &operator=(const String &o) { if (this != &o) { n = 0; take(o.c_str(), o.n); } return *this; }
	String &operator=(const char *s) { String t(s); return *this = t; }
	bool reserve(unsigned int size);
	unsigned int length() const { return n; }
	bool isEmpty() const { return n == 0; }
	const char *c_str() const { return b ? b : ""; }
	char *begin() { return b; }
	char *end() { return b + n; }
	const char *begin() const { return c_str(); }
	const char *end() const { return c_str() + n; }
	bool concat(const char *s, unsigned int len);
	bool concat(const char *s) { return concat(s, strlen(s)); }
	template <class T> bool concat(const T &v) { String t(v); return concat(t.c_str(), t.n); }
	bool concat(const String &o) { String t(o); return concat(t.c_str(), t.n); }
	template <class T> String &operator+=(const T &v) { concat(v); return *this; }
	template <class T> friend String operator+(const String &a, const T &v) { String r(a); r.concat(v); return r; }
	friend String operator+(const char *a, const String &v) { String r(a); r.concat(v); return r; }
	friend String operator+(const __FlashStringHelper *a, const String &v) { String r(a); r.concat(v); return r; }
	int compareTo(const String &o) const { return strcmp(c_str(), o.c_str()); }
	bool equals(const String &o) const { return n == o.n && compareTo(o) == 0; }
	bool equalsIgnoreCase(const String &o) const { return n == o.n && strcasecmp(c_str(), o.c_str()) == 0; }
	bool operator==(const String &o) const { return equals(o); }
	bool operator==(const char *s) const { return strcmp(c_str(), s) == 0; }
	bool operator!=(const String &o) const { return !equals(o); }
	bool operator!=(const char *s) const { return strcmp(c_str(), s) != 0; }
	bool operator<(const String &o) const { return compareTo(o) < 0; }
	bool operator>(const String &o) const { return compareTo(o) > 0; }
	bool operator<=(const String &o) const { return compareTo(o) <= 0; }
	bool operator>=(const String &o) const { return compareTo(o) >= 0; }
	bool startsWith(const String &p, unsigned int from = 0) const { return from + p.n <= n && strncmp(c_str() + from, p.c_str(), p.n) == 0; }
	bool endsWith(const String &p) const { return p.n <= n && strcmp(c_str() + n - p.n, p.c_str()) == 0; }
	char charAt(unsigned int i) const { return i < n ? b[i] : 0; }
	void setCharAt(unsigned int i, char c) { if (i < n) b[i] = c; }
	char operator[](unsigned int i) const { return charAt(i); }
	char &operator[](unsigned int i) { static char none; none = 0; return i < n ? b[i] : none; }
	void getBytes(unsigned char *to, unsigned int size, unsigned int from = 0) const { toCharArray((char *)to, size, from); }
	void toCharArray(char *to, unsigned int size, unsigned int from = 0) const;
	int indexOf(char c, unsigned int from = 0) const;
	int indexOf(const String &s, unsigned int from = 0) const;
	int lastIndexOf(char c) const { return lastIndexOf(c, n); }
	int lastIndexOf(char c, unsigned int from) const { for (int i = (int)(from < n ? from + 1 : n) - 1; i >= 0; i--) if (b[i] == c) return i; return -1; }
	int lastIndexOf(const String &s) const { return lastIndexOf(s, n); }
	int lastIndexOf(const String &s, unsigned int from) const { for (int i = (int)(from < n ? from : n); i >= 0; i--) if (startsWith(s, i)) return i; return -1; }
	String substring(unsigned int from) const { return substring(from, n); }
	String substring(unsigned int from, unsigned int to) const;
	void replace(char from, char to) { for (unsigned int i = 0; i < n; i++) if (b[i] == from) b[i] = to; }
	void replace(const String &from, const String &to);
	void remove(unsigned int from) { remove(from, n); }
	void remove(unsigned int from, unsigned int count);
	void toLowerCase() { for (unsigned int i = 0; i < n; i++) b[i] = tolower(b[i]); }
	void toUpperCase() { for (unsigned int i = 0; i < n; i++) b[i] = toupper(b[i]); }
	void trim();
	long toInt() const { return atol(c_str()); }
	float toFloat() const { return atof(c_str()); }
	double toDouble() const { return atof(c_str()); }
};

class Print;
class Printable {
public:
	virtual size_t printTo(Print &p) const = 0;
};

class Print {
	int bad = 0;
	size_t number(unsigned long long v, bool minus, int base);
	size_t fraction(double v, int decimals);
protected:
	void setWriteError(int e = 1) { bad = e; }
public:
	virtual ~Print() {}
	int getWriteError() { return bad; }
	void clearWriteError() { bad = 0; }
	virtual size_t write(uint8_t c) = 0;
	virtual size_t write(const uint8_t *p, size_t len) { size_t k = 0; while (len--) k += write(*p++); return k; }
	size_t write(const char *s) { return s ? write((const uint8_t *)s, strlen(s)) : 0; }
	size_t write(const char *p, size_t len) { return write((const uint8_t *)p, len); }
	virtual int availableForWrite() { return 64; }
	virtual void flush() {}
	size_t print(const __FlashStringHelper *s) { return write(reinterpret_cast<const char *>(s)); }
	size_t print(const String &s) { return write(s.c_str(), s.length()); }
	size_t print(const char *s) { return write(s); }
	size_t print(char c) { return write((uint8_t)c); }
	size_t print(unsigned char v, int base = DEC) { return number(v, false, base); }
	size_t print(int v, int base = DEC) { return print((long)v, base); }
	size_t print(unsigned int v, int base = DEC) { return number(v, false, base); }
	size_t print(long v, int base = DEC);
	size_t print(unsigned long v, int base = DEC) { return number(v, false, base); }
	size_t print(long long v, int base = DEC) { return number(v < 0 ? -v : v, v < 0, base); }
	size_t print(unsigned long long v, int base = DEC) { return number(v, false, base); }
	size_t print(double v, int decimals = 2) { return fraction(v, decimals); }
	size_t print(const Printable &x) { return x.printTo(*this); }
	size_t println() { return write("\r\n"); }
	template <class T> size_t println(const T &v) { size_t k = print(v); return k + println(); }
	template <class T> size_t println(const T &v, int f) { size_t k = print(v, f); return k + println(); }
	size_t printf(const char *format, ...) __attribute__((format(printf, 2, 3)));
};

class Stream : public Print {
protected:
	unsigned long wait = 1000;
	int timedRead();
	int timedPeek();
public:
	virtual int available() = 0;
	virtual int read() = 0;
	virtual int peek() = 0;
	void setTimeout(unsigned long ms) { wait = ms; }
	unsigned long getTimeout() { return wait; }
	size_t readBytes(char *to, size_t len);
	size_t readBytes(uint8_t *to, size_t len) { return readBytes((char *)to, len); }
	size_t readBytesUntil(char end, char *to, size_t len);
	String readString();
	String readStringUntil(char end);
	long parseInt();
	float parseFloat();
	bool find(const char *s);
};

class HardwareSerial : public Stream {
	bool real, on = false;
	int next = -1;
public:
	explicit HardwareSerial(bool is_console) : real(is_console) {}
	void begin(unsigned long baud = 115200, int config = 0, int rx = -1, int tx = -1) { on = true; }
	void end() { on = false; }
	void setTxTimeoutMs(uint32_t) {}
	int available() override;
	int read() override;
	int peek() override;
	size_t write(uint8_t c) override;
	using Print::write;
	operator bool();
};
extern HardwareSerial Serial, Serial1, Serial2, Serial3;
#define SERIAL_8N1 0x800001c

void setup(void);
void loop(void);
`;

const CORE_CPP = String.raw`/* Written by Deployable: Arduino's functions on the simulated board. Not part of the sketch. */
#include <zephyr/kernel.h>
#include <zephyr/device.h>
#include <zephyr/drivers/gpio.h>
#include <zephyr/drivers/adc.h>
#include <zephyr/drivers/pwm.h>
#include <zephyr/drivers/uart.h>
#include <zephyr/drivers/sensor.h>
#include <stdarg.h>
#undef DEFAULT
#include "Arduino.h"
#include "Wire.h"
#include "SPI.h"
#include "Servo.h"
#include "EEPROM.h"
#include "DHT.h"
#include "deployable_core.h"

/* ── Time ── */

/*
 * What a call costs on a board, in microseconds. Simulated time passes only where the program waits, so a sketch
 * that looks at the clock or a pin until something happens would look for ever without it.
 */
static uint32_t owed;
static uint64_t now_us(void) { return k_ticks_to_us_floor64(k_uptime_ticks()); }
extern "C" void deployable_spent(uint32_t us)
{
	if (k_is_in_isr()) return;
	owed += us;
	if (owed < 100) return;
	uint32_t t = owed;
	owed = 0;
#ifndef DEPLOYABLE_LCD
	/* A character display is sent letter by letter: it is drawn once the sketch waits, not half written. */
	deployable_show();
#endif
	k_busy_wait(t);
}
unsigned long millis(void) { deployable_spent(2); return (uint32_t)(now_us() / 1000); }
unsigned long micros(void) { deployable_spent(2); return (uint32_t)(now_us() + owed); }
void delay(unsigned long ms)
{
	if (k_is_in_isr()) return;
	deployable_show();
	owed = 0;
	for (; ms > 1000; ms -= 1000) k_busy_wait(1000000);
	k_busy_wait(ms * 1000);
}
void delayMicroseconds(unsigned int us) { if (us >= 100 && !k_is_in_isr()) { deployable_show(); k_busy_wait(us); } else deployable_spent(us); }
void yield(void) { deployable_spent(10); }
static unsigned int lock_key;
static bool locked;
void noInterrupts(void) { if (!locked) { lock_key = irq_lock(); locked = true; } }
void interrupts(void) { if (locked) { locked = false; irq_unlock(lock_key); } }

/* ── Pins ── */

static const struct device *const port_of[] = { DEVICE_DT_GET(DT_NODELABEL(gpio0)), DEVICE_DT_GET(DT_NODELABEL(deployable_gpio1)) };
static const struct device *const pwm = DEVICE_DT_GET(DT_NODELABEL(deployable_pwm));
static const struct device *const adc = DEVICE_DT_GET(DT_NODELABEL(adc0));
#define PINS 64
static int8_t mode_of[PINS];      /* -1: never set */
static uint8_t level_of[PINS];
static bool on_pwm[PINS];
static struct { void (*isr)(void); struct gpio_callback cb; } irq_of[PINS];
static struct k_timer tone_end[PINS];
static bool known(int p) { return p >= 0 && p < PINS; }
#define PORT(p) port_of[(p) / 32]
#define BITNO(p) ((p) % 32)

static void pwm_off(int p) { if (on_pwm[p]) { on_pwm[p] = false; pwm_set_cycles(pwm, p, 0, 0, 0); } }
void pinMode(int p, int m)
{
	deployable_spent(4);
	if (!known(p)) return;
	/* The level written before the pin was an output is the one it starts with, as on a board. */
	gpio_flags_t f = m == OUTPUT ? (level_of[p] ? GPIO_OUTPUT_HIGH : GPIO_OUTPUT_LOW) : m == INPUT_PULLUP ? (GPIO_INPUT | GPIO_PULL_UP) : m == INPUT_PULLDOWN ? (GPIO_INPUT | GPIO_PULL_DOWN) : GPIO_INPUT;
	mode_of[p] = m;
	gpio_pin_configure(PORT(p), BITNO(p), f);
}
void digitalWrite(int p, int level)
{
	deployable_spent(4);
	if (!known(p)) return;
	level_of[p] = level ? 1 : 0;
	pwm_off(p);
	/* A pin that is no output drives nothing. */
	if (mode_of[p] == OUTPUT) gpio_pin_set_raw(PORT(p), BITNO(p), level ? 1 : 0);
}
int digitalRead(int p)
{
	deployable_spent(4);
	if (!known(p)) return LOW;
	if (mode_of[p] == OUTPUT) return level_of[p];
	if (mode_of[p] < 0) pinMode(p, INPUT);
	return gpio_pin_get_raw(PORT(p), BITNO(p)) > 0 ? HIGH : LOW;
}

static int read_bits = DEPLOYABLE_ADC_BITS, write_bits = 8;
void analogReference(int) {}
void analogReadResolution(int bits) { read_bits = bits < 1 ? 1 : bits > 16 ? 16 : bits; }
void analogWriteResolution(int bits) { write_bits = bits < 1 ? 1 : bits > 16 ? 16 : bits; }
int analogRead(int p)
{
	static const int8_t pins[] = DEPLOYABLE_ADC_PINS;
	deployable_spent(112);
	if (p < 0) return 0;
	for (unsigned int ch = 0; ch < sizeof(pins); ch++) {
		/* A0 may be given as 0, as on the boards whose analogue pins are numbered apart. */
		if (pins[ch] != p && !(DEPLOYABLE_A0_AS_0 && (int)ch == p)) continue;
		int16_t raw = 0;
		struct adc_channel_cfg cfg = {};
		cfg.gain = ADC_GAIN_1; cfg.reference = ADC_REF_INTERNAL; cfg.acquisition_time = ADC_ACQ_TIME_DEFAULT; cfg.channel_id = ch;
		struct adc_sequence seq = {};
		seq.channels = 1U << ch; seq.buffer = &raw; seq.buffer_size = sizeof(raw); seq.resolution = 12;
		if (adc_channel_setup(adc, &cfg) != 0 || adc_read(adc, &seq) != 0) return 0;
		return read_bits <= 12 ? raw >> (12 - read_bits) : raw << (read_bits - 12);
	}
	return 0;
}

static void put_pwm(int p, uint32_t period_us, uint32_t pulse_us)
{
	if (!known(p)) return;
	if (mode_of[p] != OUTPUT) { mode_of[p] = OUTPUT; }
	on_pwm[p] = true;
	pwm_set_cycles(pwm, p, period_us, pulse_us, 0);
}
void analogWrite(int p, int v)
{
	int top = (1 << write_bits) - 1;
	deployable_spent(7);
	v = v < 0 ? 0 : v > top ? top : v;
	put_pwm(p, DEPLOYABLE_PWM_US, (uint32_t)((uint64_t)DEPLOYABLE_PWM_US * v / top));
}
extern "C" void deployable_servo(int p, uint32_t pulse_us) { put_pwm(p, 20000, pulse_us); }
extern "C" void deployable_servo_off(int p) { if (known(p)) pwm_off(p); }

static struct { uint32_t hz; uint8_t bits; } ledc[PINS];
static int8_t ledc_pin[16] = { -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1 };
static bool ledc_by_pin;
bool ledcAttach(int p, uint32_t hz, uint8_t bits) { if (!known(p) || !hz) return false; ledc[p].hz = hz; ledc[p].bits = bits; ledc_by_pin = true; return true; }
static struct { uint32_t hz; uint8_t bits; } ledc_ch[16];
uint32_t ledcSetup(uint8_t ch, uint32_t hz, uint8_t bits) { if (ch < 16) { ledc_ch[ch].hz = hz; ledc_ch[ch].bits = bits; } return hz; }
void ledcAttachPin(int p, uint8_t ch) { if (ch < 16 && known(p)) { ledc_pin[ch] = p; ledc[p].hz = ledc_ch[ch].hz; ledc[p].bits = ledc_ch[ch].bits; } }
void ledcWrite(int id, uint32_t duty)
{
	int p = ledc_by_pin ? id : id >= 0 && id < 16 ? ledc_pin[id] : -1;
	deployable_spent(4);
	if (!known(p) || !ledc[p].hz) return;
	uint32_t period = 1000000U / ledc[p].hz;
	put_pwm(p, period, (uint32_t)MIN((uint64_t)period, (uint64_t)period * duty / ((1UL << ledc[p].bits) - 1)));
}

static void tone_over(struct k_timer *t) { pwm_off(t - tone_end); }
void tone(int p, unsigned int hz, unsigned long ms)
{
	if (!known(p) || !hz) return;
	k_timer_stop(&tone_end[p]);
	put_pwm(p, 1000000U / hz, 500000U / hz);
	if (ms) k_timer_start(&tone_end[p], K_MSEC(ms), K_NO_WAIT);
}
void noTone(int p) { if (known(p)) { k_timer_stop(&tone_end[p]); pwm_off(p); } }

static void fired(const struct device *dev, struct gpio_callback *cb, gpio_port_pins_t pins)
{
	for (int p = 0; p < PINS; p++) if (&irq_of[p].cb == cb && irq_of[p].isr) irq_of[p].isr();
}
void attachInterrupt(int p, void (*isr)(void), int m)
{
	if (!known(p)) return;
	detachInterrupt(p);
	if (mode_of[p] < 0) pinMode(p, INPUT);
	irq_of[p].isr = isr;
	gpio_init_callback(&irq_of[p].cb, fired, BIT(BITNO(p)));
	gpio_add_callback(PORT(p), &irq_of[p].cb);
	gpio_pin_interrupt_configure(PORT(p), BITNO(p), m == RISING ? GPIO_INT_EDGE_RISING : m == FALLING ? GPIO_INT_EDGE_FALLING : GPIO_INT_EDGE_BOTH);
}
void detachInterrupt(int p)
{
	if (!known(p) || !irq_of[p].isr) return;
	gpio_pin_interrupt_configure(PORT(p), BITNO(p), GPIO_INT_DISABLE);
	gpio_remove_callback(PORT(p), &irq_of[p].cb);
	irq_of[p].isr = nullptr;
}

static double pretend(const struct device *dev, enum sensor_channel chan)
{
	struct sensor_value v = {};
	sensor_sample_fetch(dev);
	sensor_channel_get(dev, chan, &v);
	return sensor_value_to_double(&v);
}
/*
 * The echo of an ultrasonic ranger, which is what nearly every sketch reads with pulseIn: as long as sound takes to
 * go and come back over the distance the pretend sensor distance0 reads. With none given, a real wait for the pin.
 */
unsigned long pulseIn(int p, int level, unsigned long timeout)
{
	double m = pretend(DEVICE_DT_GET(DT_ALIAS(distance0)), SENSOR_CHAN_DISTANCE);
	if (m > 0) {
		uint32_t us = (uint32_t)(m * 2 / 343.0 * 1e6);
		if (us > timeout) { k_busy_wait(timeout); return 0; }
		k_busy_wait(us);
		return us;
	}
	uint64_t t0 = now_us(), at;
	while (digitalRead(p) == level) if (now_us() - t0 > timeout) return 0;
	while (digitalRead(p) != level) if (now_us() - t0 > timeout) return 0;
	at = now_us();
	while (digitalRead(p) == level) if (now_us() - t0 > timeout) return 0;
	return now_us() - at;
}
unsigned long pulseInLong(int p, int level, unsigned long timeout) { return pulseIn(p, level, timeout); }
void shiftOut(int data, int clock, int order, uint8_t v)
{
	for (int i = 0; i < 8; i++) { digitalWrite(data, (order == LSBFIRST ? v >> i : v >> (7 - i)) & 1); digitalWrite(clock, HIGH); digitalWrite(clock, LOW); }
}
uint8_t shiftIn(int data, int clock, int order)
{
	uint8_t v = 0;
	for (int i = 0; i < 8; i++) { digitalWrite(clock, HIGH); v |= digitalRead(data) << (order == LSBFIRST ? i : 7 - i); digitalWrite(clock, LOW); }
	return v;
}

/* ── Numbers and text ── */

static uint32_t rnd = 1;
void randomSeed(unsigned long s) { if (s) rnd = (uint32_t)s; }
long random(long n) { if (n <= 0) return 0; rnd = (uint32_t)((uint64_t)(rnd ? rnd : 1) * 48271 % 2147483647); return rnd % n; }
long random(long a, long b) { return a >= b ? a : a + random(b - a); }
long map(long x, long a, long b, long c, long d) { return b == a ? c : (x - a) * (d - c) / (b - a) + c; }
static char *digits(unsigned long long v, bool minus, char *s, int base)
{
	char t[70];
	int i = 0, k = 0;
	if (base < 2 || base > 36) base = 10;
	do { int d = v % base; t[i++] = d < 10 ? '0' + d : 'A' + d - 10; v /= base; } while (v);
	if (minus) s[k++] = '-';
	while (i) s[k++] = t[--i];
	s[k] = 0;
	return s;
}
static char *lower(char *s) { for (char *p = s; *p; p++) *p = tolower(*p); return s; }
char *itoa(int v, char *s, int b) { return lower(digits(b == 10 && v < 0 ? -(long long)v : (unsigned int)v, b == 10 && v < 0, s, b)); }
char *ltoa(long v, char *s, int b) { return lower(digits(b == 10 && v < 0 ? -(long long)v : (unsigned long)v, b == 10 && v < 0, s, b)); }
char *utoa(unsigned int v, char *s, int b) { return lower(digits(v, false, s, b)); }
char *ultoa(unsigned long v, char *s, int b) { return lower(digits(v, false, s, b)); }
char *dtostrf(double v, signed char w, unsigned char p, char *s) { sprintf(s, "%*.*f", w, p, v); return s; }

bool String::reserve(unsigned int size)
{
	if (b && cap >= size) return true;
	char *t = (char *)realloc(b, size + 1);
	if (!t) return false;
	if (!b) t[0] = 0;
	b = t; cap = size;
	return true;
}
void String::take(const char *s, unsigned int len) { if (reserve(len)) { memmove(b, s, len); n = len; b[n] = 0; } }
void String::number(unsigned long long v, bool minus, int base) { char t[72]; lower(digits(v, minus, t, base)); take(t, strlen(t)); }
String::String(double v, int d) { char t[400]; snprintf(t, sizeof(t), "%.*f", d, v); take(t, strlen(t)); }
bool String::concat(const char *s, unsigned int len) { if (!reserve(n + len)) return false; memmove(b + n, s, len); n += len; b[n] = 0; return true; }
void String::toCharArray(char *to, unsigned int size, unsigned int from) const { if (!size) return; unsigned int k = from >= n ? 0 : MIN(size - 1, n - from); memcpy(to, c_str() + (k ? from : 0), k); to[k] = 0; }
int String::indexOf(char c, unsigned int from) const { if (from >= n) return -1; const char *p = strchr(b + from, c); return p ? p - b : -1; }
int String::indexOf(const String &s, unsigned int from) const { if (from >= n) return -1; const char *p = strstr(b + from, s.c_str()); return p ? p - b : -1; }
String String::substring(unsigned int a, unsigned int z) const { if (a > z) { unsigned int t = a; a = z; z = t; } if (a >= n) return String(); return String(b + a, MIN(z, n) - a); }
void String::replace(const String &f, const String &t) { if (!f.n) return; String r; int i = 0, k; while ((k = indexOf(f, i)) >= 0) { r.concat(b + i, k - i); r.concat(t); i = k + f.n; } r.concat(c_str() + i, n - i); *this = r; }
void String::remove(unsigned int from, unsigned int count) { if (from >= n) return; count = MIN(count, n - from); memmove(b + from, b + from + count, n - from - count + 1); n -= count; }
void String::trim() { unsigned int a = 0, z = n; while (a < z && isspace((unsigned char)b[a])) a++; while (z > a && isspace((unsigned char)b[z - 1])) z--; memmove(b, b + a, z - a); n = z - a; b[n] = 0; }

size_t Print::number(unsigned long long v, bool minus, int base) { char t[72]; return base == 0 ? write((uint8_t)v) : write(digits(v, minus, t, base)); }
size_t Print::print(long v, int base) { return number(base == 10 && v < 0 ? -(long long)v : base == 10 ? v : (uint32_t)v, base == 10 && v < 0, base); }
size_t Print::fraction(double v, int d)
{
	char t[400];
	if (isnan(v)) return write("nan");
	if (isinf(v)) return write("inf");
	snprintf(t, sizeof(t), "%.*f", d, v);
	return write(t);
}
size_t Print::printf(const char *f, ...) { char t[512]; va_list a; va_start(a, f); int k = vsnprintf(t, sizeof(t), f, a); va_end(a); return k < 0 ? 0 : write(t); }

int Stream::timedPeek() { unsigned long t = millis(); do { int c = peek(); if (c >= 0) return c; k_busy_wait(100); } while (millis() - t < wait); return -1; }
int Stream::timedRead() { return timedPeek() < 0 ? -1 : read(); }
size_t Stream::readBytes(char *to, size_t len) { size_t k = 0; int c; while (k < len && (c = timedRead()) >= 0) to[k++] = c; return k; }
size_t Stream::readBytesUntil(char end, char *to, size_t len) { size_t k = 0; int c; while (k < len && (c = timedRead()) >= 0 && c != end) to[k++] = c; return k; }
String Stream::readString() { String r; int c; while ((c = timedRead()) >= 0) r.concat((char)c); return r; }
String Stream::readStringUntil(char end) { String r; int c; while ((c = timedRead()) >= 0 && c != end) r.concat((char)c); return r; }
long Stream::parseInt() { return (long)parseFloat(); }
float Stream::parseFloat()
{
	int c;
	char t[40];
	int k = 0;
	while ((c = timedPeek()) >= 0 && c != '-' && !isdigit(c)) read();
	while (c >= 0 && (isdigit(c) || c == '.' || (c == '-' && !k)) && k < 39) { t[k++] = read(); c = timedPeek(); }
	t[k] = 0;
	return atof(t);
}
bool Stream::find(const char *s) { size_t k = 0, len = strlen(s); int c; while (k < len) { if ((c = timedRead()) < 0) return false; k = c == s[k] ? k + 1 : c == s[0] ? 1 : 0; } return true; }

static const struct device *const console = DEVICE_DT_GET(DT_CHOSEN(zephyr_console));
int HardwareSerial::peek() { deployable_spent(2); unsigned char c; if (real && on && next < 0 && uart_poll_in(console, &c) == 0) next = c; return next; }
int HardwareSerial::available() { return peek() >= 0 ? 1 : 0; }
int HardwareSerial::read() { int c = peek(); next = -1; return c; }
/* A port that was never begun sends nothing, as on a board. */
size_t HardwareSerial::write(uint8_t c) { if (real && on) uart_poll_out(console, c); return 1; }
HardwareSerial::operator bool() { deployable_spent(10); return on; }
HardwareSerial Serial(true), Serial1(false), Serial2(false), Serial3(false);

SPIClass SPI, SPI1;
TwoWire Wire, Wire1;
EEPROMClass EEPROM;

double deployable_temperature(void) { return pretend(DEVICE_DT_GET(DT_ALIAS(ambient_temp0)), SENSOR_CHAN_AMBIENT_TEMP); }
double deployable_humidity(void) { return pretend(DEVICE_DT_GET(DT_ALIAS(humidity0)), SENSOR_CHAN_HUMIDITY); }

/* ── The program ── */

static int first(void)
{
	memset(mode_of, -1, sizeof(mode_of));
	for (int p = 0; p < PINS; p++) k_timer_init(&tone_end[p], tone_over, NULL);
	return 0;
}
/* Before the sketch's own objects are made: one of them may set up a pin. */
SYS_INIT(first, POST_KERNEL, 0);

int main(void)
{
	setup();
	for (;;) {
		uint64_t t = now_us();
		loop();
		deployable_show();
		/* A pass of loop takes at least a tick of the simulated clock (0.1 ms). */
		if (now_us() == t) { owed = 0; k_busy_wait(100); }
	}
}
`;

/** What the core and the libraries share. */
const CORE_H = String.raw`/* Written by Deployable. */
#pragma once
#include <stdint.h>
/* The time a call takes on a board, in microseconds. */
extern "C" void deployable_spent(uint32_t us);
/* Hands what the sketch has drawn to the pretend screen, once it lets time pass. */
extern "C" void deployable_show(void);
extern "C" void deployable_servo(int pin, uint32_t pulse_us);
extern "C" void deployable_servo_off(int pin);
extern "C" void deployable_lcd(int row, const char *text);
extern "C" void deployable_leds(const uint8_t *rgb, int n);
/* A transfer on the I2C bus to a pretend part: 0 when a part answers at the address. */
extern "C" int deployable_i2c_write(int addr, const uint8_t *data, int n);
double deployable_temperature(void);
double deployable_humidity(void);
`;

/** The screen and the LED strip: a pretend SSD1306 (or SH1106) on the I2C bus, drawn on Deployable's pretend screen. */
const DRAWN_CPP = String.raw`/* Written by Deployable: a pretend OLED on the I2C bus and a pretend LED strip. Not part of the sketch. */
#include <string.h>
#include <zephyr/kernel.h>
#include <zephyr/device.h>
#include <zephyr/drivers/display.h>
#include <zephyr/drivers/led_strip.h>
#include "deployable_core.h"

#ifdef DEPLOYABLE_LCD
#include <zephyr/display/cfb.h>
/* A character display: its letters, drawn on a pretend screen of 10x16 pixels a letter. */
static const struct device *const panel = DEVICE_DT_GET(DT_CHOSEN(zephyr_display));
static char want[4][41], have[4][41];
static bool ready, fresh;
void deployable_lcd(int row, const char *text)
{
	if (row < 0 || row > 3) return;
	strncpy(want[row], text, 40);
	fresh = true;
}
int deployable_i2c_write(int addr, const uint8_t *d, int n) { return addr == 0x27 || addr == 0x3f ? 0 : 2; }
void deployable_show(void)
{
	if (!fresh || k_is_in_isr()) return;
	fresh = false;
	if (ready && memcmp(want, have, sizeof(want)) == 0) return;
	if (!ready) { ready = true; cfb_framebuffer_init(panel); display_blanking_off(panel); }
	memcpy(have, want, sizeof(want));
	cfb_framebuffer_clear(panel, false);
	for (int r = 0; r < 4 && (r + 1) * 16 <= DT_PROP(DT_CHOSEN(zephyr_display), height); r++) if (want[r][0]) cfb_print(panel, want[r], 0, r * 16);
	cfb_framebuffer_finalize(panel);
}
#elif defined(CONFIG_DISPLAY)
static const struct device *const screen = DEVICE_DT_GET(DT_CHOSEN(zephyr_display));
#define W DT_PROP(DT_CHOSEN(zephyr_display), width)
#define H DT_PROP(DT_CHOSEN(zephyr_display), height)

/* The controller's own memory (132 columns on an SH1106, shown from the third), its pointers and its settings. */
static uint8_t ram[8][132], shown[8 * 132];
static uint8_t col, page, mode = 2, c0, c1 = 127, p0, p1 = 7, start_line, awaiting, args, cmd;
static bool on, flip_x, flip_y, invert, paged_only, dirty, was_on;

static void command(uint8_t b)
{
	if (awaiting) {
		awaiting--;
		switch (cmd) {
		case 0x20: mode = b & 3; break;
		case 0x21: if (args++ == 0) c0 = col = b & 127; else c1 = b & 127; break;
		case 0x22: if (args++ == 0) p0 = page = b & 7; else p1 = b & 7; break;
		}
		return;
	}
	cmd = b;
	args = 0;
	if (b <= 0x0f) { col = (col & 0xf0) | b; return; }
	if (b <= 0x1f) { col = (col & 0x0f) | (b & 0x0f) << 4; return; }
	if (b >= 0xb0 && b <= 0xb7) { page = b & 7; return; }
	if (b >= 0x40 && b <= 0x7f) { start_line = b & 63; dirty = true; return; }
	switch (b) {
	case 0x20: awaiting = 1; break;
	case 0x21: case 0x22: awaiting = 2; break;
	case 0x26: case 0x27: awaiting = 6; break;
	case 0x29: case 0x2a: awaiting = 5; break;
	case 0x81: case 0x8d: case 0xa8: case 0xad: case 0xd3: case 0xd5: case 0xd9: case 0xda: case 0xdb: awaiting = 1; break;
	case 0xa3: awaiting = 2; break;
	case 0xa0: flip_x = false; break;
	case 0xa1: flip_x = true; break;
	case 0xc0: flip_y = false; break;
	case 0xc8: flip_y = true; break;
	case 0xa6: invert = false; dirty = true; break;
	case 0xa7: invert = true; dirty = true; break;
	case 0xae: on = false; dirty = true; break;
	case 0xaf: on = true; dirty = true; break;
	}
}
static void data(uint8_t b)
{
	if (page < 8 && col < 132) ram[page][col] = b;
	dirty = true;
	if (mode == 2) { if (col < 131) col++; return; }
	if (mode == 1) { if (page++ == p1) { page = p0; if (col++ == c1) col = c0; } return; }
	if (col++ == c1) { col = c0; if (page++ == p1) page = p0; }
}

int deployable_i2c_write(int addr, const uint8_t *d, int n)
{
	if (addr != 0x3c && addr != 0x3d) return 2;
	bool one = false, is_data = false, control = true;
	for (int i = 0; i < n; i++) {
		if (control) { one = d[i] & 0x80; is_data = d[i] & 0x40; control = false; continue; }
		if (is_data) data(d[i]); else command(d[i]);
		if (one) control = true;
	}
	return 0;
}

/* One picture each time the sketch lets time pass, not one for each of the many transfers a picture is sent in. */
void deployable_show(void)
{
	if (!dirty || k_is_in_isr()) return;
	dirty = false;
	int w = MIN(W, 128), h = MIN(H, 64) & ~7, off = mode == 2 && DEPLOYABLE_SH1106 ? 2 : 0;
	memset(shown, 0, sizeof(shown));
	for (int y = 0; y < h; y++) {
		/* Libraries send a picture for a panel mounted with both directions turned (0xa1, 0xc8): that is upright. */
		int row = ((flip_y ? y : h - 1 - y) + start_line) & 63;
		for (int x = 0; x < w; x++) {
			int c = (flip_x ? x : w - 1 - x) + off;
			if (((ram[row / 8][c] >> (row % 8)) & 1) != invert) shown[(y / 8) * w + x] |= 1 << (y % 8);
		}
	}
	struct display_buffer_descriptor desc = {};
	desc.buf_size = w * h / 8; desc.width = w; desc.height = h; desc.pitch = w;
	if (on != was_on) { was_on = on; if (on) display_blanking_off(screen); else display_blanking_on(screen); }
	if (on) display_write(screen, 0, 0, &desc, shown);
}

#else
int deployable_i2c_write(int addr, const uint8_t *d, int n) { return 2; }
void deployable_show(void) {}
#endif

#ifdef CONFIG_LED_STRIP
static const struct device *const strip = DEVICE_DT_GET(DT_ALIAS(led_strip));
void deployable_leds(const uint8_t *rgb, int n)
{
	static struct led_rgb px[DT_PROP(DT_ALIAS(led_strip), chain_length)];
	n = MIN(n, (int)ARRAY_SIZE(px));
	for (int i = 0; i < n; i++) { px[i].r = rgb[i * 3]; px[i].g = rgb[i * 3 + 1]; px[i].b = rgb[i * 3 + 2]; }
	/* 30 us for each LED, as the data takes to send. */
	deployable_spent(30 * n);
	led_strip_update_rgb(strip, px, n);
}
#endif
`;

const WIRE_H = String.raw`/* Written by Deployable: the I2C bus, with a pretend OLED at 0x3C and 0x3D and nothing else on it. */
#pragma once
#include "Arduino.h"
#include "deployable_core.h"
#define BUFFER_LENGTH 128
#define I2C_BUFFER_LENGTH 128
#define WIRE_HAS_END 1
class TwoWire : public Stream {
	uint8_t buf[BUFFER_LENGTH];
	int addr = 0, len = 0;
public:
	void begin() {}
	template <class... T> void begin(int, T...) {}
	void end() {}
	void setClock(uint32_t) {}
	void setSDA(int) {}
	void setSCL(int) {}
	void setWireTimeout(uint32_t = 0, bool = false) {}
	void beginTransmission(int a) { addr = a; len = 0; }
	uint8_t endTransmission(bool stop = true) { int r = deployable_i2c_write(addr, buf, len); len = 0; return r; }
	uint8_t requestFrom(int, int, int = 1) { return 0; }
	size_t write(uint8_t c) override { if (len >= BUFFER_LENGTH) return 0; buf[len++] = c; return 1; }
	size_t write(int c) { return write((uint8_t)c); }
	using Print::write;
	int available() override { return 0; }
	int read() override { return -1; }
	int peek() override { return -1; }
	void onReceive(void (*)(int)) {}
	void onRequest(void (*)(void)) {}
};
extern TwoWire Wire, Wire1;
`;

const SPI_H = String.raw`/* Written by Deployable: the SPI bus, with nothing on it. */
#pragma once
#include "Arduino.h"
#define SPI_HAS_TRANSACTION 1
#define SPI_MODE0 0
#define SPI_MODE1 1
#define SPI_MODE2 2
#define SPI_MODE3 3
#define SPI_CLOCK_DIV2 2
#define SPI_CLOCK_DIV4 4
#define SPI_CLOCK_DIV8 8
#define SPI_CLOCK_DIV16 16
typedef uint8_t BitOrder;
typedef uint8_t SPIMode;
class SPISettings { public: SPISettings(uint32_t = 4000000, uint8_t = MSBFIRST, uint8_t = SPI_MODE0) {} };
class SPIClass {
public:
	SPIClass(int = 0) {}
	void begin(int = -1, int = -1, int = -1, int = -1) {}
	void end() {}
	void beginTransaction(SPISettings) {}
	void endTransaction() {}
	uint8_t transfer(uint8_t) { return 0; }
	uint16_t transfer16(uint16_t) { return 0; }
	void transfer(void *p, size_t n) { memset(p, 0, n); }
	void setBitOrder(uint8_t) {}
	void setDataMode(uint8_t) {}
	void setClockDivider(uint8_t) {}
	void setFrequency(uint32_t) {}
};
extern SPIClass SPI, SPI1;
`;

const SERVO_H = String.raw`/* Written by Deployable: hobby servos, as the pulses they are given. */
#pragma once
#include "Arduino.h"
#include "deployable_core.h"
class Servo {
	int pin = -1, lo = 544, hi = 2400, us = 1500;
public:
	uint8_t attach(int p, int low = 544, int high = 2400) { pin = p; lo = low; hi = high; deployable_servo(pin, us); return 1; }
	void setPeriodHertz(int) {}
	void detach() { if (pin >= 0) deployable_servo_off(pin); pin = -1; }
	bool attached() { return pin >= 0; }
	void write(int v) { writeMicroseconds(v < 200 ? map(constrain(v, 0, 180), 0, 180, lo, hi) : v); }
	void writeMicroseconds(int v) { us = constrain(v, lo, hi); if (pin >= 0) deployable_servo(pin, us); }
	int readMicroseconds() { return us; }
	int read() { return map(us + 1, lo, hi, 0, 180); }
};
`;

const EEPROM_H = String.raw`/* Written by Deployable: a blank EEPROM. What is written lasts for the run. */
#pragma once
#include "Arduino.h"
class EEPROMClass {
	uint8_t m[4096];
public:
	EEPROMClass() { memset(m, 0xff, sizeof(m)); }
	bool begin(int = 0) { return true; }
	bool commit() { return true; }
	void end() {}
	uint8_t read(int i) { return i >= 0 && i < (int)sizeof(m) ? m[i] : 0xff; }
	void write(int i, uint8_t v) { if (i >= 0 && i < (int)sizeof(m)) m[i] = v; }
	void update(int i, uint8_t v) { write(i, v); }
	uint16_t length() { return 1024; }
	uint8_t &operator[](int i) { return m[(unsigned)i % sizeof(m)]; }
	template <class T> T &get(int i, T &v) { if (i >= 0 && i + sizeof(T) <= sizeof(m)) memcpy((void *)&v, m + i, sizeof(T)); return v; }
	template <class T> const T &put(int i, const T &v) { if (i >= 0 && i + sizeof(T) <= sizeof(m)) memcpy(m + i, (const void *)&v, sizeof(T)); return v; }
};
extern EEPROMClass EEPROM;
`;

const DHT_H = String.raw`/* Written by Deployable: a DHT sensor that reads the pretend sensors ambient_temp0 and humidity0. */
#pragma once
#include "Arduino.h"
#include "deployable_core.h"
#define DHT11 11
#define DHT12 12
#define DHT21 21
#define DHT22 22
#define AM2301 21
class DHT {
public:
	DHT(uint8_t pin, uint8_t type, uint8_t count = 6) {}
	void begin(uint8_t = 55) {}
	float readTemperature(bool f = false, bool force = false) { float c = deployable_temperature(); return f ? convertCtoF(c) : c; }
	float readHumidity(bool force = false) { return deployable_humidity(); }
	bool read(bool force = false) { return true; }
	float convertCtoF(float c) { return c * 1.8f + 32; }
	float convertFtoC(float f) { return (f - 32) * 0.55555f; }
	float computeHeatIndex(bool f = true) { return computeHeatIndex(readTemperature(f), readHumidity(), f); }
	float computeHeatIndex(float t, float h, bool f = true) {
		if (!f) t = convertCtoF(t);
		float hi = 0.5f * (t + 61.0f + (t - 68.0f) * 1.2f + h * 0.094f);
		if (hi > 79) hi = -42.379f + 2.04901523f * t + 10.14333127f * h - 0.22475541f * t * h - 0.00683783f * t * t - 0.05481717f * h * h + 0.00122874f * t * t * h + 0.00085282f * t * h * h - 0.00000199f * t * t * h * h;
		return f ? hi : convertFtoC(hi);
	}
};
`;

const NEOPIXEL_H = String.raw`/* Written by Deployable: Adafruit_NeoPixel's calls on the pretend LED strip. */
#pragma once
#include "Arduino.h"
#include "deployable_core.h"
#define NEO_RGB 0x06
#define NEO_GRB 0x52
#define NEO_RGBW 0x1b
#define NEO_GRBW 0xd2
#define NEO_BRG 0x58
#define NEO_KHZ800 0x0000
#define NEO_KHZ400 0x0100
typedef uint16_t neoPixelType;
class Adafruit_NeoPixel {
	uint8_t *px = nullptr;
	uint16_t n = 0;
	uint8_t dim = 255;
	bool begun = false;
public:
	Adafruit_NeoPixel(uint16_t count = 0, int16_t pin = 6, neoPixelType type = NEO_GRB + NEO_KHZ800) { updateLength(count); }
	~Adafruit_NeoPixel() { free(px); }
	void begin() { begun = true; }
	void updateLength(uint16_t count) { free(px); n = count; px = (uint8_t *)calloc(n ? n : 1, 3); }
	void updateType(neoPixelType) {}
	void setPin(int16_t) {}
	bool canShow() { return true; }
	/* A strip whose data pin was never set up by begin() shows nothing. */
	void show() {
		if (!begun) return;
		uint8_t *out = (uint8_t *)malloc(n * 3 + 1);
		for (int i = 0; i < n * 3; i++) out[i] = dim == 255 ? px[i] : (px[i] * (dim + 1)) >> 8;
		deployable_leds(out, n);
		free(out);
	}
	void setPixelColor(uint16_t i, uint8_t r, uint8_t g, uint8_t b, uint8_t w = 0) { if (i < n) { px[i * 3] = r; px[i * 3 + 1] = g; px[i * 3 + 2] = b; } }
	void setPixelColor(uint16_t i, uint32_t c) { setPixelColor(i, c >> 16, c >> 8, c); }
	uint32_t getPixelColor(uint16_t i) const { return i < n ? Color(px[i * 3], px[i * 3 + 1], px[i * 3 + 2]) : 0; }
	void fill(uint32_t c = 0, uint16_t from = 0, uint16_t count = 0) { for (uint16_t i = from; i < n && (!count || i < from + count); i++) setPixelColor(i, c); }
	void setBrightness(uint8_t b) { dim = b; }
	uint8_t getBrightness() const { return dim; }
	void clear() { memset(px, 0, n * 3); }
	uint16_t numPixels() const { return n; }
	uint8_t *getPixels() const { return px; }
	static uint32_t Color(uint8_t r, uint8_t g, uint8_t b) { return (uint32_t)r << 16 | (uint32_t)g << 8 | b; }
	static uint32_t Color(uint8_t r, uint8_t g, uint8_t b, uint8_t w) { return (uint32_t)w << 24 | Color(r, g, b); }
	static uint8_t gamma8(uint8_t x) { return (uint8_t)(pow(x / 255.0, 2.6) * 255.0 + 0.5); }
	static uint8_t sine8(uint8_t x) { return (uint8_t)(sin(x / 128.0 * PI) * 127.5 + 128); }
	static uint32_t gamma32(uint32_t c) { return Color(gamma8(c >> 16), gamma8(c >> 8), gamma8(c)); }
	static uint32_t ColorHSV(uint16_t hue, uint8_t sat = 255, uint8_t val = 255) {
		uint32_t h = (hue * 1530UL + 32768) / 65536;
		uint8_t r, g, b;
		if (h < 510) { b = 0; if (h < 255) { r = 255; g = h; } else { r = 510 - h; g = 255; } }
		else if (h < 1020) { r = 0; if (h < 765) { g = 255; b = h - 510; } else { g = 1020 - h; b = 255; } }
		else if (h < 1530) { g = 0; if (h < 1275) { r = h - 1020; b = 255; } else { r = 255; b = 1530 - h; } }
		else { r = 255; g = b = 0; }
		uint32_t v1 = 1 + val, s1 = 1 + sat, s2 = 255 - sat;
		return Color((((((r * s1) >> 8) + s2) * v1) >> 8), (((((g * s1) >> 8) + s2) * v1) >> 8), (((((b * s1) >> 8) + s2) * v1) >> 8));
	}
	void rainbow(uint16_t first = 0, int8_t reps = 1, uint8_t sat = 255, uint8_t val = 255, bool gammify = true) {
		for (uint16_t i = 0; i < n; i++) { uint32_t c = ColorHSV(first + (i * reps * 65536L) / n, sat, val); setPixelColor(i, gammify ? gamma32(c) : c); }
	}
};
`;

const LCD_H = String.raw`/* Written by Deployable: character displays (16x2, 20x4), drawn on the pretend screen. */
#pragma once
#include "Arduino.h"
#include "deployable_core.h"
class LiquidCrystal : public Print {
	char text[4][81];
	int cols = 16, rows = 2, x = 0, y = 0, slid = 0;
	bool on = true, begun = false;
	void draw() {
		if (!begun) return;
		for (int r = 0; r < rows && r < 4; r++) {
			char t[41];
			int c = 0;
			for (; c < cols && c < 40; c++) { int at = c + slid; char ch = on && at >= 0 && at < 80 ? text[r][at] : ' '; t[c] = ch; }
			t[c] = 0;
			deployable_lcd(r, t);
		}
	}
	void blank() { memset(text, ' ', sizeof(text)); }
protected:
	void size(int c, int r) { cols = c; rows = r; }
public:
	template <class... T> LiquidCrystal(int, T...) { blank(); }
	void begin(uint8_t c = 0, uint8_t r = 0, uint8_t = 0) { if (c) cols = c; if (r) rows = r; begun = true; blank(); x = y = slid = 0; draw(); }
	void clear() { delayMicroseconds(2000); blank(); x = y = slid = 0; draw(); }
	void home() { delayMicroseconds(2000); x = y = slid = 0; draw(); }
	void setCursor(uint8_t c, uint8_t r) { x = c; y = r < rows ? r : rows - 1; }
	void display() { on = true; draw(); }
	void noDisplay() { on = false; draw(); }
	void cursor() {}
	void noCursor() {}
	void blink() {}
	void noBlink() {}
	void autoscroll() {}
	void noAutoscroll() {}
	void leftToRight() {}
	void rightToLeft() {}
	void scrollDisplayLeft() { slid++; draw(); }
	void scrollDisplayRight() { slid--; draw(); }
	/* A sign of the sketch's own is shown as a hash. */
	void createChar(uint8_t, const uint8_t *) {}
	size_t write(uint8_t c) override { delayMicroseconds(40); if (y < 4 && x < 80) text[y][x++] = c < 32 || c > 126 ? '#' : c; draw(); return 1; }
	using Print::write;
};
`;

const LCD_I2C_H = String.raw`/* Written by Deployable. */
#pragma once
#include "LiquidCrystal.h"
#include "Wire.h"
class LiquidCrystal_I2C : public LiquidCrystal {
	int c, r;
public:
	LiquidCrystal_I2C(uint8_t addr, uint8_t cols, uint8_t rows) : LiquidCrystal(0), c(cols), r(rows) { size(cols, rows); }
	void init() { LiquidCrystal::begin(c, r); }
	void begin(uint8_t = 0, uint8_t = 0, uint8_t = 0) { init(); }
	void backlight() {}
	void noBacklight() {}
	void setBacklight(uint8_t) {}
};
`;

const FASTLED_H = String.raw`/* Written by Deployable: the calls of FastLED most sketches use, on the pretend LED strip. Colours are near FastLED's, not equal to them. */
#pragma once
#include "Arduino.h"
#include "deployable_core.h"
typedef uint8_t fract8;
inline uint8_t scale8(uint8_t v, uint8_t s) { return ((uint16_t)v * (1 + s)) >> 8; }
inline uint8_t qadd8(uint8_t a, uint8_t b) { unsigned t = a + b; return t > 255 ? 255 : t; }
inline uint8_t qsub8(uint8_t a, uint8_t b) { return a > b ? a - b : 0; }
struct CHSV { union { uint8_t h; uint8_t hue; }; union { uint8_t s; uint8_t sat; }; union { uint8_t v; uint8_t val; }; CHSV(uint8_t a = 0, uint8_t b = 255, uint8_t c = 255) : h(a), s(b), v(c) {} };
struct CRGB {
	union { uint8_t r; uint8_t red; }; union { uint8_t g; uint8_t green; }; union { uint8_t b; uint8_t blue; };
	enum HTMLColorCode { Black = 0, White = 0xFFFFFF, Red = 0xFF0000, Green = 0x008000, Lime = 0x00FF00, Blue = 0x0000FF, Yellow = 0xFFFF00, Orange = 0xFFA500, Purple = 0x800080, Magenta = 0xFF00FF, Cyan = 0x00FFFF, Aqua = 0x00FFFF, Pink = 0xFFC0CB, DeepPink = 0xFF1493, Teal = 0x008080, Gold = 0xFFD700, Violet = 0xEE82EE, Indigo = 0x4B0082, OrangeRed = 0xFF4500, DarkBlue = 0x00008B, SkyBlue = 0x87CEEB, Gray = 0x808080, Navy = 0x000080, Maroon = 0x800000 };
	CRGB(uint8_t a = 0, uint8_t c = 0, uint8_t d = 0) : r(a), g(c), b(d) {}
	CRGB(uint32_t c) : r(c >> 16), g(c >> 8), b(c) {}
	CRGB(HTMLColorCode c) : CRGB((uint32_t)c) {}
	CRGB(const CHSV &c) {
		uint16_t h = c.h * 6; uint8_t k = h & 255, p = scale8(c.v, 255 - c.s), q = scale8(c.v, 255 - scale8(c.s, k)), t = scale8(c.v, 255 - scale8(c.s, 255 - k));
		switch (h >> 8) { case 0: r = c.v; g = t; b = p; break; case 1: r = q; g = c.v; b = p; break; case 2: r = p; g = c.v; b = t; break; case 3: r = p; g = q; b = c.v; break; case 4: r = t; g = p; b = c.v; break; default: r = c.v; g = p; b = q; }
	}
	CRGB &setRGB(uint8_t a, uint8_t c, uint8_t d) { r = a; g = c; b = d; return *this; }
	CRGB &setHSV(uint8_t a, uint8_t c, uint8_t d) { return *this = CRGB(CHSV(a, c, d)); }
	CRGB &nscale8(uint8_t s) { r = scale8(r, s); g = scale8(g, s); b = scale8(b, s); return *this; }
	CRGB &fadeToBlackBy(uint8_t f) { return nscale8(255 - f); }
	CRGB &operator+=(const CRGB &o) { r = qadd8(r, o.r); g = qadd8(g, o.g); b = qadd8(b, o.b); return *this; }
	CRGB &operator-=(const CRGB &o) { r = qsub8(r, o.r); g = qsub8(g, o.g); b = qsub8(b, o.b); return *this; }
	CRGB &operator|=(const CRGB &o) { r = r > o.r ? r : o.r; g = g > o.g ? g : o.g; b = b > o.b ? b : o.b; return *this; }
	uint8_t &operator[](int i) { return i == 0 ? r : i == 1 ? g : b; }
	explicit operator bool() const { return r || g || b; }
	bool operator==(const CRGB &o) const { return r == o.r && g == o.g && b == o.b; }
	bool operator!=(const CRGB &o) const { return !(*this == o); }
};
inline CRGB operator+(CRGB a, const CRGB &b) { return a += b; }
enum EOrder { RGB = 0012, RBG = 0021, GRB = 0102, GBR = 0120, BRG = 0201, BGR = 0210 };
enum { TypicalLEDStrip = 0xFFB0F0, TypicalSMD5050 = 0xFFB0F0, UncorrectedColor = 0xFFFFFF, Tungsten100W = 0xFFD6AA };
template <uint8_t PIN, EOrder O = GRB> struct WS2812B {};
template <uint8_t PIN, EOrder O = GRB> struct WS2812 {};
template <uint8_t PIN, EOrder O = GRB> struct WS2811 {};
template <uint8_t PIN, EOrder O = GRB> struct SK6812 {};
template <uint8_t PIN> struct NEOPIXEL {};
struct CLEDController { CLEDController &setCorrection(uint32_t) { return *this; } CLEDController &setTemperature(uint32_t) { return *this; } };
class CFastLED {
	CRGB *px = nullptr; int n = 0; uint8_t dim = 255; CLEDController c;
	CLEDController &add(CRGB *p, int k) { px = p; n = k; return c; }
public:
	template <template <uint8_t, EOrder> class T, uint8_t PIN, EOrder O> CLEDController &addLeds(CRGB *p, int k, int = 0) { return add(p, k); }
	template <template <uint8_t, EOrder> class T, uint8_t PIN> CLEDController &addLeds(CRGB *p, int k, int = 0) { return add(p, k); }
	template <template <uint8_t> class T, uint8_t PIN> CLEDController &addLeds(CRGB *p, int k, int = 0) { return add(p, k); }
	void setBrightness(uint8_t b) { dim = b; }
	uint8_t getBrightness() { return dim; }
	void setMaxPowerInVoltsAndMilliamps(uint8_t, uint32_t) {}
	void setMaxRefreshRate(uint16_t) {}
	void clear(bool write = false) { for (int i = 0; i < n; i++) px[i] = CRGB(); if (write) show(); }
	int size() { return n; }
	void show() { show(dim); }
	void show(uint8_t b) { uint8_t *o = (uint8_t *)malloc(n * 3 + 1); for (int i = 0; i < n; i++) { CRGB c = px[i]; if (b != 255) c.nscale8(b); o[i * 3] = c.r; o[i * 3 + 1] = c.g; o[i * 3 + 2] = c.b; } deployable_leds(o, n); free(o); }
	void delay(unsigned long ms) { show(); ::delay(ms); }
};
static CFastLED FastLED;
inline void fill_solid(CRGB *p, int n, const CRGB &c) { while (n-- > 0) *p++ = c; }
inline void fill_rainbow(CRGB *p, int n, uint8_t hue, uint8_t step = 5) { for (int i = 0; i < n; i++, hue += step) p[i] = CHSV(hue, 240, 255); }
inline void fadeToBlackBy(CRGB *p, int n, uint8_t f) { for (int i = 0; i < n; i++) p[i].fadeToBlackBy(f); }
inline void nscale8(CRGB *p, int n, uint8_t s) { for (int i = 0; i < n; i++) p[i].nscale8(s); }
inline CRGB blend(const CRGB &a, const CRGB &b, fract8 f) { return CRGB(a.r + (((int)b.r - a.r) * f) / 255, a.g + (((int)b.g - a.g) * f) / 255, a.b + (((int)b.b - a.b) * f) / 255); }
inline uint8_t sin8(uint8_t x) { return (uint8_t)(sin(x / 128.0 * PI) * 127.5 + 128); }
inline uint8_t cos8(uint8_t x) { return sin8(x + 64); }
inline uint8_t beat8(uint16_t bpm) { return (uint8_t)((uint64_t)millis() * bpm * 256 / 60000); }
inline uint8_t beatsin8(uint16_t bpm, uint8_t lo = 0, uint8_t hi = 255, uint32_t = 0, uint8_t phase = 0) { return lo + scale8(sin8(beat8(bpm) + phase), hi - lo); }
inline uint16_t beatsin16(uint16_t bpm, uint16_t lo = 0, uint16_t hi = 65535) { return lo + (uint16_t)((sin(millis() * bpm / 60000.0 * TWO_PI) + 1) / 2 * (hi - lo)); }
inline uint8_t random8() { return random(256); }
inline uint8_t random8(uint8_t n) { return random(n); }
inline uint8_t random8(uint8_t a, uint8_t b) { return random(a, b); }
inline uint16_t random16() { return random(65536); }
inline uint16_t random16(uint16_t n) { return random(n); }
struct CEveryN { unsigned long last, every; CEveryN(unsigned long ms) : last(millis()), every(ms) {} bool ready() { unsigned long t = millis(); if (t - last < every) return false; last = t; return true; } };
#define DPL_JOIN2(a, b) a##b
#define DPL_JOIN(a, b) DPL_JOIN2(a, b)
#define EVERY_N_MILLISECONDS(n) static CEveryN DPL_JOIN(every_, __LINE__)(n); if (DPL_JOIN(every_, __LINE__).ready())
#define EVERY_N_MILLIS(n) EVERY_N_MILLISECONDS(n)
#define EVERY_N_SECONDS(n) EVERY_N_MILLISECONDS((n) * 1000UL)
#define FASTLED_USING_NAMESPACE
#define FL_PROGMEM
`;

/** B0 to B11111111, as Arduino's binary.h names them. */
const binaryH = (): string => {
  const out = ["#pragma once"];
  for (let digits = 1; digits <= 8; digits++) for (let v = 0; v < 1 << digits; v++) out.push(`#define B${v.toString(2).padStart(digits, "0")} ${v}`);
  // termios.h of the computer the simulation runs on names line speeds this way too; Arduino's meaning is the sketch's.
  return `${out.join("\n")}\n`;
};

const ONLY = (what: string) => `#pragma once\n#include "Arduino.h"\n${what}`;

/** The headers a sketch or a library finds here, before any library's own. */
export const CORE_HEADERS: Record<string, string> = {
  "Arduino.h": ARDUINO_H, "WProgram.h": ONLY(""), "Print.h": ONLY(""), "Stream.h": ONLY(""), "WString.h": ONLY(""), "HardwareSerial.h": ONLY(""), "Printable.h": ONLY(""),
  "pgmspace.h": ONLY(""), "avr/pgmspace.h": ONLY(""), "avr/io.h": ONLY(""), "avr/interrupt.h": ONLY(""), "util/delay.h": ONLY("#define _delay_ms(x) delay(x)\n#define _delay_us(x) delayMicroseconds(x)\n"),
  "Wire.h": WIRE_H, "SPI.h": SPI_H, "Servo.h": SERVO_H, "ESP32Servo.h": '#pragma once\n#include "Servo.h"\n', "EEPROM.h": EEPROM_H, "DHT.h": DHT_H,
  "Adafruit_NeoPixel.h": NEOPIXEL_H, "FastLED.h": FASTLED_H, "LiquidCrystal.h": LCD_H, "LiquidCrystal_I2C.h": LCD_I2C_H, "deployable_core.h": CORE_H, "binary.h": binaryH(),
};
/** The sources built with every sketch. */
export const CORE_SOURCES: Record<string, string> = { "deployable_core.cpp": CORE_CPP, "deployable_drawn.cpp": DRAWN_CPP };
