The project is the folder {{input.folder}}. Write the firmware's files there; the other tools now use it when no project is named, and take "{{input.folder}}" as project.
R1: Blink (from S2)
R2: Count on the display (from S3)
Set aside as context, with nothing to build: S1 "Zephyr, no board yet".
Not checked by Deployable: R2 (SSD1306 display over I2C). Write the code for it all the same; where it reaches a part by a devicetree name, keep it inside #if DT_HAS_ALIAS(name) … #endif (#if DT_HAS_CHOSEN(name) for a chosen node) so the rest still builds for the pretend board. Give verify no check for it.
No board named: verify runs the code with pretend pins only.

All 2 requirements come from the request, and the request is covered. No findings. Show the list to the person for approval before writing code.

NEXT:
1. Show the workbench page to the person now (below): it lists these requirements with the words each comes from.
2. Ask them whether this is what they want, and wait for their answer. If they change anything, call plan again.
3. Once they agree, write the code and call verify.

0 of 1 requirements passed; 0 shown on real hardware.
WORKBENCH PAGE: {{input.folder}}/.deployable/result.html

For the code (Zephyr): CMakeLists.txt, prj.conf, src/main.c in this folder. Pins by the board's names only: DT_ALIAS(led0) to led3, DT_ALIAS(sw0), sw1. Print with printk. Keep time with absolute deadlines (K_TIMEOUT_ABS_MS) or a periodic timer. Then call verify with one or more checks for every requirement.
