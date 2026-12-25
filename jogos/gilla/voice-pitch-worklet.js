// Two interpolated delay taps with complementary Hann crossfades.
// Streaming pitch shift changes pitch without changing speaking speed.
class GilaPitch extends AudioWorkletProcessor{
 static get parameterDescriptors(){return[{name:'pitch',defaultValue:1.24,minValue:.6,maxValue:1.6,automationRate:'k-rate'}];}
 constructor(){super();this.ring=new Float32Array(16384);this.write=0;this.phase=0;this.ratio=1.24;}
 process(inputs,outputs,params){const input=inputs[0]?.[0],output=outputs[0]?.[0];if(!output)return true;const range=sampleRate*.055,base=sampleRate*.006,ring=this.ring,n=ring.length;
 const read=delay=>{let p=(this.write-delay+n*2)%n,i=Math.floor(p),f=p-i;return ring[i]*(1-f)+ring[(i+1)%n]*f;};
 for(let i=0;i<output.length;i++){ring[this.write]=input?.[i]||0;this.ratio+=(params.pitch[0]-this.ratio)*.001;this.phase=(this.phase+Math.abs(1-this.ratio)/range)%1;const p=this.phase,q=(p+.5)%1,down=this.ratio<1,d1=base+(down?p:1-p)*range,d2=base+(down?q:1-q)*range,w=.5-.5*Math.cos(p*Math.PI*2);output[i]=read(d1)*w+read(d2)*(1-w);this.write=(this.write+1)%n;}for(let c=1;c<outputs[0].length;c++)outputs[0][c].set(output);return true;}
}
registerProcessor('gila-pitch',GilaPitch);
