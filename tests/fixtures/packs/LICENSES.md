# Licences of the files in this folder

These are vendor start-up and board files, cut down to the parts the pack tests compare against (vector tables, a
console and LED pin list). Each file keeps its original copyright header and names the release it was cut from.

| File | From | Licence |
| --- | --- | --- |
| `startup_stm32f100xb.s`, `startup_stm32f205xx.s`, `startup_stm32f405xx.s`, `startup_stm32g431xx.s` | STMicroelectronics CMSIS device files (the release named in each file) | BSD-3-Clause, as STMicroelectronics licenses them in Zephyr's `hal_stm32` module; text below |
| `gcc_startup_nrf51.S` | Nordic Semiconductor `nrfx` v1.9.0, `mdk/` | Apache-2.0 (ARM Limited), header in the file |
| `netduino2_platform_selector.h` | Wilderness Labs `Netduino_SDK` | Apache-2.0 (Microsoft Corporation and others), header in the file |

The Apache-2.0 text is the repository's own `LICENSE` file.

## BSD-3-Clause (STMicroelectronics)

```
Copyright 2022 STMicroelectronics.
All rights reserved.

Redistribution and use in source and binary forms, with or without modification,
are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this
list of conditions and the following disclaimer.

2. Redistributions in binary form must reproduce the above copyright notice,
this list of conditions and the following disclaimer in the documentation and/or
other materials provided with the distribution.

3. Neither the name of the copyright holder nor the names of its contributors
may be used to endorse or promote products derived from this software without
specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR
ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES
(INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES;
LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON
ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
(INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```
