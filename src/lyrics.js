export function parseLyrics(text, format='json') {
  function stamp(s) {
    s=String(s).trim();
    if(!/^(?:\d+:){0,2}\d+(?:\.\d+)?$/.test(s)) throw Error(`Invalid timestamp: ${s}`);
    const parts=s.split(':').map(Number);
    if(parts.slice(1).some(n=>n>=60)) throw Error(`Invalid timestamp: ${s}`);
    const t=parts.reduce((a,b)=>a*60+b,0);
    if(!Number.isFinite(t)||t>86400) throw Error('Timestamp out of range');
    return t;
  }
  let pairs;
  if(format==='json'||text.trim().startsWith('{')) {
    const obj=JSON.parse(text);
    if(!obj||Array.isArray(obj)||typeof obj!=='object') throw Error('Expected a timestamp-to-lyric object');
    pairs=Object.entries(obj);
  } else {
    pairs=[];
    for(const line of text.replace(/^\uFEFF/,'').split(/\r?\n/)) {
      if(!line.trim()||/^\[(?:ar|al|ti|by|offset|length):/i.test(line)) continue;
      const m=line.match(/^((?:\[[\d:.]+\])+)[ \t]*(.*)$/);
      if(!m) throw Error(`Invalid TXT/LRC line: ${line.slice(0,80)}`);
      for(const s of m[1].matchAll(/\[([^\]]+)\]/g)) pairs.push([s[1],m[2]]);
    }
  }
  if(!pairs.length||pairs.length>10000) throw Error('Lyrics must contain 1–10000 lines');
  const rows=new Map();
  for(const [s,line] of pairs){if(typeof line!=='string'||line.length>4000) throw Error('Each lyric must be a string of up to 4000 characters');rows.set(stamp(s),line)}
  return [...rows].sort((a,b)=>a[0]-b[0]).map(([time,text])=>({time,text}));
}
