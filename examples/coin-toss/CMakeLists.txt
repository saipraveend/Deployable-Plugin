cmake_minimum_required(VERSION 3.20.0)

# The display shield is only on the real board. The simulator has a screen of the same size.
if(NOT BOARD MATCHES "native_sim")
  set(SHIELD arduino_giga_display_shield)
endif()

find_package(Zephyr REQUIRED HINTS $ENV{ZEPHYR_BASE})
project(coin_toss)
target_sources(app PRIVATE src/main.c src/coin.c src/text.c)
