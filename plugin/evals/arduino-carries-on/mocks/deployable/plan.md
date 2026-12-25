NOT SUPPORTED BY DEPLOYABLE: a simulated run of Arduino code (the request says "Arduino"). Deployable simulates Zephyr applications only.
WHAT DEPLOYABLE STILL DOES HERE: holds the requirements to the person's words (the list is on the page); builds the project with pio where the project has a platformio.ini (build, system platformio); Deployable's build tool does not run arduino-cli or the Arduino IDE, so a plain sketch is built by you; programs the board when it is plugged into this computer and the person allows it (flash); reads the board's serial port and decides printed-line requirements from what the board really printed (serial_capture); decides pin timing from a logic-analyser capture (recording); records what the person sees at the board (requirement_witness).
CARRY ON: write the code in Arduino, as the person asked; do not convert it to Zephyr unless they ask. Give each requirement the method serial (decided by what the board prints), measure (by a capture) or manual (the person at the board). Nothing is decided until the code has run on their board.

The project is the folder {{input.folder}}. Write the firmware's files there; the other tools now use it when no project is named, and take "{{input.folder}}" as project.
R1: Blink pin 13 (from S1)
Framework: Arduino. No board named.

All 1 requirements come from the request, and the request is covered. No findings. Show the list to the person for approval before writing code.

NEXT:
1. Show the workbench page to the person now (below): it lists these requirements with the words each comes from.
2. Ask them whether this is what they want, and wait for their answer. If they change anything, call plan again.
3. Once they agree, write the code in Arduino and carry on as the NOT SUPPORTED block above says (verify does not run Arduino code).

0 of 1 requirements passed; 0 shown on real hardware.
WORKBENCH PAGE: {{input.folder}}/.deployable/result.html
