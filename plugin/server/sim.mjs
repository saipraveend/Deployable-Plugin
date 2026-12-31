import net from "node:net";
function noisy(value, pct = 0.4) {
    return (value * (1 + ((Math.random() - 0.5) * pct) / 50)).toExponential(4);
}
function scope() {
    const state = { timebase: 2e-4, scale: 1, running: true };
    return (cmd, arg) => {
        if (cmd === "*IDN?")
            return "DEPLOYABLE,SIM-SCOPE,SIM0001,0.1.0";
        if (cmd === "*RST") {
            state.timebase = 2e-4;
            state.scale = 1;
            state.running = true;
            return;
        }
        if (cmd === "*OPC?")
            return "1";
        if (/^:?MEAS(URE)?:FREQ(UENCY)?\?/.test(cmd))
            return noisy(1000);
        if (/^:?MEAS(URE)?:PER(IOD)?\?/.test(cmd))
            return noisy(1e-3);
        if (/^:?MEAS(URE)?:VPP\?/.test(cmd))
            return noisy(3.3);
        if (/^:?MEAS(URE)?:VMAX\?/.test(cmd))
            return noisy(3.3);
        if (/^:?MEAS(URE)?:VMIN\?/.test(cmd))
            return noisy(0.004, 20);
        if (/^:?MEAS(URE)?:VAV(ERA)?G(E)?\?/.test(cmd))
            return noisy(1.65);
        if (/^:?MEAS(URE)?:(DUTY|PDUT(Y)?)\?/.test(cmd))
            return noisy(50);
        if (/^:?MEAS(URE)?:RIS(E|ETIME)\?/.test(cmd))
            return noisy(8e-9, 5);
        if (/^:?TIM(EBASE)?:SCAL(E)?\?/.test(cmd))
            return state.timebase.toExponential(4);
        if (/^:?TIM(EBASE)?:SCAL(E)?$/.test(cmd)) {
            state.timebase = Number(arg) || state.timebase;
            return;
        }
        if (/^:?CHAN(NEL)?\d:SCAL(E)?\?/.test(cmd))
            return state.scale.toExponential(4);
        if (/^:?CHAN(NEL)?\d:SCAL(E)?$/.test(cmd)) {
            state.scale = Number(arg) || state.scale;
            return;
        }
        if (/^:?(RUN|STOP|SING(LE)?)$/.test(cmd)) {
            state.running = !/STOP/.test(cmd);
            return;
        }
        if (/^:?SYST(EM)?:ERR(OR)?\?/.test(cmd))
            return '0,"No error"';
        if (cmd.endsWith("?"))
            return '-113,"Undefined header"';
        return;
    };
}
function supply() {
    const state = { volt: 3.3, curr: 0.5, on: false };
    return (cmd, arg) => {
        if (cmd === "*IDN?")
            return "DEPLOYABLE,SIM-PSU,SIM0002,0.1.0";
        if (cmd === "*RST") {
            state.volt = 0;
            state.curr = 0.1;
            state.on = false;
            return;
        }
        if (cmd === "*OPC?")
            return "1";
        if (/^:?(SOUR(CE)?:)?VOLT(AGE)?\?/.test(cmd))
            return state.volt.toFixed(4);
        if (/^:?(SOUR(CE)?:)?VOLT(AGE)?$/.test(cmd)) {
            state.volt = Number(arg);
            return;
        }
        if (/^:?(SOUR(CE)?:)?CURR(ENT)?\?/.test(cmd))
            return state.curr.toFixed(4);
        if (/^:?(SOUR(CE)?:)?CURR(ENT)?$/.test(cmd)) {
            state.curr = Number(arg);
            return;
        }
        if (/^:?OUTP(UT)?(:STAT(E)?)?\?/.test(cmd))
            return state.on ? "1" : "0";
        if (/^:?OUTP(UT)?(:STAT(E)?)?$/.test(cmd)) {
            state.on = /^(ON|1)$/i.test(arg);
            return;
        }
        if (/^:?MEAS(URE)?:VOLT(AGE)?(:DC)?\?/.test(cmd))
            return state.on ? noisy(state.volt, 0.1) : "0.0000";
        if (/^:?MEAS(URE)?:CURR(ENT)?(:DC)?\?/.test(cmd))
            return state.on ? noisy(0.042, 3) : "0.0000";
        if (/^:?SYST(EM)?:ERR(OR)?\?/.test(cmd))
            return '0,"No error"';
        if (cmd.endsWith("?"))
            return '-113,"Undefined header"';
        return;
    };
}
function serve(handler) {
    return new Promise((resolve, reject) => {
        const server = net.createServer((socket) => {
            let buf = "";
            socket.on("error", () => { });
            socket.on("data", (d) => {
                buf += d.toString("utf8");
                let nl;
                while ((nl = buf.indexOf("\n")) !== -1) {
                    const line = buf.slice(0, nl).trim();
                    buf = buf.slice(nl + 1);
                    if (!line)
                        continue;
                    const [head = "", ...rest] = line.split(/\s+/);
                    const reply = handler(head.toUpperCase(), rest.join(" "));
                    if (reply !== undefined)
                        socket.write(reply + "\n");
                }
            });
        });
        server.on("error", reject);
        server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port }));
    });
}
export async function startSimulatedBench() {
    const a = await serve(scope());
    const b = await serve(supply());
    return {
        instruments: [
            { name: "sim-scope", host: "127.0.0.1", port: a.port, simulated: true },
            { name: "sim-psu", host: "127.0.0.1", port: b.port, simulated: true },
        ],
        close: () => {
            a.server.close();
            b.server.close();
        },
    };
}
