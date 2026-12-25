RESULT: nothing was decided by a simulated run: this computer cannot make one (below). The program is not at fault: do as CARRY ON says, and do not call this a failure of the code. The image for the board was built (below).

NOT SUPPORTED BY DEPLOYABLE ON THIS MACHINE: simulated runs on macOS (Zephyr's native_sim board builds only on Linux; on Windows, inside WSL).
No requirement is decided by a run here. Deployable still builds for the board and writes the page.
CARRY ON: write the code; the person's word at the board (requirement_witness) decides the requirements, or verify can run later on a Linux machine. Record no result for it, and tell the person Deployable did not check it.

BUILD for nucleo_g431rb: succeeded
Artifacts:
  build/zephyr/zephyr.elf
  build/zephyr/zephyr.hex
  build/zephyr/zephyr.bin

FIRMWARE FOR THE PERSON: firmware/mac/build/zephyr/zephyr.hex
No simulated run was made on this computer, so nothing about this image has been checked: say that when you send it.
Send this file to the person as an attachment in your reply now, with your tool for sending files: a path on this machine is no use to them, and on a cloud machine the file is lost when the session ends. If you have no way to send a file, say so plainly. Tell them how to put it on the board: If the board shows up as a USB drive when it is plugged in (a debugger built into the board, such as ST-LINK, DAPLink or J-Link OB, does), copy this file onto that drive; the board restarts with it. Otherwise program it with a debug probe (Zephyr uses openocd for this board), or with Deployable's flash tool on a computer it is plugged into. Then ask what they see, and record it with requirement_witness.

0 of 1 requirements passed; 0 shown on real hardware.
WORKBENCH PAGE: .deployable/result.html
