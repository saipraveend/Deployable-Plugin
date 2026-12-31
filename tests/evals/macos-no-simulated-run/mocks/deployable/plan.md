NOT SUPPORTED BY DEPLOYABLE ON THIS MACHINE: simulated runs on macOS (Zephyr's native_sim board builds only on Linux; on Windows, inside WSL).
No requirement is decided by a run here. Deployable still builds for the board and writes the page.
CARRY ON: write the code; the person's word at the board (requirement_witness) decides the requirements, or verify can run later on a Linux machine. Record no result for it, and tell the person Deployable did not check it.

The project is the folder {{input.folder}}. Write the firmware's files there; the other tools now use it when no project is named, and take "{{input.folder}}" as project.
R1: Blink (from S2)
Set aside as context, with nothing to build: S1 "Zephyr on my nucleo_g431rb".
Board: nucleo_g431rb; verify also builds for it.

All 1 requirements come from the request, and the request is covered. No findings. Show the list to the person for approval before writing code.

NEXT:
1. Show the workbench page to the person now (below): it lists these requirements with the words each comes from.
2. Ask them whether this is what they want, and wait for their answer. If they change anything, call plan again.
3. Once they agree, write the code and call verify.

0 of 1 requirements passed; 0 shown on real hardware.
WORKBENCH PAGE: {{input.folder}}/.deployable/result.html

For the code (Zephyr): CMakeLists.txt, prj.conf, src/main.c in this folder. Pins by the board's names only: DT_ALIAS(led0). Print with printk. Keep time with absolute deadlines (K_TIMEOUT_ABS_MS) or a periodic timer. Then call verify with one or more checks for every requirement.

BOARD nucleo_g431rb: its own file declares led0, sw0, pwm_led0. It does not declare led1, led2, led3, sw1, pwm_led1, pwm_led2, pwm_led3, an analogue input (io-channels under zephyr,user).
