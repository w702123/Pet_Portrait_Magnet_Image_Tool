(() => {
  'use strict';
  const W = 1361, H = W, MM = W / 68, EXPORT_SIZE = 2720;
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
      const radius=(((pass<m?lo:hi)-1)/2);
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

  // V16 general photo pipeline. The 68 mm grid includes both endpoints.
  function toneField(pixels,w,h) {
    const gray=new Float32Array(w*h), d=pixels.data;
    for(let i=0,p=0;i<gray.length;i++,p+=4)
      gray[i]=Math.round(.299*d[p]+.587*d[p+1]+.114*d[p+2]);
    const soft=blur(gray,w,h,4), hist=new Uint32Array(256);
    for(const value of soft)hist[Math.round(value)]++;
    function percentile(q){
      let count=0;
      for(let i=0;i<256;i++)if((count+=hist[i])>q*(gray.length-1))return i;
      return 255;
    }
    const low=percentile(.015),high=percentile(.985),span=high-low;
    if(span<9)return {span};
    const black=Math.max(0,low-4),white=Math.min(255,high+4);
    const mid=blur(gray,w,h,20),wide=blur(gray,w,h,64);
    for(let i=0;i<gray.length;i++){
      const a=soft[i];
      const v=clamp((a+.65*(a-mid[i])+.45*(a-wide[i])-black)/(white-black));
      gray[i]=v*v*(3-2*v);
    }
    return {span,tone:gray};
  }

  // Coordinates are relative to the photo, in millimetres.
  function arcChain(field,w,h) {
    const pitch=.78, side=67.5, A=72, B=26;
    const first=Math.hypot(A,B),last=Math.hypot(A+side,B+side);
    const count=Math.floor((last-first-.55)/pitch)+1;
    const points=[];
    for(let j=0;j<count;j++){
      const r=(first+last-(count-1)*pitch)/2+j*pitch;
      const lo=Math.max(Math.asin(B/r),Math.acos(Math.min(1,(A+side)/r)));
      const hi=Math.min(Math.acos(A/r),Math.asin(Math.min(1,(B+side)/r)));
      const n=Math.ceil((hi-lo)*r/.21),arc=[],raw=[];
      for(let i=0;i<=n;i++){
        const t=lo+(hi-lo)*i/n,x=r*Math.cos(t)-A,y=r*Math.sin(t)-B;
        const index=Math.round((y+.25)*(h-1)/68)*w+Math.round((x+.25)*(w-1)/68);
        raw.push(.28+.23*(1-field.tone[index]));
        arc.push([x+.25,y+.25]);
      }
      for(let i=0;i<=n;i++){
        const [x,y]=arc[i];
        let width=raw[i];
        if(i>0&&i<n&&(width-raw[i-1])*(width-raw[i+1])>0){
          const local=(raw[i-1]+raw[i+1])/2;
          width=local+clamp(width-local,-.024,.024);
        }
        const edge=Math.min(x,y,68-x,68-y)-.25;
        arc[i].push(Math.max(width,.345-.065*clamp(edge/.85)));
      }
      if(j%2)arc.reverse();
      if(j)joinTurn(points,arc);
      points.push(...arc);
    }
    return points;
  }

  function joinTurn(points,arc){
    const k=Math.min(2,points.length-1,arc.length-1);
    const a=points[points.length-1-k],b=points[points.length-1],c=arc[0],d=arc[k];
    const distance=(p,q)=>Math.hypot(p[0]-q[0],p[1]-q[1]);
    const trim=Math.min(.40,.46*distance(b,c));
    const toward=(p,q)=>{
      const t=Math.min(.94,trim/distance(p,q));
      return [p[0]+t*(q[0]-p[0]),p[1]+t*(q[1]-p[1])];
    };
    points.length-=k;
    function bend(start,center,end,offset){
      for(let i=0;i<=5;i++){
        const t=i/5;
        const xy=[0,1].map(axis=>(1-t)**2*start[axis]+2*t*(1-t)*center[axis]+t*t*end[axis]);
        points.push([...xy,clamp(a[2]+(d[2]-a[2])*(offset+i)/11,.345,.455)]);
      }
    }
    bend(toward(b,a),b,toward(b,c),0);
    bend(toward(c,b),c,toward(c,d),6);
    arc.splice(0,k);
  }

  function renderArcs(canvas,pixels){
    const w=canvas.width,h=canvas.height,ctx=canvas.getContext('2d');
    const field=toneField(pixels,w,h);
    state.invalid=field.span<9;
    if(state.invalid){
      ctx.clearRect(0,0,w,h);
      ui.quality.textContent='Too little tonal detail. Try a clearer photo or crop closer.';
      return;
    }
    if(field.span<64)
      ui.quality.textContent+=' · Check detail and lighting around the eyes.';
    const pts=arcChain(field,w,h);
    const norm=(a,b)=>{const n=Math.hypot(a,b)||1;return [a/n,b/n];};
    const dirs=pts.slice(1).map(([x,y],i)=>norm(x-pts[i][0],y-pts[i][1]));
    const sides=[[],[]];
    for(let i=0;i<pts.length;i++){
      const [x,y,width]=pts[i],a=dirs[Math.max(0,i-1)],b=dirs[Math.min(i,dirs.length-1)];
      const [dx,dy]=norm(a[0]+b[0],a[1]+b[1]);
      const r=i===0||i===pts.length-1 ? width/2 : (pts[i-1][2]+2*width+pts[i+1][2])/8;
      sides[0].push([(x-dy*r)*MM,(y+dx*r)*MM]);
      sides[1].push([(x+dy*r)*MM,(y-dx*r)*MM]);
    }
    ctx.fillStyle='#fff';ctx.fillRect(0,0,w,h);ctx.fillStyle='#0f0f0f';
    // Overlap one segment to avoid antialiased seams between short fills.
    for(let start=0;start<pts.length-1;start+=256){
      const end=Math.min(start+257,pts.length-1);
      ctx.beginPath();ctx.moveTo(...sides[0][start]);
      for(let i=start+1;i<=end;i++)ctx.lineTo(...sides[0][i]);
      for(let i=end;i>=start;i--)ctx.lineTo(...sides[1][i]);
      ctx.closePath();ctx.fill();
    }
    for(const pt of [pts[0],pts[pts.length-1]]){
      ctx.beginPath();ctx.arc(pt[0]*MM,pt[1]*MM,pt[2]*MM/2,0,Math.PI*2);ctx.fill();
    }
  }

  // Expose pure geometry and tonal functions for local regression tests only.
  if(typeof module !== 'undefined' && module.exports){module.exports={cropRect,contrastTable,blur,toneField,arcChain};return;}

  let previewTimer;
  function showError(message=''){ui.error.textContent=message;ui.error.hidden=!message;}
  function updateName(){
    const name=ui['pet-name'].value.trim()||'Your pet', canvas=ui['name-preview'];
    canvas.setAttribute('aria-label',name);
    const ctx=canvas.getContext('2d'), scale=20, centerX=canvas.width/2;
    const centerY=8.65*scale;
    let size=7*scale/.72;
    ctx.textAlign='left';ctx.textBaseline='alphabetic';
    const gap=.75*scale, glyphs=[];
    let width,ascent,descent;
    for(let attempt=0;attempt<8;attempt++){
      ctx.font='700 '+size+'px Kimpo, sans-serif';
      glyphs.length=0;
      let x=0,ink=0;
      ascent=descent=-Infinity;
      for(const ch of name){
        if(ch===' '){x+=1.35*scale;continue;}
        const m=ctx.measureText(ch),w=m.actualBoundingBoxLeft+m.actualBoundingBoxRight;
        glyphs.push([ch,x+m.actualBoundingBoxLeft]);
        ascent=Math.max(ascent,m.actualBoundingBoxAscent);
        descent=Math.max(descent,m.actualBoundingBoxDescent);
        ink+=w;x+=w+gap;
      }
      width=x-gap;
      if(width<=44*scale&&ascent+descent<=8.5*scale)break;
      size*=Math.max(.01,Math.min(.99,(44*scale-width+ink)/Math.max(1,ink),8.5*scale/(ascent+descent)));
    }
    ctx.clearRect(0,0,canvas.width,canvas.height);ctx.fillStyle='#0f0f0f';
    for(const [ch,x] of glyphs)ctx.fillText(ch,centerX-width/2+x,centerY+(ascent-descent)/2);
    return size>=5*scale && width<=44*scale && ascent+descent<=8.5*scale;
  }
  updateName();
  document.fonts.load('700 194px Kimpo').then(updateName).catch(updateName);
  function render(){
    if(!state.image)return;
    const pixels=drawPhoto(ui.crop);ui['zoom-value'].textContent=Math.round(state.zoom*100)+'%';ui['contrast-value'].textContent=Math.round(state.contrast*100)+'%';
    const r=cropRect(state.image.width,state.image.height,state.zoom,state.x,state.y),short=Math.floor(Math.min(r.width,r.height));
    ui.quality.textContent=short<1360?'Low crop resolution: '+Math.round(r.width)+' × '+Math.round(r.height)+' px. A clearer photo is recommended.': 'Crop source: '+Math.round(r.width)+' × '+Math.round(r.height)+' px';
    clearTimeout(previewTimer);state.invalid=null;
    previewTimer=setTimeout(()=>renderArcs(ui.preview,pixels),60);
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
    if(state.invalid===null){
      clearTimeout(previewTimer);
      renderArcs(ui.preview,drawPhoto(ui.crop));
    }
    if(state.invalid){showError('Choose a photo with more tonal detail.');return;}
    const input=ui['pet-name'].value.trim();
    if(!input){showError('Enter your pet’s name before downloading.');ui['pet-name'].focus();return;}
    if(!updateName()){showError('Name too long for clear lettering. Use a shorter name.');return;}
    // Keep the filename compatible with the existing production workflow.
    if(!/^[A-Za-z0-9][A-Za-z0-9 .'-]{0,31}$/.test(input)||/[. ]$/.test(input)){showError('Use up to 32 characters: English letters, numbers, spaces, periods, apostrophes or hyphens.');ui['pet-name'].focus();return;}
    const canvas=document.createElement('canvas');canvas.width=EXPORT_SIZE;canvas.height=EXPORT_SIZE;
    drawPhoto(canvas,true);
    canvas.toBlob(blob=>{
      if(!blob||blob.type!=='image/png'){showError('Could not export the PNG photo. Please try again.');return;}
      const href=URL.createObjectURL(blob),a=document.createElement('a');a.href=href;a.download=input+'.png';a.click();setTimeout(()=>URL.revokeObjectURL(href),3000);
    },'image/png');
  });
})();
