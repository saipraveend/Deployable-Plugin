// The processor of the live board: a small RV32IMAFC machine with memory, a timer, interrupts and one device of
// Deployable's own (LIVE), through which the program's pretend parts speak to the page. `npm run live-cpu` builds it with
// clang to WebAssembly and writes it into server/src/livecpu.ts. The firmware's side of LIVE is in server/src/live.ts.
typedef unsigned char u8; typedef unsigned short u16; typedef unsigned int u32; typedef unsigned long long u64; typedef signed char i8; typedef short i16; typedef int i32; typedef long long i64;
#define RAM_BASE 0x80000000u
#define RAM_SIZE (16u<<20)
#define CODE (4u<<20)
#define X(n) __attribute__((export_name(n)))
#define IMPORT(n) __attribute__((import_module("env"),import_name(n)))
IMPORT("event") void js_event(u32 ptr);                                                  // the recorder's line (a C string)
IMPORT("putc") void js_putc(u32 c);                                                      // a printed character
IMPORT("size") void js_size(u32 part,u32 w,u32 h);                                       // a screen (0) or strip (1) is there
IMPORT("draw") void js_draw(u32 ptr,u32 x,u32 y,u32 w,u32 h,u32 pitch,u32 format);       // a block of the screen
IMPORT("px") void js_px(u32 part,u32 x,u32 y,u32 rgb);                                   // one pixel
IMPORT("lit") void js_lit(u32 part,u32 on);                                              // the panel's light
IMPORT("mv") i32 js_mv(u32 channel);                                                     // an analogue input, in millivolts
IMPORT("sensor") double js_sensor(u32 device,u32 channel);                               // a sensor's reading, in millionths
IMPORT("rnd") u32 js_rnd(void);
IMPORT("stop") void js_stop(u32 why,u32 pc,u32 v);
__attribute__((aligned(16))) static u8 ram[RAM_SIZE];
typedef struct { u8 op, rd, rs1, rs2, rs3, len; u16 pad; i32 imm; } ins; static ins code[CODE/2];
static i32 x[33]; static float f[32]; static u32 pc, mstatus, mie, mtvec, mepc, mcause, mtval, mscratch, fcsr; static u32 other[4096];
static u64 mtime, mtimecmp = ~0ull, wake = ~0ull; static u32 plic_en, claimed; static int waiting, fault; static u32 reg[64]; static u32 resv=~0u;
static struct { u32 kind; i32 a, b; } mail[4096]; static u32 mail_in, mail_out; // what the page does to the board: (1, port << 8 | pin, level), (2, 0, character)
#define MAIL_IRQ 20
static u32 pending(void){return mail_in!=mail_out&&!(claimed&(1u<<MAIL_IRQ))?plic_en&(1u<<MAIL_IRQ):0;}
enum { BAD=1, LUI, AUIPC, JAL, JALR, BEQ, BNE, BLT, BGE, BLTU, BGEU, LB, LH, LW, LBU, LHU, SB, SH, SW, ADDI, SLTI, SLTIU, XORI, ORI, ANDI, SLLI, SRLI, SRAI, ADD, SUB, SLL, SLT, SLTU, XOR, SRL, SRA, OR, AND, FENCE, FENCEI, ECALL, EBREAK, MRET, WFI, CSRRW, CSRRS, CSRRC, CSRRWI, CSRRSI, CSRRCI, MUL, MULH, MULHSU, MULHU, DIV, DIVU, REM, REMU, LR, SC, AMOSWAP, AMOADD, AMOXOR, AMOAND, AMOOR, AMOMIN, AMOMAX, AMOMINU, AMOMAXU, FLW, FSW, FMADD, FMSUB, FNMSUB, FNMADD, FADD, FSUB, FMUL, FDIV, FSQRT, FSGNJ, FSGNJN, FSGNJX, FMIN, FMAX, FCVTWS, FCVTWUS, FMVXW, FCLASS, FEQ, FLT, FLE, FCVTSW, FCVTSWU, FMVWX };
#define B(v,h,l) (((v)>>(l))&((1u<<((h)-(l)+1))-1))
static u32 expand(u32 c){ // a 16-bit instruction as its 32-bit one
 u32 rd=B(c,11,7), r2=B(c,6,2), a=8+B(c,9,7), b=8+B(c,4,2), q=c&3, fn=c>>13&7; i32 imm=(i32)((B(c,12,12)?~0x1fu:0)|B(c,6,2));
#define I(im,rs,f3,rd,op) (((u32)(im)<<20)|((rs)<<15)|((f3)<<12)|((rd)<<7)|(op))
#define R(f7,r2,r1,f3,rd,op) (((u32)(f7)<<25)|((r2)<<20)|((r1)<<15)|((f3)<<12)|((rd)<<7)|(op))
#define ST(im,r2,r1,f3,op) ((((u32)(im)>>5&127)<<25)|((r2)<<20)|((r1)<<15)|((f3)<<12)|(((im)&31)<<7)|(op))
 if(q==0){ u32 lw=B(c,12,10)<<3|B(c,6,6)<<2|B(c,5,5)<<6;
  if(fn==0){u32 im=B(c,12,11)<<4|B(c,10,7)<<6|B(c,6,6)<<2|B(c,5,5)<<3; return im?I(im,2,0,b,0x13):0;}
  if(fn==2)return I(lw,a,2,b,3); if(fn==3)return I(lw,a,2,b,7); if(fn==6)return ST(lw,b,a,2,0x23); if(fn==7)return ST(lw,b,a,2,0x27); return 0; }
 if(q==1){ u32 j=B(c,12,12)<<11|B(c,11,11)<<4|B(c,10,9)<<8|B(c,8,8)<<10|B(c,7,7)<<6|B(c,6,6)<<7|B(c,5,3)<<1|B(c,2,2)<<5; if(j&0x800)j|=0xfffff000;
  u32 jal=(B(j,20,20)<<31)|(B(j,10,1)<<21)|(B(j,11,11)<<20)|(B(j,19,12)<<12)|0x6f;
  switch(fn){case 0:return I(imm,rd,0,rd,0x13);case 1:return jal|(1<<7);case 5:return jal;case 2:return I(imm,0,0,rd,0x13);
  case 3: if(rd==2){u32 im=B(c,12,12)<<9|B(c,6,6)<<4|B(c,5,5)<<6|B(c,4,3)<<7|B(c,2,2)<<5; if(im&0x200)im|=0xfffffc00; return I(im,2,0,2,0x13);} return ((u32)imm<<12)|(rd<<7)|0x37;
  case 4: switch(B(c,11,10)){case 0:return R(0,r2,a,5,a,0x13);case 1:return R(0x20,r2,a,5,a,0x13);case 2:return I(imm,a,7,a,0x13);default: switch(B(c,6,5)){case 0:return R(0x20,b,a,0,a,0x33);case 1:return R(0,b,a,4,a,0x33);case 2:return R(0,b,a,6,a,0x33);default:return R(0,b,a,7,a,0x33);}}
  default:{u32 o=B(c,12,12)<<8|B(c,11,10)<<3|B(c,6,5)<<6|B(c,4,3)<<1|B(c,2,2)<<5; if(o&0x100)o|=0xfffffe00; return (B(o,12,12)<<31)|(B(o,10,5)<<25)|(a<<15)|((fn==7?1:0)<<12)|(B(o,4,1)<<8)|(B(o,11,11)<<7)|0x63;}} }
 u32 lsp=B(c,12,12)<<5|B(c,6,4)<<2|B(c,3,2)<<6, ssp=B(c,12,9)<<2|B(c,8,7)<<6;
 switch(fn){case 0:return R(0,r2,rd,1,rd,0x13);case 2:return I(lsp,2,2,rd,3);case 3:return I(lsp,2,2,rd,7);case 6:return ST(ssp,r2,2,2,0x23);case 7:return ST(ssp,r2,2,2,0x27);
 case 4: if(!B(c,12,12)) return r2?R(0,r2,0,0,rd,0x33):I(0,rd,0,0,0x67); if(!rd&&!r2)return 0x00100073; return r2?R(0,r2,rd,0,rd,0x33):I(0,rd,0,1,0x67);} return 0; }
static void decode(ins*d,u32 p){ u32 w=*(u16*)(ram+p); d->len=2; if((w&3)==3){w|=(u32)*(u16*)(ram+p+2)<<16;d->len=4;}else w=expand(w);
 u32 op=w&127,f3=B(w,14,12),f7=w>>25; d->rd=B(w,11,7);d->rs1=B(w,19,15);d->rs2=B(w,24,20);d->rs3=w>>27; d->imm=(i32)w>>20; d->op=BAD;
 i32 s=((i32)w>>25<<5)|B(w,11,7), b=((i32)w>>31<<12)|B(w,30,25)<<5|B(w,11,8)<<1|B(w,7,7)<<11;
 static const u8 br[]={BEQ,BNE,BAD,BAD,BLT,BGE,BLTU,BGEU}, ld[]={LB,LH,LW,BAD,LBU,LHU,BAD,BAD}, im[]={ADDI,SLLI,SLTI,SLTIU,XORI,SRLI,ORI,ANDI}, rr[]={ADD,SLL,SLT,SLTU,XOR,SRL,OR,AND}, mm[]={MUL,MULH,MULHSU,MULHU,DIV,DIVU,REM,REMU}, cs[]={BAD,CSRRW,CSRRS,CSRRC,BAD,CSRRWI,CSRRSI,CSRRCI};
 switch(op){case 0x37:d->op=LUI;d->imm=w&0xfffff000;break;case 0x17:d->op=AUIPC;d->imm=w&0xfffff000;break;
 case 0x6f:d->op=JAL;d->imm=((i32)w>>31<<20)|B(w,30,21)<<1|B(w,20,20)<<11|B(w,19,12)<<12;break;case 0x67:d->op=JALR;break;
 case 0x63:d->op=br[f3];d->imm=b;break;case 3:d->op=ld[f3];break;case 0x23:d->op=f3<3?SB+f3:BAD;d->imm=s;break;
 case 0x13:d->op=im[f3];if(f3==1)d->imm=d->rs2;if(f3==5){d->op=f7&0x20?SRAI:SRLI;d->imm=d->rs2;}break;
 case 0x33:d->op=f7==1?mm[f3]:f7==0x20?(f3?SRA:SUB):f7==0?rr[f3]:BAD;break;case 0x0f:d->op=f3?FENCEI:FENCE;break;
 case 0x73:if(f3)d->op=cs[f3];else d->op=w==0x73?ECALL:w==0x00100073?EBREAK:w==0x30200073?MRET:w==0x10500073?WFI:BAD;break;
 case 0x2f:switch(w>>27){case 2:d->op=LR;break;case 3:d->op=SC;break;case 1:d->op=AMOSWAP;break;case 0:d->op=AMOADD;break;case 4:d->op=AMOXOR;break;case 12:d->op=AMOAND;break;case 8:d->op=AMOOR;break;case 16:d->op=AMOMIN;break;case 20:d->op=AMOMAX;break;case 24:d->op=AMOMINU;break;case 28:d->op=AMOMAXU;}break;
 case 7:d->op=f3==2?FLW:BAD;break;case 0x27:d->op=f3==2?FSW:BAD;d->imm=s;break;case 0x43:d->op=FMADD;break;case 0x47:d->op=FMSUB;break;case 0x4b:d->op=FNMSUB;break;case 0x4f:d->op=FNMADD;break;
 case 0x53:d->imm=f3;switch(f7){case 0:d->op=FADD;break;case 4:d->op=FSUB;break;case 8:d->op=FMUL;break;case 12:d->op=FDIV;break;case 0x2c:d->op=FSQRT;break;case 0x10:d->op=FSGNJ+f3;break;case 0x14:d->op=f3?FMAX:FMIN;break;case 0x60:d->op=d->rs2?FCVTWUS:FCVTWS;break;case 0x70:d->op=f3?FCLASS:FMVXW;break;case 0x50:d->op=f3==2?FEQ:f3==1?FLT:FLE;break;case 0x68:d->op=d->rs2?FCVTSWU:FCVTSW;break;case 0x78:d->op=FMVWX;}}
 if(d->op!=BAD||1){ /* x0 is never written: such results go to a spare register */ int fl=(d->op>=FADD&&d->op<=FMAX)||(d->op>=FMADD&&d->op<=FNMADD)||d->op==FLW||d->op>=FCVTSW; if(!fl&&!d->rd)d->rd=32; } }
#define LIVE 0x50000000u
static u32 ram_at(u32 a){return a-RAM_BASE<RAM_SIZE?(u32)(ram+(a-RAM_BASE)):(u32)ram;}
static u32 rd32(u32 a){ // devices
 if(a-LIVE<0x100){ u32 r=(a-LIVE)>>2; switch(r){case 0x18:return mail_in!=mail_out?mail[mail_out].kind:0;case 0x19:return mail[mail_out].a;case 0x1a:return mail[mail_out].b;case 0x1c:return js_rnd();} if(r>=0x20&&r<0x30)return js_mv(r-0x20); return reg[r]; }
 if(a==0x0200bff8)return (u32)mtime; if(a==0x0200bffc)return mtime>>32; if(a==0x02004000)return (u32)mtimecmp; if(a==0x02004004)return mtimecmp>>32;
 if(a==0x0c200004){u32 p=pending(); if(!p)return 0; claimed|=p; return MAIL_IRQ;} if(a==0x0c002000)return plic_en; if(a==0x0c001000)return pending();
 if(a>=0x10000000&&a<0x10000100)return (a&7)==5?0x60:0;
 if(!(a-0x0c000000<0x04000000||a-0x02000000<0x10000||a-0x10000000<0x9000))fault=5;
 return 0; }
static void wr32(u32 a,u32 v){
 if(a-LIVE<0x100){ u32 r=(a-LIVE)>>2; reg[r]=v; switch(r){
  case 0:js_event(ram_at(v));break; case 1:js_putc(v&255);break; case 4:js_size(reg[3]>>31,reg[3]&0xffff,v);break; case 5:js_lit(v>>1,v&1);break;
  case 7:js_px(v>>24,reg[6]&0xffff,reg[6]>>16,v&0xffffff);break; case 14:if(reg[8]-RAM_BASE<RAM_SIZE)js_draw(ram_at(reg[8]),reg[9],reg[10],reg[11],reg[12],reg[13],v);break;
  case 0x11:{i64 d=(i64)js_sensor(ram_at(reg[0x10]),ram_at(v));reg[0x12]=(u32)d;reg[0x13]=(u32)(d>>32);}break;
  case 0x15:wake=(u64)v<<32|reg[0x14];break; case 0x1b:if(mail_in!=mail_out)mail_out=(mail_out+1)&4095;break; } return; }
 if(a==0x02004000)mtimecmp=(mtimecmp&~0xffffffffull)|v; else if(a==0x02004004)mtimecmp=(mtimecmp&0xffffffffull)|(u64)v<<32;
 else if(a==0x0c002000)plic_en=v; else if(a==0x0c200004)claimed&=v<32?~(1u<<v):~0u;
 else if(!(a-0x0c000000<0x04000000||a-0x02000000<0x10000||a-0x10000000<0x9000))fault=7; }
static u32 csr(u32 n){switch(n){case 0x300:return mstatus;case 0x304:return mie;case 0x305:return mtvec;case 0x341:return mepc;case 0x342:return mcause;case 0x343:return mtval;case 0x340:return mscratch;case 0x344:return (mtime>=mtimecmp?0x80:0)|(pending()?0x800:0);case 1:return fcsr&31;case 2:return fcsr>>5;case 3:return fcsr;case 0xB00:case 0xC00:case 0xC01:return (u32)mtime;case 0xF14:return 0;}return other[n&4095];}
static void setcsr(u32 n,u32 v){switch(n){case 0x300:mstatus=v;break;case 0x304:mie=v;break;case 0x305:mtvec=v;break;case 0x341:mepc=v&~1u;break;case 0x342:mcause=v;break;case 0x343:mtval=v;break;case 0x340:mscratch=v;break;case 1:fcsr=(fcsr&~31u)|(v&31);break;case 2:fcsr=(fcsr&31)|(v&7)<<5;break;case 3:fcsr=v;break;default:other[n&4095]=v;}}
static u32 trap(u32 cause,u32 at,u32 val){mepc=at;mcause=cause;mtval=val;mstatus=(mstatus&~0x1880u)|((mstatus&8)<<4)|0x1800;mstatus&=~8u; return (mtvec&1)&&(cause>>31)?(mtvec&~3u)+4*(cause&31):mtvec&~3u;}
static int irq(void){u32 p=((mtime>=mtimecmp?0x80:0)|(pending()?0x800:0))&mie; return p&0x800?11:p&0x80?7:0;}
// Zephyr gives each thread its own floating-point registers by turning the unit off and catching the first use of it.
#define FP if(!(mstatus&0x6000))goto off; mstatus|=0x6000;
#define CSRFP if((u32)((im&4095)-1)<3){FP}
#define M(a,T) (*(T*)(ram+((a)-RAM_BASE)))
#define IN(a) ((u32)(a)-RAM_BASE<RAM_SIZE-4)
#define FI(v) (((union{float f;i32 i;}){.f=(v)}).i)
#define IF(v) (((union{float f;i32 i;}){.i=(v)}).f)
static i32 toi(float v,int rm){ if(v!=v)return 0x7fffffff; v=rm==1?__builtin_truncf(v):rm==2?__builtin_floorf(v):rm==3?__builtin_ceilf(v):__builtin_rintf(v); return v>=2147483648.f?0x7fffffff:v<-2147483648.f?(i32)0x80000000:(i32)v; }
static u32 tou(float v,int rm){ if(v!=v)return ~0u; v=rm==1?__builtin_truncf(v):rm==2?__builtin_floorf(v):rm==3?__builtin_ceilf(v):__builtin_rintf(v); return v>=4294967296.f?~0u:v<=0?0:(u32)v; }
X("ram_ptr") u32 ram_ptr(void){return (u32)ram;} X("ram_size") u32 ram_size(void){return RAM_SIZE;} X("time_us") double time_us(void){return (double)mtime/10;}
X("reset") void reset(u32 entry){ x[0]=0; for(u32 i=1;i<33;i++)x[i]=0; for(u32 i=0;i<CODE/2;i++)code[i].op=0; pc=entry;mstatus=0x1800;mie=0;mtime=0;mtimecmp=wake=~0ull;plic_en=claimed=mail_in=mail_out=0;waiting=0;resv=~0u; }
// The clock jumps ahead to a moment: what a computer slower than the board does, so that time on the board stays real time.
X("clock") void clock_(double us){u64 t=(u64)(us*10); if(t>mtime)mtime=t;}
// Something the page did to the board. Returns 0 where there is no room for it.
X("post") u32 post(u32 kind,i32 a,i32 b){u32 n=(mail_in+1)&4095; if(n==mail_out)return 0; mail[mail_in].kind=kind;mail[mail_in].a=a;mail[mail_in].b=b;mail_in=n;return 1;}
// Runs until the board's clock reaches `until` (us) or `budget` instructions are done; returns how many it ran. While the
// program sleeps, the clock goes straight to the next moment anything is due.
X("run") u32 run(double until_us,u32 budget){ u64 until=(u64)(until_us*10); u32 n=0,p=pc,t=0;
 while(n<budget){
  if(((++t)&63)==0||waiting){
   if(waiting){ int q=irq(); if(!q){ u64 next=mie&0x80&&mtimecmp<wake?mtimecmp:wake; if(next>until){ if(mtime<until)mtime=until; break; } if(next>mtime)mtime=next; } if(mtime>=wake)wake=~0ull; waiting=0; }
   else if(++mtime>=until&&t>64)break;
   int q=irq(); if(q&&(mstatus&8))p=trap(0x80000000u|q,p,0); }
  if(p-RAM_BASE>=CODE){js_stop(1,p,x[1]);pc=p;return n;}
  ins*d=&code[(p-RAM_BASE)>>1]; if(!d->op)decode(d,p-RAM_BASE);
  u32 a,b,np=p+d->len; i32 im=d->imm; n++;
#define A x[d->rs1]
#define C x[d->rs2]
#define D x[d->rd]
#define FA f[d->rs1]
#define FC f[d->rs2]
#define FD f[d->rd]
  switch(d->op){
  case LUI:D=im;break;case AUIPC:D=p+im;break;case JAL:D=np;np=p+im;break;case JALR:a=(A+im)&~1u;D=np;np=a;break;
  case BEQ:if(A==C)np=p+im;break;case BNE:if(A!=C)np=p+im;break;case BLT:if(A<C)np=p+im;break;case BGE:if(A>=C)np=p+im;break;case BLTU:if((u32)A<(u32)C)np=p+im;break;case BGEU:if((u32)A>=(u32)C)np=p+im;break;
  case LW:a=A+im;if(IN(a))D=M(a,i32);else{b=rd32(a);if(fault)goto bad;D=(i32)b;}break;case LB:a=A+im;if(IN(a))D=M(a,i8);else{b=rd32(a);if(fault)goto bad;D=(i8)b;}break;case LBU:a=A+im;if(IN(a))D=M(a,u8);else{b=rd32(a);if(fault)goto bad;D=(u8)b;}break;case LH:a=A+im;if(IN(a))D=M(a,i16);else{b=rd32(a);if(fault)goto bad;D=(i16)b;}break;case LHU:a=A+im;if(IN(a))D=M(a,u16);else{b=rd32(a);if(fault)goto bad;D=(u16)b;}break;
  case SW:a=A+im;if(IN(a))M(a,i32)=C;else{wr32(a,C);if(fault)goto bad;}break;case SH:a=A+im;if(IN(a))M(a,i16)=C;else{wr32(a,C);if(fault)goto bad;}break;case SB:a=A+im;if(IN(a))M(a,i8)=C;else{wr32(a,C&255);if(fault)goto bad;}break;
  case ADDI:D=A+im;break;case SLTI:D=A<im;break;case SLTIU:D=(u32)A<(u32)im;break;case XORI:D=A^im;break;case ORI:D=A|im;break;case ANDI:D=A&im;break;case SLLI:D=(u32)A<<im;break;case SRLI:D=(u32)A>>im;break;case SRAI:D=A>>im;break;
  case ADD:D=(u32)A+(u32)C;break;case SUB:D=(u32)A-(u32)C;break;case SLL:D=(u32)A<<(C&31);break;case SLT:D=A<C;break;case SLTU:D=(u32)A<(u32)C;break;case XOR:D=A^C;break;case SRL:D=(u32)A>>(C&31);break;case SRA:D=A>>(C&31);break;case OR:D=A|C;break;case AND:D=A&C;break;
  case MUL:D=(u32)A*(u32)C;break;case MULH:D=((i64)A*C)>>32;break;case MULHU:D=((u64)(u32)A*(u32)C)>>32;break;case MULHSU:D=((i64)A*(u64)(u32)C)>>32;break;
  case DIV:D=!C?-1:(A==(i32)0x80000000&&C==-1)?A:A/C;break;case DIVU:D=!C?-1:(i32)((u32)A/(u32)C);break;case REM:D=!C?A:(A==(i32)0x80000000&&C==-1)?0:A%C;break;case REMU:D=!C?A:(i32)((u32)A%(u32)C);break;
  case FENCE:break;case FENCEI:for(u32 i=0;i<CODE/2;i++)code[i].op=0;break;
  case ECALL:np=trap(11,p,0);break;case EBREAK:np=trap(3,p,p);break;case MRET:mstatus=(mstatus&~8u)|(mstatus>>4&8)|0x80;np=mepc;break;case WFI:waiting=1;break;
  case CSRRW:CSRFP a=A;b=csr(im&4095);setcsr(im&4095,a);D=b;break;case CSRRS:CSRFP a=A;b=csr(im&4095);if(d->rs1)setcsr(im&4095,b|a);D=b;break;case CSRRC:CSRFP a=A;b=csr(im&4095);if(d->rs1)setcsr(im&4095,b&~a);D=b;break;
  case CSRRWI:CSRFP b=csr(im&4095);setcsr(im&4095,d->rs1);D=b;break;case CSRRSI:CSRFP b=csr(im&4095);setcsr(im&4095,b|d->rs1);D=b;break;case CSRRCI:CSRFP b=csr(im&4095);setcsr(im&4095,b&~d->rs1);D=b;break;
  case LR:a=A;if(!IN(a)){fault=5;goto bad;}resv=a;D=M(a,i32);break;case SC:a=A;if(!IN(a)){fault=7;goto bad;}if(resv==a){M(a,i32)=C;D=0;}else D=1;resv=~0u;break;
#define AMO(e) {a=A;if(!IN(a)){fault=7;goto bad;}i32 o=M(a,i32),c=C;M(a,i32)=(e);D=o;}break;
  case AMOSWAP:AMO(c)case AMOADD:AMO((u32)o+c)case AMOXOR:AMO(o^c)case AMOAND:AMO(o&c)case AMOOR:AMO(o|c)case AMOMIN:AMO(o<c?o:c)case AMOMAX:AMO(o>c?o:c)case AMOMINU:AMO((u32)o<(u32)c?o:c)case AMOMAXU:AMO((u32)o>(u32)c?o:c)
  case FLW:FP a=A+im;if(!IN(a)){fault=5;goto bad;}FD=M(a,float);break;case FSW:FP a=A+im;if(!IN(a)){fault=7;goto bad;}M(a,float)=FC;break;
  case FMADD:FP FD=(float)((double)FA*FC+f[d->rs3]);break;case FMSUB:FP FD=(float)((double)FA*FC-f[d->rs3]);break;case FNMSUB:FP FD=(float)(-(double)FA*FC+f[d->rs3]);break;case FNMADD:FP FD=(float)(-(double)FA*FC-f[d->rs3]);break;
  case FADD:FP FD=FA+FC;break;case FSUB:FP FD=FA-FC;break;case FMUL:FP FD=FA*FC;break;case FDIV:FP FD=FA/FC;break;case FSQRT:FP FD=__builtin_sqrtf(FA);break;
  case FSGNJ:FP FD=__builtin_copysignf(FA,FC);break;case FSGNJN:FP FD=__builtin_copysignf(FA,-FC);break;case FSGNJX:FP FD=IF(FI(FA)^(FI(FC)&0x80000000));break;
  case FMIN:FP FD=FA!=FA?FC:FC!=FC?FA:(FA<FC?FA:FC);break;case FMAX:FP FD=FA!=FA?FC:FC!=FC?FA:(FA>FC?FA:FC);break;
  case FCVTWS:FP D=toi(FA,im);break;case FCVTWUS:FP D=tou(FA,im);break;case FMVXW:FP D=FI(FA);break;case FEQ:FP D=FA==FC;break;case FLT:FP D=FA<FC;break;case FLE:FP D=FA<=FC;break;
  case FCLASS:FP {u32 v=FI(FA),e=v>>23&255,m=v&0x7fffff,s=v>>31;D=e==255?(m?(m>>22?512:256):s?1:128):e?(s?2:64):m?(s?4:32):(s?8:16);}break;
  case FCVTSW:FP FD=(float)A;break;case FCVTSWU:FP FD=(float)(u32)A;break;case FMVWX:FP FD=IF(A);break;
  default:goto off;}
  p=np; continue;
bad: p=trap(fault,p,a); fault=0; continue;
off: p=trap(2,p,d->len==2?*(u16*)(ram+(p-RAM_BASE)):*(u32*)(ram+(p-RAM_BASE))); }
 pc=p; return n; }
