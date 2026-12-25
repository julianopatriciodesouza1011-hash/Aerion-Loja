// 16-bit native PCM is converted to float on the main thread; resample without changing pitch.
class GilaNativeInput extends AudioWorkletProcessor {
 constructor(){super();this.ring=new Float32Array(32768);this.readAt=0;this.writeAt=0;this.rate=16000;this.playing=false;this.port.onmessage=({data})=>{this.rate=data.rate||16000;const pcm=data.pcm;for(let i=0;i<pcm.length;i++)this.ring[this.writeAt++&32767]=pcm[i];const max=this.rate*.16;if(this.writeAt-this.readAt>max)this.readAt=this.writeAt-this.rate*.06;};}
 process(inputs,outputs){const out=outputs[0][0],step=this.rate/sampleRate;if(!this.playing&&this.writeAt-this.readAt>this.rate*.03)this.playing=true;for(let i=0;i<out.length;i++){if(!this.playing||this.writeAt-this.readAt<2){out[i]=0;this.playing=false;continue;}const index=Math.floor(this.readAt),t=this.readAt-index;out[i]=this.ring[index&32767]*(1-t)+this.ring[(index+1)&32767]*t;this.readAt+=step;}return true;}
}
registerProcessor('gila-native-input',GilaNativeInput);
