class MicCapture extends AudioWorkletProcessor {
 constructor(){super();this.phase=0;this.sum=0;this.count=0;this.out=new Int16Array(320);this.pos=0;}
 process(inputs){const data=inputs[0]?.[0];if(!data)return true;for(const sample of data){this.sum+=sample;this.count++;this.phase+=16000;if(this.phase>=sampleRate){this.phase-=sampleRate;const x=Math.max(-1,Math.min(1,this.sum/this.count));this.out[this.pos++]=x<0?x*32768:x*32767;this.sum=0;this.count=0;if(this.pos===320){this.port.postMessage(this.out.buffer,[this.out.buffer]);this.out=new Int16Array(320);this.pos=0;}}}return true;}
}
registerProcessor('mic-capture',MicCapture);
