////////////////////////////////////////////////////////////////////////////////
//
//  Licensed under the Apache License, Version 2.0 (the "License");
//  you may not use this file except in compliance with the License.
//  You may obtain a copy of the License at http://www.apache.org/licenses/LICENSE-2.0
//
//  Copyright (c) Microsoft Corporation. All rights reserved.
//  Portions Copyright (c) Secret Labs LLC and Netduino Community Members. All rights reserved.
//  Portions (c) Oberon microsystems, Inc.
////////////////////////////////////////////////////////////////////////////////

// Cut down for a test: the console and LED lines only, from
// https://github.com/WildernessLabs/Netduino_SDK/blob/master/Netduino_2_and_3_NETMF/Solutions/Netduino2/platform_selector.h
// A pin is written as port * 16 + pin: 0x0A is PA10, 0x16 is PB6.

// UART Configuration
#define STM32_UART         {USART6,USART2,UART4, USART1}
#define STM32_UART_NUM     {     5,     1,    3,      0} /* uart numbers use zero-based index */
#define STM32_UART_TX_PIN  {  0x26,  0x02,  0x00,  0x16}
#define STM32_UART_RX_PIN  {  0x27,  0x03,  0x01,  0x17}
#define STM32_UART_RTS_PIN {  0xFF,  0x01,  0xFF,  0xFF} /* 0xFF = unused */
#define STM32_UART_CTS_PIN {  0xFF,  0x00,  0xFF,  0xFF} /* 0xFF = unused */

// GPIO Configuration
#define STM32_GPIO_USER_LED	    0x0A
