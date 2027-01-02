// Audio-driven, Canvas 2D cyberpunk visualization engine. No external assets.
// All modes use the real Web Audio spectrum and/or waveform when playing.
const TAU=Math.PI*2, clamp=(x,a=0,b=1)=>Math.max(a,Math.min(b,x));
const cyan='#56f5fa',pink='#ff4a9c',violet='#8b66ff',yellow='#e8fa72';
const color=(p,a=1)=>'hsla('+((178+158*p)%360)+',94%,66%,'+a+')';
const rand=n=>{const v=Math.sin(n*127.1+311.7)*43758.5453;return v-Math.floor(v)};
function line(c,x1,y1,x2,y2,stroke,width=1){c.strokeStyle=stroke;c.lineWidth=width;c.beginPath();c.moveTo(x1,y1);c.lineTo(x2,y2);c.stroke()}
function polygon(c,points,stroke,fill,width=1){c.beginPath();for(let i=0;i<points.length;i++)i?c.lineTo(...points[i]):c.moveTo(...points[i]);c.closePath();if(fill){c.fillStyle=fill;c.fill()}if(stroke){c.strokeStyle=stroke;c.lineWidth=width;c.stroke()}}
function glow(c,stroke,blur=10){c.shadowColor=stroke;c.shadowBlur=blur;c.strokeStyle=stroke}
function unglow(c){c.shadowBlur=0}
const spectrumBin=(i,n)=>Math.round(4+Math.pow(i/Math.max(n-1,1),2.25)*670);
function grid(c,w,h,t,bass,horizon=h*.58){
 const cx=w/2;
 for(let i=-10;i<=10;i++)line(c,cx+i*w*.035,horizon,cx+i*w*.175,h,'#45d8e53d');
 for(let i=0;i<16;i++){const q=(i/16+t*.17)%1,y=horizon+Math.pow(q,3)*(h-horizon);line(c,0,y,w,y,'rgba(255,64,151,'+(0.08+q*.38+bass*.12)+')')}
 line(c,0,horizon,w,horizon,'#ff4a9c88',1.3);
}
function backdrop(c,w,h,t,bass){
 const g=c.createRadialGradient(w*.5,h*.42,0,w*.5,h*.46,Math.max(w,h)*.72);
 g.addColorStop(0,'rgb('+Math.round(15+bass*12)+','+Math.round(22+bass*14)+','+Math.round(43+bass*22)+')');g.addColorStop(.5,'#100f25');g.addColorStop(1,'#060812');c.fillStyle=g;c.fillRect(0,0,w,h);
 c.fillStyle='#86c7fc45';for(let i=0;i<52;i++){const x=rand(i+17)*w,y=rand(i+66)*h*.74;c.globalAlpha=.3+.38*Math.sin(t*.5+i)**2;c.fillRect(x,y,i%8===0?2:1,i%8===0?2:1)}c.globalAlpha=1;
 // Fine HUD grid and corner brackets, intentionally unobtrusive.
 for(let i=1;i<8;i++)line(c,w*i/8,h*.12,w*i/8,h*.88,'#6f9bb709',.5);
 for(let i=1;i<5;i++)line(c,w*.07,h*i/5,w*.93,h*i/5,'#6f9bb70c',.5);
 const m=13,l=20;for(const [x,y,dx,dy] of [[m,m,1,1],[w-m,m,-1,1],[m,h-m,1,-1],[w-m,h-m,-1,-1]]){line(c,x,y,x+dx*l,y,'#56f5fa55');line(c,x,y,x,y+dy*l,'#56f5fa55')}
}
function city(c,w,h,t,f,bass){
 const cx=w/2,hor=h*.64;
 // Sun / atmosphere with segmented lines.
 const radius=Math.min(w*.17,h*.31),sy=h*.37;
 c.save();c.beginPath();c.arc(cx,sy,radius,0,TAU);c.clip();const g=c.createLinearGradient(0,sy-radius,0,sy+radius);g.addColorStop(0,'#ffd96c');g.addColorStop(.6,'#ff518f');g.addColorStop(1,'#bc47fc');c.globalAlpha=.65+bass*.2;c.fillStyle=g;c.fillRect(cx-radius,sy-radius,2*radius,2*radius);c.globalAlpha=1;
 for(let j=1;j<11;j++){const yy=sy-radius+j*radius*.21;c.fillStyle='#120c20';c.fillRect(cx-radius,yy,radius*2,1+j*.48)}c.restore();
 // Two layers of architecture, with real bass/high band amplitudes as rooftop power.
 for(let layer=0;layer<2;layer++){
  let x=-8,i=0,n=layer===0?31:23;
  while(x<w+12&&i<n){
   const bw=w/n*(.63+rand(i+layer*111)*.74),v=f(spectrumBin(i,n)),bh=h*((layer===0?.08:.13)+rand(i+72+layer*9)*.26+v*.13),base=hor-(layer===0?5:0),y=base-bh;
   c.fillStyle=layer===0?'#14172d':'#080b18';c.fillRect(x,y,bw-3,bh);
   const tint=i%3===0?pink:cyan;c.strokeStyle=layer===0?'#37537680':tint+'64';c.lineWidth=.7;c.strokeRect(x,y,bw-3,bh);
   if(layer===1){for(let yy=y+9;yy<base-6;yy+=8){for(let xx=x+4;xx<x+bw-6;xx+=7){if(rand(i*77+xx+yy)>.52){c.fillStyle=(i%3?cyan:pink)+(v>.45?'b8':'65');c.fillRect(xx,yy,2.6,2.8)}}}if(i%4===0){line(c,x+bw*.5,y,x+bw*.5,y-12-v*12,tint);c.fillStyle=tint;c.fillRect(x+bw*.5-1,y-12-v*12,2,2)}}
   x+=bw;i++;
  }
 }
 grid(c,w,h,t,bass,hor);
 // Thin mirrored equalizer running along the horizon.
 const n=62;for(let i=0;i<n;i++){const x=w*.06+i*w*.88/n,v=f(spectrumBin(i,n)),bh=3+v*h*.11;c.fillStyle=color(i/n,.8);c.fillRect(x,hor+4,w*.55/n,bh);c.globalAlpha=.2;c.fillRect(x,hor+bh+9,w*.55/n,bh*.45);c.globalAlpha=1}
}
function spectrum(c,w,h,t,f,peaks){
 const n=72,margin=w*.065,top=h*.15,bottom=h*.79,bar=(w-2*margin)/n;
 for(let i=0;i<6;i++){const y=top+(bottom-top)*i/5;line(c,margin,y,w-margin,y,'#6d8ba329');}
 for(let i=0;i<n;i++){const v=f(spectrumBin(i,n)),x=margin+i*bar,bh=4+v*(bottom-top);peaks[i]=Math.max(v,(peaks[i]||0)-.014);const g=c.createLinearGradient(0,bottom-bh,0,bottom);g.addColorStop(0,i>n*.65?pink:cyan);g.addColorStop(.55,color(i/n));g.addColorStop(1,'#3158af');c.fillStyle=g;c.fillRect(x,bottom-bh,Math.max(2,bar*.7),bh);
  c.fillStyle='#efffff';c.fillRect(x,bottom-3-peaks[i]*(bottom-top),Math.max(2,bar*.7),1.8);
  c.fillStyle=color(i/n,.13);c.fillRect(x,bottom+4,bar*.7,bh*.2);
 }
 for(const [label,x] of [['LOW',0],['MID',.45],['HIGH',.84]]){c.fillStyle='#8ca8b9';c.font='9px monospace';c.fillText(label,margin+(w-2*margin)*x,bottom+29)}
}
function waveMode(c,w,h,t,f,bass,wave){
 const mid=h*.5;
 for(let i=1;i<=7;i++)line(c,w*.06,h*i/8,w*.94,h*i/8,'#5ed9dd20',i===4?1.3:.7);
 for(let j=0;j<3;j++){const stroke=[cyan,pink,violet][j];c.beginPath();glow(c,stroke,j===0?10:5);c.lineWidth=j===0?2.2:1.1;c.globalAlpha=j===0?.94:.56;for(let i=0;i<=320;i++){const u=i/320,y=mid+wave(u)*(h*.32)*(1-j*.17)+Math.sin(u*TAU*(j+1)+t*1.4)*h*.02*j;const x=w*.06+u*w*.88;i?c.lineTo(x,y):c.moveTo(x,y)}c.stroke()}c.globalAlpha=1;unglow(c);
 for(let i=0;i<46;i++){const x=w*.06+i*w*.88/46,bh=f(spectrumBin(i,46))*h*.12;c.fillStyle=color(i/46,.45);c.fillRect(x,h*.83-bh,w*.012,bh)}
}
function aurora(c,w,h,t,f,bass){
 c.save();c.translate(w/2,h*.5);c.globalCompositeOperation='screen';const r=Math.min(w,h);
 for(let j=0;j<28;j++){c.beginPath();c.lineWidth=j%7===0?1.7:.95;c.strokeStyle=color(j/32,.17+(j%7===0?.32:0));for(let i=0;i<=200;i++){const a=i/200*TAU,p=r*(.22+.034*Math.sin(a*5+t*1.1+j*.12)+.046*Math.cos(a*3-t*.7+j*.17)+.12*f(spectrumBin(Math.round((1-Math.cos(a))*100),200)));const x=Math.cos(a)*p*(1.52+j*.009)+Math.sin(a*2+t)*j*1.05,y=Math.sin(a)*p*.88+Math.cos(a*3-t*.8)*j*.75;i?c.lineTo(x,y):c.moveTo(x,y)}c.closePath();c.stroke()}c.restore();
}
function tunnel(c,w,h,t,f,bass){
 const cx=w/2,cy=h*.48,r=Math.min(w,h)*.94;
 for(let j=23;j>=0;j--){const q=(j/24+t*.17)%1,s=.045+q*q*1.18,rot=t*.26+q*.8,b=f(spectrumBin(j,24)),pts=[];
  for(let k=0;k<8;k++){const a=k/8*TAU+rot;pts.push([cx+Math.cos(a)*r*s*1.43,cy+Math.sin(a)*r*s*.84])}
  polygon(c,pts,color(q,.15+q*.7),null,.8+q*2+b*2);
  if(j%3===0){for(const [x,y] of pts){c.fillStyle=color(q,.65);c.fillRect(x-1,y-1,2+b*2,2+b*2)}}
 }
 const rays=8;for(let k=0;k<rays;k++){const a=k/rays*TAU+t*.26;line(c,cx+Math.cos(a)*14,cy+Math.sin(a)*10,cx+Math.cos(a+.6)*w,cy+Math.sin(a+.6)*h,'#55d3ee28')}
}
function digitalRain(c,w,h,t,f,bass){
 const n=Math.ceil(w/17),row=17;
 c.font='11px monospace';
 for(let i=0;i<n;i++){const v=f(spectrumBin(i,n)),head=((t*(.5+rand(i)*.6+v*1.5)+rand(i+10)*15)*row*3)%(h+row*13)-row*2;
  for(let j=0;j<12;j++){const y=head-j*row;if(y<0||y>h)continue;const glyph='01ABDEFHJKMPQRTXYZ#$%+×'[Math.floor(rand(Math.floor(t*4)+i*83+j*19)*23)%23];c.fillStyle=j===0?'#efffff':color((i%4)/4,(12-j)/12*(.24+v*.5));c.fillText(glyph||'0',i*17+3,y)}
 }
 const mid=h*.82;for(let i=0;i<64;i++){c.fillStyle=color(i/64,.55);c.fillRect(w*.06+i*w*.88/64,mid,w*.008,3+f(spectrumBin(i,64))*h*.12)}
}
function radar(c,w,h,t,f,bass){
 const cx=w/2,cy=h*.5,r=Math.min(w,h)*.38,angle=t*.55;
 for(let j=1;j<=4;j++){c.strokeStyle='#75e5e93a';c.lineWidth=.8;c.beginPath();c.arc(cx,cy,r*j/4,0,TAU);c.stroke()}
 for(let i=0;i<12;i++){const a=TAU*i/12;line(c,cx,cy,cx+Math.cos(a)*r,cy+Math.sin(a)*r,'#75e5e923');line(c,cx+Math.cos(a)*r,cy+Math.sin(a)*r,cx+Math.cos(a)*(r+7),cy+Math.sin(a)*(r+7),'#75e5e978')}
 c.save();c.translate(cx,cy);for(let i=0;i<24;i++){c.fillStyle='rgba(93,255,242,'+(24-i)/24*.023+')';c.beginPath();c.moveTo(0,0);c.arc(0,0,r,angle-i*.025,angle-i*.025+.028);c.closePath();c.fill()}line(c,0,0,Math.cos(angle)*r,Math.sin(angle)*r,cyan,2);
 for(let i=0;i<112;i++){const a=i/112*TAU,v=f(spectrumBin(i,112)),len=4+v*r*.38;line(c,Math.cos(a)*(r*.65),Math.sin(a)*(r*.65),Math.cos(a)*(r*.65+len),Math.sin(a)*(r*.65+len),color(i/112,.73),1.55)}
 for(let j=0;j<20;j++){const a=rand(j+3)*TAU+t*.08,v=f(j*13),q=r*(.18+rand(j+6)*.64);c.fillStyle=j%3===0?pink:cyan;c.globalAlpha=.24+v*.76;c.beginPath();c.arc(Math.cos(a)*q,Math.sin(a)*q,1.7+v*3,0,TAU);c.fill()}c.restore();
}
function particles(c,w,h,t,f,bass){
 const cx=w/2,cy=h*.5,r=Math.min(w,h)*.45;
 const points=[];
 for(let i=0;i<110;i++){const a=rand(i+1)*TAU+t*(.12+rand(i+2)*.12),q=(.12+rand(i+31)*.91)*r*(1+bass*.3),z=Math.sin(a*2+t+rand(i)*TAU),v=f(spectrumBin(i,110));points.push([cx+Math.cos(a)*q*1.5,cy+Math.sin(a)*q*.83+z*h*.08,v]);}
 for(let i=0;i<points.length;i++)for(let j=i+1;j<points.length;j++){const [x,y,v]=points[i],[x2,y2]=points[j],d=(x-x2)**2+(y-y2)**2;if(d<(w*.105)**2&&j-i<25)line(c,x,y,x2,y2,color(i/points.length,.07+v*.17),.7)}
 for(let i=0;i<points.length;i++){const [x,y,v]=points[i];c.fillStyle=color(i/points.length,.45+v*.55);c.beginPath();c.arc(x,y,1+v*3,0,TAU);c.fill()}
 c.strokeStyle='#56f5fa99';c.beginPath();c.arc(cx,cy,9+bass*20,0,TAU);c.stroke();
}
function pulseGrid(c,w,h,t,f,bass){
 grid(c,w,h,t,bass,h*.36);
 const cx=w/2,hor=h*.39;
 for(let row=0;row<10;row++){
  const q=(row/10+t*.11)%1,depth=.12+q*q;for(let col=-8;col<=8;col++){
   const x=cx+col*w*.07*depth*1.9,y=hor+q*q*h*.55,v=f(spectrumBin(col+8+row,28)),bh=(v+.04)*h*.23*depth,bw=w*.04*depth;
   const tint=color((col+8)/16,.75);polygon(c,[[x-bw,y],[x-bw,y-bh],[x+bw,y-bh],[x+bw,y]],tint,'#142034ba',.8);
   polygon(c,[[x-bw,y-bh],[x-bw+bw*.6,y-bh-4*depth],[x+bw+bw*.6,y-bh-4*depth],[x+bw,y-bh]],tint,color((col+8)/16,.25));
   polygon(c,[[x+bw,y],[x+bw,y-bh],[x+bw+bw*.6,y-bh-4*depth],[x+bw+bw*.6,y-4*depth]],tint,'#121a31aa');
  }
 }
}
function spectrogram(c,w,h,t,f,buffer){
 const b=buffer.getContext('2d'),bw=buffer.width,bh=buffer.height;
 b.drawImage(buffer,1,0,bw-1,bh,0,0,bw-1,bh);
 for(let y=0;y<bh;y++){const v=f(spectrumBin(bh-1-y,bh)),hue=245-v*115;b.fillStyle='hsl('+hue+',95%,'+(5+v*65)+'%)';b.fillRect(bw-1,y,1,1)}
 c.imageSmoothingEnabled=false;c.drawImage(buffer,w*.055,h*.15,w*.89,h*.69);c.imageSmoothingEnabled=true;
 for(let y=0;y<=6;y++){const yy=h*.15+y*h*.69/6;line(c,w*.055,yy,w*.945,yy,'#a6d6ec38')}
 for(let i=0;i<8;i++)line(c,w*.055+i*w*.89/8,h*.15,w*.055+i*w*.89/8,h*.84,'#a6d6ec2b');
 c.fillStyle='#c4e3f1';c.font='9px monospace';c.fillText('HIGH',w*.06,h*.13);c.fillText('LOW',w*.06,h*.88);c.fillText('LIVE →',w*.85,h*.88);
}
export function createVisualizer({canvas,mode,isPlaying,getAnalyser,batterySaver=()=>false,onBands=()=>{}}){
 const c=canvas.getContext('2d');if(!c)return {destroy(){}};
 const buffer=document.createElement('canvas');buffer.width=256;buffer.height=100;
 const peaks=new Float32Array(72);let freq,wav,analyser,raf,last=0,time=0,frames=0,prevMode='';
 const motion=matchMedia('(prefers-reduced-motion: reduce)');
 function frame(now){
  raf=requestAnimationFrame(frame);
  if(!canvas.clientWidth||!canvas.clientHeight||document.hidden){last=now;return}
  const playing=isPlaying(),reduced=motion.matches,interval=reduced?100:batterySaver()?1000/15:playing?1000/45:1000/24;
  if(now-last<interval)return;
  const dt=last?Math.min((now-last)/1000,.1):0;last=now;time+=dt*(reduced?.18:playing?1:.35);
  const w=canvas.clientWidth,h=canvas.clientHeight,dpr=Math.min(devicePixelRatio||1,batterySaver()?1:1.75);
  const pw=Math.round(w*dpr),ph=Math.round(h*dpr);
  if(canvas.width!==pw||canvas.height!==ph){canvas.width=pw;canvas.height=ph}
  c.setTransform(dpr,0,0,dpr,0,0);
  const a=getAnalyser();
  if(a!==analyser){analyser=a;if(a){freq=new Uint8Array(a.frequencyBinCount);wav=new Uint8Array(a.fftSize)}}
  if(analyser&&playing){analyser.getByteFrequencyData(freq);analyser.getByteTimeDomainData(wav)}
  const real=!!(analyser&&playing),f=i=>real?freq[Math.min(freq.length-1,Math.max(0,Math.round(i)))]/255:.075+.065*(.5+.5*Math.sin(time*2.3+i*.12)),wave=u=>real?(wav[Math.min(wav.length-1,Math.floor(u*wav.length))]-128)/128:.27*Math.sin(u*TAU*3+time*2)*Math.sin(u*Math.PI);
  const mean=(lo,hi)=>{if(!real)return 0;let s=0,n=0;const start=Math.min(freq.length,lo),end=Math.min(freq.length,hi);for(let i=start;i<end;i++){s+=f(i);n++}return n?s/n:0};
  const bass=real?mean(1,18):.05;
  if(++frames%3===0)onBands(mean(1,20),mean(20,160),mean(160,700),playing);
  const m=mode();if(m!==prevMode){peaks.fill(0);buffer.getContext('2d').clearRect(0,0,buffer.width,buffer.height);prevMode=m}
  backdrop(c,w,h,time,bass);
  switch(m){case 'spectrum':spectrum(c,w,h,time,f,peaks);break;case 'wave':waveMode(c,w,h,time,f,bass,wave);break;case 'aurora':aurora(c,w,h,time,f,bass);break;case 'tunnel':tunnel(c,w,h,time,f,bass);break;case 'matrix':digitalRain(c,w,h,time,f,bass);break;case 'radar':radar(c,w,h,time,f,bass);break;case 'particles':particles(c,w,h,time,f,bass);break;case 'spectrogram':spectrogram(c,w,h,time,f,buffer);break;case 'grid':pulseGrid(c,w,h,time,f,bass);break;default:city(c,w,h,time,f,bass)}
 }
 raf=requestAnimationFrame(frame);
 return {destroy(){cancelAnimationFrame(raf)}};
}
