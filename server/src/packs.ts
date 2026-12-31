/**
 * Board packs: a checked starting point for a chip. The parts that are the same for every
 * project on that chip, and that are easiest to get wrong (start-up code, the memory layout,
 * clock, tick and UART bring-up), are supplied here, so only the application has to be
 * written. Bare-metal packs all expose the same small API (bsp/board.h), so an application
 * moves between those boards unchanged. Zephyr packs fix the project files and leave the
 * rest to the RTOS.
 *
 * This file is plain data with no imports: the browser studio and the bench both use it.
 * What is checked, and where: packs.test.ts builds every bare-metal pack where arm-none-eabi-gcc is installed, and
 * holds its vector table to the vendor's start-up file (tests/fixtures/packs/) and its register addresses to ST's
 * CMSIS headers where a Zephyr workspace has them. `--self-test` builds every pack and runs it on each emulator it
 * is mapped to, timing its tick against the emulator's clock. Nothing here has been run on the boards themselves.
 */

export type PackFiles = Record<string, string>;

export interface BoardPack {
  id: string;
  /** Shown in self-test output. */
  name: string;
  /** Catalog targets this pack serves. */
  targets: string[];
  /** Files placed in the project. They are fixed: the application may use them but not replace them. */
  files: PackFiles;
  /** What whoever writes the application is told about the pack. */
  brief: string;
  /** Where the application goes. */
  entry: string;
  /** How the project is built. Zephyr packs need a Zephyr workspace on the bench. */
  buildSystem: "make" | "zephyr";
  /** The build system's name for the board, where it needs one. */
  board?: string;
  /** How firmware gets onto the real board without extra tools, where the board allows it. */
  hardware?: { drive: string; firmware: string; console: string };
  /** Pins the board package itself uses, and what for: the application must not give them another job. */
  reserved?: Record<string, string>;
  /** Peripherals whose clock the board package enables (its console UART, its LED's port). */
  clocks?: string[];
  /** Emulators that can run this pack, and how. `tested` is false where the mapping has not been confirmed by a run. */
  emulators: { qemu?: { machine: string }; renode?: { platform: string; uart: string; tested: boolean; /** The SysTick clock the firmware counts time by, where the platform's own differs. */ systickHz?: number } };
  /** Bare-metal packs: what the application calls on, for the short brief (leanBrief). */
  api?: {
    /** The user LED, as board.h describes it. */
    led: string;
    /** Interrupt handlers the board package defines itself: the application must not. */
    owned: string[];
    /** A device handler the application could define, to show the names. */
    example: string;
    /** The vendor's CMSIS device header, where the pack fetches the vendor's headers. */
    cmsisHeader?: string;
    /** The debug-probe tools "make flash" tries. */
    flashTools?: string[];
  };
}

const BOARD_H = (chip: string, clock: string, led: string) => `#ifndef BOARD_H
#define BOARD_H

#include <stdint.h>

/* Board support for the ${chip} (${clock} after reset).
 * Call board_init() first. After it, printf() writes to the console UART (115200 8N1) and
 * getchar()/scanf() read from it. The same functions exist on every Deployable board pack.
 *
 * The console is built in only when the application uses it (printf, puts, getchar, scanf, uart_write,
 * uart_getc and their relatives): the Makefile looks for those calls in src/. An application that uses none
 * of them is built with BOARD_NO_CONSOLE, and board_init() then leaves the console UART, its pins, its clock
 * and its interrupt exactly as they are after reset. The build output says which on its "Console:" line. */

void     board_init(void);
uint32_t millis(void);            /* milliseconds since board_init(), from a 1 kHz tick */
void     delay_ms(uint32_t ms);   /* waits in board_idle(), so the waiting counts as idle time */
void     led_set(int on);         /* ${led} */
void     led_toggle(void);
void     uart_write(const char *s);  /* a \\n is sent as CR LF, as printf() sends it */
void     uart_flush(void);        /* returns when the last byte written has left the pin: call it before stopping the clock or sleeping */

int      uart_getc(void);         /* next console byte, or -1; received by interrupt into a 256-byte buffer */
uint32_t uart_dropped(void);      /* console bytes lost so far because that buffer was full when they arrived */

extern uint32_t SystemCoreClock;  /* core clock (HCLK) in Hz; the tick and the console baud are timed from it */
void     board_clock_changed(void);  /* after changing the clock and SystemCoreClock: re-times the tick and console */

void     board_idle(void);        /* sleep until the next interrupt; time spent here counts as idle */
uint32_t board_cpu_load_permille(void); /* time outside board_idle() over the last second, 0..1000, cycle-accurate */

void     app_tick(void);          /* optional: define it to run code every 1 ms in the tick interrupt; it is called from the first tick after board_init() */

/* Interrupt masking for data shared with an interrupt handler, the same on every pack and needing no vendor header:
 *     uint32_t m = board_irq_save(); ... ; board_irq_restore(m);
 * puts the mask back as it was, so it is also right where interrupts were already off. board_irq_enable(n) enables
 * device interrupt n (its position in bsp/startup.c's vector table) in the NVIC. In unit tests built on the build
 * computer (HOST_TEST) there are no interrupts, and they do nothing. */
#if defined(__arm__) && !defined(HOST_TEST)
static inline uint32_t board_irq_save(void)
{
    uint32_t m;
    __asm__ volatile ("mrs %0, primask\\n\\tcpsid i" : "=r" (m) :: "memory");
    return m;
}
static inline void board_irq_restore(uint32_t m)
{
    __asm__ volatile ("msr primask, %0" :: "r" (m) : "memory");
}
static inline void board_irq_enable(uint32_t n)
{
    *(volatile uint32_t *)(0xE000E100u + 4u * (n / 32u)) = 1u << (n % 32u);    /* NVIC_ISER */
}
#else
static inline uint32_t board_irq_save(void)      { return 0u; }
static inline void board_irq_restore(uint32_t m) { (void)m; }
static inline void board_irq_enable(uint32_t n)  { (void)n; }
#endif

#endif
`;

/** The parts of board.c that do not depend on the chip: time, idle accounting, console text and input, the C library's hooks. */
const COMMON_C = `
uint32_t SystemCoreClock = CPU_HZ;

uint32_t millis(void)
{
    return s_ticks;
}

/* Idle accounting. Interrupts are masked around WFI, so the core still wakes on a pending interrupt
 * but the handler runs only after the idle time has been taken: handler time counts as busy. */
static volatile uint32_t s_idle;                 /* idle timer counts in the current second */
static volatile uint32_t s_window;               /* ticks in the current second */
static volatile uint32_t s_load;                 /* last full second, 0..1000 */

void board_idle(void)
{
    uint32_t primask;
    __asm__ volatile ("mrs %0, primask" : "=r" (primask));
    __asm__ volatile ("cpsid i" ::: "memory");
    const uint32_t t0 = stamp();
    __asm__ volatile ("dsb\\n\\twfi" ::: "memory");
    const uint32_t t1 = stamp();
    s_idle += t1 - t0;
    if (primask == 0u) __asm__ volatile ("cpsie i" ::: "memory");
}

static void every_ms(void)
{
    if (++s_window >= 1000u) {
        const uint32_t total = 1000u * s_per_ms;
        const uint32_t idle = s_idle;
        s_idle = 0u;
        s_window = 0u;
        s_load = idle >= total ? 0u : (total - idle) / s_per_ms;
    }
}

uint32_t board_cpu_load_permille(void)
{
    return s_load;
}

void delay_ms(uint32_t ms)
{
    const uint32_t start = millis();
    while ((uint32_t)(millis() - start) < ms) board_idle();
}

void board_clock_changed(void)
{
    clock_follow();
}

#ifndef BOARD_NO_CONSOLE
/* Console input: the receive interrupt puts bytes in, uart_getc() takes them out. One writer, one reader. */
#define RX_SIZE 256u
static volatile uint8_t  s_rx[RX_SIZE];
static volatile uint32_t s_rx_head, s_rx_tail;
static volatile uint32_t s_rx_dropped;           /* bytes that arrived with the buffer full */

static void rx_put(uint8_t b)
{
    const uint32_t head = s_rx_head;
    const uint32_t next = (head + 1u) % RX_SIZE;
    if (next != s_rx_tail) {
        s_rx[head] = b;
        s_rx_head = next;
    } else {
        s_rx_dropped++;                          /* full: the newest byte is lost, and counted so the loss can be seen */
    }
}

uint32_t uart_dropped(void)
{
    return s_rx_dropped;
}

int uart_getc(void)
{
    const uint32_t tail = s_rx_tail;
    if (tail == s_rx_head) return -1;
    const int c = s_rx[tail];
    s_rx_tail = (tail + 1u) % RX_SIZE;
    return c;
}

/* A line end goes out as CR LF, as printf()'s does: a terminal given LF alone starts the next line in the
   column where the last one ended. A CR the caller wrote itself is not doubled. */
void uart_write(const char *s)
{
    char prev = '\\0';
    for (; *s != '\\0'; prev = *s++) {
        if (*s == '\\n' && prev != '\\r') uart_putc('\\r');
        uart_putc(*s);
    }
}

/* uart_write() returns once the last byte is handed to the transmitter, which is still shifting it out. */
void uart_flush(void)
{
    uart_drain();
}
#else
/* Built without the console: nothing arrives and what is written goes nowhere. */
int uart_getc(void)             { return -1; }
uint32_t uart_dropped(void)     { return 0u; }
void uart_write(const char *s)  { (void)s; }
void uart_flush(void)           { }
#endif

/* The C library's hooks into the system. */
extern char end[];
static char *s_heap = end;

/* The heap grows up from the end of .bss and must not reach the stack, which grows down from the top of RAM. */
void *_sbrk(int incr)
{
    const char *sp;
    __asm__ volatile ("mov %0, sp" : "=r" (sp));
    if (s_heap + incr > sp - 256) {
        errno = ENOMEM;
        return (void *)-1;
    }
    char *prev = s_heap;
    s_heap += incr;
    return prev;
}

int _close(int fd)                       { (void)fd; return -1; }
int _lseek(int fd, int off, int whence)  { (void)fd; (void)off; (void)whence; return 0; }
int _isatty(int fd)                      { (void)fd; return 1; }
int _fstat(int fd, void *st)             { (void)fd; (void)st; return 0; }
int _kill(int pid, int sig)              { (void)pid; (void)sig; return -1; }
int _getpid(void)                        { return 1; }
void _exit(int code)                     { (void)code; for (;;) { } }

/* getchar() and scanf() end up here: wait (idle) for at least one byte, then take what has arrived. */
int _read(int fd, char *buf, int len)
{
    (void)fd;
#ifndef BOARD_NO_CONSOLE
    if (len <= 0) return 0;
    int c;
    while ((c = uart_getc()) < 0) board_idle();
    int n = 0;
    buf[n++] = (char)c;
    while (n < len && (c = uart_getc()) >= 0) buf[n++] = (char)c;
    return n;
#else
    (void)buf; (void)len;
    return 0;                                    /* no console: end of input */
#endif
}

/* printf() and friends end up here. */
int _write(int fd, const char *buf, int len)
{
    (void)fd;
#ifndef BOARD_NO_CONSOLE
    for (int i = 0; i < len; i++) {
        if (buf[i] == '\\n') uart_putc('\\r');
        uart_putc(buf[i]);
    }
#else
    (void)buf;
#endif
    return len;
}
`;

/** What every board.c starts with: shared state and the functions each board provides. */
const HEAD_C = `#include "board.h"
#include <errno.h>
#include <stdio.h>

#define REG(addr) (*(volatile uint32_t *)(addr))
#define SCB_ICSR       REG(0xE000ED04u)
#define NVIC_ISER(n)   REG(0xE000E100u + 4u * ((uint32_t)(n) / 32u))
#define NVIC_ENABLE(n) (NVIC_ISER(n) = 1u << ((uint32_t)(n) % 32u))

static volatile uint32_t s_ticks;
static uint32_t s_per_ms = 1u;                   /* tick-timer counts per millisecond */

/* Optional: an application that defines app_tick() has it called every millisecond from the tick interrupt. */
void app_tick(void) __attribute__((weak));

/* Provided by each board below. */
static uint32_t stamp(void);                     /* a time stamp in tick-timer counts */
static void clock_follow(void);                  /* re-time the tick and the console from SystemCoreClock */
/* Provided by the common part at the end. */
static void every_ms(void);
#ifndef BOARD_NO_CONSOLE
/* The console: provided by each board below, and left out of a build whose application does not use it. */
static void uart_putc(char c);
static void uart_drain(void);                    /* waits until the transmitter has sent everything it was given */
static void console_init(void);                  /* the UART's clock, pins, settings and receive interrupt */
static void rx_put(uint8_t b);
#endif
`;

/** The Cortex-M system tick, used as the 1 kHz time base on chips that have it. */
const SYSTICK_C = `
#ifndef TICK_HZ
#define TICK_HZ SystemCoreClock
#endif
#define SYST_CSR     REG(0xE000E010u)
#define SYST_RVR     REG(0xE000E014u)
#define SYST_CVR     REG(0xE000E018u)

void SysTick_Handler(void)
{
    s_ticks++;
    every_ms();
    if (app_tick) app_tick();
}

static void tick_init(void)
{
    s_per_ms = TICK_HZ / 1000u;
    SYST_RVR = s_per_ms - 1u;
    SYST_CVR = 0u;
    SYST_CSR = 7u;                               /* core clock, interrupt, enable */
}

/* The tick count and the counter within the tick. With interrupts masked the counter may have
 * wrapped before the tick was counted: the pending SysTick interrupt says so. */
static uint32_t stamp(void)
{
    uint32_t t, v;
    do { t = s_ticks; v = SYST_CVR; } while (t != s_ticks);
    if ((SCB_ICSR & (1u << 26)) != 0u) { v = SYST_CVR; t++; }
    return t * s_per_ms + (s_per_ms - 1u - v);
}
`;

/** STM32 bus clocks: the console's USART runs from an APB bus, the core clock divided by that bus's prescaler. */
const STM32_APB_C = `
/* An APB prescaler field (PPREx): 0xx = 1, 100 = 2, 101 = 4, 110 = 8, 111 = 16. */
static uint32_t apb_clock(uint32_t ppre)
{
    return ppre < 4u ? SystemCoreClock : SystemCoreClock >> (ppre - 3u);
}
`;

/** Start-up code: the vector table, memory initialisation, then main(). `irqs` names device interrupt handlers by number. */
const STARTUP_C = (irqs: Record<number, string> = {}) => {
  const count = Math.max(-1, ...Object.keys(irqs).map(Number)) + 1;
  // Each device entry carries its interrupt number: the number NVIC calls take.
  const device = Array.from({ length: count }, (_, i) => `    ${`${irqs[i] ?? "Default_Handler"},`.padEnd(36)}/* ${i} */`).join("\n");
  // Every device handler is weak: the application defines only those it uses, by their usual names.
  const decls = Object.values(irqs).map((n) => `void ${n}(void) __attribute__((weak, alias("Default_Handler")));`).join("\n");
  return `#include <stdint.h>
#include <string.h>

/* Linker-script symbols. Declared as arrays so the compiler treats each as the start of
 * a region of unknown size, not as a single object. */
extern char _sdata[], _edata[], _sbss[], _ebss[];
extern const char _sidata[];
extern uint32_t _estack;
int main(void);
void Default_Handler(void);
void SysTick_Handler(void) __attribute__((weak, alias("Default_Handler")));
${decls}

void Reset_Handler(void)
{
#if defined(__ARM_FP)
    /* Built for the floating-point unit: switch it on before any code can use it. */
    (*(volatile uint32_t *)0xE000ED88u) |= (0xFu << 20);
    __asm__ volatile ("dsb\\n\\tisb" ::: "memory");
#endif
    /* The two symbols in each pair bound one region; the linker script guarantees their order. The sizes are worked
     * out on the addresses as numbers: the symbols are separate objects to the compiler and to static analysers,
     * and subtracting pointers to separate objects is not defined in C. */
    memcpy(_sdata, _sidata, (size_t)((uintptr_t)_edata - (uintptr_t)_sdata));
    memset(_sbss, 0, (size_t)((uintptr_t)_ebss - (uintptr_t)_sbss));
    (void)main();
    for (;;) { }
}

/* What a fault, or an interrupt nobody handles, leaves behind. The firmware stops there, and this record says
 * why: read board_fault in a debugger or a memory dump. "exception" is the number of the exception that was
 * taken (3 is a hard fault; 16 and up are device interrupts, number 16 being interrupt 0), "pc" is the
 * instruction that was running, "lr" its caller. The status registers exist on Armv7-M and Armv8-M Mainline
 * cores and read as zero elsewhere. */
struct board_fault {
    uint32_t exception;
    uint32_t r0, r1, r2, r3, r12, lr, pc, xpsr;
    uint32_t cfsr, hfsr, mmfar, bfar;
};
volatile struct board_fault board_fault;

__attribute__((used))
static void fault_record(const uint32_t *frame)
{
    board_fault.exception = (*(volatile uint32_t *)0xE000ED04u) & 0x1FFu;       /* ICSR.VECTACTIVE */
    board_fault.r0 = frame[0]; board_fault.r1 = frame[1]; board_fault.r2 = frame[2]; board_fault.r3 = frame[3];
    board_fault.r12 = frame[4]; board_fault.lr = frame[5]; board_fault.pc = frame[6]; board_fault.xpsr = frame[7];
#if defined(__ARM_ARCH_ISA_THUMB) && (__ARM_ARCH_ISA_THUMB == 2)
    board_fault.cfsr  = *(volatile uint32_t *)0xE000ED28u;
    board_fault.hfsr  = *(volatile uint32_t *)0xE000ED2Cu;
    board_fault.mmfar = *(volatile uint32_t *)0xE000ED34u;
    board_fault.bfar  = *(volatile uint32_t *)0xE000ED38u;
    /* With a debugger attached (DHCSR.C_DEBUGEN), stop in it here, on the record just written. */
    if (((*(volatile uint32_t *)0xE000EDF0u) & 1u) != 0u) __asm__ volatile ("bkpt #0");
#endif
    for (;;) { }
}

/* Every fault and every unhandled interrupt arrives here. The exception frame is on whichever stack was in
 * use (bit 2 of the return code in LR says which); its address goes to fault_record(). Written for the
 * smallest instruction set (Armv6-M), so the same code serves every Cortex-M core. */
__attribute__((naked))
void Default_Handler(void)
{
    __asm__ volatile (
        "movs r0, #4\\n"
        "mov  r1, lr\\n"
        "tst  r0, r1\\n"
        "beq  1f\\n"
        "mrs  r0, psp\\n"
        "b    2f\\n"
        "1:\\n"
        "mrs  r0, msp\\n"
        "2:\\n"
        "ldr  r1, =fault_record\\n"
        "bx   r1\\n"
        ".ltorg\\n");
}

void NMI_Handler(void)        __attribute__((weak, alias("Default_Handler")));
void HardFault_Handler(void)  __attribute__((weak, alias("Default_Handler")));
void SVC_Handler(void)        __attribute__((weak, alias("Default_Handler")));
void PendSV_Handler(void)     __attribute__((weak, alias("Default_Handler")));

__attribute__((section(".vectors"), used))
static void (*const vectors[])(void) = {
    (void (*)(void))&_estack,
    Reset_Handler,
    NMI_Handler,
    HardFault_Handler,
    Default_Handler, Default_Handler, Default_Handler,
    0, 0, 0, 0,
    SVC_Handler,
    Default_Handler,
    0,
    PendSV_Handler,
    SysTick_Handler,
${device}
};
`;
};

const LINK_LD = (flashOrigin: string, flashK: number, ramK: number) => `MEMORY
{
  FLASH (rx)  : ORIGIN = ${flashOrigin}, LENGTH = ${flashK}K
  RAM   (rwx) : ORIGIN = 0x20000000, LENGTH = ${ramK}K
}

ENTRY(Reset_Handler)

SECTIONS
{
  .text :
  {
    KEEP(*(.vectors))
    *(.text*)
    *(.rodata*)
    . = ALIGN(4);
  } > FLASH

  _sidata = LOADADDR(.data);
  .data :
  {
    . = ALIGN(4);
    _sdata = .;
    *(.data*)
    . = ALIGN(4);
    _edata = .;
  } > RAM AT > FLASH

  .bss (NOLOAD) :
  {
    . = ALIGN(4);
    _sbss = .;
    *(.bss*)
    *(COMMON)
    . = ALIGN(4);
    _ebss = .;
    end = .;
    _end = .;
  } > RAM AT > RAM

  _estack = ORIGIN(RAM) + LENGTH(RAM);
}
`;

/**
 * Device interrupt vectors, by position, taken from ST's own GNU start-up files (cmsis-device-g4 v1.2.6,
 * cmsis-device-f4 v2.6.9, cmsis-device-f2 v2.2.6, cmsis-device-f1 v4.3.5; Apache-2.0). Each becomes a weak
 * handler in the pack's start-up code, so an application only has to define, say, TIM2_IRQHandler.
 *
 * The tables are typed in, and checked: packs.test.ts holds each to the vendor's start-up file of that release,
 * position by position, with packfacts.ts (tests/fixtures/packs/ keeps those files' vector tables). They are not
 * made from the SVD: it names some interrupts otherwise (DMA1_CH1 for DMA1_Channel1), and an
 * application's handler under the vendor's name would then never be called.
 */

const STM32G431_IRQS: Record<number, string> = {
  0: "WWDG_IRQHandler", 1: "PVD_PVM_IRQHandler", 2: "RTC_TAMP_LSECSS_IRQHandler", 3: "RTC_WKUP_IRQHandler",
  4: "FLASH_IRQHandler", 5: "RCC_IRQHandler", 6: "EXTI0_IRQHandler", 7: "EXTI1_IRQHandler", 8: "EXTI2_IRQHandler",
  9: "EXTI3_IRQHandler", 10: "EXTI4_IRQHandler", 11: "DMA1_Channel1_IRQHandler", 12: "DMA1_Channel2_IRQHandler",
  13: "DMA1_Channel3_IRQHandler", 14: "DMA1_Channel4_IRQHandler", 15: "DMA1_Channel5_IRQHandler",
  16: "DMA1_Channel6_IRQHandler", 18: "ADC1_2_IRQHandler", 19: "USB_HP_IRQHandler", 20: "USB_LP_IRQHandler",
  21: "FDCAN1_IT0_IRQHandler", 22: "FDCAN1_IT1_IRQHandler", 23: "EXTI9_5_IRQHandler",
  24: "TIM1_BRK_TIM15_IRQHandler", 25: "TIM1_UP_TIM16_IRQHandler", 26: "TIM1_TRG_COM_TIM17_IRQHandler",
  27: "TIM1_CC_IRQHandler", 28: "TIM2_IRQHandler", 29: "TIM3_IRQHandler", 30: "TIM4_IRQHandler",
  31: "I2C1_EV_IRQHandler", 32: "I2C1_ER_IRQHandler", 33: "I2C2_EV_IRQHandler", 34: "I2C2_ER_IRQHandler",
  35: "SPI1_IRQHandler", 36: "SPI2_IRQHandler", 37: "USART1_IRQHandler", 38: "USART2_IRQHandler",
  39: "USART3_IRQHandler", 40: "EXTI15_10_IRQHandler", 41: "RTC_Alarm_IRQHandler", 42: "USBWakeUp_IRQHandler",
  43: "TIM8_BRK_IRQHandler", 44: "TIM8_UP_IRQHandler", 45: "TIM8_TRG_COM_IRQHandler", 46: "TIM8_CC_IRQHandler",
  49: "LPTIM1_IRQHandler", 51: "SPI3_IRQHandler", 52: "UART4_IRQHandler", 54: "TIM6_DAC_IRQHandler",
  55: "TIM7_IRQHandler", 56: "DMA2_Channel1_IRQHandler", 57: "DMA2_Channel2_IRQHandler",
  58: "DMA2_Channel3_IRQHandler", 59: "DMA2_Channel4_IRQHandler", 60: "DMA2_Channel5_IRQHandler",
  63: "UCPD1_IRQHandler", 64: "COMP1_2_3_IRQHandler", 65: "COMP4_IRQHandler", 75: "CRS_IRQHandler",
  76: "SAI1_IRQHandler", 81: "FPU_IRQHandler", 90: "RNG_IRQHandler", 91: "LPUART1_IRQHandler",
  92: "I2C3_EV_IRQHandler", 93: "I2C3_ER_IRQHandler", 94: "DMAMUX_OVR_IRQHandler", 97: "DMA2_Channel6_IRQHandler",
  100: "CORDIC_IRQHandler", 101: "FMAC_IRQHandler",
};

const STM32F405_IRQS: Record<number, string> = {
  0: "WWDG_IRQHandler", 1: "PVD_IRQHandler", 2: "TAMP_STAMP_IRQHandler", 3: "RTC_WKUP_IRQHandler",
  4: "FLASH_IRQHandler", 5: "RCC_IRQHandler", 6: "EXTI0_IRQHandler", 7: "EXTI1_IRQHandler", 8: "EXTI2_IRQHandler",
  9: "EXTI3_IRQHandler", 10: "EXTI4_IRQHandler", 11: "DMA1_Stream0_IRQHandler", 12: "DMA1_Stream1_IRQHandler",
  13: "DMA1_Stream2_IRQHandler", 14: "DMA1_Stream3_IRQHandler", 15: "DMA1_Stream4_IRQHandler",
  16: "DMA1_Stream5_IRQHandler", 17: "DMA1_Stream6_IRQHandler", 18: "ADC_IRQHandler", 19: "CAN1_TX_IRQHandler",
  20: "CAN1_RX0_IRQHandler", 21: "CAN1_RX1_IRQHandler", 22: "CAN1_SCE_IRQHandler", 23: "EXTI9_5_IRQHandler",
  24: "TIM1_BRK_TIM9_IRQHandler", 25: "TIM1_UP_TIM10_IRQHandler", 26: "TIM1_TRG_COM_TIM11_IRQHandler",
  27: "TIM1_CC_IRQHandler", 28: "TIM2_IRQHandler", 29: "TIM3_IRQHandler", 30: "TIM4_IRQHandler",
  31: "I2C1_EV_IRQHandler", 32: "I2C1_ER_IRQHandler", 33: "I2C2_EV_IRQHandler", 34: "I2C2_ER_IRQHandler",
  35: "SPI1_IRQHandler", 36: "SPI2_IRQHandler", 37: "USART1_IRQHandler", 38: "USART2_IRQHandler",
  39: "USART3_IRQHandler", 40: "EXTI15_10_IRQHandler", 41: "RTC_Alarm_IRQHandler", 42: "OTG_FS_WKUP_IRQHandler",
  43: "TIM8_BRK_TIM12_IRQHandler", 44: "TIM8_UP_TIM13_IRQHandler", 45: "TIM8_TRG_COM_TIM14_IRQHandler",
  46: "TIM8_CC_IRQHandler", 47: "DMA1_Stream7_IRQHandler", 48: "FSMC_IRQHandler", 49: "SDIO_IRQHandler",
  50: "TIM5_IRQHandler", 51: "SPI3_IRQHandler", 52: "UART4_IRQHandler", 53: "UART5_IRQHandler",
  54: "TIM6_DAC_IRQHandler", 55: "TIM7_IRQHandler", 56: "DMA2_Stream0_IRQHandler", 57: "DMA2_Stream1_IRQHandler",
  58: "DMA2_Stream2_IRQHandler", 59: "DMA2_Stream3_IRQHandler", 60: "DMA2_Stream4_IRQHandler",
  63: "CAN2_TX_IRQHandler", 64: "CAN2_RX0_IRQHandler", 65: "CAN2_RX1_IRQHandler", 66: "CAN2_SCE_IRQHandler",
  67: "OTG_FS_IRQHandler", 68: "DMA2_Stream5_IRQHandler", 69: "DMA2_Stream6_IRQHandler",
  70: "DMA2_Stream7_IRQHandler", 71: "USART6_IRQHandler", 72: "I2C3_EV_IRQHandler", 73: "I2C3_ER_IRQHandler",
  74: "OTG_HS_EP1_OUT_IRQHandler", 75: "OTG_HS_EP1_IN_IRQHandler", 76: "OTG_HS_WKUP_IRQHandler",
  77: "OTG_HS_IRQHandler", 80: "HASH_RNG_IRQHandler", 81: "FPU_IRQHandler",
};

const STM32F205_IRQS: Record<number, string> = {
  0: "WWDG_IRQHandler", 1: "PVD_IRQHandler", 2: "TAMP_STAMP_IRQHandler", 3: "RTC_WKUP_IRQHandler",
  4: "FLASH_IRQHandler", 5: "RCC_IRQHandler", 6: "EXTI0_IRQHandler", 7: "EXTI1_IRQHandler", 8: "EXTI2_IRQHandler",
  9: "EXTI3_IRQHandler", 10: "EXTI4_IRQHandler", 11: "DMA1_Stream0_IRQHandler", 12: "DMA1_Stream1_IRQHandler",
  13: "DMA1_Stream2_IRQHandler", 14: "DMA1_Stream3_IRQHandler", 15: "DMA1_Stream4_IRQHandler",
  16: "DMA1_Stream5_IRQHandler", 17: "DMA1_Stream6_IRQHandler", 18: "ADC_IRQHandler", 19: "CAN1_TX_IRQHandler",
  20: "CAN1_RX0_IRQHandler", 21: "CAN1_RX1_IRQHandler", 22: "CAN1_SCE_IRQHandler", 23: "EXTI9_5_IRQHandler",
  24: "TIM1_BRK_TIM9_IRQHandler", 25: "TIM1_UP_TIM10_IRQHandler", 26: "TIM1_TRG_COM_TIM11_IRQHandler",
  27: "TIM1_CC_IRQHandler", 28: "TIM2_IRQHandler", 29: "TIM3_IRQHandler", 30: "TIM4_IRQHandler",
  31: "I2C1_EV_IRQHandler", 32: "I2C1_ER_IRQHandler", 33: "I2C2_EV_IRQHandler", 34: "I2C2_ER_IRQHandler",
  35: "SPI1_IRQHandler", 36: "SPI2_IRQHandler", 37: "USART1_IRQHandler", 38: "USART2_IRQHandler",
  39: "USART3_IRQHandler", 40: "EXTI15_10_IRQHandler", 41: "RTC_Alarm_IRQHandler", 42: "OTG_FS_WKUP_IRQHandler",
  43: "TIM8_BRK_TIM12_IRQHandler", 44: "TIM8_UP_TIM13_IRQHandler", 45: "TIM8_TRG_COM_TIM14_IRQHandler",
  46: "TIM8_CC_IRQHandler", 47: "DMA1_Stream7_IRQHandler", 48: "FSMC_IRQHandler", 49: "SDIO_IRQHandler",
  50: "TIM5_IRQHandler", 51: "SPI3_IRQHandler", 52: "UART4_IRQHandler", 53: "UART5_IRQHandler",
  54: "TIM6_DAC_IRQHandler", 55: "TIM7_IRQHandler", 56: "DMA2_Stream0_IRQHandler", 57: "DMA2_Stream1_IRQHandler",
  58: "DMA2_Stream2_IRQHandler", 59: "DMA2_Stream3_IRQHandler", 60: "DMA2_Stream4_IRQHandler",
  63: "CAN2_TX_IRQHandler", 64: "CAN2_RX0_IRQHandler", 65: "CAN2_RX1_IRQHandler", 66: "CAN2_SCE_IRQHandler",
  67: "OTG_FS_IRQHandler", 68: "DMA2_Stream5_IRQHandler", 69: "DMA2_Stream6_IRQHandler",
  70: "DMA2_Stream7_IRQHandler", 71: "USART6_IRQHandler", 72: "I2C3_EV_IRQHandler", 73: "I2C3_ER_IRQHandler",
  74: "OTG_HS_EP1_OUT_IRQHandler", 75: "OTG_HS_EP1_IN_IRQHandler", 76: "OTG_HS_WKUP_IRQHandler",
  77: "OTG_HS_IRQHandler", 80: "HASH_RNG_IRQHandler",
};

const STM32F100XB_IRQS: Record<number, string> = {
  0: "WWDG_IRQHandler", 1: "PVD_IRQHandler", 2: "TAMPER_IRQHandler", 3: "RTC_IRQHandler", 4: "FLASH_IRQHandler",
  5: "RCC_IRQHandler", 6: "EXTI0_IRQHandler", 7: "EXTI1_IRQHandler", 8: "EXTI2_IRQHandler", 9: "EXTI3_IRQHandler",
  10: "EXTI4_IRQHandler", 11: "DMA1_Channel1_IRQHandler", 12: "DMA1_Channel2_IRQHandler",
  13: "DMA1_Channel3_IRQHandler", 14: "DMA1_Channel4_IRQHandler", 15: "DMA1_Channel5_IRQHandler",
  16: "DMA1_Channel6_IRQHandler", 17: "DMA1_Channel7_IRQHandler", 18: "ADC1_IRQHandler", 23: "EXTI9_5_IRQHandler",
  24: "TIM1_BRK_TIM15_IRQHandler", 25: "TIM1_UP_TIM16_IRQHandler", 26: "TIM1_TRG_COM_TIM17_IRQHandler",
  27: "TIM1_CC_IRQHandler", 28: "TIM2_IRQHandler", 29: "TIM3_IRQHandler", 30: "TIM4_IRQHandler",
  31: "I2C1_EV_IRQHandler", 32: "I2C1_ER_IRQHandler", 33: "I2C2_EV_IRQHandler", 34: "I2C2_ER_IRQHandler",
  35: "SPI1_IRQHandler", 36: "SPI2_IRQHandler", 37: "USART1_IRQHandler", 38: "USART2_IRQHandler",
  39: "USART3_IRQHandler", 40: "EXTI15_10_IRQHandler", 41: "RTC_Alarm_IRQHandler", 42: "CEC_IRQHandler",
  54: "TIM6_DAC_IRQHandler", 55: "TIM7_IRQHandler",
};

/**
 * LM3S6965 device interrupts, by position: every interrupt the chip's datasheet assigns (0 to 43, Hibernation last).
 * TI's own start-up code points every slot at one default handler, so the names are TI's interrupt names from
 * StellarisWare's inc/hw_ints.h without the INT_ (INT_TIMER0A: TIMER0A_IRQHandler). The positions Zephyr's device tree
 * also gives (dts/arm/ti/lm3s6965.dtsi: GPIO A-G, UART0-2, Ethernet) agree. 27, 32, 34 and 39-41 are for peripherals
 * this part does not have (a third comparator, GPIO port H, SSI1, CAN) and stay on the default handler.
 */
const LM3S6965_IRQS: Record<number, string> = {
  0: "GPIOA_IRQHandler", 1: "GPIOB_IRQHandler", 2: "GPIOC_IRQHandler", 3: "GPIOD_IRQHandler", 4: "GPIOE_IRQHandler",
  5: "UART0_IRQHandler", 6: "UART1_IRQHandler", 7: "SSI0_IRQHandler", 8: "I2C0_IRQHandler", 9: "PWM0_FAULT_IRQHandler",
  10: "PWM0_0_IRQHandler", 11: "PWM0_1_IRQHandler", 12: "PWM0_2_IRQHandler", 13: "QEI0_IRQHandler",
  14: "ADC0SS0_IRQHandler", 15: "ADC0SS1_IRQHandler", 16: "ADC0SS2_IRQHandler", 17: "ADC0SS3_IRQHandler",
  18: "WATCHDOG_IRQHandler", 19: "TIMER0A_IRQHandler", 20: "TIMER0B_IRQHandler", 21: "TIMER1A_IRQHandler",
  22: "TIMER1B_IRQHandler", 23: "TIMER2A_IRQHandler", 24: "TIMER2B_IRQHandler", 25: "COMP0_IRQHandler",
  26: "COMP1_IRQHandler", 28: "SYSCTL_IRQHandler", 29: "FLASH_IRQHandler", 30: "GPIOF_IRQHandler", 31: "GPIOG_IRQHandler",
  33: "UART2_IRQHandler", 35: "TIMER3A_IRQHandler", 36: "TIMER3B_IRQHandler", 37: "I2C1_IRQHandler", 38: "QEI1_IRQHandler",
  42: "ETH_IRQHandler", 43: "HIBERNATE_IRQHandler",
};

/** nRF51 device interrupts, by position, with the handler names of Nordic's nRF51 start-up code (nrfx MDK). */
const NRF51_IRQS: Record<number, string> = {
  0: "POWER_CLOCK_IRQHandler", 1: "RADIO_IRQHandler", 2: "UART0_IRQHandler", 3: "SPI0_TWI0_IRQHandler", 4: "SPI1_TWI1_IRQHandler",
  6: "GPIOTE_IRQHandler", 7: "ADC_IRQHandler", 8: "TIMER0_IRQHandler", 9: "TIMER1_IRQHandler", 10: "TIMER2_IRQHandler", 11: "RTC0_IRQHandler",
  12: "TEMP_IRQHandler", 13: "RNG_IRQHandler", 14: "ECB_IRQHandler", 15: "CCM_AAR_IRQHandler", 16: "WDT_IRQHandler", 17: "RTC1_IRQHandler",
  18: "QDEC_IRQHandler", 19: "LPCOMP_IRQHandler", 20: "SWI0_IRQHandler", 21: "SWI1_IRQHandler", 22: "SWI2_IRQHandler", 23: "SWI3_IRQHandler",
  24: "SWI4_IRQHandler", 25: "SWI5_IRQHandler",
};

/** ST's CMSIS headers for a chip family: fetched by the first build that needs them, at a pinned commit. */
interface Cmsis {
  family: string; device: string; header: string;
  /** ST's cmsis-device-<family> release. */
  version: string;
  /** The commit that release's tag names. A tag can be moved; a fetch that lands on any other commit is refused. */
  commit: string;
}

/** Arm's CMSIS core headers, the same release the bench installs. */
const CMSIS_CORE_VERSION = "v6.2.0";
/** The commit each release tag names: what a fetch must land on (see Cmsis.commit). */
export const CMSIS_CORE_COMMIT = "6f0a58d01aa9bd2feba212097f9afe7acd991d52";
export const CMSIS_DSP_COMMIT = "4b4fa8ff218ca5ac20bad71b653a37d93815f24b";
/** A recipe line that stops the build unless the clone in `dir` is at `commit`. Nothing is installed from a clone that is not. */
const PINNED = (dir: string, commit: string, what: string) => `\t@[ "$$(git -C ${dir} rev-parse HEAD)" = "${commit}" ] || { echo "${what}: the release tag no longer names commit ${commit}. Nothing was installed: check the release before building."; exit 1; }`;
/** Arm's CMSIS-DSP library, the same release the bench builds. */
export const CMSIS_DSP_VERSION = "v1.17.1";
/** The function groups of CMSIS-DSP that are built: each is one file that includes the group's sources. */
export const CMSIS_DSP_GROUPS = ["BasicMathFunctions", "FastMathFunctions", "FilteringFunctions", "ControllerFunctions", "TransformFunctions", "StatisticsFunctions", "SupportFunctions", "CommonTables", "ComplexMathFunctions", "MatrixFunctions", "InterpolationFunctions", "WindowFunctions"];
/** The folder name of a build of CMSIS-DSP for some CPU flags: cortex-m4_fpv4-sp-d16_hard. */
export const dspVariant = (cpu: string) => cpu.replace(/-m(?:cpu|fpu|float-abi)=/g, "").trim().replace(/\s+/g, "_");

/**
 * Arithmetic the compiler's runtime library does in software, because the processor it compiled for has no
 * instruction for it: 64-bit division and modulo, 32-bit division on a core without a divide instruction, and
 * floating-point arithmetic and conversions the core's FPU (or its absence) does not cover. An extended regular
 * expression over symbol names. These are the compiler runtime's own names (the Arm run-time ABI's __aeabi_
 * helpers, and libgcc's names for the divisions), the same for every chip this compiler builds for: nothing here
 * is one chip's. The build prints which of them the image links, and which functions call them, on lines of their
 * own; the conductor (packages/core/src/arithmetic.ts) sorts the names into kinds for its wording.
 */
export const SOFTWARE_ARITHMETIC = "__aeabi_u?[il]divmod|__aeabi_u?idiv|__u?divmod[sd]i4|__u?(div|mod)[sd]i3|__aeabi_[fd][a-z0-9]+|__aeabi_c[fd][a-z]+|__aeabi_u?[il]2[fd]";

/**
 * The calls that mean an application uses the console: an extended regular expression the Makefile greps src/
 * with. It sits inside make's $(shell ...), which counts brackets, so the call's opening bracket is written as
 * the set "[()]": the same match in practice, with the brackets balanced.
 */
export const CONSOLE_USE = "(^|[^A-Za-z0-9_])(v?f?printf|f?puts|f?putc|putchar|f?getc|getchar|v?f?scanf|fgets|fwrite|fread|perror|uart_write|uart_getc)[[:space:]]*[()]";

const MAKEFILE = (chip: string, cpu: string, cmsis?: Cmsis, flash: string[] = []) => `# Builds every .c file in src/ and bsp/ into firmware.elf for the ${chip}.
# Written for GNU make 3.81 and later (3.81 is the make macOS has).
.DEFAULT_GOAL := all
CC      = arm-none-eabi-gcc
CFLAGS  = ${cpu} -mthumb -Os -g -Wall -Wextra${/-mfpu/.test(cpu) ? " -Wdouble-promotion" : ""} -Werror=implicit-function-declaration -Werror=int-conversion -ffunction-sections -fdata-sections -Ibsp -Isrc -Ibuild/gen
LDFLAGS = -nostartfiles --specs=nano.specs -Wl,--gc-sections -T bsp/link.ld
SRCS    = $(wildcard src/*.c) $(wildcard bsp/*.c)
# A "#" for use inside $(...): make before 4.3 takes a bare one there for the start of a comment.
HASH   := \\#

# The small C library leaves floating point out of printf and scanf, so "%.2f" would print nothing.
# It is linked in (20 to 30 KB of flash) only when the code formats or reads floating-point numbers.
# A conversion as it is written in a format string ("%f", "%6.2f", "% .1f", "%lf", "%g"), in a .c file or in a format
# kept in a header, followed by something that is not a letter: a percent sign in ordinary text ("100% full",
# "0% and 100%") is not one.
ifneq ($(shell grep -lsE '%[-+ $(HASH)0]*[0-9*]*(\\.[0-9*]+)?[lL]?[fFeEgG]([^A-Za-z]|$$)' src/*.c src/*.h),)
LDFLAGS += -u _printf_float -u _scanf_float
endif

# The console (its UART, pins, clock and interrupt) is built in only when the code uses it: a call to printf,
# puts, getchar, scanf, uart_write, uart_getc or one of their relatives somewhere in src/. Otherwise the board
# package is built with BOARD_NO_CONSOLE and leaves all of that as it is after reset.
ifeq ($(shell grep -lsE '${CONSOLE_USE}' src/*.c src/*.h),)
CFLAGS += -DBOARD_NO_CONSOLE
CONSOLE = not built in (the code does not use it)
else
CONSOLE = built in
endif
${cmsis ? `
# ST's CMSIS device header (${cmsis.header}) and Arm's CMSIS core headers (both Apache-2.0).
# The bench has them in /opt/cmsis. Elsewhere, the first build that needs them fetches the same
# releases into cmsis/ (git required, once); "make cmsis" does it on purpose.
CMSIS  ?= /opt/cmsis
ifeq ($(wildcard $(CMSIS)/device/${cmsis.family}/${cmsis.header}),)
CMSIS  := cmsis
ifneq ($(shell grep -lsE 'stm32[a-z0-9]+x*\\.h|core_cm[0-9]+\\.h' src/*.c src/*.h tests/*.c),)
NEED_CMSIS = cmsis/.fetched
endif
endif
CFLAGS += -I$(CMSIS)/core -I$(CMSIS)/device/${cmsis.family} -D${cmsis.device}

cmsis: cmsis/.fetched

cmsis/.fetched:
\t@echo "Fetching ST cmsis-device-${cmsis.family} ${cmsis.version} and Arm CMSIS_6 ${CMSIS_CORE_VERSION} into cmsis/"
\t@rm -rf cmsis.tmp && mkdir -p cmsis.tmp cmsis/device cmsis/core
\tgit -c advice.detachedHead=false clone -q --depth 1 --branch ${cmsis.version} https://github.com/STMicroelectronics/cmsis-device-${cmsis.family} cmsis.tmp/device
\tgit -c advice.detachedHead=false clone -q --depth 1 --branch ${CMSIS_CORE_VERSION} https://github.com/ARM-software/CMSIS_6 cmsis.tmp/core
${PINNED("cmsis.tmp/device", cmsis.commit, `cmsis-device-${cmsis.family} ${cmsis.version}`)}
${PINNED("cmsis.tmp/core", CMSIS_CORE_COMMIT, `CMSIS_6 ${CMSIS_CORE_VERSION}`)}
\t@rm -rf cmsis/device/${cmsis.family} cmsis/core && cp -r cmsis.tmp/device/Include cmsis/device/${cmsis.family} && cp -r cmsis.tmp/core/CMSIS/Core/Include cmsis/core
\t@cp cmsis.tmp/device/LICENSE* cmsis/device/${cmsis.family}/ 2>/dev/null || true; cp cmsis.tmp/core/LICENSE cmsis/core/
\t@rm -rf cmsis.tmp && touch $@

# Arm's CMSIS-DSP library (Apache-2.0): optimized math, filters, transforms and control loops for this core. It is
# linked only when the code includes arm_math.h, and only the functions used end up in the image. A copy already
# built in /opt/cmsis/dsp is used; without one, the first build that needs it fetches and builds it into cmsis/dsp/.
ifneq ($(shell grep -lsE 'arm_math\\.h|dsp/[a-z_]+\\.h' src/*.c src/*.h),)
DSP_VARIANT = ${dspVariant(cpu)}
DSP    ?= /opt/cmsis/dsp
ifeq ($(wildcard $(DSP)/lib/$(DSP_VARIANT)/libCMSISDSP.a),)
DSP    := cmsis/dsp
NEED_DSP = cmsis/dsp/lib/$(DSP_VARIANT)/libCMSISDSP.a
endif
CFLAGS += -I$(DSP)/Include
LDLIBS += $(DSP)/lib/$(DSP_VARIANT)/libCMSISDSP.a
endif

cmsis/dsp/lib/${dspVariant(cpu)}/libCMSISDSP.a: $(if $(filter cmsis,$(CMSIS)),cmsis/.fetched)
\t@echo "Fetching Arm CMSIS-DSP ${CMSIS_DSP_VERSION} and building it for this core into cmsis/dsp/ (once)"
\t@rm -rf cmsis.dsp.tmp && mkdir -p cmsis.dsp.tmp/obj $(dir $@)
\tgit -c advice.detachedHead=false clone -q --depth 1 --branch ${CMSIS_DSP_VERSION} https://github.com/ARM-software/CMSIS-DSP cmsis.dsp.tmp/src
${PINNED("cmsis.dsp.tmp/src", CMSIS_DSP_COMMIT, `CMSIS-DSP ${CMSIS_DSP_VERSION}`)}
\t@for g in ${CMSIS_DSP_GROUPS.join(" ")}; do \\
\t  $(CC) ${cpu} -mthumb -Os -ffunction-sections -fdata-sections -Icmsis.dsp.tmp/src/Include -Icmsis.dsp.tmp/src/PrivateInclude -I$(CMSIS)/core -c cmsis.dsp.tmp/src/Source/$$g/$$g.c -o cmsis.dsp.tmp/obj/$$g.o || exit 1; done
\t@arm-none-eabi-ar rcs $@ cmsis.dsp.tmp/obj/*.o
\t@rm -rf cmsis/dsp/Include && cp -r cmsis.dsp.tmp/src/Include cmsis/dsp/Include && cp cmsis.dsp.tmp/src/LICENSE cmsis/dsp/
\t@rm -rf cmsis.dsp.tmp
` : ""}
# The C maths library, for code that calls sinf, sqrtf and the like; only what is called is linked.
LDLIBS += -lm
# Tables computed by a script rather than typed: tools/gen_NAME.py prints build/gen/gen_NAME.h,
# which the code includes as "gen_NAME.h". Generated files live under build/, apart from the sources.
GEN     = $(patsubst tools/gen_%.py,build/gen/gen_%.h,$(wildcard tools/gen_*.py))

all: firmware.elf firmware.bin build/compile_commands.json

# How each file is compiled, for tools that read the code the way the compiler does (static analysers, editors),
# and beside it the macros this compiler defines by itself for this core (__GNUC__, __ARM_ARCH, __ARM_FP ...):
# a tool that is not the compiler needs them to read the vendor's headers the way the compiler does.
build/compile_commands.json: Makefile $(SRCS)
\t@mkdir -p build
\t@$(CC) $(CFLAGS) -dM -E - < /dev/null > build/predefined.h
\t@{ printf '['; sep=''; for f in $(SRCS); do printf '%s\\n{"directory":"%s","file":"%s","command":"$(CC) $(CFLAGS) -c %s"}' "$$sep" "$(CURDIR)" "$$f" "$$f"; sep=','; done; printf '\\n]\\n'; } > $@

build/gen/gen_%.h: tools/gen_%.py
\t@mkdir -p build/gen
\tpython3 $< > $@.tmp && mv $@.tmp $@

firmware.bin: firmware.elf
\tarm-none-eabi-objcopy -O binary $< $@
\t@echo "Software arithmetic: $$(arm-none-eabi-nm $< | awk '{print $$NF}' | grep -E '^(${SOFTWARE_ARITHMETIC})$$' | sort -u | head -n 16 | tr '\\n' ' ')"
\t@echo "Called from: $$(arm-none-eabi-objdump -d $< 2>/dev/null | awk -F'\\t' '/^[0-9a-f]+ <[^>]+>:$$/ { fn = $$0; sub(/^[0-9a-f]+ </, "", fn); sub(/[.>].*$$/, "", fn); next } $$3 ~ /^b/ && $$4 ~ /<(${SOFTWARE_ARITHMETIC})>$$/ && fn !~ /^_/ { c = $$4; sub(/^.*</, "", c); sub(/>$$/, "", c); print c "<-" fn } END { if (NR == 0) print "?" }' | sort -u | head -n 16 | tr '\\n' ' ')"
\t@arm-none-eabi-size $<
\t@echo "Console: $(CONSOLE)"
\t@echo "Links: $$(arm-none-eabi-nm $< | awk '{print $$NF}' | grep -E '^(malloc|_malloc_r|calloc|realloc|free|_free_r|printf|iprintf|_printf_r|puts|_printf_float|_scanf_float|__aeabi_[fd][a-z0-9]+|__aeabi_[ui]+2[fd]|__aeabi_[fd]2[a-z]+)$$' | sort -u | tr '\\n' ' ')"

firmware.elf: $(NEED_CMSIS) $(NEED_DSP) $(GEN) $(SRCS) $(wildcard src/*.h) bsp/board.h bsp/link.ld
\t$(CC) $(CFLAGS) $(LDFLAGS) -o $@ $(SRCS) $(LDLIBS)

# Unit tests run on the build computer: each tests/test_NAME.c is its own program, built with checks
# for out-of-range indexes, overflow and other undefined behaviour. A test prints PASS Rn or FAIL Rn: why.
TESTS   = $(wildcard tests/test_*.c)
HOSTCC ?= gcc
HOSTFLAGS = -std=c11 -g -O1 -Wall -Wextra -fno-sanitize-recover=all -DHOST_TEST -Isrc -Itests -Ibuild/gen -Ibsp
# A test that runs on is stopped after TEST_SECONDS: by GNU timeout where there is one (macOS has it only from
# Homebrew's coreutils, as gtimeout), else by perl's alarm, which outlives the exec into the test. With neither,
# the test runs without a limit rather than being reported as failing.
TEST_SECONDS ?= 20
TEST_LIMIT = $(shell if command -v timeout >/dev/null 2>&1; then echo "timeout $(TEST_SECONDS)"; elif command -v gtimeout >/dev/null 2>&1; then echo "gtimeout $(TEST_SECONDS)"; elif command -v perl >/dev/null 2>&1; then echo "perl -e 'alarm shift; exec @ARGV or exit 127' $(TEST_SECONDS)"; fi)
# One run of a test. On some build computers the memory checker cannot start: it then prints DEADLYSIGNAL over and
# over with no report, whatever the test does. That is the computer, not the code, so it is told apart here (254)
# from a test that fails: a real fault prints the line once, followed by a report.
# The exit status comes last, as "@@rc N". A test whose output does not end in a line end leaves it at the end of
# its last line, so it is looked for there and not only at the start of a line; with no status at all the run counts
# as failed (99).
RUNTEST = { ASAN_OPTIONS=detect_leaks=0 $(TEST_LIMIT) ./build/tests/$$n 2>&1; echo "@@rc $$?"; } | awk 'match($$0, /@@rc [0-9]+$$/){if(RSTART>1){printf "%s", held; held=""; print substr($$0, 1, RSTART-1)} rc=substr($$0, RSTART+5)+0; seen=1; next} /^AddressSanitizer:DEADLYSIGNAL/{d++; if(!real && d>=3){rc=254; seen=1; exit} held=held $$0 "\\n"; next} /ERROR: AddressSanitizer/{real=1} {printf "%s", held; held=""; print} END{exit (seen ? rc : 99)}'

test: $(NEED_CMSIS) $(GEN)
\t@[ -n "$(TESTS)" ] || { echo "No unit tests: add tests/test_NAME.c"; exit 1; }
\t@mkdir -p build/tests; fail=0; for t in $(TESTS); do n=$$(basename $$t .c); echo "=== $$t"; \\
\t  if $(HOSTCC) $(HOSTFLAGS) -fsanitize=address,undefined -o build/tests/$$n $$t -lm; then \\
\t    tries=0; while :; do $(RUNTEST) > build/tests/$$n.out; rc=$$?; [ $$rc -eq 254 ] && [ $$tries -lt 3 ] || break; tries=$$((tries+1)); done; \\
\t    if [ $$rc -eq 254 ] && $(HOSTCC) $(HOSTFLAGS) -w -fsanitize=undefined -o build/tests/$$n $$t -lm; then \\
\t      $(TEST_LIMIT) ./build/tests/$$n > build/tests/$$n.out 2>&1; rc=$$?; \\
\t      echo "note: the memory checker could not start on this build computer, so $$t ran with the overflow and undefined-behaviour checks only"; fi; \\
\t    cat build/tests/$$n.out; [ -z "$$(tail -c 1 build/tests/$$n.out)" ] || echo; \\
\t    if [ $$rc -ne 0 ]; then why=""; if [ $$rc -eq 124 ] || [ $$rc -eq 142 ]; then why=": it ran longer than $(TEST_SECONDS) s and was stopped"; fi; echo "FAIL $$t exited with $$rc$$why"; fail=1; fi; \\
\t    if [ $$rc -eq 0 ] && grep -q '^FAIL' build/tests/$$n.out; then echo "FAIL $$t printed FAIL and still returned 0: a test must return non-zero when a check fails"; fail=1; fi; \\
\t  else echo "FAIL $$t did not compile"; fail=1; fi; done; exit $$fail

${flash.length ? `# Programs the board through its debug probe, with whichever of these tools is installed.
# (The tools are tried in this order; the commands have not been run by Deployable, which has no board attached.)
flash: firmware.elf firmware.bin
\t@${flash.map((f) => `if command -v ${f.split(" ")[0]} >/dev/null 2>&1; then echo '${f}'; ${f}; el`).join("")}se echo "No flashing tool found. Install one of: ${flash.map((f) => f.split(" ")[0]).join(", ")}."; exit 1; fi

` : ""}.PHONY: all test clean${cmsis ? " cmsis" : ""}${flash.length ? " flash" : ""}

clean:
\trm -f firmware.elf firmware.bin build/compile_commands.json build/predefined.h build/gen/* build/tests/*
`;

/** What the full brief says about one pack. */
interface BriefFacts {
  chip: string; ramK: number; boardH: string; cmsis?: Cmsis; reserved?: Record<string, string>;
  /** The interrupt handlers the board package defines itself. */
  owned: string[];
  /** A device handler the application could define, as an example of the names. */
  example: string;
  fpu: boolean; flash: string; probe: boolean;
}

/** How code masks interrupts and enables one: CMSIS-Core where the pack has the vendor's headers, board.h's helpers where it does not. */
const IRQ_API = (cmsis: boolean) => cmsis
  ? { save: "uint32_t m = __get_PRIMASK(); __disable_irq(); ...; __set_PRIMASK(m);", bare: "__enable_irq()", enable: "NVIC_EnableIRQ" }
  : { save: "uint32_t m = board_irq_save(); ...; board_irq_restore(m);", bare: "enable (cpsie i)", enable: "board_irq_enable(n), n being its number in bsp/startup.c" };

const BRIEF = ({ chip, ramK, boardH, cmsis, reserved, owned, example, fpu, flash, probe }: BriefFacts) => `The project already contains a fixed board support package in bsp/ (start-up code, vector table, linker script, 1 ms tick, console UART with buffered input, idle and CPU-load accounting) and a Makefile for the ${chip}. Do not write or change them, and do not write your own start-up code, vector table, linker script, or the interrupt handlers the board package owns (${owned.join(", ")}): the build would fail on duplicate definitions.
Write the application in src/main.c (add more .c and .h files directly under src/ if useful; sub-folders are not compiled). The Makefile compiles every src/*.c. To stop using a file you wrote earlier, delete it (see the reply format) rather than leaving it in place.

Start main() with board_init() (after setting up anything app_tick() uses, see below). After that:
- printf() from <stdio.h> prints on the console UART; output appears when a line ends with \\n. printf brings in the C library's stdio, which uses a heap buffer and several KB of flash: where memory is tight or dynamic memory is not allowed, print with uart_write() instead. Print only what the requirements ask for. Floating-point formats (%f) work but add 20 to 30 KB of flash; on small chips print scaled integers instead.
- The console is built in only when the code calls it (printf, puts, getchar, scanf, uart_write, uart_getc). A project that calls none of them is built without it, and the board package then leaves the console UART, its pins, its clock and its interrupt untouched: write no console call "just in case" where the requirements ask for no output.
- Read console input with uart_getc() (or getchar/scanf, which block), never from the UART's registers. Input is received by interrupt into a 256-byte buffer: take bytes out at least as fast as they can arrive (do not send long output while more input is expected), and where losing input matters, check uart_dropped(), which counts bytes lost to a full buffer. When there is nothing to do, call board_idle(); for any CPU-load figure use board_cpu_load_permille().
- uart_write() and printf() return while the last byte is still being shifted out. Before the firmware stops or changes the clock, or enters a low-power mode, call uart_flush(), which returns when the transmitter has sent everything; otherwise the end of the line is lost.
- The chip starts on its reset clock. To change it, follow the reference manual's sequence with the registers given with the task, within the datasheet's limits (frequency for the voltage range, flash wait states, any intermediate step), then set SystemCoreClock and call board_clock_changed().
- app_tick(), if you define it, is called every millisecond from the tick interrupt, starting inside board_init(): it can run before the next line of main(). Set up everything it uses (clocks, pins, the state of its logic) before board_init(), or have it return at once until a volatile flag that main() sets when set-up is complete.
- Device interrupt handlers already exist as weak defaults with the vendor's names (for example ${example}; bsp/startup.c lists them with their numbers): define the ones you use, and enable the interrupt in the NVIC. A fault or an interrupt with no handler stops the firmware in the board package's Default_Handler, which first records what happened (exception number, program counter, fault status) in board_fault for a debugger: do not write your own HardFault_Handler unless a requirement asks for one.
- Write interrupt code the way it is reviewed: a handler is short, checks and clears its peripheral's flag, and never delays, prints or allocates (set a flag or fill a buffer; the main loop does the work). Every variable a handler shares with the rest of the program is volatile. In the main loop, mask interrupts around reading shared data wider than 32 bits and around any read-modify-write of shared data, and put the mask back the way it was: save it first (${IRQ_API(Boolean(cmsis)).save}), never a bare ${IRQ_API(Boolean(cmsis)).bare}, which would switch interrupts on for a caller that had them off. Do not mask interrupts where nothing needs it. Each interrupt you enable has its handler, and each handler its ${IRQ_API(Boolean(cmsis)).enable}.${cmsis ? `
- Arm's CMSIS-DSP library is available for signal and control work, optimized for this core: #include "arm_math.h" and use it instead of hand-written loops (arm_sin_f32, arm_cos_f32, arm_sqrt_f32; filters arm_fir_f32 and arm_biquad_cascade_df2T_f32; arm_pid_f32; arm_rfft_fast_f32; statistics such as arm_mean_f32 and arm_rms_f32; q15 and q31 fixed-point forms where there is no FPU). It is linked only when used. Code that calls it runs on the chip: keep it out of the modules the unit tests include.
- Arm's CMSIS-Core functions come with the device header: use them rather than loops or inline assembly (__disable_irq, __enable_irq, __WFI, NVIC_EnableIRQ, NVIC_SetPriority, __CLZ, __REV, __RBIT, __SSAT, __USAT).` : `
- There are no CMSIS headers for this chip here, so __disable_irq, __get_PRIMASK, NVIC_EnableIRQ and the like do not exist and would not compile: use board.h's board_irq_save(), board_irq_restore() and board_irq_enable() instead.`}${fpu ? "\n- The single-precision FPU is on: use float and 0.5f-style constants, not double." : ""}
- The standard C library is available (stdio, string, stdlib). There is no operating system and no file system.${ramK <= 16 ? `\n- This chip has only ${ramK} KB of RAM: keep buffers small and avoid large local arrays and recursion.` : ""}
${cmsis
  ? `- For peripherals, #include "${cmsis.header}" (ST's CMSIS device header, ${cmsis.device} is defined by the Makefile) and use its register structures, bit names and interrupt numbers, such as TIM2->CCR1, RCC_AHB2ENR_GPIOAEN and TIM2_IRQn. Never write register addresses or bit positions by hand. SystemCoreClock is defined by the board package.`
  : "- For other peripherals, write register-level code in src/ from the register list given with the task and say which registers you assumed."}
- Where a datasheet limit stops a requirement being met exactly (an output that cannot reach the rails, a minimum pulse), handle it and explain it in a comment and the README.
- Never type out tables of computed numbers (sine, gamma, CRC, lookup tables). Write a Python 3 script tools/gen_NAME.py that prints a C header; the build runs it before compiling, and the code includes the result as "gen_NAME.h". Use only the Python standard library. Do not write gen_NAME.h yourself.
- The code must compile without warnings under -Wall -Wextra.
- Keep README.md up to date: wiring, build (make${cmsis ? "; vendor headers are fetched on first build if missing" : ""}), flash${flash ? ` (${flash})` : ""}, and what a person will see on the board when it works. Do not write a section on how each requirement is checked: Deployable adds that section itself, from the requirements. The Makefile's targets are ${["all", "test", "clean", ...(cmsis ? ["cmsis"] : []), ...(probe ? ["flash (which programs the board through its debug probe)"] : [])].join(", ").replace(/, ([^,]*)$/, " and $1")}, and the build writes firmware.elf and firmware.bin in the project folder. The README describes; it never reports results: no test output, measured figures (CPU load, timing) or "verified" claims, since nothing has run when you write it. Deployable writes what it actually ran, and the results, into VERIFICATION.md.
- Every comment must say what the code does: where a comment names a mode, clock rate, trigger source or channel, the register value beside it must give exactly that, by the vendor's description.${reserved ? `\n- Pins the board package already uses (do not give them another job): ${Object.entries(reserved).map(([p, u]) => `${p} ${u}`).join("; ")}.` : ""}

Here is bsp/board.h:

${boardH}`;

/* ───────────────────────────── STM32F2 / STM32F4 ───────────────────────────── */
/* Register addresses and clock-enable bits are checked against ST's CMSIS device headers by packs.test.ts, where a
 * Zephyr workspace on the computer has them; the other bit positions are written from the reference manual. */

/** A pin by port letter and number: ["C", 12] is PC12. */
type Pin = [port: string, pin: number];
const pinName = ([port, n]: Pin) => `P${port}${n}`;
const hex = (n: number) => `0x${n.toString(16).toUpperCase().padStart(8, "0")}u`;

/**
 * Board code for the STM32F2 and STM32F4, whose GPIO and USART1 are laid out alike. `led` is the user LED (lit when
 * high); USART1 is the console, on `tx` and the pin after it (AF7), the port QEMU's machines print from.
 */
const STM32F4_BOARD_C = (emuHz: number | undefined, led: Pin, tx: Pin) => {
  const gpio = (port: string, offset: number) => hex(0x40020000 + 0x400 * (port.charCodeAt(0) - 65) + offset);
  const [lp, ln] = led, [up, un] = tx, rx: Pin = [up, un + 1];
  const afr = un < 8 ? "AFRL" : "AFRH";
  if ((un + 1 < 8 ? "AFRL" : "AFRH") !== afr) throw new Error(`console pins ${pinName(tx)} and ${pinName(rx)} must share an alternate-function register`);
  const enable = (port: string) => `(1u << ${port.charCodeAt(0) - 65})`;
  return `
#define RCC_CFGR     REG(0x40023808u)
#define RCC_AHB1ENR  REG(0x40023830u)
#define RCC_APB2ENR  REG(0x40023844u)
#define GPIO${up}_MODER  REG(${gpio(up, 0x00)})
#define GPIO${up}_${afr}   REG(${gpio(up, un < 8 ? 0x20 : 0x24)})
#define GPIO${lp}_MODER  REG(${gpio(lp, 0x00)})
#define GPIO${lp}_ODR    REG(${gpio(lp, 0x14)})
#define GPIO${lp}_BSRR   REG(${gpio(lp, 0x18)})
#define USART1_SR    REG(0x40011000u)
#define USART1_DR    REG(0x40011004u)
#define USART1_BRR   REG(0x40011008u)
#define USART1_CR1   REG(0x4001100Cu)

#define CPU_HZ 16000000u                         /* HSI, the clock after reset */${emuHz ? `
/* QEMU does not model this chip's clock controller (its registers read as zero) and runs the core
 * at ${emuHz / 1e6} MHz, so the tick is timed from that there. On the chip, RCC_CR is never zero.
 * Renode's platform runs SysTick from a clock of its own whatever RCC says, and gives it in SYST_CALIB's TENMS as
 * counts per 10 ms. That is more than the chip's own TENMS can be (its reference, HCLK/8 at the chip's top clock of
 * ${emuHz / 1e6} MHz, counts ${emuHz / 800} in 10 ms), so a larger one is Renode's, and the tick is timed from it there. */
#define RCC_CR       REG(0x40023800u)
#define SYST_TENMS   (REG(0xE000E01Cu) & 0x00FFFFFFu)
#define TICK_HZ      (RCC_CR == 0u ? ${emuHz}u : SYST_TENMS > ${emuHz / 800}u ? SYST_TENMS * 100u : SystemCoreClock)` : ""}
${SYSTICK_C}
#ifndef BOARD_NO_CONSOLE${STM32_APB_C}
static void uart_putc(char c)
{
    while ((USART1_SR & (1u << 7)) == 0u) { }    /* TXE */
    USART1_DR = (uint32_t)(unsigned char)c;
}

static void uart_drain(void)
{
    while ((USART1_SR & (1u << 6)) == 0u) { }    /* TC: the last byte has been sent */
}

/* USART1 is on APB2 (PPRE2, RCC_CFGR bits 15:13). */
static void console_baud(void)
{
    if ((USART1_CR1 & (1u << 13)) != 0u) while ((USART1_SR & (1u << 6)) == 0u) { }   /* let the last byte go (TC) */
    USART1_BRR = (apb_clock((RCC_CFGR >> 13) & 7u) + 57600u) / 115200u;
}

#endif

static void clock_follow(void)
{
    tick_init();
#ifndef BOARD_NO_CONSOLE
    console_baud();
#endif
}

#ifndef BOARD_NO_CONSOLE

/* Reading SR then DR takes the byte and clears an overrun. */
void USART1_IRQHandler(void)
{
    const uint32_t sr = USART1_SR;
    if ((sr & ((1u << 5) | (1u << 3))) != 0u) {
        const uint8_t b = (uint8_t)USART1_DR;
        if ((sr & (1u << 5)) != 0u) rx_put(b);
    }
}

static void console_init(void)
{
    RCC_AHB1ENR |= ${enable(up)};                    /* GPIO${up} clock */
    RCC_APB2ENR |= (1u << 4);                    /* USART1 clock */
    (void)RCC_APB2ENR;                           /* let the clocks start before touching the peripherals */

    ${`GPIO${up}_MODER = (GPIO${up}_MODER & ~(0xFu << ${2 * un})) | (0xAu << ${2 * un});`.padEnd(66)} /* ${pinName(tx)}, ${pinName(rx)}: alternate function */
    ${`GPIO${up}_${afr}  = (GPIO${up}_${afr} & ~(0xFFu << ${4 * (un % 8)})) | (0x77u << ${4 * (un % 8)});`.padEnd(66)} /* AF7 = USART1 */

    console_baud();
    USART1_CR1 = (1u << 13) | (1u << 5) | (1u << 3) | (1u << 2);       /* enable, RXNE interrupt, TX, RX */
    /* Receive is on from here by design: a byte that arrives while the application starts is kept in the
     * buffer, not lost. The handler stores the byte and does nothing else. */
    NVIC_ENABLE(CONSOLE_IRQN);
}
#endif

void board_init(void)
{
    RCC_AHB1ENR |= ${enable(lp)};                    /* GPIO${lp} clock */
    (void)RCC_AHB1ENR;                           /* let the clock start before touching the port */

    ${`GPIO${lp}_MODER = (GPIO${lp}_MODER & ~(3u << ${2 * ln})) | (1u << ${2 * ln});`.padEnd(66)} /* ${pinName(led)}: output */

#ifndef BOARD_NO_CONSOLE
    console_init();
#endif
    tick_init();
}

/* The LED is switched through the port's set/reset register: one write that changes this pin only, so it
 * cannot disturb a pin of the same port that an interrupt handler changes at the same moment. */
void led_set(int on)
{
    GPIO${lp}_BSRR = on ? (1u << ${ln}) : (1u << (${ln} + 16));
}

void led_toggle(void)
{
    GPIO${lp}_BSRR = (GPIO${lp}_ODR & (1u << ${ln})) != 0u ? (1u << (${ln} + 16)) : (1u << ${ln});
}
`;
};

/* ───────────────────────────── STM32G4 (NUCLEO-G431RB) ───────────────────────────── */

/* USART2 on PA2/PA3 is wired to the ST-LINK, which shows it on the PC as a virtual COM port. */
const STM32G4_BOARD_C = `
#define RCC_CFGR      REG(0x40021008u)
#define RCC_AHB2ENR   REG(0x4002104Cu)
#define RCC_APB1ENR1  REG(0x40021058u)
#define GPIOA_MODER   REG(0x48000000u)
#define GPIOA_ODR     REG(0x48000014u)
#define GPIOA_BSRR    REG(0x48000018u)
#define GPIOA_AFRL    REG(0x48000020u)
#define USART2_CR1    REG(0x40004400u)
#define USART2_BRR    REG(0x4000440Cu)
#define USART2_ISR    REG(0x4000441Cu)
#define USART2_ICR    REG(0x40004420u)
#define USART2_RDR    REG(0x40004424u)
#define USART2_TDR    REG(0x40004428u)

#define CPU_HZ 16000000u                         /* HSI16, the clock after reset */
${SYSTICK_C}
#ifndef BOARD_NO_CONSOLE${STM32_APB_C}
static void uart_putc(char c)
{
    while ((USART2_ISR & (1u << 7)) == 0u) { }   /* TXE: transmit register empty */
    USART2_TDR = (uint32_t)(unsigned char)c;
}

static void uart_drain(void)
{
    while ((USART2_ISR & (1u << 6)) == 0u) { }   /* TC: the last byte has been sent */
}

/* USART2 is on APB1 (PPRE1, RCC_CFGR bits 10:8). BRR can only be written while the USART is disabled. */
static void console_baud(void)
{
    const uint32_t enabled = USART2_CR1 & 1u;
    if (enabled != 0u) while ((USART2_ISR & (1u << 6)) == 0u) { }      /* let the last byte go (TC) */
    USART2_CR1 &= ~1u;
    USART2_BRR = (apb_clock((RCC_CFGR >> 8) & 7u) + 57600u) / 115200u;
    USART2_CR1 |= enabled;
}

#endif

static void clock_follow(void)
{
    tick_init();
#ifndef BOARD_NO_CONSOLE
    console_baud();
#endif
}

#ifndef BOARD_NO_CONSOLE

/* An overrun must be cleared, or the interrupt would fire for ever. */
void USART2_IRQHandler(void)
{
    const uint32_t isr = USART2_ISR;
    if ((isr & (1u << 3)) != 0u) USART2_ICR = (1u << 3);              /* ORE */
    if ((isr & (1u << 5)) != 0u) rx_put((uint8_t)USART2_RDR);         /* RXNE */
}

static void console_init(void)
{
    RCC_APB1ENR1 |= (1u << 17);                  /* USART2 clock */
    (void)RCC_APB1ENR1;                          /* let the clock settle before touching the peripheral */

    GPIOA_MODER = (GPIOA_MODER & ~(0xFu << 4)) | (0xAu << 4);          /* PA2, PA3: alternate function */
    GPIOA_AFRL  = (GPIOA_AFRL & ~(0xFFu << 8)) | (0x77u << 8);         /* AF7 = USART2 */

    console_baud();
    USART2_CR1 = (1u << 5) | (1u << 3) | (1u << 2) | (1u << 0);       /* RXNE interrupt, TX, RX, enable */
    /* Receive is on from here by design: a byte that arrives while the application starts is kept in the
     * buffer, not lost. The handler stores the byte and does nothing else. */
    NVIC_ENABLE(CONSOLE_IRQN);
}
#endif

void board_init(void)
{
    RCC_AHB2ENR  |= (1u << 0);                   /* GPIOA clock */
    (void)RCC_AHB2ENR;                           /* let the clock settle before touching the port */

    GPIOA_MODER = (GPIOA_MODER & ~(3u << 10)) | (1u << 10);            /* PA5 (LD2): output */

#ifndef BOARD_NO_CONSOLE
    console_init();
#endif
    tick_init();
}

/* The LED is switched through the port's set/reset register: one write that changes this pin only, so it
 * cannot disturb a pin of the same port that an interrupt handler changes at the same moment. */
void led_set(int on)
{
    GPIOA_BSRR = on ? (1u << 5) : (1u << (5 + 16));
}

void led_toggle(void)
{
    GPIOA_BSRR = (GPIOA_ODR & (1u << 5)) != 0u ? (1u << (5 + 16)) : (1u << 5);
}
`;

/* ───────────────────────────── STM32F1 ───────────────────────────── */

const STM32F1_BOARD_C = (emuHz?: number) => `
#define RCC_CFGR     REG(0x40021004u)
#define RCC_APB2ENR  REG(0x40021018u)
#define GPIOA_CRH    REG(0x40010804u)
#define GPIOC_CRH    REG(0x40011004u)
#define GPIOC_ODR    REG(0x4001100Cu)
#define GPIOC_BSRR   REG(0x40011010u)
#define USART1_SR    REG(0x40013800u)
#define USART1_DR    REG(0x40013804u)
#define USART1_BRR   REG(0x40013808u)
#define USART1_CR1   REG(0x4001380Cu)

#define CPU_HZ 8000000u                          /* HSI, the clock after reset */${emuHz ? `
/* QEMU does not model this chip's clock controller (its registers read as zero) and runs the core
 * at ${emuHz / 1e6} MHz, so the tick is timed from that there. On the chip, RCC_CR is never zero.
 * Renode's platform runs SysTick from a clock of its own whatever RCC says, and gives it in SYST_CALIB's TENMS as
 * counts per 10 ms. That is more than the chip's own TENMS can be (its reference, HCLK/8 at the chip's top clock of
 * ${emuHz / 1e6} MHz, counts ${emuHz / 800} in 10 ms), so a larger one is Renode's, and the tick is timed from it there. */
#define RCC_CR       REG(0x40021000u)
#define SYST_TENMS   (REG(0xE000E01Cu) & 0x00FFFFFFu)
#define TICK_HZ      (RCC_CR == 0u ? ${emuHz}u : SYST_TENMS > ${emuHz / 800}u ? SYST_TENMS * 100u : SystemCoreClock)` : ""}
${SYSTICK_C}
#ifndef BOARD_NO_CONSOLE${STM32_APB_C}
static void uart_putc(char c)
{
    while ((USART1_SR & (1u << 7)) == 0u) { }    /* TXE */
    USART1_DR = (uint32_t)(unsigned char)c;
}

static void uart_drain(void)
{
    while ((USART1_SR & (1u << 6)) == 0u) { }    /* TC: the last byte has been sent */
}

/* USART1 is on APB2 (PPRE2, RCC_CFGR bits 13:11). */
static void console_baud(void)
{
    if ((USART1_CR1 & (1u << 13)) != 0u) while ((USART1_SR & (1u << 6)) == 0u) { }   /* TC */
    USART1_BRR = (apb_clock((RCC_CFGR >> 11) & 7u) + 57600u) / 115200u;
}

#endif

static void clock_follow(void)
{
    tick_init();
#ifndef BOARD_NO_CONSOLE
    console_baud();
#endif
}

#ifndef BOARD_NO_CONSOLE

void USART1_IRQHandler(void)
{
    const uint32_t sr = USART1_SR;
    if ((sr & ((1u << 5) | (1u << 3))) != 0u) {
        const uint8_t b = (uint8_t)USART1_DR;
        if ((sr & (1u << 5)) != 0u) rx_put(b);
    }
}

static void console_init(void)
{
    RCC_APB2ENR |= (1u << 14);                                         /* USART1 clock */
    (void)RCC_APB2ENR;                                                 /* let the clock start before touching the peripheral */

    GPIOA_CRH = (GPIOA_CRH & ~(0xFu << 4)) | (0xBu << 4);              /* PA9: alternate-function push-pull; PA10 stays a floating input */

    console_baud();
    USART1_CR1 = (1u << 13) | (1u << 5) | (1u << 3) | (1u << 2);       /* enable, RXNE interrupt, TX, RX */
    /* Receive is on from here by design: a byte that arrives while the application starts is kept in the
     * buffer, not lost. The handler stores the byte and does nothing else. */
    NVIC_ENABLE(CONSOLE_IRQN);
}
#endif

void board_init(void)
{
    RCC_APB2ENR |= (1u << 2) | (1u << 4);                              /* GPIOA, GPIOC clocks */
    (void)RCC_APB2ENR;                                                 /* let the clocks start before touching the ports */

    GPIOC_CRH = (GPIOC_CRH & ~(0xFu << 0)) | (0x2u << 0);              /* PC8: output */

#ifndef BOARD_NO_CONSOLE
    console_init();
#endif
    tick_init();
}

/* The LED is switched through the port's set/reset register: one write that changes this pin only, so it
 * cannot disturb a pin of the same port that an interrupt handler changes at the same moment. */
void led_set(int on)
{
    GPIOC_BSRR = on ? (1u << 8) : (1u << (8 + 16));
}

void led_toggle(void)
{
    GPIOC_BSRR = (GPIOC_ODR & (1u << 8)) != 0u ? (1u << (8 + 16)) : (1u << 8);
}
`;

/* ───────────────────────────── Nordic nRF51 ───────────────────────────── */

const NRF51_BOARD_C = `
#define CLOCK_HFCLKSTART REG(0x40000000u)
#define UART_STARTRX     REG(0x40002000u)
#define UART_STARTTX     REG(0x40002008u)
#define UART_RXDRDY      REG(0x40002108u)
#define UART_TXDRDY      REG(0x4000211Cu)
#define UART_ERROR       REG(0x40002124u)
#define UART_INTENSET    REG(0x40002304u)
#define UART_ERRORSRC    REG(0x40002480u)
#define UART_ENABLE      REG(0x40002500u)
#define UART_PSELTXD     REG(0x4000250Cu)
#define UART_PSELRXD     REG(0x40002514u)
#define UART_RXD         REG(0x40002518u)
#define UART_TXD         REG(0x4000251Cu)
#define UART_BAUDRATE    REG(0x40002524u)
#define TIMER0_START     REG(0x40008000u)
#define TIMER0_CAPTURE1  REG(0x40008044u)
#define TIMER0_COMPARE0  REG(0x40008140u)
#define TIMER0_SHORTS    REG(0x40008200u)
#define TIMER0_INTENSET  REG(0x40008304u)
#define TIMER0_MODE      REG(0x40008504u)
#define TIMER0_BITMODE   REG(0x40008508u)
#define TIMER0_PRESCALER REG(0x40008510u)
#define TIMER0_CC0       REG(0x40008540u)
#define TIMER0_CC1       REG(0x40008544u)
#define GPIO_OUTSET      REG(0x50000508u)
#define GPIO_OUTCLR      REG(0x5000050Cu)
#define GPIO_DIRSET      REG(0x50000518u)

#define CPU_HZ 16000000u
#define LED_ROW (1u << 13)   /* micro:bit display row 1 */
#define LED_COL (1u << 4)    /* micro:bit display column 1 */

/* The nRF51 has no system tick timer, so TIMER0 (1 MHz, cleared every 1000 counts) is the 1 kHz time base. */
static int s_led;

void TIMER0_IRQHandler(void)
{
    TIMER0_COMPARE0 = 0u;
    s_ticks++;
    every_ms();
    if (app_tick) app_tick();
}

/* With interrupts masked the timer may have wrapped before the tick was counted: its compare event says so. */
static uint32_t stamp(void)
{
    uint32_t t, v;
    do { t = s_ticks; TIMER0_CAPTURE1 = 1u; v = TIMER0_CC1; } while (t != s_ticks);
    if (TIMER0_COMPARE0 != 0u) { TIMER0_CAPTURE1 = 1u; v = TIMER0_CC1; t++; }
    return t * s_per_ms + v;
}

/* The UART's baud rate and TIMER0 run from the 16 MHz high-frequency clock, not the core clock: nothing to re-time. */
static void clock_follow(void)
{
}

#ifndef BOARD_NO_CONSOLE
static void uart_putc(char c)
{
    UART_TXDRDY = 0u;
    UART_TXD = (uint32_t)(unsigned char)c;
    while (UART_TXDRDY == 0u) { }
}

static void uart_drain(void)
{
    /* uart_putc() already waits until its byte has been sent. */
}

void UART0_IRQHandler(void)
{
    if (UART_ERROR != 0u) { UART_ERROR = 0u; UART_ERRORSRC = UART_ERRORSRC; }   /* write 1 to clear */
    if (UART_RXDRDY != 0u) { UART_RXDRDY = 0u; rx_put((uint8_t)UART_RXD); }
}

static void console_init(void)
{
    UART_PSELTXD  = 24u;                         /* micro:bit: TX on P0.24, RX on P0.25 */
    UART_PSELRXD  = 25u;
    UART_BAUDRATE = 0x01D7E000u;                 /* 115200 */
    UART_ENABLE   = 4u;
    UART_INTENSET = (1u << 2) | (1u << 9);       /* RXDRDY, ERROR */
    /* Receive is on from here by design: a byte that arrives while the application starts is kept in the
     * buffer, not lost. The handler stores the byte and does nothing else. */
    NVIC_ENABLE(CONSOLE_IRQN);
    UART_STARTTX  = 1u;
    UART_STARTRX  = 1u;
}
#endif

void board_init(void)
{
    CLOCK_HFCLKSTART = 1u;                       /* crystal clock, for an accurate timer and baud rate */

    GPIO_DIRSET = LED_ROW | LED_COL;
    GPIO_OUTSET = LED_COL;                       /* column high: LED off */

#ifndef BOARD_NO_CONSOLE
    console_init();
#endif

    s_per_ms         = 1000u;
    TIMER0_MODE      = 0u;                       /* timer */
    TIMER0_BITMODE   = 3u;                       /* 32 bit */
    TIMER0_PRESCALER = 4u;                       /* 16 MHz / 16 = 1 MHz */
    TIMER0_CC0       = 1000u;                    /* 1 ms */
    TIMER0_SHORTS    = 1u;                       /* clear on compare */
    TIMER0_INTENSET  = (1u << 16);
    NVIC_ENABLE(TICK_IRQN);
    TIMER0_START     = 1u;
}

void led_set(int on)
{
    s_led = on != 0;
    if (s_led) { GPIO_OUTSET = LED_ROW; GPIO_OUTCLR = LED_COL; }
    else       { GPIO_OUTCLR = LED_ROW; GPIO_OUTSET = LED_COL; }
}

void led_toggle(void)
{
    led_set(!s_led);
}
`;

/* ───────────────────────────── TI Stellaris LM3S6965 ───────────────────────────── */

const LM3S_BOARD_C = `
#define SYSCTL_RCGC1 REG(0x400FE104u)
#define SYSCTL_RCGC2 REG(0x400FE108u)
#define GPIOA_AFSEL  REG(0x40004420u)
#define GPIOA_DEN    REG(0x4000451Cu)
#define GPIOF_DATA0  REG(0x40025004u)            /* PF0 only, through the address mask */
#define GPIOF_DIR    REG(0x40025400u)
#define GPIOF_DEN    REG(0x4002551Cu)
#define UART0_DR     REG(0x4000C000u)
#define UART0_FR     REG(0x4000C018u)
#define UART0_IBRD   REG(0x4000C024u)
#define UART0_FBRD   REG(0x4000C028u)
#define UART0_LCRH   REG(0x4000C02Cu)
#define UART0_CTL    REG(0x4000C030u)
#define UART0_IM     REG(0x4000C038u)
#define UART0_ICR    REG(0x4000C044u)

#define CPU_HZ 12000000u                         /* the internal oscillator, the clock after reset */
/* QEMU's model runs the core at 200 MHz / (SYSDIV + 1), whatever oscillator RCC selects: 12.5 MHz from reset. It also
 * resets RCC to 0x078E3AC0, where the chip resets to 0x078E3AD1 (internal oscillator). board_init() tells the two
 * apart by that before anything changes RCC (later, 0x078E3AC0 is also the chip on its 8 MHz crystal), and on QEMU
 * the tick is timed from QEMU's clock: RCC2's divider where USERCC2 selects it, else RCC's. */
#define SYSCTL_RCC   REG(0x400FE060u)
#define SYSCTL_RCC2  REG(0x400FE070u)
static uint32_t s_qemu;                          /* 1 on QEMU's model of the chip */
static uint32_t qemu_hz(void)
{
    const uint32_t rcc2 = SYSCTL_RCC2;
    const uint32_t div = (rcc2 & (1u << 31)) != 0u ? (rcc2 >> 23) & 0x3Fu : (SYSCTL_RCC >> 23) & 0xFu;
    return 200000000u / (div + 1u);
}
#define TICK_HZ      (s_qemu != 0u ? qemu_hz() : SystemCoreClock)
${SYSTICK_C}
#ifndef BOARD_NO_CONSOLE
static void uart_putc(char c)
{
    while ((UART0_FR & (1u << 5)) != 0u) { }     /* wait while the transmit FIFO is full */
    UART0_DR = (uint32_t)(unsigned char)c;
}

static void uart_drain(void)
{
    while ((UART0_FR & (1u << 3)) != 0u) { }     /* BUSY: still sending */
}

/* UART0 runs from the system clock. The divisor is latched by the write to LCRH, with the UART off. */
static void console_baud(void)
{
    while ((UART0_FR & (1u << 3)) != 0u) { }     /* BUSY */
    const uint32_t ctl = UART0_CTL;
    UART0_CTL  = 0u;
    UART0_IBRD = SystemCoreClock / (16u * 115200u);
    UART0_FBRD = ((SystemCoreClock % (16u * 115200u)) * 64u + (8u * 115200u)) / (16u * 115200u);
    UART0_LCRH = (3u << 5);                      /* 8 data bits, FIFOs off: one interrupt per received byte */
    UART0_CTL  = ctl;
}

#endif

static void clock_follow(void)
{
    tick_init();
#ifndef BOARD_NO_CONSOLE
    console_baud();
#endif
}

#ifndef BOARD_NO_CONSOLE

void UART0_IRQHandler(void)
{
    UART0_ICR = (1u << 4) | (1u << 10);          /* receive, overrun */
    while ((UART0_FR & (1u << 4)) == 0u) rx_put((uint8_t)UART0_DR);   /* until the receiver is empty */
}

static void console_init(void)
{
    SYSCTL_RCGC1 |= (1u << 0);                   /* UART0 clock */
    (void)SYSCTL_RCGC1;                          /* let the clock start */

    GPIOA_AFSEL |= 3u;                           /* PA0, PA1: UART0 */
    GPIOA_DEN   |= 3u;

    UART0_CTL = 0u;
    console_baud();
    UART0_IM  = (1u << 4);                       /* receive interrupt */
    UART0_CTL = (1u << 0) | (1u << 8) | (1u << 9);                    /* enable, TX, RX */
    /* Receive is on from here by design: a byte that arrives while the application starts is kept in the
     * buffer, not lost. The handler stores the byte and does nothing else. */
    NVIC_ENABLE(CONSOLE_IRQN);
}
#endif

void board_init(void)
{
    s_qemu = (SYSCTL_RCC == 0x078E3AC0u && SystemCoreClock == CPU_HZ) ? 1u : 0u;
    SYSCTL_RCGC2 |= (1u << 0) | (1u << 5);       /* GPIOA, GPIOF clocks */
    (void)SYSCTL_RCGC2;                          /* let the clocks start */

    GPIOF_DIR   |= 1u;                           /* PF0: status LED */
    GPIOF_DEN   |= 1u;

#ifndef BOARD_NO_CONSOLE
    console_init();
#endif
    tick_init();
}

void led_set(int on)
{
    GPIOF_DATA0 = on ? 1u : 0u;
}

void led_toggle(void)
{
    GPIOF_DATA0 ^= 1u;
}
`;

interface Spec {
  id: string;
  name: string;
  chip: string;
  targets: string[];
  clock: string;
  led: string;
  flashOrigin: string;
  flashK: number;
  ramK: number;
  boardC: string;
  irqs?: Record<number, string>;
  /** The console UART's interrupt handler, by its name in irqs: the board package owns it. */
  consoleIrq: string;
  /** The tick timer's interrupt handler where it is a device interrupt (chips without SysTick). */
  tickIrq?: string;
  /** Code generation flags: the core, and the floating-point unit where the chip has one. */
  cpuFlags: string;
  cmsis?: Cmsis;
  reserved?: Record<string, string>;
  clocks?: string[];
  emulators: BoardPack["emulators"];
  hardware?: BoardPack["hardware"];
  /** Commands that program the board through a debug probe, most usual first; "make flash" runs the first whose tool is installed. */
  flash?: string[];
}

/** A device interrupt's number, from the pack's vector table (which comes from the vendor's start-up code). */
function irqNumber(irqs: Record<number, string> | undefined, name: string, pack: string): number {
  const hit = Object.entries(irqs ?? {}).find(([, n]) => n === name);
  if (!hit) throw new Error(`${pack}: ${name} is not in its vector table`);
  return Number(hit[0]);
}

/** A device handler to name as an example: a plain timer's that the board package does not own, else the first free one. */
function exampleHandler(irqs: Record<number, string> | undefined, owned: string[]): string {
  const free = Object.values(irqs ?? {}).filter((n) => !owned.includes(n));
  return free.find((n) => /^TIM(ER)?\d+A?_IRQHandler$/.test(n)) ?? free[0] ?? "TIM2_IRQHandler";
}

function pack(s: Spec): BoardPack {
  const boardH = BOARD_H(s.chip, s.clock, s.led);
  const irqDefs = `\n#define CONSOLE_IRQN ${irqNumber(s.irqs, s.consoleIrq, s.id)}u                /* ${s.consoleIrq} */${s.tickIrq ? `\n#define TICK_IRQN    ${irqNumber(s.irqs, s.tickIrq, s.id)}u                 /* ${s.tickIrq} */` : ""}\n`;
  const owned = [s.consoleIrq, ...(s.tickIrq ? [s.tickIrq] : ["SysTick_Handler"])];
  return {
    id: s.id,
    name: s.name,
    targets: s.targets,
    buildSystem: "make",
    entry: "src/main.c",
    emulators: s.emulators,
    ...(s.hardware ? { hardware: s.hardware } : {}),
    api: {
      led: s.led, owned, example: exampleHandler(s.irqs, owned),
      ...(s.cmsis ? { cmsisHeader: s.cmsis.header } : {}),
      ...(s.flash?.length ? { flashTools: [...new Set(s.flash.map((f) => f.split(" ")[0]!))] } : {}),
    },
    brief: BRIEF({
      chip: s.chip, ramK: s.ramK, boardH, cmsis: s.cmsis, reserved: s.reserved, owned, example: exampleHandler(s.irqs, owned), fpu: /fpu/.test(s.cpuFlags),
      flash: s.hardware ? `copy ${s.hardware.firmware} onto the ${s.hardware.drive} drive the board shows over USB; the console is the ${s.hardware.console} at 115200 8N1` : "",
      probe: Boolean(s.flash?.length),
    }),
    ...(s.reserved ? { reserved: s.reserved } : {}),
    ...(s.clocks ? { clocks: s.clocks } : {}),
    files: {
      Makefile: MAKEFILE(s.chip, s.cpuFlags, s.cmsis, s.flash),
      "bsp/board.h": boardH,
      "bsp/board.c": `${HEAD_C}${irqDefs}${s.boardC}${COMMON_C}`,
      "bsp/startup.c": STARTUP_C(s.irqs),
      "bsp/link.ld": LINK_LD(s.flashOrigin, s.flashK, s.ramK),
    },
  };
}


// ── Zephyr packs: the RTOS supplies start-up, drivers and the console; the pack fixes the project files. ──

const ZEPHYR_CMAKE = `cmake_minimum_required(VERSION 3.20.0)
find_package(Zephyr REQUIRED HINTS $ENV{ZEPHYR_BASE})
project(app)
file(GLOB app_sources src/*.c)
target_sources(app PRIVATE \${app_sources})
`;

const ZEPHYR_CONF = `# The console UART carries everything printk() prints; that is what gets captured and checked.
CONFIG_PRINTK=y
CONFIG_CONSOLE=y
CONFIG_UART_CONSOLE=y
CONFIG_BOOT_BANNER=n
`;

/**
 * For a board that exists only as a QEMU machine: the core clock QEMU really gives it, where Zephyr's board assumes
 * another. Zephyr times everything from that figure, so without the line every time runs off by their ratio there.
 * It goes in the board's own settings file, not prj.conf: verify builds the same project for native_sim, whose cycle
 * counter counts microseconds, and there this figure would make k_cycle_get_32() time 1 s as 80 ms.
 */
const QEMU_CLOCK = (machine: string, qemuHz: number, zephyrHz: number) => `# QEMU's ${machine} runs the core at ${qemuHz / 1e6} MHz, not the ${zephyrHz / 1e6} MHz Zephyr's board assumes:
# Zephyr's time is counted from this (QEMU 8.2, hw/arm). Zephyr reads this file, as well as prj.conf, only when it
# builds for this board. Keep it.
CONFIG_SYS_CLOCK_HW_CYCLES_PER_SEC=${qemuHz}
`;

/** Pins on a Zephyr board, by the board's own devicetree names: the same names plan gives and verify drives. */
const ZEPHYR_PINS = "LEDs and buttons with GPIO_DT_SPEC_GET(DT_ALIAS(led0), gpios) (led0 to led3, sw0, sw1) and gpio_pin_configure_dt, gpio_pin_set_dt, gpio_pin_get_dt; analogue inputs with ADC_DT_SPEC_GET_BY_IDX(DT_PATH(zephyr_user), 0) and 1; PWM outputs with PWM_DT_SPEC_GET(DT_ALIAS(pwm_led0)) to pwm_led3";

/** What a pack's boards/<board>.conf is for, in the briefs. */
const BOARD_CONF_NOTE = (file: string) => `${file} gives Zephyr the core clock QEMU runs this board at, for this board's builds only: leave it as it is.`;

const ZEPHYR_BRIEF = (board: string, chip: string, boardConf?: string) => `This is a Zephyr RTOS application for the Zephyr board "${board}" (${chip}). The project already contains CMakeLists.txt, which compiles every src/*.c (do not change it), and prj.conf, which sets up the console.${boardConf ? ` ${BOARD_CONF_NOTE(boardConf)}` : ""}
Write the application in src/main.c (add more .c and .h files under src/ if useful). Every src/*.c is compiled.

- Include <zephyr/kernel.h>. main() is "int main(void)" and may return.
- printk() from <zephyr/sys/printk.h> prints on the console UART that is captured as the device's output. End lines with \\n. printk does not print floating point: print integers.
- k_msleep(ms) sleeps; k_uptime_get_32() returns milliseconds since start. Threads (K_THREAD_DEFINE), timers, semaphores, mutexes, message queues and work queues from the Zephyr kernel are available.
- prj.conf: keep the lines it has (the console), and add the options the code needs, one per line (CONFIG_GPIO=y for pins, CONFIG_ADC=y, CONFIG_PWM=y and so on). Enable nothing the code does not use.
- Reach pins only through the board's devicetree names, never by port and number: ${ZEPHYR_PINS}.
- Use only APIs that exist in Zephyr 4.5.`;

interface ZephyrSpec {
  id: string;
  name: string;
  chip: string;
  board: string;
  targets: string[];
  emulators: BoardPack["emulators"];
  hardware?: BoardPack["hardware"];
  /**
   * Settings for this board's builds alone, each with a comment that says why. They go in boards/<board>.conf (the
   * board's name and qualifiers joined with _, as Zephyr looks for it), which Zephyr adds to prj.conf when it
   * builds for this board and for no other: not for the native_sim board verify also builds the project for.
   */
  conf?: string;
}

function zephyrPack(s: ZephyrSpec): BoardPack {
  const boardConf = s.conf ? `boards/${s.board.replace(/\//g, "_")}.conf` : undefined;
  return {
    id: s.id,
    name: s.name,
    targets: s.targets,
    buildSystem: "zephyr",
    board: s.board,
    entry: "src/main.c",
    emulators: s.emulators,
    ...(s.hardware ? { hardware: s.hardware } : {}),
    brief: ZEPHYR_BRIEF(s.board, s.chip, boardConf),
    files: { "CMakeLists.txt": ZEPHYR_CMAKE, "prj.conf": ZEPHYR_CONF, ...(boardConf ? { [boardConf]: s.conf! } : {}) },
  };
}

export const BOARD_PACKS: BoardPack[] = [
  pack({
    id: "stm32g431-nucleo-baremetal", name: "STM32G431 (NUCLEO-G431RB)", chip: "STM32G431RB", targets: ["stm32g4-nucleo-g431rb"],
    cpuFlags: "-mcpu=cortex-m4 -mfpu=fpv4-sp-d16 -mfloat-abi=hard", clock: "16 MHz internal HSI16 clock", led: "green LED LD2 on PA5", consoleIrq: "USART2_IRQHandler",
    // 32 KB of RAM in one piece from 0x20000000, by the vendor's pack description (SRAM, 0x8000) and by ST's own
    // linker script for the part (RAM 32K, stack at its top): SRAM1, SRAM2 and, mapped directly behind them, the
    // CCM SRAM. The package used to stop at 22 KB, before the CCM part.
    flashOrigin: "0x08000000", flashK: 128, ramK: 32, boardC: STM32G4_BOARD_C,
    irqs: STM32G431_IRQS, cmsis: { family: "g4", device: "STM32G431xx", header: "stm32g4xx.h", version: "v1.2.6", commit: "25664ddc3a7624ae9627ae8c4c672073dc5b2539" },
    reserved: { PA2: "console UART TX (USART2, ST-LINK virtual COM port)", PA3: "console UART RX (USART2)", PA5: "user LED LD2" },
    clocks: ["GPIOA", "USART2"],
    // No emulator models the STM32G4: it runs on the board only.
    emulators: {},
    hardware: { drive: "NOD_G431RB", firmware: "firmware.bin", console: "STMicroelectronics STLink Virtual COM Port" },
    flash: ["st-flash --reset write firmware.bin 0x08000000", "openocd -f interface/stlink.cfg -f target/stm32g4x.cfg -c \"program firmware.elf verify reset exit\""],
  }),
  pack({
    id: "stm32f405-baremetal", name: "STM32F405 (Olimex STM32-H405)", chip: "STM32F405", targets: ["stm32f405-olimex-h405"],
    cpuFlags: "-mcpu=cortex-m4 -mfpu=fpv4-sp-d16 -mfloat-abi=hard", clock: "16 MHz internal HSI clock", led: "user LED on PC12", consoleIrq: "USART1_IRQHandler",
    // 128 KB of RAM in one piece from 0x20000000 (SRAM1 and the SRAM2 that follows it), by the vendor's pack
    // description (SRAM1, 0x20000). The chip's other 64 KB (CCM, at 0x10000000) is a separate region and is not
    // claimed: the linker script has one RAM region.
    flashOrigin: "0x08000000", flashK: 1024, ramK: 128, boardC: STM32F4_BOARD_C(168_000_000, ["C", 12], ["A", 9]),
    irqs: STM32F405_IRQS, cmsis: { family: "f4", device: "STM32F405xx", header: "stm32f4xx.h", version: "v2.6.9", commit: "3b64b7b0b546cefe84f13c65508126eea58b97d8" },
    reserved: { PA9: "console UART TX (USART1)", PA10: "console UART RX (USART1)", PC12: "user LED" },
    clocks: ["GPIOA", "GPIOC", "USART1"],
    emulators: { qemu: { machine: "olimex-stm32-h405" }, renode: { platform: "platforms/cpus/stm32f4.repl", uart: "sysbus.usart1", tested: true } },
    flash: ["st-flash --reset write firmware.bin 0x08000000", "openocd -f interface/stlink.cfg -f target/stm32f4x.cfg -c \"program firmware.elf verify reset exit\""],
  }),
  pack({
    id: "stm32f205-baremetal", name: "STM32F205 (Netduino 2)", chip: "STM32F205", targets: ["stm32f2-netduino2"],
    cpuFlags: "-mcpu=cortex-m3", clock: "16 MHz internal HSI clock", led: "user LED on PA10", consoleIrq: "USART1_IRQHandler",
    // The Netduino 2's part is the STM32F205RF: 768 KB of flash and 128 KB of RAM, by ST's pack description and pin data.
    // Its user LED is PA10, and its USART1 is on PB6/PB7 (COM4), by Secret Labs' own firmware for the board
    // (Netduino_SDK, Solutions/Netduino2/platform_selector.h: STM32_GPIO_USER_LED 0x0A, USART1 TX 0x16, RX 0x17).
    // USART1 is also the port QEMU's netduino2 prints from.
    flashOrigin: "0x08000000", flashK: 768, ramK: 128, boardC: STM32F4_BOARD_C(120_000_000, ["A", 10], ["B", 6]),
    irqs: STM32F205_IRQS, cmsis: { family: "f2", device: "STM32F205xx", header: "stm32f2xx.h", version: "v2.2.6", commit: "30e6e50fb0bfc4456a468d74fc87b36465abaa5b" },
    reserved: { PB6: "console UART TX (USART1, COM4 on the board)", PB7: "console UART RX (USART1, COM4 on the board)", PA10: "user LED" },
    clocks: ["GPIOA", "GPIOB", "USART1"],
    emulators: { qemu: { machine: "netduino2" } },
    flash: ["st-flash --reset write firmware.bin 0x08000000", "openocd -f interface/stlink.cfg -f target/stm32f2x.cfg -c \"program firmware.elf verify reset exit\""],
  }),
  pack({
    id: "stm32f100-baremetal", name: "STM32F100 (STM32VLDISCOVERY)", chip: "STM32F100RB", targets: ["stm32f1-vldiscovery"],
    cpuFlags: "-mcpu=cortex-m3", clock: "8 MHz internal HSI clock", led: "blue LED LD4 on PC8", consoleIrq: "USART1_IRQHandler",
    flashOrigin: "0x08000000", flashK: 128, ramK: 8, boardC: STM32F1_BOARD_C(24_000_000),
    irqs: STM32F100XB_IRQS, cmsis: { family: "f1", device: "STM32F100xB", header: "stm32f1xx.h", version: "v4.3.5", commit: "8a76309ed1250d817e9c888c4417171d2ba3ba63" },
    reserved: { PA9: "console UART TX (USART1)", PA10: "console UART RX (USART1)", PC8: "user LED LD4" },
    clocks: ["GPIOA", "GPIOC", "USART1"],
    // The Renode mapping was confirmed by --self-test with Renode 1.15.3, tick timing included.
    emulators: { qemu: { machine: "stm32vldiscovery" }, renode: { platform: "platforms/cpus/stm32f103.repl", uart: "sysbus.usart1", tested: true } },
    flash: ["st-flash --reset write firmware.bin 0x08000000", "openocd -f interface/stlink.cfg -f target/stm32f1x.cfg -c \"program firmware.elf verify reset exit\""],
  }),
  pack({
    id: "nrf51-microbit-baremetal", name: "nRF51822 (BBC micro:bit v1)", chip: "nRF51822", targets: ["microbit-v1"],
    cpuFlags: "-mcpu=cortex-m0", clock: "16 MHz crystal", led: "top-left LED of the 5x5 display", consoleIrq: "UART0_IRQHandler", tickIrq: "TIMER0_IRQHandler",
    flashOrigin: "0x00000000", flashK: 256, ramK: 16, boardC: NRF51_BOARD_C, irqs: NRF51_IRQS,
    reserved: { "P0.24": "console UART TX", "P0.25": "console UART RX", "P0.13": "LED matrix row 1", "P0.4": "LED matrix column 1" },
    emulators: { qemu: { machine: "microbit" } },
    flash: ["pyocd flash -t nrf51 firmware.elf", "openocd -f interface/cmsis-dap.cfg -f target/nrf51.cfg -c \"program firmware.elf verify reset exit\""],
  }),
  pack({
    id: "lm3s6965-baremetal", name: "TI Stellaris LM3S6965", chip: "LM3S6965", targets: ["ti-lm3s6965-evb"],
    cpuFlags: "-mcpu=cortex-m3", clock: "12 MHz internal oscillator", led: "status LED on PF0", consoleIrq: "UART0_IRQHandler",
    flashOrigin: "0x00000000", flashK: 256, ramK: 64, boardC: LM3S_BOARD_C, irqs: LM3S6965_IRQS,
    reserved: { PA0: "console UART RX (UART0)", PA1: "console UART TX (UART0)", PF0: "status LED" },
    clocks: ["UART0", "GPIOA", "GPIOF"],
    emulators: { qemu: { machine: "lm3s6965evb" } },
    flash: ["openocd -f board/ek-lm3s6965.cfg -c \"program firmware.elf verify reset exit\""],
  }),
  zephyrPack({
    id: "zephyr-qemu-cortex-m3", name: "Zephyr on TI LM3S6965 (Cortex-M3)", chip: "TI LM3S6965, Arm Cortex-M3", board: "qemu_cortex_m3", targets: ["zephyr-lm3s6965"],
    emulators: { qemu: { machine: "lm3s6965evb" } },
    conf: QEMU_CLOCK("lm3s6965evb", 12_500_000, 12_000_000),
  }),
  zephyrPack({
    id: "zephyr-qemu-cortex-m0", name: "Zephyr on nRF51822 (Cortex-M0)", chip: "Nordic nRF51822, Arm Cortex-M0", board: "qemu_cortex_m0", targets: ["zephyr-nrf51"],
    emulators: { qemu: { machine: "microbit" } },
  }),
  zephyrPack({
    id: "zephyr-mps2-an385", name: "Zephyr on Arm MPS2+ AN385 (Cortex-M3)", chip: "Arm MPS2+ AN385, Cortex-M3", board: "mps2/an385", targets: ["zephyr-mps2-an385"],
    emulators: { qemu: { machine: "mps2-an385" } },
  }),
  zephyrPack({
    id: "zephyr-mps2-an521", name: "Zephyr on Arm MPS2+ AN521 (Cortex-M33)", chip: "Arm MPS2+ AN521, Cortex-M33", board: "mps2/an521/cpu0", targets: ["zephyr-mps2-an521"],
    emulators: { qemu: { machine: "mps2-an521" } },
    conf: QEMU_CLOCK("mps2-an521", 20_000_000, 25_000_000),
  }),
  zephyrPack({
    id: "zephyr-nucleo-g431rb", name: "Zephyr on NUCLEO-G431RB", chip: "STM32G431RB, Arm Cortex-M4F", board: "nucleo_g431rb", targets: ["zephyr-nucleo-g431rb"],
    emulators: {},
    hardware: { drive: "NOD_G431RB", firmware: "build/zephyr/zephyr.bin", console: "STMicroelectronics STLink Virtual COM Port" },
  }),
  zephyrPack({
    id: "zephyr-stm32f4-disco", name: "Zephyr on STM32F4 Discovery", chip: "STM32F407VG, Arm Cortex-M4F", board: "stm32f4_disco", targets: ["zephyr-stm32f4-disco"],
    // Renode's STM32F4 platform runs SysTick at 72 MHz whatever RCC says (platforms/cpus/stm32f4.repl, nvic
    // systickFrequency), and Zephyr's stm32f4_disco counts time at its core clock, 168 MHz
    // (CONFIG_SYS_CLOCK_HW_CYCLES_PER_SEC): without the setting every time runs 168/72 times slow there (a 3 s run
    // reached 1200 ms; with it, 2801 ms). LED0 (PD12) and SW0 (PA0) are the platform's UserLED and UserButton.
    emulators: { renode: { platform: "platforms/boards/stm32f4_discovery-kit.repl", uart: "sysbus.usart2", systickHz: 168_000_000, tested: true } },
  }),
];

export function findPack(targetId: string | undefined): BoardPack | undefined {
  return targetId ? BOARD_PACKS.find((p) => p.targets.includes(targetId)) : undefined;
}

/** Where a pack runs without the board: the simulate arguments, or that it runs on the board only. */
function runsOn(p: BoardPack): string {
  const { qemu, renode } = p.emulators;
  const runs = [qemu ? `engine qemu, machine ${qemu.machine}` : "", renode ? `engine renode, machine ${renode.platform}, uart ${renode.uart}${renode.systickHz ? `, systickHz ${renode.systickHz}` : ""}${renode.tested ? "" : " (not yet confirmed by a run)"}` : ""].filter(Boolean);
  return runs.length ? runs.join("; or ") : "";
}

/**
 * The brief for an agent working on its own (Claude Code with Deployable's tools), about a tenth of `brief`, which is
 * written for the studio: what the starter does, where the application goes, the pins it uses, how to build and run.
 * The details are in the files it wrote (bsp/board.h, bsp/startup.c), which the agent can read.
 */
export function leanBrief(p: BoardPack): string {
  const board = p.hardware ? `On the board: copy ${p.hardware.firmware} onto the ${p.hardware.drive} drive it shows over USB; its console is the ${p.hardware.console} (serial_capture).` : "";
  const pins = p.reserved ? `Pins in use (give them no other job): ${Object.entries(p.reserved).map(([k, v]) => `${k} ${v}`).join("; ")}.` : "";
  if (p.buildSystem === "zephyr") {
    const boardConf = Object.keys(p.files).find((f) => f.startsWith("boards/"));
    return [
      `Zephyr project files for the board ${p.board} (${p.name}) are in place: CMakeLists.txt, which compiles every src/*.c (leave it as it is), and prj.conf, which sets up the console for printk.${boardConf ? ` ${BOARD_CONF_NOTE(boardConf)}` : ""}`,
      `Write the application in ${p.entry}: int main(void), #include <zephyr/kernel.h>, print with printk (integers only: it has no floating point).`,
      `prj.conf: keep the lines it has; add what the code uses (CONFIG_GPIO=y, CONFIG_ADC=y, CONFIG_PWM=y).`,
      `Pins by the board's devicetree names only: ${ZEPHYR_PINS}.`,
      `Build and check: verify, with checks for the requirements. It runs the code on Zephyr's native_sim board with pretend pins, decides each check, and builds it for ${p.board} too. To build for the board alone: build with system zephyr, board ${p.board}.`,
      board,
    ].filter(Boolean).join("\n");
  }
  const api = p.api;
  const irq = IRQ_API(Boolean(api?.cmsisHeader));
  return [
    `Starter code for the ${p.name} is in place: bsp/ (start-up, vector table, linker script, 1 ms tick, console UART 115200 8N1 with buffered input, LED) and a Makefile. Do not edit them; bsp/board.h is the API.`,
    `Write the application in ${p.entry} (more .c/.h directly under src/). Start main() with board_init(); then printf()/uart_write() print on the console, uart_getc() reads it, millis()/delay_ms() keep time${api ? `, led_set()/led_toggle() drive the ${api.led}` : ""}, board_idle() waits for an interrupt.`,
    api ? `Interrupts: define a handler by its name in bsp/startup.c (e.g. ${api.example}) and enable it with ${irq.enable}. Around data shared with a handler: ${irq.save} The starter owns ${api.owned.join(" and ")}: do not define them.` : "",
    api?.cmsisHeader ? `Peripherals: #include "${api.cmsisHeader}" (the vendor's CMSIS header, fetched on the first build that needs it; git required) and use its register names, never typed addresses.` : "Peripherals: there is no vendor header here; write register-level code from the reference manual.",
    pins,
    `Build: build with system make (action test runs tests/test_NAME.c on this computer).`,
    runsOn(p) ? `Run: simulate with ${runsOn(p)}. That is an emulated chip, not the board.` : "Run: no emulator models this chip; it runs on the board only.",
    "Each build, test and simulate run is kept as evidence (E1, E2...) for requirement_link.",
    [board, api?.flashTools ? `${board ? "Or" : "On the board:"} make flash (${api.flashTools.join(" or ")}).` : ""].filter(Boolean).join(" "),
  ].filter(Boolean).join("\n");
}

/** The starter list, bare-metal packs and Zephyr packs apart: each id, what it is, and where it runs without the board. */
export function starterList(): string {
  const line = (p: BoardPack) => `- ${p.id}: ${p.name}${p.board ? `, Zephyr board ${p.board}` : ""}. ${runsOn(p) ? `Simulate with ${runsOn(p)}` : "No emulator: it runs on the board only"}${p.hardware ? "; flashes by copying a file to the board's USB drive" : ""}.`;
  const group = (kind: BoardPack["buildSystem"]) => BOARD_PACKS.filter((p) => p.buildSystem === kind).map(line).join("\n");
  return [
    "Bare-metal starter code (no operating system): start-up, clock, 1 ms tick, console UART and LED, with a Makefile. Built with build (system make), run with simulate.",
    group("make"),
    "",
    "Zephyr project files (the Zephyr RTOS): CMakeLists.txt and prj.conf for one board. Built and checked with verify.",
    group("zephyr"),
  ].join("\n");
}

/**
 * What Deployable can and cannot decide for a bare-metal starter project, said plainly with the files, so nobody
 * expects the pin checks a Zephyr project gets: it is built with build and run with simulate, what it prints can
 * decide a requirement, and pin timing is not something Deployable checks for it. Empty for a Zephyr starter.
 */
export function bareMetalChecks(p: BoardPack): string {
  if (p.buildSystem !== "make") return "";
  const emulated = runsOn(p);
  return [
    `HOW THIS IS CHECKED: bare-metal starter projects are built with build and ${emulated ? "run with simulate" : "run on the board only (read the console with serial_capture)"}; verify is for Zephyr projects. Printed output can be decided: give the requirement an expect pattern.`,
    `NOT SUPPORTED BY DEPLOYABLE: pin timing for bare-metal code (${emulated ? "the emulated run reports the console, not the pins" : "no emulator runs this chip"}).`,
    "CARRY ON: for a pin-timing requirement use Zephyr with verify, a capture with recording, or the person at the board with requirement_witness. Record no timing result from build or simulate, and tell the person Deployable did not check it.",
  ].join("\n");
}

/**
 * The reply to a request for a starter that does not exist: said in the one form every unsupported thing is said
 * in, with what does exist, so the caller picks one or goes on without.
 */
export function unknownStarterReply(asked: string): string {
  const name = asked.replace(/[^\x20-\x7e]/g, "?").replace(/\s+/g, " ").trim().slice(0, 60);
  const ids = (kind: BoardPack["buildSystem"]) => BOARD_PACKS.filter((p) => p.buildSystem === kind).map((p) => p.id).join(", ");
  return [
    `NOT SUPPORTED BY DEPLOYABLE: starter code called "${name}" (there is no starter by that name).`,
    `Deployable has these. Bare-metal: ${ids("make")}. Zephyr project files: ${ids("zephyr")}. Nothing was written.`,
    "CARRY ON: call starter without a board to see what each one is, and use one that fits the person's chip. If none fits, write the project's own start-up files or use the framework the person asked for, and tell the person Deployable had no checked starter for it.",
  ].join("\n");
}

/** Files that only the other kind of starter writes. Left in a folder, they make it look like the other kind of project (prj.conf makes it a Zephyr one). */
export function otherStarterFiles(p: BoardPack): string[] {
  const mine = new Set(Object.keys(p.files));
  return [...new Set(BOARD_PACKS.filter((o) => o.buildSystem !== p.buildSystem).flatMap((o) => Object.keys(o.files)))].filter((f) => !mine.has(f)).sort();
}

/** The tools a bare-metal pack needs on this computer, what for, and how to get each on macOS and on Debian or Ubuntu. */
function neededTools(p: BoardPack): { command: string; why: string; mac: string; apt: string }[] {
  if (p.buildSystem !== "make") return [];
  return [
    // Debian's compiler package only recommends its C library (nano.specs, libc_nano), which every build links.
    { command: "arm-none-eabi-gcc", why: "to build", mac: "brew install --cask gcc-arm-embedded", apt: "gcc-arm-none-eabi libnewlib-arm-none-eabi" },
    { command: "make", why: "to build", mac: "xcode-select --install", apt: "make" },
    { command: "gcc", why: "to run the unit tests: build action test", mac: "xcode-select --install", apt: "gcc" },
    ...(p.api?.cmsisHeader ? [{ command: "git", why: "to fetch the vendor's headers on the first build", mac: "xcode-select --install", apt: "git" }] : []),
    ...(p.emulators.qemu ? [{ command: "qemu-system-arm", why: "to simulate", mac: "brew install qemu", apt: "qemu-system-arm" }] : []),
  ];
}

/**
 * What the starter tool answers once it has written a pack's files: what it wrote, the short brief, what this computer
 * lacks to build and run them (where `installed` says whether a command is on this computer), and `leftover`, files
 * of the other kind of starter that the folder still holds (see otherStarterFiles). `full` adds the long brief.
 */
export function starterReply(p: BoardPack, opts: { installed?: (command: string) => boolean; leftover?: string[]; full?: boolean; installing?: string } = {}): string {
  const missing = opts.installed ? neededTools(p).filter((t) => !opts.installed!(t.command)) : [];
  const uniq = (xs: string[]) => [...new Set(xs)];
  return [
    `Wrote ${Object.keys(p.files).join(", ")}.`,
    leanBrief(p),
    bareMetalChecks(p),
    missing.length ? `Not installed on this computer: ${missing.map((t) => `${t.command} (${t.why})`).join(", ")}. On macOS: ${uniq(missing.map((t) => t.mac)).join("; ")}. On Debian or Ubuntu: sudo apt install ${uniq(missing.map((t) => t.apt)).join(" ")}. ${opts.installing ?? "Ask the person before installing anything."}` : "",
    opts.leftover?.length ? `The folder also holds ${opts.leftover.join(", ")}, from the other kind of starter, which this one does not use${opts.leftover.includes("prj.conf") ? ": with prj.conf there, a build that does not name system make takes the project for a Zephyr one" : ""}. Delete ${opts.leftover.length === 1 ? "it" : "them"} if the person agrees.` : "",
    opts.full ? `\n${p.brief}` : "",
  ].filter(Boolean).join("\n");
}

/**
 * A small application that exercises a pack: start-up, printf, the tick, a delay and the LED. Used to check packs.
 * The ticks go on after "done": the self-test times them against the emulator's clock, since the application's own
 * count cannot show a tick that runs fast or slow (millis() and delay_ms() both count it).
 */
export const PACK_CHECK_MAIN = `#include "board.h"
#include <stdio.h>
#include <string.h>

static int s_initialised = 42;   /* in .data: wrong if start-up did not copy it */
static int s_zeroed;             /* in .bss: wrong if start-up did not clear it */

int main(void)
{
    board_init();
    printf("boot ok data=%d bss=%d len=%d\\n", s_initialised, s_zeroed, (int)strlen("deployable"));
    for (int n = 1; ; n++) {
        delay_ms(200);
        led_toggle();
        printf("tick %d at %lu ms\\n", n, (unsigned long)millis());
        if (n == 3) printf("done\\n");
    }
}
`;

/** The same check for Zephyr packs: it prints the same lines, through the kernel's own start-up, console and tick. */
export const ZEPHYR_CHECK_MAIN = `#include <zephyr/kernel.h>
#include <zephyr/sys/printk.h>
#include <string.h>

static int s_initialised = 42;   /* in .data */
static int s_zeroed;             /* in .bss */

int main(void)
{
    printk("boot ok data=%d bss=%d len=%d\\n", s_initialised, s_zeroed, (int)strlen("deployable"));
    for (int n = 1; ; n++) {
        k_msleep(200);
        printk("tick %d at %u ms\\n", n, (unsigned)k_uptime_get_32());
        if (n == 3) printk("done\\n");
    }
}
`;

/** The application used to verify a pack. */
export function packCheck(pack: BoardPack): string {
  return pack.buildSystem === "zephyr" ? ZEPHYR_CHECK_MAIN : PACK_CHECK_MAIN;
}
