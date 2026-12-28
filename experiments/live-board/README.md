# Live board (an experiment, not part of the plugin)

Runs a Zephyr program inside a web page, so that a person can press its button and see its screen answer.

- `cpu.c`: a small RV32IMAFC processor with a timer, interrupts, a console, pins and a screen. Built to WebAssembly with
  `clang --target=wasm32 -O3 -mbulk-memory -mnontrapping-fptoint -nostdlib -Wl,--no-entry -Wl,-z,stack-size=65536`.
- `mod/`: a Zephyr module with drivers for the page's pins and screen. `live.overlay` and `live.conf` put it on
  Zephyr's `qemu_riscv32` board.
- `page.html` and `make.mjs`: the page, and what puts the processor and the program into it.
- `node.mjs`: the same processor in Node, without a page.

It runs the project's own source, compiled for RISC-V, not the image for the person's board. It has buttons, LEDs, a
screen and printed lines; no analogue inputs, PWM, sensors or typed input yet.
