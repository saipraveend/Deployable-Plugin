# The chip makers' own servers

Several chip makers run a server that Claude can ask about their chips. Each plugin below adds one to Claude Code. It holds only the maker's address: the server, its answers, accounts and terms are the maker's. You need none of them to use Deployable, so add only the one for your chip.

| Plugin | Run by | What can be asked | Signing in |
|---|---|---|---|
| `nordic-docs` | [Nordic Semiconductor](https://docs.nordicsemi.com/r/bundle/nordic-mcp/page/nordic-mcp) | chip documentation, nRF Connect SDK | free myNordic account; for professional and business use |
| `espressif-docs` | [Espressif](https://developer.espressif.com/blog/2026/04/doc-mcp-server/) | data sheets, technical reference manuals, ESP-IDF guide | GitHub or WeChat; about 40 questions an hour, 200 a day |
| `nxp-docs` | [NXP](https://community.nxp.com/t5/Agentic-AI-Development/Getting-Started-MCP-Server-for-Documentation/ta-p/2415278) | its documentation | free NXP account |
| `silabs-docs` | [Silicon Labs](https://docs.silabs.com/mcp/1.0.0/mcp-setup/claude-code) | documentation, SDKs, application notes | as its page shows |
| `renesas-docs` | [Renesas](https://www.renesas.com/en/design-resources/renesas-mcp-server) | product catalogue, documentation, lifecycle | none |
| `microchip-docs` | [Microchip](https://www.microchip.com/en-us/resources/model-context-protocol-server) | technical documentation, code examples, product data | none |
| `zephyr-docs` | [The Zephyr project](https://docs.zephyrproject.org/latest/develop/tools/kapa_ai.html) | Zephyr's documentation, drivers, settings | as its page shows, if it asks |

To add one, in Claude Code, with this repository's marketplace added:

```
/plugin install nordic-docs@deployable
```

Then `/mcp` shows the server and, where it wants an account, signs you in.

## In Claude Code on the web

- **No account wanted (Renesas, Microchip):** nothing to add. Tell Claude it may ask that maker, and Deployable does.
- **An account wanted:** open [claude.ai/customize/connectors](https://claude.ai/customize/connectors) and connect the maker's own entry if it is listed, or add a custom connector with the address below. Sign in there, then start a new session.

| Maker | Address |
|---|---|
| Nordic Semiconductor | `https://aidev.nordicsemi.com/mcp` |
| Espressif | `https://mcp.espressif.com/docs` |
| NXP | `https://mcp.gw.ext.nxp.com/mcp` |
| Silicon Labs | `https://silabs.mcp.kapa.ai` |
| The Zephyr project | `https://zephyrproject.mcp.kapa.ai` |

Look at who publishes an entry before you add it: "Zephyr" is also the name of a test management tool and of a web hosting service, which have nothing to do with the Zephyr RTOS.

## Makers with their own installer

- **ST**: [STM32Cube for Agentic AI](https://dev.st.com/stm32cube-agentic-ai/stm32cube-agentic-ai-start/agent-install.html), an installer of ST's own.
- **Texas Instruments** (MSPM0, MSPM33, AM13, AM62L): `/plugin marketplace add TexasInstruments/ti-agentic-skills`, then `/plugin install ti-zephyr-sdk-skills@ti-agentic-skills` ([its repository](https://github.com/TexasInstruments/ti-agentic-skills)).

What you ask one of these servers goes to the company that runs it. Do not put into a question what that company should not read.
