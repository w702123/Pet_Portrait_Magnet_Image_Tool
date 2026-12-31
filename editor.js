(() => {
  'use strict';
  const W = 920, H = 960, MM = 20, EXPORT_SCALE = 2;
  const byId = id => document.getElementById(id);
  const ui = typeof document === 'undefined' ? {} : Object.fromEntries(['file','upload','empty-upload','drop-zone','crop','preview','preview-empty','name-preview','pet-name','zoom','zoom-value','contrast','contrast-value','source','quality','error','reset','download'].map(k=>[k,byId(k)]));
  const state = { image:null, zoom:1, contrast:1, x:.5, y:.5, fileName:'', loadId:0 };
  const clamp = (v,min=0,max=1)=>Math.max(min,Math.min(max,v));

  function cropRect(iw, ih, zoom, x, y) {
    const aspect = W/H;
    // Compute the limiting dimension directly. At Fit, a multiply/divide
    // round trip can otherwise exceed an image edge by a floating-point ulp.
    let width, height;
    if(iw/ih>=aspect){
      height=ih/zoom;
      width=Math.min(iw,height*aspect);
    }else{
      width=iw/zoom;
      height=Math.min(ih,width/aspect);
    }
    return {x:Math.max(0,iw-width)*clamp(x),y:Math.max(0,ih-height)*clamp(y),width,height};
  }

  // Symmetric contrast curve, preserving black and white endpoints, so it
  // remains meaningful after the production workflow's percentile correction.
  function contrastTable(value) {
    return Uint8ClampedArray.from({length:256},(_,i)=>{
      const v=i/255;
      return 255*(v<.5 ? .5*Math.pow(v*2,value) : 1-.5*Math.pow((1-v)*2,value));
    });
  }

  function drawPhoto(canvas, preserveAlpha=false) {
    const r=cropRect(state.image.width,state.image.height,state.zoom,state.x,state.y);
    const c=canvas.getContext('2d',{willReadFrequently:true});
    c.clearRect(0,0,canvas.width,canvas.height);
    c.imageSmoothingEnabled=true;c.imageSmoothingQuality='high';
    c.drawImage(state.image,r.x,r.y,r.width,r.height,0,0,canvas.width,canvas.height);
    const pixels=c.getImageData(0,0,canvas.width,canvas.height);
    if(state.contrast!==1){
      const table=contrastTable(state.contrast), d=pixels.data;
      for(let p=0;p<d.length;p+=4){d[p]=table[d[p]];d[p+1]=table[d[p+1]];d[p+2]=table[d[p+2]];}
      c.putImageData(pixels,0,0);
    }
    if(preserveAlpha)return pixels;
    // Preview the transparent photo against the white printing surface.
    c.globalCompositeOperation='destination-over';
    c.fillStyle='#fff';c.fillRect(0,0,canvas.width,canvas.height);
    c.globalCompositeOperation='source-over';
    return c.getImageData(0,0,canvas.width,canvas.height);
  }

  // Separable sliding box filter; three passes approximate a Gaussian blur.
  function blur(src,w,h,sigma) {
    const n=3, ideal=Math.sqrt(12*sigma*sigma/n+1);
    let lo=Math.floor(ideal);if(lo%2===0)lo--;lo=Math.max(1,lo);
    const hi=lo+2;
    const m=Math.round((12*sigma*sigma-n*lo*lo-4*n*lo-3*n)/(-4*lo-4));
    let a=src;
    for(let pass=0;pass<n;pass++){
      const radius=((pass<m?lo:hi)-1)/2;
      if(!radius)continue;
      const b=new Float32Array(a.length), c=new Float32Array(a.length), count=radius*2+1;
      for(let y=0;y<h;y++){
        const offset=y*w;let sum=0;
        for(let k=-radius;k<=radius;k++)sum+=a[offset+clamp(k,0,w-1)];
        for(let x=0;x<w;x++){b[offset+x]=sum/count;sum+=a[offset+clamp(x+radius+1,0,w-1)]-a[offset+clamp(x-radius,0,w-1)];}
      }
      for(let x=0;x<w;x++){
        let sum=0;
        for(let k=-radius;k<=radius;k++)sum+=b[clamp(k,0,h-1)*w+x];
        for(let y=0;y<h;y++){c[y*w+x]=sum/count;sum+=b[clamp(y+radius+1,0,h-1)*w+x]-b[clamp(y-radius,0,h-1)*w+x];}
      }
      a=c;
    }
    return a;
  }

  function toneField(pixels,w,h) {
    // Approximate generate.py + paths.py with equivalent production settings.
    const gray=new Float32Array(w*h), d=pixels.data;
    for(let i=0,p=0;i<gray.length;i++,p+=4)gray[i]=(0.299*d[p]+0.587*d[p+1]+0.114*d[p+2])/255;
    const soft=blur(gray,w,h,1.2), hist=new Uint32Array(256);
    for(const v of soft)hist[Math.round(clamp(v)*255)]++;
    function percentile(q){let count=0;for(let i=0;i<256;i++){count+=hist[i];if(count>=q*soft.length)return i/255;}return 1;}
    const low=percentile(.01),high=percentile(.99),span=high-low;
    const dark=new Float32Array(soft.length);
    for(let i=0;i<dark.length;i++){
      let g=soft[i];if(span>.22)g=clamp((g-low)/span)*.88+.06;
      dark[i]=Math.pow(1-clamp((g-.5)*1.15+.5),1.1);
    }
    const small=blur(dark,w,h,3),large=blur(dark,w,h,13);
    for(let i=0;i<dark.length;i++){
      const t=clamp(dark[i]+.55*(dark[i]-small[i])+.22*(dark[i]-large[i]));
      dark[i]=clamp(t+.18*(t-.5)*(1-Math.pow(2*t-1,2)));
    }
    return dark;
  }

  function renderArcs(canvas, pixels) {
    const w=canvas.width,h=canvas.height, field=toneField(pixels,w,h), ctx=canvas.getContext('2d');
    const centerX=-.1*w,centerY=-.1*h,pitch=.68*MM, min=.22*MM, max=.535*MM;
    function sample(x,y){
      x=clamp(x,0,w-1);y=clamp(y,0,h-1);
      const i=Math.floor(x),j=Math.floor(y),u=x-i,v=y-j,i2=Math.min(i+1,w-1),j2=Math.min(j+1,h-1);
      return (1-v)*((1-u)*field[j*w+i]+u*field[j*w+i2])+v*((1-u)*field[j2*w+i]+u*field[j2*w+i2]);
    }
    ctx.fillStyle='#fff';ctx.fillRect(0,0,w,h);ctx.fillStyle='#141414';
    const limit=Math.hypot(w-centerX,h-centerY);
    // Variable-width open concentric arcs. Draw a filled strip around each
    // centerline, clipping to the visible frame as real G-code does.
    for(let r=.48*MM;r<=limit+pitch;r+=pitch){
      const count=Math.max(2,Math.ceil(Math.PI/2*r/(.18*MM)));
      let run=[];
      const flush=()=>{
        if(run.length>1){
          ctx.beginPath();ctx.moveTo(run[0][0],run[0][1]);
          for(let k=1;k<run.length;k++)ctx.lineTo(run[k][0],run[k][1]);
          for(let k=run.length-1;k>=0;k--)ctx.lineTo(run[k][2],run[k][3]);
          ctx.closePath();ctx.fill();
        }
        run=[];
      };
      for(let j=0;j<=count;j++){
        const a=Math.PI/2*(j/count), ux=Math.cos(a),uy=Math.sin(a),x=centerX+r*ux,y=centerY+r*uy;
        const tone=.16*sample(x-2*ux,y-2*uy)+.68*sample(x,y)+.16*sample(x+2*ux,y+2*uy);
        const half=(min+(max-min)*Math.pow(clamp(tone),1.25))/2;
        const ox=x+half*ux,oy=y+half*uy,ix=x-half*ux,iy=y-half*uy;
        if(ix>=.3&&iy>=.3&&ox<=w-.3&&oy<=h-.3){run.push([ox,oy,ix,iy]);}else flush();
      }
      flush();
    }
  }

  // Expose pure geometry and tonal functions for local regression tests only.
  if(typeof module !== 'undefined' && module.exports){module.exports={cropRect,contrastTable,blur,toneField};return;}

  let previewTimer;
  function showError(message=''){ui.error.textContent=message;ui.error.hidden=!message;}
  function updateName(){
    const name=ui['pet-name'].value.trim()||'Your pet', canvas=ui['name-preview'];
    canvas.setAttribute('aria-label',name);
    const ctx=canvas.getContext('2d'), scale=20, centerX=54*scale/2;
    // Match stipple.py's physical type size, maximum bounds and V8 name center.
    const centerY=(15-8.3)*scale;
    let size=7*scale/.72;
    ctx.textAlign='left';ctx.textBaseline='alphabetic';
    ctx.font='700 '+size+'px Kimpo, sans-serif';
    let m=ctx.measureText(name);
    size*=Math.min(1,44*scale/Math.max(1,m.actualBoundingBoxLeft+m.actualBoundingBoxRight),8.5*scale/Math.max(1,m.actualBoundingBoxAscent+m.actualBoundingBoxDescent));
    ctx.font='700 '+size+'px Kimpo, sans-serif';m=ctx.measureText(name);
    ctx.clearRect(0,0,canvas.width,canvas.height);ctx.fillStyle='#141414';
    ctx.fillText(name,centerX+(m.actualBoundingBoxLeft-m.actualBoundingBoxRight)/2,centerY+(m.actualBoundingBoxAscent-m.actualBoundingBoxDescent)/2);
  }
  updateName();
  document.fonts.load('700 194px Kimpo').then(updateName).catch(updateName);
  function render(){
    if(!state.image)return;
    const pixels=drawPhoto(ui.crop);ui['zoom-value'].textContent=Math.round(state.zoom*100)+'%';ui['contrast-value'].textContent=Math.round(state.contrast*100)+'%';
    const r=cropRect(state.image.width,state.image.height,state.zoom,state.x,state.y),short=Math.floor(Math.min(r.width,r.height));
    ui.quality.textContent=short<920?'Low crop resolution: '+Math.round(r.width)+' × '+Math.round(r.height)+' px. A clearer photo is recommended.': 'Crop source: '+Math.round(r.width)+' × '+Math.round(r.height)+' px';
    clearTimeout(previewTimer);previewTimer=setTimeout(()=>renderArcs(ui.preview,pixels),60);
  }
  function reset(){
    state.zoom=state.contrast=1;state.x=state.y=.5;ui.zoom.value=ui.contrast.value='100';render();
  }
  async function decodePhoto(file){
    // Native decoder handles JPEG orientation and common static/animated inputs.
    try{return await createImageBitmap(file,{imageOrientation:'from-image'});}catch{}
    // Some browsers decode formats through <img> but not ImageBitmap.
    const url=URL.createObjectURL(file);
    try{
      const img=new Image();
      await new Promise((resolve,reject)=>{img.onload=resolve;img.onerror=reject;img.src=url;});
      if(img.naturalWidth*img.naturalHeight>60000000)throw new RangeError('Image exceeds 60 MP');
      const frame=document.createElement('canvas');
      frame.width=img.naturalWidth;frame.height=img.naturalHeight;
      frame.getContext('2d').drawImage(img,0,0);return frame;
    }finally{URL.revokeObjectURL(url);}
  }

  async function load(file){
    if(!file)return;showError();
    const loadId=++state.loadId;let bitmap;
    const supportedExtension=/\.(jpe?g|png|webp|avif|bmp|gif|heic|heif|tiff?)$/i;
    const supportedMime=/^image\/(jpeg|png|webp|avif|bmp|x-ms-bmp|gif|heic|heif|tiff)$/i;
    if(!supportedExtension.test(file.name)&&!supportedMime.test(file.type)){showError('Please select a photo such as JPG, JPEG, PNG or WebP.');return;}
    try{bitmap=await decodePhoto(file);}catch(e){
      if(loadId===state.loadId)showError(e instanceof RangeError?'This photo exceeds 60 megapixels. Please use a smaller file.':'This browser could not read the photo. Try exporting it as JPG or PNG.');
      return;
    }
    if(loadId!==state.loadId){bitmap.close?.();return;}
    if(bitmap.width*bitmap.height>60000000){bitmap.close?.();showError('This photo exceeds 60 megapixels. Please use a smaller file.');return;}
    state.image?.close?.();state.image=bitmap;state.fileName=file.name;
    ui.crop.hidden=false;ui['empty-upload'].hidden=true;ui['preview-empty'].hidden=true;
    for(const key of ['zoom','contrast','pet-name','reset','download'])ui[key].disabled=false;
    ui.source.textContent=file.name+' · '+bitmap.width+' × '+bitmap.height+' px';
    // Customer enters the exact name used on the production magnet.
    ui['pet-name'].value='';updateName();reset();
  }
  function setZoom(value){state.zoom=clamp(value,1,3);ui.zoom.value=String(Math.round(state.zoom*100));render();}
  ui.upload.addEventListener('click',()=>ui.file.click());ui['empty-upload'].addEventListener('click',()=>ui.file.click());
  ui.file.addEventListener('change',()=>{load(ui.file.files[0]);ui.file.value='';});
  const drop=ui['drop-zone'];
  for(const type of ['dragenter','dragover'])drop.addEventListener(type,e=>{e.preventDefault();drop.classList.add('dragover');});
  drop.addEventListener('dragleave',e=>{if(!drop.contains(e.relatedTarget))drop.classList.remove('dragover');});
  drop.addEventListener('drop',e=>{e.preventDefault();drop.classList.remove('dragover');load(e.dataTransfer.files[0]);});
  ui.zoom.addEventListener('input',()=>setZoom(Number(ui.zoom.value)/100));
  ui.contrast.addEventListener('input',()=>{state.contrast=Number(ui.contrast.value)/100;render();});
  ui['pet-name'].addEventListener('input',()=>{showError();updateName();});
  ui.reset.addEventListener('click',reset);
  let drag=null;
  ui.crop.addEventListener('pointerdown',e=>{
    if(!state.image||e.button!==0)return;
    ui.crop.setPointerCapture(e.pointerId);drag={id:e.pointerId,x:e.clientX,y:e.clientY};
  });
  ui.crop.addEventListener('pointermove',e=>{
    if(!drag||drag.id!==e.pointerId||!state.image)return;
    const b=ui.crop.getBoundingClientRect(),r=cropRect(state.image.width,state.image.height,state.zoom,state.x,state.y);
    const dx=(e.clientX-drag.x)*r.width/b.width,dy=(e.clientY-drag.y)*r.height/b.height;
    if(state.image.width-r.width>.001)state.x=clamp(state.x-dx/(state.image.width-r.width));
    if(state.image.height-r.height>.001)state.y=clamp(state.y-dy/(state.image.height-r.height));
    drag.x=e.clientX;drag.y=e.clientY;render();
  });
  for(const event of ['pointerup','pointercancel','lostpointercapture'])ui.crop.addEventListener(event,()=>{drag=null;});
  ui.crop.addEventListener('wheel',e=>{if(state.image){e.preventDefault();setZoom(state.zoom-e.deltaY*.002);}}, {passive:false});
  ui.crop.addEventListener('keydown',e=>{
    const moves={ArrowLeft:[.02,0],ArrowRight:[-.02,0],ArrowUp:[0,.02],ArrowDown:[0,-.02]};
    if(moves[e.key]&&state.image){e.preventDefault();state.x=clamp(state.x+moves[e.key][0]);state.y=clamp(state.y+moves[e.key][1]);render();}
  });
  ui.download.addEventListener('click',()=>{
    if(!state.image)return;showError();
    const input=ui['pet-name'].value.trim();
    if(!input){showError('Enter your pet’s name before downloading.');ui['pet-name'].focus();return;}
    // Keep the filename compatible with the existing production workflow.
    if(!/^[A-Za-z0-9][A-Za-z0-9 .'-]{0,31}$/.test(input)||/[. ]$/.test(input)){showError('Use up to 32 characters: English letters, numbers, spaces, periods, apostrophes or hyphens.');ui['pet-name'].focus();return;}
    const canvas=document.createElement('canvas');canvas.width=W*EXPORT_SCALE;canvas.height=H*EXPORT_SCALE;
    drawPhoto(canvas,true);
    canvas.toBlob(blob=>{
      if(!blob||blob.type!=='image/png'){showError('Could not export the PNG photo. Please try again.');return;}
      const href=URL.createObjectURL(blob),a=document.createElement('a');a.href=href;a.download=input+'.png';a.click();setTimeout(()=>URL.revokeObjectURL(href),3000);
    },'image/png');
  });
})();
