import net from "node:net";
/** Parses `name=tcp://host[:port]` (port defaults to 5025, the LXI raw-socket SCPI port). */
export function parseInstrument(spec) {
    const m = /^([A-Za-z0-9_-]{1,32})=(?:tcp:\/\/)?([A-Za-z0-9.-]+)(?::(\d{1,5}))?$/.exec(spec);
    if (!m)
        throw new Error(`Invalid instrument "${spec}". Expected name=tcp://host:port`);
    return { name: m[1], host: m[2], port: m[3] ? Number(m[3]) : 5025, simulated: false };
}
function validateCommand(command) {
    const c = command.trim();
    if (!c || c.length > 2000 || /[\r\n\0]/.test(c))
        throw new Error("SCPI command must be a single non-empty line.");
    return c;
}
/** One connection per exchange: slower than a pooled session, but never leaves an instrument locked. */
export function scpiExchange(inst, command, expectReply, timeoutMs = 5000) {
    const line = validateCommand(command);
    return new Promise((resolve, reject) => {
        const socket = net.createConnection({ host: inst.host, port: inst.port });
        const chunks = [];
        let settled = false;
        const finish = (err, reply) => {
            if (settled)
                return;
            settled = true;
            clearTimeout(timer);
            socket.destroy();
            if (err)
                reject(err);
            else
                resolve(reply);
        };
        const timer = setTimeout(() => finish(new Error(`No reply from ${inst.name} (${inst.host}:${inst.port}) within ${timeoutMs} ms.`)), timeoutMs);
        socket.on("error", (err) => finish(new Error(`Could not talk to ${inst.name} (${inst.host}:${inst.port}): ${err.message}`)));
        socket.on("connect", () => {
            socket.write(line + "\n", () => {
                // A write has no reply to wait for; give the instrument a moment to accept it before closing.
                if (!expectReply)
                    setTimeout(() => finish(null, { text: "OK" }), 150);
            });
        });
        socket.on("data", (chunk) => {
            if (!expectReply)
                return;
            chunks.push(chunk);
            const buf = Buffer.concat(chunks);
            if (buf[0] === 0x23 /* # */ && buf.length >= 2) {
                const digits = Number(String.fromCharCode(buf[1]));
                if (digits > 0 && buf.length >= 2 + digits) {
                    const len = Number(buf.subarray(2, 2 + digits).toString("ascii"));
                    if (buf.length >= 2 + digits + len) {
                        finish(null, { text: `[binary block, ${len} bytes]`, binaryBytes: len });
                    }
                    return;
                }
            }
            const nl = buf.indexOf(0x0a);
            if (nl !== -1)
                finish(null, { text: buf.subarray(0, nl).toString("utf8").trim() });
        });
        socket.on("close", () => {
            if (expectReply) {
                const text = Buffer.concat(chunks).toString("utf8").trim();
                if (text)
                    finish(null, { text });
                else
                    finish(new Error(`${inst.name} closed the connection without replying.`));
            }
        });
    });
}
