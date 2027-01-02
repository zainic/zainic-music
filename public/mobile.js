// Install flow does not simulate a native permission prompt. Show the actual
// browser prompt when available; otherwise show platform-specific instructions.
export function setupInstall({button,status,dialog,close,ios,android,desktop}){
 const standalone=matchMedia('(display-mode: standalone)');
 const apple=/iPad|iPhone|iPod/.test(navigator.userAgent) ||
   (navigator.platform==='MacIntel' && navigator.maxTouchPoints>1);
 const mobileAndroid=/Android/i.test(navigator.userAgent);
 let promptEvent;
 const installed=()=>standalone.matches || navigator.standalone===true;
 function update(){
  button.disabled=installed();
  button.textContent=installed()?'Installed':'Install Zainic-Music';
  status.textContent=installed()?'You are using the installed app.':
    promptEvent?'Install directly on this device.':'Install from your browser without an app store.';
 }
 window.addEventListener('beforeinstallprompt',event=>{event.preventDefault();promptEvent=event;update()});
 window.addEventListener('appinstalled',()=>{promptEvent=null;update();if(dialog.open)dialog.close()});
 standalone.addEventListener?.('change',update);
 close.onclick=()=>dialog.close();
 button.onclick=async()=>{
  if(installed())return;
  if(promptEvent){
   const event=promptEvent;promptEvent=null;update();
   try{await event.prompt();const choice=await event.userChoice;if(choice.outcome==='accepted'){status.textContent='Installation requested. Check your home screen.';return}}catch{}
  }
  ios.hidden=!apple;android.hidden=!mobileAndroid;desktop.hidden=apple||mobileAndroid;
  if(!dialog.open)dialog.showModal();
 };
 update();
 if('serviceWorker' in navigator && window.isSecureContext){
  navigator.serviceWorker.register('/sw.js',{scope:'/',updateViaCache:'none'}).catch(()=>{status.textContent='App install setup unavailable. Try refreshing the page.'});
 }
}
