(function(){
 if(!Array.prototype.at)Object.defineProperty(Array.prototype,'at',{value:function(n){n=Math.trunc(n)||0;if(n<0)n+=this.length;return this[n];},configurable:true,writable:true});
 var c=document.createElement('canvas'),gl=null;try{gl=c.getContext('webgl2');}catch(e){}var m=/Chrome\/(\d+)/.exec(navigator.userAgent),old=m&&+m[1]<90;
 if(!gl||old){var d=document.createElement('section');d.id='graphicsCompatibilityError';d.style.cssText='position:fixed;inset:0;z-index:99999;padding:24px;background:#111;color:#eee;font:16px/1.6 sans-serif;overflow:auto';d.innerHTML='<h1>Atualize o WebView ou verifique a GPU</h1><p>Este jogo precisa de Android System WebView/Chrome 90 ou mais recente e WebGL 2 (GPU OpenGL ES 3).</p><p>A edição Lite reduz o processamento, mas não funciona em GPUs sem WebGL 2. Android antigo, sozinho, não garante compatibilidade.</p>';document.body.appendChild(d);}
 if(gl){var ext=gl.getExtension('WEBGL_lose_context');if(ext)ext.loseContext();}
})();
