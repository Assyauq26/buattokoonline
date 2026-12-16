import { formatIDR } from "@/lib/money";
import { formatWibDate } from "./marketing-display";
export const VOUCHER_TEMPLATES = {
  luxury: { name: "Dark Luxury", background: "#101824", accent: "#e8b94f", ink: "#ffffff" },
  minimal: { name: "Minimalist", background: "#f4f5f6", accent: "#263952", ink: "#101824" },
  street: { name: "Streetwear", background: "#15171b", accent: "#d92c35", ink: "#ffffff" },
  elegant: { name: "Elegant", background: "#f7eee0", accent: "#9d7449", ink: "#4b3425" },
} as const;
export type VoucherDesign = { template: keyof typeof VOUCHER_TEMPLATES; accent: string; title: string; background: string };
export type VoucherPrintData = { code: string; discountType: "FIXED" | "PERCENT"; discountValue: number; minSpend: number; maxDiscount: number | null; usageLimit: number | null; perUserLimit: number | null; startsAt: string | null; expiresAt: string | null };
export function drawVoucher(canvas: HTMLCanvasElement, v: VoucherPrintData, d: VoucherDesign, storeName: string, qr: HTMLImageElement, logo: HTMLImageElement | null) {
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas tidak tersedia");
  const ctx: CanvasRenderingContext2D = context;
  canvas.width = 2126; canvas.height = 709;
  const W = 1800, H = 600;
  ctx.scale(canvas.width / W, canvas.height / H);
  const t = VOUCHER_TEMPLATES[d.template], accent = d.accent;
  const dark = d.template === "luxury" || d.template === "street";
  const rect = (x: number, y: number, w: number, h: number, color: string) => { ctx.fillStyle = color; ctx.fillRect(x,y,w,h); };
  const line = (points: number[][], color: string, width: number, dash: number[] = []) => {
    ctx.beginPath(); points.forEach(([x,y],i) => i ? ctx.lineTo(x,y) : ctx.moveTo(x,y)); ctx.strokeStyle=color; ctx.lineWidth=width; ctx.setLineDash(dash); ctx.stroke(); ctx.setLineDash([]);
  };
  function text(s: string, x: number, y: number, size: number, max: number, color = t.ink as string, weight = 600, align: CanvasTextAlign = "left", italic = false) {
    ctx.textAlign=align; ctx.textBaseline="alphabetic"; ctx.fillStyle=color;
    const font = (n: number) => (italic ? "italic " : "") + weight + " " + n + "px Arial, sans-serif";
    ctx.font=font(size); const width=ctx.measureText(s).width; if(width>max) ctx.font=font(size*max/width); ctx.fillText(s,x,y);
  }
  const grad=ctx.createLinearGradient(0,0,W,H); grad.addColorStop(0,d.background); grad.addColorStop(1,dark?"#080b10":d.template==="elegant"?"#e9d7bd":"#e1e6ee");
  ctx.fillStyle=grad;ctx.fillRect(0,0,W,H);
  // Denim-inspired panel with deterministic weave and double pocket stitching.
  ctx.save();ctx.beginPath();ctx.moveTo(0,0);ctx.lineTo(555,0);ctx.lineTo(360,H);ctx.lineTo(0,H);ctx.closePath();ctx.clip();
  rect(0,0,560,H,dark?"#14263e":d.template==="elegant"?"#e1c9aa":"#d9e1ec");
  for(let i=-600;i<850;i+=7) line([[i,0],[i+600,600]],dark?"rgba(122,157,190,.13)":"rgba(80,95,120,.07)",2);
  for(let i=0;i<H;i+=5) line([[0,i],[560,i]],dark?"rgba(0,0,0,.20)":"rgba(255,255,255,.23)",1);
  if(dark){
    line([[18,365],[410,286],[415,510],[210,585],[18,525],[18,365]],"#09101b",18);
    for(const off of [0,11]) line([[32+off,373],[395-off,300],[399-off,500],[210,568-off],[32+off,512],[32+off,373]],"#c89653",3,[9,6]);
    line([[0,302],[515,196]],"#a87543",4,[10,6]);
  }
  ctx.restore();
  line([[553,0],[360,H]],accent,14);
  if(logo) {
    const scale=Math.min(390/logo.naturalWidth,140/logo.naturalHeight);
    const lw=logo.naturalWidth*scale,lh=logo.naturalHeight*scale;
    ctx.drawImage(logo, (440-lw)/2, 50+(150-lh)/2,lw,lh);
  } else text(storeName,220,143,65,390,t.ink,900,"center",true);
  const cx=920;
  text(d.title.trim() || "VOUCHER DISKON",cx,101,51,700,t.ink,800,"center");
  if(dark) {
    const g=ctx.createLinearGradient(570,120,1260,270);g.addColorStop(0,accent);g.addColorStop(.55,d.template==="luxury"?"#ffe19a":accent);g.addColorStop(1,accent);
    ctx.fillStyle=g;ctx.beginPath();ctx.moveTo(565,132);ctx.lineTo(1265,116);ctx.lineTo(1249,268);ctx.lineTo(575,283);ctx.closePath();ctx.fill();
  }
  const amount=v.discountType==="PERCENT"?v.discountValue+"%":formatIDR(v.discountValue);
  text(amount,cx,245,115,680,dark?(d.template==="street"?"#ffffff":"#10151f"):t.ink,900,"center",true);
  text("Min. belanja "+formatIDR(v.minSpend),cx,326,36,720,t.ink,700,"center");
  if(v.discountType==="PERCENT" && v.maxDiscount!==null) text("Maks. diskon "+formatIDR(v.maxDiscount),cx,365,25,700,t.ink,600,"center");
  ctx.strokeStyle=accent;ctx.lineWidth=3;ctx.beginPath();ctx.roundRect(590,380,660,75,36);ctx.stroke();
  text("KODE VOUCHER",615,424,24,200,dark?"#f3d37d":t.ink,700);
  text(v.code,1035,429,39,395,t.ink,900,"center");
  const expiry=v.expiresAt?formatWibDate(v.expiresAt):"Tanpa kedaluwarsa";
  text("Berlaku hingga",415,502,20,280,t.ink,600);text(expiry,415,533,23,365,t.ink,800);
  text("Kuota penggunaan",810,502,20,260,t.ink,600);text(v.usageLimit===null?"Tidak terbatas":String(v.usageLimit)+" penggunaan",810,533,23,260,t.ink,800);
  text("Batas per akun",1090,502,20,225,t.ink,600);text(v.perUserLimit===null?"Tidak terbatas":"Maks. "+v.perUserLimit+"×",1090,533,23,225,t.ink,800);
  if(v.startsAt) text("Mulai "+formatWibDate(v.startsAt),415,570,18,850,t.ink,500);
  line([[1350,35],[1350,565]],dark?"#e6e4df":"#777777",2,[10,9]);
  text("SCAN & GUNAKAN",1570,78,30,370,t.ink,800,"center");text("VOUCHER",1570,112,30,370,t.ink,800,"center");
  const qrX=1410,qrY=138,qrSize=320;
  rect(qrX,qrY,qrSize,qrSize,"#ffffff");
  // Preserve QR quiet zone and avoid smoothing its modules.
  const margin=22;ctx.imageSmoothingEnabled=false;ctx.drawImage(qr,qrX+margin,qrY+margin,qrSize-margin*2,qrSize-margin*2);ctx.imageSmoothingEnabled=true;
  ctx.fillStyle=accent;ctx.beginPath();ctx.roundRect(1395,484,350,62,27);ctx.fill();
  text(v.usageLimit===null?"Belanja sekarang!":"Kuota terbatas!",1570,524,28,320,d.template==="street"?"#ffffff":"#111111",900,"center");
  ctx.strokeStyle=accent;ctx.lineWidth=3;ctx.strokeRect(5,5,W-10,H-10);
}
