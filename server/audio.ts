// signed little-endian PCM; averaging reduces aliasing when downsampling.
export function resample(pcm:Buffer,from:number,to:number):Buffer {
 if(![8000,16000,24000,48000,44100].includes(from)||!Number.isFinite(to)||to<=0||pcm.length%2)throw new Error('Invalid PCM format');
 if(from===to)return pcm;
 const n=pcm.length/2,out=Buffer.alloc(Math.floor(n*to/from)*2);
 for(let i=0;i<out.length/2;i++){const a=i*from/to,b=(i+1)*from/to;let value=0;if(from>to){let weight=0;for(let j=Math.floor(a);j<Math.ceil(b)&&j<n;j++){const w=Math.max(0,Math.min(b,j+1)-Math.max(a,j));value+=pcm.readInt16LE(j*2)*w;weight+=w;}value=weight?value/weight:0;}else{const j=Math.floor(a),f=a-j;value=pcm.readInt16LE(Math.min(j,n-1)*2)*(1-f)+pcm.readInt16LE(Math.min(j+1,n-1)*2)*f;}out.writeInt16LE(Math.max(-32768,Math.min(32767,Math.round(value))),i*2);}
 return out;
}
export function decodeMulaw(data:Buffer){const out=Buffer.alloc(data.length*2);for(let i=0;i<data.length;i++){const u=(~data[i])&255;let t=((u&15)<<3)+132;t<<=(u&112)>>4;out.writeInt16LE((u&128)?132-t:t-132,i*2);}return out;}
export function encodeMulaw(pcm:Buffer){const out=Buffer.alloc(pcm.length/2);for(let i=0;i<out.length;i++){let s=pcm.readInt16LE(i*2),sign=s<0?128:0;s=Math.min(32635,Math.abs(s))+132;let exp=7;for(let mask=0x4000;exp>0&&!(s&mask);mask>>=1)exp--;out[i]=~(sign|(exp<<4)|((s>>(exp+3))&15))&255;}return out;}
