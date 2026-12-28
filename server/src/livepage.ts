/**
 * The live board on the workbench page: the person's program running in the page as they press its buttons, move its
 * sensors and type to it. live.js beside the page carries the program and the processor (see live.ts); the page has the
 * parts, their controls and this script. Without live.js, or in a browser that cannot run it, the page shows the
 * recorded run as before.
 */
import { deflateSync } from "node:zlib";
import { LIVE_CPU } from "./livecpu.js";
import { LIVE_MACHINE_JS, buildLive, playLive, type LiveAsk } from "./live.js";
import { canvasPath, writeWhole } from "./safefs.js";
import { SENSOR_CHANNELS, TOUCH, checkSignals, projectCode, type CheckResult, type SignalRun } from "./signals.js";
import { toSketchNames } from "./sketch.js";

export type LiveIn =
  | { k: "btn"; n: string; dev: string; pin: number; low: boolean }
  | { k: "ain"; n: string; ch: number; max: number; v: number }
  | { k: "sen"; n: string; dev: string; chan: string; u: string; lo: number; hi: number; v: number };
export interface LiveParts {
  ins: LiveIn[];
  /** The outputs the checked run moved, by what the recorder calls them ("pin gpio_emul 0", "pwm 1"). Others appear when they move. */
  outs: { k: "led" | "pwm"; n: string; id: string }[];
  /** Every output's name, by the same. */
  names: Record<string, string>;
  /** The level each input rests at: device, pin, level. */
  rest: [string, number, number][];
  screens: { part: 0 | 1; w: number; h: number }[];
  /** The screen can be touched, with one finger or with several. */
  touch?: "finger" | "fingers";
  /** The program reads what is typed. */
  typed: boolean;
}

/** Where a sensor's slider ends, in the unit Zephyr gives the channel; widened to hold every value the run used. */
const RANGES: [RegExp, number, number][] = [
  [/temp/, -20, 80], [/humidity/, 0, 100], [/press/, 80, 110], [/light|^ir$|red|green|blue/, 0, 1000], [/distance/, 0, 4], [/prox/, 0, 1],
  [/accel/, -20, 20], [/gyro/, -10, 10], [/magn/, -1, 1], [/altitude/, 0, 3000], [/co2/, 400, 5000], [/pm_/, 0, 200], [/voltage/, 0, 12], [/rotation/, 0, 360], [/rpm/, 0, 6000],
];

/** The parts to show, from what the checked run did and what the code names. */
export function livePartsOf(a: LiveAsk, run: SignalRun, code: string): LiveParts {
  const ins: LiveIn[] = [], names: Record<string, string> = {};
  const pwmName = (ch: number) => { const n = `pwm_led${ch}`; const r: SignalRun = { seconds: 1, pins: [], inputs: [], lines: [], pwm: [{ name: n, ms: 0, periodUs: 1, pulseUs: 0 }] }; return a.made ? toSketchNames(a.made, r, a.board).pwm![0]!.name : n; };
  const ainName = (ch: number) => { const n = `ain${ch}`; const r: SignalRun = { seconds: 1, pins: [], inputs: [], lines: [], analog: [{ name: n, ms: 0, mv: 0 }] }; return a.made ? toSketchNames(a.made, r, a.board).analog![0]!.name : n; };
  for (const p of a.board.pins) names[`pin ${p.device} ${p.pin}`] = p.name;
  for (let ch = 0; ch < (a.made ? 64 : 4); ch++) names[`pwm ${ch}`] = pwmName(ch);
  const said = (n: string) => new RegExp(`\\b${n}\\b`).test(code);
  const pressed = new Set(run.inputs.filter((p) => p.ms > 1).map((p) => p.name));
  for (const p of a.board.pins) if (p.device !== TOUCH) if (pressed.has(p.name) || (!a.made && /^sw\d$/.test(p.name) && said(p.name))) ins.push({ k: "btn", n: p.name, dev: p.device, pin: p.pin, low: p.activeLow });
  const volts = new Map<number, number[]>();
  for (const s of a.played.steps) if (s.kind === 1 || s.kind === 3) volts.set(s.pin, [...(volts.get(s.pin) ?? []), s.value]);
  if (!a.made && /\bzephyr_user\b/.test(code)) for (const m of code.matchAll(/zephyr_user\)?\s*\)?\s*,\s*([01])\b/g)) if (!volts.has(Number(m[1]))) volts.set(Number(m[1]), [0]);
  for (const [ch, v] of [...volts].sort((x, y) => x[0] - y[0])) ins.push({ k: "ain", n: ainName(ch), ch, max: Math.max(a.made?.variant.mv ?? 3300, ...v), v: v[0]! });
  const read = new Map<string, { n: string; dev: string; chan: string; vs: number[] }>();
  const nameOf = (dev: string) => a.board.sensors?.find((s) => s.device === dev)?.name ?? dev;
  for (const s of a.played.sensors) { const k = `${s.device} ${s.channel}`, e = read.get(k) ?? { n: nameOf(s.device), dev: s.device, chan: s.channel, vs: [] }; e.vs.push(s.value); read.set(k, e); }
  for (const r of run.sensorReads ?? []) { const dev = a.board.sensors?.find((s) => s.name === r.name)?.device ?? r.name, k = `${dev} ${r.channel}`; if (!read.has(k)) read.set(k, { n: r.name, dev, chan: r.channel, vs: [0] }); }
  for (const e of read.values()) {
    const [, lo, hi] = RANGES.find(([re]) => re.test(e.chan)) ?? [/./, Math.min(0, ...e.vs) * 1.5, Math.max(10, ...e.vs) * 1.5];
    const more = [...read.values()].some((o) => o !== e && o.dev === e.dev);
    ins.push({ k: "sen", n: more ? `${e.n} ${e.chan.replace(/^.*_(?=[xyz]$)/, "")}` : e.n, dev: e.dev, chan: e.chan, u: SENSOR_CHANNELS[e.chan] ?? "", lo: Math.min(lo, ...e.vs), hi: Math.max(hi, ...e.vs), v: e.vs[0]! });
  }
  const idOf = (n: string, kind: string) => Object.keys(names).find((k) => k.startsWith(kind) && names[k] === n);
  const outs: LiveParts["outs"] = [];
  for (const n of [...new Set(run.pins.map((p) => p.name))].slice(0, 8)) { const id = idOf(n, "pin "); if (id) outs.push({ k: "led", n, id }); }
  for (const n of [...new Set((run.pwm ?? []).map((p) => p.name))].slice(0, 6)) { const id = idOf(n, "pwm "); if (id) outs.push({ k: "pwm", n, id }); }
  return {
    ins: ins.slice(0, 12), outs, names,
    rest: a.played.steps.filter((s) => s.kind === 0 && s.atMs === 0).map((s) => [s.device, s.pin, s.value]),
    screens: (run.screens ?? []).map((s) => ({ part: s.name === "strip" ? 1 : 0, w: s.width, h: s.height })),
    ...(a.touch ? { touch: a.touch } : {}),
    typed: Boolean(a.board.typing) && (Boolean(run.typed?.length) || /\buart_(?:irq_rx_enable|poll_in|fifo_read)\b|\bCONFIG_SHELL=y|\bSerial\s*\.\s*(?:read|available|parse|peek)|\bconsole_get/.test(code)),
  };
}

/** Runs the board beside the page, keeping its clock at real time: what this computer is too slow for is skipped, never slowed. */
const WORKER_JS = String.raw`
let m, on = false, halt = 0, t0 = 0, evs = [], text = "", parts = {}, sent = 0, skipped = 0, last = 0;
const volts = {}, sens = {}, dec = new TextDecoder();
const open = async (b64) => new Uint8Array(await new Response(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))]).stream().pipeThrough(new DecompressionStream("deflate"))).arrayBuffer());
const mark = (s, x, y, w, h) => { const d = s.d; if (!d) s.d = [x, y, x + w, y + h]; else { d[0] = Math.min(d[0], x); d[1] = Math.min(d[1], y); d[2] = Math.max(d[2], x + w); d[3] = Math.max(d[3], y + h); } };
let program, chip, rest;
async function boot() {
  halt = 0; evs = []; text = ""; parts = {}; skipped = 0;
  m = await liveMachine(chip, program, {
    event: (t) => { if (evs.length < 4000) evs.push(t); },
    char: (c) => { if (text.length < 65536) text += dec.decode(Uint8Array.of(c), { stream: true }); },
    size: (p, w, h) => { parts[p] = { w, h, px: new Uint32Array(w * h).fill(0xff000000), d: null, on: 0 }; postMessage({ size: [p, w, h] }); },
    block: (px, x, y, w, h) => { const s = parts[0]; if (!s) return; w = Math.min(w, s.w - x); for (let j = 0, k = px.length / h; j < h && y + j < s.h; j++) s.px.set(px.subarray(j * k, j * k + w), (y + j) * s.w + x); mark(s, x, y, w, Math.min(h, s.h - y)); },
    dot: (p, x, y, c) => { const s = parts[p]; if (!s || x >= s.w || y >= s.h) return; s.px[y * s.w + x] = (0xff000000 | ((c & 255) << 16) | (c & 0xff00) | (c >> 16 & 255)) >>> 0; mark(s, x, y, 1, 1); },
    lit: (p, v) => { const s = parts[p]; if (s) { s.on = v; mark(s, 0, 0, s.w, s.h); } },
    mv: (ch) => volts[ch] || 0, sensor: (d, c) => sens[d + " " + c] || 0, random: () => crypto.getRandomValues(new Uint32Array(1))[0], stop: (why) => { halt = why || 1; },
  });
  for (const r of rest) m.pin(r[0], r[1], r[2]);
  t0 = performance.now();
}
function tick() {
  const now = performance.now();
  if (on && m && !halt) {
    const want = (now - t0) * 1000;
    while (m.now() < want && !halt) { const n = m.run(want, 4e5); if (performance.now() - now > 12) break; if (n < 4e5 && m.now() >= want) break; }
    const late = (performance.now() - t0) * 1000 - m.now();
    if (late > 60000) { m.clock(m.now() + late); skipped += late; }
  }
  if (now - sent > 15) {
    sent = now;
    const shots = [], give = [];
    for (const p in parts) { const s = parts[p], d = s.d; if (!d) continue; const w = d[2] - d[0], h = d[3] - d[1], o = new Uint32Array(w * h); if (s.on) for (let j = 0; j < h; j++) o.set(s.px.subarray((d[1] + j) * s.w + d[0], (d[1] + j) * s.w + d[2]), j * w); else o.fill(0xff000000); shots.push([+p, d[0], d[1], w, h, o.buffer]); give.push(o.buffer); s.d = null; }
    if (m && (evs.length || text || shots.length || halt || now - last > 100)) { last = now; postMessage({ t: m.now() / 1000, evs, text, shots, halt, skipped }, give); evs = []; text = ""; skipped = 0; if (halt) on = false; }
  }
  setTimeout(tick, on ? 3 : 60);
}
onmessage = async ({ data: d }) => {
  try {
    if (d.boot) { chip = await open(d.boot.cpu); program = await open(d.boot.image); rest = d.boot.rest; await boot(); on = d.boot.on; postMessage({ ready: 1 }); tick(); }
    else if (d.pin) m.pin(...d.pin);
    else if (d.touch) m.touch(...d.touch);
    else if (d.mv) volts[d.mv[0]] = d.mv[1];
    else if (d.sen) sens[d.sen[0]] = d.sen[1];
    else if (d.type) m.type(d.type);
    else if (d.again) { await boot(); on = true; postMessage({ fresh: 1 }); }
    else if (d.run !== undefined) { on = d.run && !halt; t0 = performance.now() - m.now() / 1000; }
  } catch (e) { postMessage({ failed: String((e && e.message) || e) }); }
};
`;

/** live.js: the program and the processor as data, and the script that runs them. The program is the project's own, compiled; nothing in it is executed but inside that processor. */
export function liveScript(image: Buffer): string {
  return `/* Written by Deployable with the workbench page beside it: this project's program, compiled for a stand-in processor (image),
   that processor as WebAssembly (cpu), and the worker that runs one in the other. The page reads it; nothing else does. */
globalThis.DEPLOYABLE_LIVE = {
  cpu: "${LIVE_CPU}",
  image: "${deflateSync(image, { level: 9 }).toString("base64")}",
  worker: ${JSON.stringify(LIVE_MACHINE_JS + WORKER_JS).replace(/<\//g, "<\\/")},
};
`;
}

/** The page's side: draws what the board does and passes on what the person does. Needs $, $$ and E of the page's script. */
export const LIVE_PAGE_JS = String.raw`
const lbox=$('#live'),LD=globalThis.DEPLOYABLE_LIVE;
if(lbox&&LD&&typeof DecompressionStream==='function'&&typeof WebAssembly==='object'&&typeof Worker==='function'){
const P=JSON.parse($('#liveparts').textContent),seen=new Map(),SPAN=8000,calm=matchMedia('(prefers-reduced-motion: reduce)').matches;
let T=0,at=performance.now(),on=!calm,line='',shown=[],busy=0,w=null;
const con=$('#lcon'),sc=$('#lscope'),g=sc.getContext('2d'),go=$('#lgo'),say=$('#lsay'),lines=[];
const part=(id,k)=>{let p=seen.get(id);if(p)return p;const n=P.names[id]||id;let el=$$('.part',lbox).find(e=>e.dataset.id===id);if(!el&&/deployable_touch/.test(id)){el=document.createElement('div');p={n,k,el,tr:null,v:null,h:[[0,0]],c:'#7cc4ff',now:0,edges:0};seen.set(id,p);return p}
if(!el){const d=document.createElement('div');d.className='lane';d.innerHTML='<span class="tr"></span><div class="part '+k+'"><i></i><small></small><b class="v"></b></div>';$('small',d).textContent=n;$('.louts',lbox).append(d);el=$('.part',d)}
p={n,k,el,tr:el.closest('.lane').querySelector('.tr'),v:$('.v',el),h:[[0,0]],c:getComputedStyle(el).getPropertyValue('--c').trim()||'#ffc83d',now:0,edges:0};seen.set(id,p);return p};
const put=(p,t,v,word)=>{p.h.push([t,v]);p.now=v;p.word=word;p.edges++;if(p.h.length>4000)p.h.splice(0,1500)};
const paint=p=>{p.el.style.setProperty('--on',p.now.toFixed(3));if(p.tr)p.tr.style.setProperty('--on',p.now.toFixed(3));if(p.v&&p.v.textContent!==p.word)p.v.textContent=p.word||''};
function event(s){const e=s.trim().split(' '),t=+e[3]/1000;
if(e[0]==='@pin'){const p=part('pin '+e[1]+' '+e[2],'led'),v=+e[4];put(p,t,v,v?'on':'off')}
else if(e[0]==='@pwm'){const p=part('pwm '+e[2],'pwm'),per=+e[4],pul=+e[5]||0,d=per?pul/per:0,servo=per>=15000&&per<=25000&&pul>=400&&pul<=2600;p.el.classList.toggle('servo',servo);if(servo)p.el.style.setProperty('--turn',((pul-1500)*.09).toFixed(1)+'deg');put(p,t,servo?(pul-400)/2200:d,servo?(pul/1000).toFixed(2)+' ms':Math.round(d*100)+' %')}}
function print(s){for(const c of s.replace(/\x1b\[[0-9;]*[A-Za-z]/g,'')){if(c==='\r')continue;if(c==='\n'){if(line.trim()&&!/^\*\*\* Booting/.test(line)){lines.push([T,line]);if(lines.length>200)lines.shift()}line=''}else if(line.length<400)line+=c}
con.innerHTML=lines.slice(-Math.max(9,Math.floor((con.clientHeight-16)/21))).map(l=>(l[2]?'<i>typed ›</i> ':'')+E(l[1])).concat(line?[E(line)]:[]).join('\n')||'<i>nothing printed yet</i>'}
const cans={};for(const c of $$('canvas[data-part]',lbox))cans[c.dataset.part]=c;
const strips={};
const dims={};
function size(p,W,H){const c=cans[p];if(!c)return;if(H!==1){dims[p]=[W,H];fit(c,W,H)}if(H===1){strips[p]=new Uint32Array(W);c.width=720;c.height=Math.max(24,Math.min(60,720/W));}else{c.width=W;c.height=H}}
function shot([p,x,y,W,H,b]){const c=cans[p];if(!c)return;const q=c.getContext('2d');if(!strips[p]){q.putImageData(new ImageData(new Uint8ClampedArray(b),W,H),x,y);return}
strips[p].set(new Uint32Array(b),x);const n=strips[p].length,z=c.width/n;q.clearRect(0,0,c.width,c.height);strips[p].forEach((v,i)=>{q.beginPath();q.arc((i+.5)*z,c.height/2,Math.min(z,c.height)*.4,0,7);q.fillStyle='rgb('+(v&255)+','+(v>>8&255)+','+(v>>16&255)+')';q.fill();q.strokeStyle='#ffffff40';q.stroke()})}
function scope(){const dpr=Math.min(2,devicePixelRatio||1),W=sc.clientWidth,rows=[...seen.values()].slice(0,10),H=Math.max(60,rows.length*34+24);if(sc.width!==Math.round(W*dpr)||sc.height!==Math.round(H*dpr)){sc.width=Math.round(W*dpr);sc.height=Math.round(H*dpr);sc.style.height=H+'px'}
g.setTransform(dpr,0,0,dpr,0,0);g.clearRect(0,0,W,H);g.font='12px "JetBrains Mono",monospace';const L=Math.max(56,...rows.map(p=>7.3*Math.min(14,p.n.length)+10)),now=T+(on?Math.min(120,performance.now()-at):0),X=t=>L+(W-L-4)*(1-(now-t)/SPAN);
g.fillStyle='#8fa3cc';g.strokeStyle='#22315a';g.lineWidth=1;for(let s=Math.ceil((now-SPAN)/1000);s*1000<=now;s++){if(s<0)continue;const x=X(s*1000);g.beginPath();g.moveTo(x,0);g.lineTo(x,H-20);g.stroke();if(x<W-26&&(W>480||s%2===0))g.fillText(s+' s',x+3,H-6)}
rows.forEach((p,i)=>{const lo=i*34+28,hi=lo-20;g.fillStyle=p.c;g.fillText(p.n.slice(0,14),0,lo-5);g.strokeStyle=p.c;g.lineWidth=2;g.beginPath();let k=p.h.length-1;while(k>0&&p.h[k][0]>now-SPAN)k--;let y=lo-(lo-hi)*p.h[k][1];g.moveTo(L,y);let px=-1;for(k++;k<p.h.length;k++){const x=Math.max(L,X(p.h[k][0])),y2=lo-(lo-hi)*p.h[k][1];if(x-px>.4||k===p.h.length-1){g.lineTo(x,y);px=x}g.lineTo(x,y2);y=y2}g.lineTo(W-4,y);g.stroke()});
g.fillStyle='#ffc83d';for(const l of lines)if(l[0]>now-SPAN)g.fillRect(X(l[0]),H-20,2,5)}
function frame(){if(!hid()){seen.forEach(paint);scope()}requestAnimationFrame(frame)}
const hid=()=>$('#v-try').hidden;
const run=v=>{on=v;w.postMessage({run:v});go.textContent=v?'Pause':'Go on'};
const inputs=()=>{for(const i of P.ins){if(i.k==='ain')w.postMessage({mv:[i.ch,i.v]});if(i.k==='sen')w.postMessage({sen:[i.dev+' '+i.chan,i.v]})}};
const fail=why=>{$('#t-try').hidden=true;if(!hid())openTab('reqs');const n=$('#lwhy');if(n){n.hidden=false;n.textContent='Your program could not run in this browser ('+why+'), so there is nothing to try here. The test plays below.'}};
const rest=()=>{if(go.dataset.was===undefined){go.dataset.was=on?'':'no';if(on)run(false)}},back=()=>{const w0=go.dataset.was;delete go.dataset.was;if(w0==='')run(true)};
const look=()=>{if(!lbox.dataset.ready)return;if(document.hidden||hid())rest();else if(go.dataset.was!==undefined)back()};
try{w=new Worker(URL.createObjectURL(new Blob([LD.worker],{type:'text/javascript'})))}catch(e){fail(e.message)}
if(w){
w.onerror=e=>fail(e.message||'its worker did not start');
w.onmessage=({data:d})=>{if(d.failed)return fail(d.failed);if(d.size)return size(...d.size);
if(d.ready){if(calm)run(false);requestAnimationFrame(frame);lbox.dataset.ready='1';look();return}
if(d.fresh){seen.forEach(p=>{p.h=[[0,0]];p.now=0;p.word=''});lines.length=0;line='';T=0;print('');return}
if(d.t===undefined)return;T=d.t;at=performance.now();for(const s of d.evs)event(s);if(d.text)print(d.text);for(const s of d.shots)shot(s);
busy=busy*.95+(d.skipped>0?.05:0);say.textContent=d.halt?'The program stopped itself. Start it again to go on.':busy>.3?'It draws faster than this computer can follow, so some pictures are skipped. Its clock keeps real time.':'';if(d.halt)run(false)};
inputs();w.postMessage({boot:{cpu:LD.cpu,image:LD.image,rest:P.rest,on}});print('');
go.addEventListener('click',()=>run(!on));$('#lagain').addEventListener('click',()=>{on=true;go.textContent='Pause';w.postMessage({again:1})});
document.addEventListener('visibilitychange',look);document.addEventListener('tab',look);
/* The touch screen: every finger that is put on it, or the mouse. With Shift, the mouse is two fingers, the second opposite the first about the screen's middle. */
if(P.touch&&cans[0]){const c=cans[0],p=part('pin deployable_touch 0','btn'),many=P.touch==='fingers',down=new Map();p.n='touch';
const place=e=>{const b=c.getBoundingClientRect(),d=dims[0]||[1,1],f=c.clientLeft;return[Math.max(0,Math.min(.9999,(e.clientX-b.left-f)/c.clientWidth)),Math.max(0,Math.min(.9999,(e.clientY-b.top-f)/c.clientHeight)),d]};
const tell=(n,x,y,d,v)=>{w.postMessage({touch:[n,Math.floor(x*d[0]),Math.floor(y*d[1]),v]});finger(c,n,v?x:null,y)};
const put1=(e,v)=>{const s=down.get(e.pointerId);if(!s)return;const[x,y,d]=place(e);tell(s.n,x,y,d,v);if(s.two!==undefined)tell(s.two,.9999-x,.9999-y,d,v)};
c.classList.add('touch');c.tabIndex=0;c.addEventListener('contextmenu',e=>e.preventDefault());
c.addEventListener('pointerdown',e=>{if(e.button)return;if(!many&&down.size)return;const used=new Set([...down.values()].flatMap(s=>[s.n,s.two]));let n=0;while(used.has(n))n++;if(n>4)return;try{c.setPointerCapture(e.pointerId)}catch(x){}down.set(e.pointerId,{n,...(many&&e.shiftKey?{two:n+1}:{})});if(down.size===1)put(p,T,1,'touched');put1(e,1)});
c.addEventListener('pointermove',e=>{const s=down.get(e.pointerId);if(!s)return;const now=performance.now();if(now-(s.at||0)<8)return;s.at=now;put1(e,1)});
for(const x of['pointerup','pointercancel','lostpointercapture'])c.addEventListener(x,e=>{if(!down.has(e.pointerId))return;put1(e,0);down.delete(e.pointerId);if(!down.size)put(p,T,0,'')});
c.addEventListener('keydown',e=>{if((e.key==='Enter'||e.key===' ')&&!e.repeat){e.preventDefault();const d=dims[0]||[1,1];tell(0,.5,.5,d,1);put(p,T,1,'touched');setTimeout(()=>{tell(0,.5,.5,d,0);put(p,T,0,'')},80)}})}
for(const el of $$('.btn[data-i]',lbox)){const i=P.ins[+el.dataset.i],id='pin '+i.dev+' '+i.pin,p=part(id,'btn');p.word='released';let down=false;
const set=v=>{if(v===down)return;down=v;el.classList.toggle('on',v);put(p,T,v?1:0,v?'pressed':'released');w.postMessage({pin:[i.dev,i.pin,v!==i.low?1:0]})};
el.addEventListener('pointerdown',e=>{try{el.setPointerCapture(e.pointerId)}catch(x){}set(true)});for(const x of['pointerup','pointercancel','lostpointercapture','blur'])el.addEventListener(x,()=>set(false));
el.addEventListener('keydown',e=>{if(e.key===' '||e.key==='Enter'){e.preventDefault();set(true)}});el.addEventListener('keyup',()=>set(false));el.addEventListener('contextmenu',e=>e.preventDefault())}
for(const el of $$('input[data-i]',lbox)){const i=P.ins[+el.dataset.i],out=el.closest('.slide').querySelector('output');const set=()=>{i.v=+el.value;out.textContent=(i.k==='ain'?Math.round(i.v)+' mV':(+i.v.toFixed(2))+(i.u?' '+i.u:''));w.postMessage(i.k==='ain'?{mv:[i.ch,i.v]}:{sen:[i.dev+' '+i.chan,i.v]})};el.addEventListener('input',set)}
const f=$('#ltype');if(f)f.addEventListener('submit',e=>{e.preventDefault();const q=$('input',f),s=q.value;if(!s)return;lines.push([T,s,1]);print('');w.postMessage({type:s+'\r'});q.value=''});
}}
`;

/** The live board's own styles; the parts, screen and console look as they do in the recorded run. */
export const LIVE_CSS = `
.lbar button,#ltype button{font:600 15px var(--sans);min-height:44px;padding:8px 18px;border-radius:999px;border:1.5px solid var(--deskink);background:transparent;color:var(--deskink);cursor:pointer}
.lbar{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.lbar button{border-color:#5b74b5;color:#fff}.lbar h2{margin:0;flex:1;font-size:16px;color:#fff;min-width:9em}
button.part{font:inherit;color:inherit;background:none;border:0;padding:6px 0;cursor:pointer;touch-action:none;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;min-height:44px}
button.part:hover i{box-shadow:inset 0 0 0 2px #ffc83d}
.slide{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:2px 10px;width:100%;max-width:230px;padding:6px 12px 6px 0;font:600 12px var(--mono)}.slide output{font-weight:400;white-space:nowrap}.slide input{grid-column:1/-1;width:100%;height:30px;margin:0;accent-color:#ffc83d}
.servo i{border-radius:5px;width:34px;height:26px;margin-top:10px;background:#0f1a33}.servo i::after{inset:auto;left:50%;top:50%;width:6px;height:28px;margin:-24px 0 0 -3px;border-radius:4px;background:#fff;opacity:1;transform-origin:50% 24px;transform:rotate(var(--turn,0deg));transition:transform .08s linear}.servo i::before{display:none}
#ltype{display:flex;gap:8px;padding:8px 10px;background:#17244a}#ltype input{flex:1;min-height:44px;font:16px var(--mono);border:1px solid #3b5394;border-radius:8px;background:#0e1730;color:#fff;padding:0 12px}#ltype button{border-color:#5b74b5;color:#fff}
#lscope{display:block;width:100%}#lcon{min-height:9em}#lsay{min-height:1.4em}
.lbar button:focus-visible,#ltype :focus-visible,button.part:focus-visible,.slide input:focus-visible{outline:3px solid #ffc83d;outline-offset:2px}
#live{align-items:stretch}#live .scope{display:flex;flex-direction:column}#live .term{flex:1;display:flex;flex-direction:column}#live .con{flex:1 1 0;min-height:200px;overflow-y:hidden}
canvas.touch{cursor:pointer;touch-action:none;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}canvas.touch:focus-visible{outline:3px solid #ffc83d;outline-offset:2px}.ways{margin:0;font-size:14px;color:#c9d6ff}#live .board:has(.strip){padding-bottom:32px}
@media (max-width:540px){.lbar h2{flex-basis:100%}.slide{max-width:none;padding-right:0}#live .col{grid-auto-flow:row;grid-template-columns:repeat(auto-fit,minmax(68px,1fr));justify-items:center;grid-auto-columns:auto}#live .lane.wide{grid-column:1/-1;width:100%}}
`;

/** What is kept beside the page about the live board of one version of the code: the parts, or why there is none. */
export interface LiveRecord {
  fingerprint: string;
  parts?: LiveParts;
  /** The checked run's own checks, decided again on the live board given the same inputs. */
  again?: { passed: number; of: number; failed: string[] };
  why?: string;
}
export const isLiveRecord = (x: unknown): x is LiveRecord => {
  const r = x as LiveRecord | undefined;
  return typeof r === "object" && r !== null && typeof r.fingerprint === "string" && (r.why === undefined || typeof r.why === "string")
    && (r.parts === undefined || (typeof r.parts === "object" && r.parts !== null && Array.isArray(r.parts.ins) && Array.isArray(r.parts.outs) && Array.isArray(r.parts.rest) && Array.isArray(r.parts.screens) && typeof r.parts.names === "object" && r.parts.names !== null))
    && (r.again === undefined || (typeof r.again === "object" && r.again !== null && Array.isArray(r.again.failed)));
};

/** The live board's part of the page. `chip`: what the drawing is called; `own`: the person's board's own chip, where it is known. */
export function liveView(r: LiveRecord & { parts: LiveParts }, o: { chip: string; board?: string; own?: string; colours: Map<string, string> }, esc: (s: string) => string): string {
  const p = r.parts;
  const c = (n: string) => { const v = o.colours.get(n); return v ? ` style="--c:${v}"` : ""; };
  const ins = p.ins.map((i, k) => i.k === "btn"
    ? `<div class="lane"><button type="button" class="part btn" data-i="${k}" data-id="${esc(`pin ${i.dev} ${i.pin}`)}" aria-label="Press ${esc(i.n)}"><i></i><small>${esc(i.n)}</small><b class="v">released</b></button><span class="tr"></span></div>`
    : `<div class="lane wide"><label class="slide"><span>${esc(i.n)}</span><output>${i.k === "ain" ? `${Math.round(i.v)} mV` : `${+i.v.toFixed(2)}${i.u ? ` ${esc(i.u)}` : ""}`}</output><input type="range" data-i="${k}" min="${i.k === "ain" ? 0 : i.lo}" max="${i.k === "ain" ? i.max : i.hi}" step="${i.k === "ain" ? 10 : +((i.hi - i.lo) / 200).toPrecision(1)}" value="${i.v}"></label></div>`).join("");
  const outs = p.outs.map((x) => `<div class="lane"><span class="tr"></span><div class="part ${x.k}" data-id="${esc(x.id)}"${c(x.n)}><i></i><small>${esc(x.n)}</small><b class="v"></b></div></div>`).join("");
  const screens = p.screens.map((s) => `<figure class="${s.h !== 1 ? "lcd" : "strip"}"><span class="glass"><canvas data-part="${s.part}" width="${s.h === 1 ? 720 : s.w}" height="${s.h === 1 ? 40 : s.h}"${" "}role="img" aria-label="${s.h === 1 ? `The LED strip of ${s.w}` : `The ${s.w} by ${s.h} screen`}, as your program draws it now${p.touch && s.h !== 1 ? ". Touch it with a finger or the mouse; Enter taps its middle" : ""}"></canvas></span></figure>`).join("");
  const many = (k: "btn" | "dial", words: string) => { const n = p.ins.filter((i) => (i.k === "btn") === (k === "btn")).length; return n ? `${words}${n > 1 ? "s" : ""}` : ""; };
  const does = [p.touch && p.screens.some((s) => s.h !== 1) ? "touch the screen" : "", many("btn", "press the button"), many("dial", "move the slider"), p.typed ? "type a command" : ""].filter(Boolean);
  const hint = does.length ? `${does.length > 1 ? `${does.slice(0, -1).join(", ")} and ${does.at(-1)}` : does[0]}` : "";
  const same = r.again?.of ? (r.again.failed.length ? `Given the test's inputs, ${r.again.passed} of its ${r.again.of} checks pass here too. Not here: ${r.again.failed.join("; ")}.` : `Given the test's inputs, ${r.again.of === 1 ? "its check passes" : `${r.again.of === 2 ? "both" : `all ${r.again.of}`} of its checks pass`} here too.`) : "";
  const ways = p.touch ? `<p class="ways">The screen feels your finger or your mouse: tap, hold, drag or swipe, as on the real one.${p.touch === "fingers" ? " For a pinch, use two fingers, or hold Shift and drag." : ""}</p>` : "";
  return `<div class="pcbband band"><div class="bench" id="live">
<div class="board${p.screens.some((s) => s.h > s.w) ? " side" : ""}">
<div class="pcb${ins ? "" : " noin"}">${ins ? `<div class="col">${ins}</div>` : ""}<div class="mcu"><div class="chip"><b>${esc(o.chip)}</b><small>running</small></div></div><div class="col louts">${outs}</div></div>
${screens}
</div>
<div class="scope"><div class="lbar"><h2>${hint ? esc(hint.charAt(0).toUpperCase() + hint.slice(1)) : "Your program, running"}</h2><button type="button" id="lgo">Pause</button><button type="button" id="lagain">Restart</button></div>${ways}
<canvas id="lscope" height="60" role="img" aria-label="The last 8 seconds of the pins"></canvas>
<div class="term"><div class="termhead"><span>Serial console</span></div><pre class="con" id="lcon" aria-live="off"></pre>${p.typed ? `<form id="ltype"><input type="text" id="ltext" maxlength="200" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="Type to the program" placeholder="Type a command"><button type="submit">Send</button></form>` : ""}</div>
<p class="note" id="lsay" role="status"></p>
<p class="note">This is your own code, running in the page on a stand-in processor. ${o.board ? `Your board gets a build of its own${o.own ? `, for its ${esc(o.own)}` : ""}. ` : ""}${esc(same)}</p></div>
<script type="application/json" id="liveparts">${JSON.stringify(p).replace(/[<>&\u2028\u2029]/g, (x) => `\\u${x.charCodeAt(0).toString(16).padStart(4, "0")}`)}</script>
</div></div>`;
}

/**
 * Makes the live board of a run that finished: builds the program for it, gives it the run's own inputs, decides the
 * run's checks again there, and writes live.js and live.json beside the page. What could not be made is written too,
 * with why. Returns a line for the caller, empty when it was stopped because the code changed meanwhile.
 */
export async function makeLive(dir: string, a: LiveAsk, run: SignalRun, checks: CheckResult[], fingerprint: string, signal: AbortSignal): Promise<string> {
  const keep = async (r: LiveRecord) => { if (!signal.aborted) await writeWhole(await canvasPath(dir, "live.json"), JSON.stringify(r)); };
  const none = async (why: string) => { await keep({ fingerprint, why }); return signal.aborted ? "" : `NOT TO BE TRIED on the page: ${why}. The test is there to play back as always; nothing in the code needs changing for it.`; };
  const image = await buildLive(a, undefined, signal).catch((e: unknown) => (e instanceof Error ? e.message : String(e)));
  if (signal.aborted) return "";
  if (typeof image === "string") return none(image);
  const played = await playLive(image, a, 25_000);
  if (typeof played === "string") return none(played);
  const whole = played.reachedMs >= a.seconds * 1000 - 1;
  const own = whole ? checks.filter((c) => !c.notJudged && c.check.measure !== "as_before") : [];
  const again = own.map((c) => checkSignals(played.run, [c.check])[0]!);
  const failed = again.filter((c) => !c.pass).map((c) => c.text.replace(/^(?:FAIL|NOT JUDGED) /, ""));
  await writeWhole(await canvasPath(dir, "live.js"), liveScript(image));
  const parts = livePartsOf(a, run, await projectCode(dir));
  await keep({ fingerprint, parts, ...(own.length ? { again: { passed: again.length - failed.length, of: again.length, failed } } : {}) });
  return `TRY IT: the page now runs the program itself, in its tab "Try it": the person can ${[parts.touch ? `touch its screen (tap, hold, drag, swipe${parts.touch === "fingers" ? ", pinch" : ""})` : "", "press its buttons", "move its sensors"].filter(Boolean).join(", ")} and watch it answer. It runs on a stand-in processor in the page, not on their board's chip.${failed.length ? ` Given the run's inputs, ${failed.length} of its ${again.length} checks came out differently there (${failed.join("; ")}): the result above is the test's, and this says nothing against it. Tell the person the program on the page differs in that.` : ""}`;
}
