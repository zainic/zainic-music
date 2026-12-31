// Deterministic, original geometric album art. No artwork service, tracking,
// copyrighted album cover downloads, or external requests.
export function hashArt(id){
 let h=2166136261;
 for(const c of String(id||'zainic')){h^=c.codePointAt(0);h=Math.imul(h,16777619)}
 // Avalanche adjacent IDs, so even similarly named tracks vary.
 h^=h>>>16;h=Math.imul(h,0x85ebca6b);h^=h>>>13;
 h=Math.imul(h,0xc2b2ae35);h^=h>>>16;
 return h>>>0;
}
export function artVariant(id){
 const h=hashArt(id);
 return {shape:(h>>>8)%12,palette:(h>>>19)%8};
}
export function setArt(element,id){
 const {shape,palette}=artVariant(id);
 element.dataset.shape=String(shape);element.dataset.palette=String(palette);
}
