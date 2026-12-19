const $=id=>document.getElementById(id);
const V=$("view"),ov=$("ov"),big=$("big"),flash=$("flash"),reveal=$("reveal"),toast=$("toast");
const CONF_COLORS=["#ff4d5a","#3ddc84","#ffd35a","#ffffff","#6ec6ff"];
const DEF={snow:true,lights:true,count:true};
const KEY="yk-oyun";

let DATA=null,ITEMS=[],BY={},RAR={},CASE={name:"Kasa",price:25};
let S={bal:200,inv:[],set:{...DEF}};   // inv: eşya id listesi
let cur="ana",busy=false,canClose=false,timers=[],tt;
let nextPrize=null,runSeq=0,cacheBox=null;
const videoCache=new Map(),videoPending=new Map();
const thumbCache=new Map(),thumbPending=new Map();

try{
  const r=JSON.parse(localStorage.getItem(KEY)||"null");
  if(r&&typeof r.bal==="number"){S.bal=r.bal;S.inv=Array.isArray(r.inv)?r.inv:[];S.set={...DEF,...(r.set||{})}}
}catch(e){}
const save=()=>{try{localStorage.setItem(KEY,JSON.stringify(S))}catch(e){}};
const later=(fn,ms)=>timers.push(setTimeout(fn,ms));
const money=n=>n.toLocaleString("tr-TR");
const setBal=()=>{$("bal").textContent=money(S.bal)};
const esc=s=>String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
function msg(m){toast.textContent=m;toast.classList.add("on");clearTimeout(tt);tt=setTimeout(()=>toast.classList.remove("on"),2200)}
function applySet(){
  document.body.classList.toggle("no-snow",!S.set.snow);
  document.body.classList.toggle("no-lights",!S.set.lights);
  document.body.classList.toggle("no-count",!S.set.count);
}

/* ---------- kalıcı küçük resim önbelleği (IndexedDB + localStorage yedek) ---------- */
const THUMB_DB="yk-thumbs",THUMB_STORE="frames",THUMB_PREFIX="yk-th:";
let thumbDbP=null;
function openThumbDb(){
  if(thumbDbP)return thumbDbP;
  thumbDbP=new Promise(res=>{
    if(!("indexedDB" in window)){res(null);return}
    try{
      const req=indexedDB.open(THUMB_DB,1);
      req.onupgradeneeded=()=>{
        const db=req.result;
        if(!db.objectStoreNames.contains(THUMB_STORE))db.createObjectStore(THUMB_STORE);
      };
      req.onsuccess=()=>res(req.result);
      req.onerror=()=>res(null);
    }catch(e){res(null)}
  });
  return thumbDbP;
}
async function readAllSavedThumbs(){
  const db=await openThumbDb();
  if(db){
    await new Promise(res=>{
      try{
        const tx=db.transaction(THUMB_STORE,"readonly");
        const req=tx.objectStore(THUMB_STORE).openCursor();
        req.onsuccess=()=>{
          const c=req.result;
          if(!c){res();return}
          if(typeof c.value==="string"&&c.value.startsWith("data:image/")){
            thumbCache.set(String(c.key),c.value);
          }
          c.continue();
        };
        req.onerror=()=>res();
      }catch(e){res()}
    });
  }
  try{
    for(let i=0;i<localStorage.length;i++){
      const k=localStorage.key(i);
      if(k&&k.startsWith(THUMB_PREFIX)){
        const src=k.slice(THUMB_PREFIX.length);
        const val=localStorage.getItem(k);
        if(val&&val.startsWith("data:image/")&&!thumbCache.has(src))thumbCache.set(src,val);
      }
    }
  }catch(e){}
}
async function saveThumb(src,dataUrl){
  if(!dataUrl||!dataUrl.startsWith("data:image/"))return;
  const db=await openThumbDb();
  if(db){
    try{
      await new Promise(res=>{
        const tx=db.transaction(THUMB_STORE,"readwrite");
        tx.objectStore(THUMB_STORE).put(dataUrl,src);
        tx.oncomplete=res;tx.onerror=res;
      });
      return;
    }catch(e){}
  }
  try{localStorage.setItem(THUMB_PREFIX+src,dataUrl)}catch(e){}
}

/* ---------- başlangıç yükleme ekranı (HTML/CSS değişikliği gerekmez) ---------- */
let loaderEl=null,loaderTitle=null,loaderBar=null,loaderText=null,loaderSkip=null;
function showLoader(title,onSkip){
  if(!loaderEl){
    loaderEl=document.createElement("div");
    loaderEl.style.cssText="position:fixed;inset:0;z-index:99999;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;background:#0e1420;color:#fff;font-family:system-ui,-apple-system,sans-serif;padding:24px;text-align:center";
    loaderTitle=document.createElement("div");
    loaderTitle.style.cssText="font-size:18px;font-weight:700";
    const track=document.createElement("div");
    track.style.cssText="width:min(320px,82vw);height:8px;border-radius:999px;background:rgba(255,255,255,.15);overflow:hidden";
    loaderBar=document.createElement("div");
    loaderBar.style.cssText="width:0%;height:100%;background:#3ddc84;transition:width .18s ease";
    track.appendChild(loaderBar);
    loaderText=document.createElement("div");
    loaderText.style.cssText="font-size:13px;opacity:.8";
    loaderSkip=document.createElement("button");
    loaderSkip.type="button";
    loaderSkip.textContent="Beklemeden başla";
    loaderSkip.style.cssText="margin-top:8px;padding:8px 14px;border-radius:10px;border:1px solid rgba(255,255,255,.25);background:transparent;color:#fff;cursor:pointer;font-size:13px;display:none";
    loaderEl.append(loaderTitle,track,loaderText,loaderSkip);
    document.body.appendChild(loaderEl);
  }
  loaderTitle.textContent=title;
  if(onSkip){
    loaderSkip.style.display="inline-block";
    loaderSkip.onclick=onSkip;
  }else{
    loaderSkip.style.display="none";
    loaderSkip.onclick=null;
  }
}
function updateLoader(done,total){
  if(!loaderEl)return;
  const pct=total>0?Math.round((done/total)*100):100;
  loaderBar.style.width=pct+"%";
  loaderText.textContent=total>0?`${done} / ${total} (${pct}%)`:"";
}
function hideLoader(){
  if(loaderEl){loaderEl.remove();loaderEl=loaderTitle=loaderBar=loaderText=loaderSkip=null}
}

/* ---------- görsel: URL varsa resim, yüklenemezse emoji ---------- */
function pic(it){
  const f=esc(it.emoji||"🎁");
  if(!it.image)return f;
  return `<img src="${esc(it.image)}" alt="" draggable="false" data-f="${f}" onerror="this.replaceWith(document.createTextNode(this.dataset.f))">`;
}

/* önizleme resmi: image alanı > videodan yakalanan kare > emoji (video etiketi oluşturulmaz) */
function thumb(it){
  if(it.image)return `<img class="th" src="${esc(it.image)}" alt="" draggable="false" data-f="${esc(it.emoji||"🎬")}" onerror="this.replaceWith(document.createTextNode(this.dataset.f))">`;
  if(it._thumb)return `<img class="th" src="${esc(it._thumb)}" alt="" draggable="false">`;
  if(it.video)return `<div class="ic" data-thumb-src="${esc(it.video)}">${esc(it.emoji||"🎬")}</div>`;
  return `<div class="ic">${pic(it)}</div>`;
}
function makeThumbImg(url){
  const img=document.createElement("img");
  img.className="th";
  img.src=url;
  img.alt="";
  img.draggable=false;
  return img;
}
function applyThumbToDom(src,url){
  if(!url)return;
  document.querySelectorAll("[data-thumb-src]").forEach(el=>{
    if(el.dataset.thumbSrc===src)el.replaceWith(makeThumbImg(url));
  });
}
function decodeDataUrl(url){
  if(!url)return Promise.resolve();
  return new Promise(res=>{
    const img=new Image();
    img.src=url;
    if(img.decode)img.decode().catch(()=>{}).finally(res);
    else{img.onload=res;img.onerror=res}
  });
}
function preloadStaticImage(url){
  return new Promise(res=>{
    const img=new Image();
    img.decoding="async";
    let done=false;
    const fin=()=>{if(done)return;done=true;clearTimeout(t);res()};
    const t=setTimeout(fin,5000);
    img.onload=()=>{
      if(img.decode)img.decode().catch(()=>{}).finally(fin);
      else fin();
    };
    img.onerror=fin;
    img.src=url;
  });
}

/* ---------- hızlı kare çıkarma: ilk kare + gerekirse tek siyah-kare yedeği ---------- */
function extractFrameFromSrc(src,useCors,timeoutMs=6000){
  return new Promise(resolve=>{
    const v=document.createElement("video");
    if(useCors)v.crossOrigin="anonymous";
    v.muted=true;
    v.playsInline=true;
    v.setAttribute("playsinline","");
    v.preload="metadata";

    let settled=false,seekTimer=null,phase="init";
    let bestCanvas=null,bestScore=-1;
    const totalTimer=setTimeout(()=>finalizeBest(),timeoutMs);

    const cleanup=()=>{
      clearTimeout(totalTimer);
      clearTimeout(seekTimer);
      v.onloadedmetadata=v.onloadeddata=v.onseeked=v.onerror=null;
      v.removeAttribute("src");
      try{v.load()}catch(e){}
    };
    const finish=(dataUrl,tainted=false)=>{
      if(settled)return;
      settled=true;
      cleanup();
      resolve({dataUrl,tainted});
    };
    const captureFrame=()=>{
      const w=v.videoWidth,h=v.videoHeight;
      if(!w||!h)return null;
      const k=Math.min(1,320/w);
      const c=document.createElement("canvas");
      c.width=Math.max(1,Math.round(w*k));
      c.height=Math.max(1,Math.round(h*k));
      c.getContext("2d").drawImage(v,0,0,c.width,c.height);
      return c;
    };
    const scoreCanvas=c=>{
      const sw=32,sh=18;
      const s=document.createElement("canvas");
      s.width=sw;s.height=sh;
      const ctx=s.getContext("2d",{willReadFrequently:true});
      ctx.drawImage(c,0,0,sw,sh);
      const d=ctx.getImageData(0,0,sw,sh).data;
      let sum=0,sumSq=0;
      const n=sw*sh;
      for(let i=0;i<d.length;i+=4){
        const l=0.299*d[i]+0.587*d[i+1]+0.114*d[i+2];
        sum+=l;sumSq+=l*l;
      }
      const avg=sum/n;
      const std=Math.sqrt(Math.max(0,sumSq/n-avg*avg));
      const goodBrightness=avg>=18&&avg<=240;
      return {good:goodBrightness&&std>=14,score:std*(goodBrightness?1:0.35)};
    };
    const finalizeBest=()=>{
      if(!bestCanvas){finish(null,false);return}
      try{finish(bestCanvas.toDataURL("image/jpeg",0.72),false)}
      catch(e){finish(null,e&&e.name==="SecurityError")}
    };
    const evalFirst=()=>{
      if(settled||phase!=="init")return;
      if(!v.videoWidth||!v.videoHeight)return;
      phase="first";
      clearTimeout(seekTimer);
      try{
        const c=captureFrame();
        if(c){
          const {good,score}=scoreCanvas(c);
          bestCanvas=c;bestScore=score;
          if(good){finalizeBest();return}
        }
      }catch(e){
        if(e&&e.name==="SecurityError"){finish(null,true);return}
      }
      // İlk kare düz siyah/beyazsa yalnızca TEK hızlı yedek kare dene
      const dur=Number.isFinite(v.duration)&&v.duration>0?v.duration:0;
      const t2=dur>0.4?Math.min(1.0,Math.max(0.35,dur*0.2)):0;
      if(t2&&Math.abs(t2-v.currentTime)>=0.15){
        phase="fallback";
        seekTimer=setTimeout(finalizeBest,1500);
        try{v.currentTime=t2}catch(e){finalizeBest()}
        return;
      }
      finalizeBest();
    };
    const evalFallback=()=>{
      if(settled||phase!=="fallback")return;
      clearTimeout(seekTimer);
      try{
        const c=captureFrame();
        if(c){
          const {score}=scoreCanvas(c);
          if(score>bestScore){bestScore=score;bestCanvas=c}
        }
      }catch(e){
        if(e&&e.name==="SecurityError"){finish(null,true);return}
      }
      finalizeBest();
    };

    v.onloadedmetadata=()=>{
      if(settled||phase!=="init")return;
      if(v.readyState>=2&&v.videoWidth>0){evalFirst();return}
      const dur=Number.isFinite(v.duration)&&v.duration>0?v.duration:1;
      const t0=Math.min(0.05,dur*0.1);
      seekTimer=setTimeout(()=>{
        if(v.videoWidth>0)evalFirst();else finalizeBest();
      },2000);
      try{v.currentTime=t0}catch(e){}
    };
    v.onloadeddata=()=>{if(phase==="init")evalFirst()};
    v.onseeked=()=>{
      if(phase==="init")evalFirst();
      else if(phase==="fallback")evalFallback();
    };
    v.onerror=()=>finish(null,false);
    v.src=src;
  });
}
async function fetchBlobForThumb(src){
  const ctrl=typeof AbortController!=="undefined"?new AbortController():null;
  const tid=ctrl?setTimeout(()=>ctrl.abort(),10000):null;
  try{
    const res=await fetch(src,{mode:"cors",cache:"no-store",signal:ctrl?ctrl.signal:undefined});
    if(!res.ok)return null;
    const blob=await res.blob();
    if(!blob.size||(blob.type&&blob.type.startsWith("text/")))return null;
    return blob;
  }catch(e){
    return null;
  }finally{
    if(tid)clearTimeout(tid);
  }
}
function makeThumb(it){
  if(!it||!it.video)return Promise.resolve(null);
  const src=it.video;
  if(thumbCache.has(src))return Promise.resolve(thumbCache.get(src));
  if(thumbPending.has(src))return thumbPending.get(src);

  const p=(async()=>{
    // 1) Zaten blob olarak önbellekteyse anında bellekten al
    const cached=videoCache.get(src);
    if(cached&&cached.type==="blob"){
      const r=await extractFrameFromSrc(cached.url,false,5000);
      if(r.dataUrl)return r.dataUrl;
    }
    // 2) Doğrudan metadata ile ilk kareyi çek (tüm videoyu indirmeden)
    const direct=await extractFrameFromSrc(src,true,6000);
    if(direct.dataUrl)return direct.dataUrl;

    // 3) Eski CORS'suz tarayıcı önbelleğini atlayıp blob indirerek al
    const blob=await fetchBlobForThumb(src);
    if(blob){
      const objUrl=URL.createObjectURL(blob);
      const keepBlob=!videoCache.has(src)&&videoCache.size<6&&blob.size<=25*1024*1024;
      try{
        const r=await extractFrameFromSrc(objUrl,false,5000);
        if(keepBlob)videoCache.set(src,{type:"blob",url:objUrl});
        if(r.dataUrl)return r.dataUrl;
      }finally{
        if(!keepBlob)URL.revokeObjectURL(objUrl);
      }
    }
    console.warn("[thumb] Video karesi alınamadı (CORS veya bağlantı sorunu):",src);
    return null;
  })().then(async url=>{
    if(url){
      thumbCache.set(src,url);
      await Promise.all([saveThumb(src,url),decodeDataUrl(url)]);
    }
    return url;
  }).finally(()=>{
    thumbPending.delete(src);
  });

  thumbPending.set(src,p);
  return p;
}

/* ---------- açılışta tüm görselleri önceden hazırla ---------- */
async function preloadAllAssets(onSkip){
  ITEMS.forEach(i=>{if(i.video&&!i.image&&thumbCache.has(i.video))i._thumb=thumbCache.get(i.video)});
  const missingVideos=[...new Set(ITEMS.filter(i=>i.video&&!i.image&&!i._thumb).map(i=>i.video))];
  const missingImages=[...new Set(ITEMS.filter(i=>i.image).map(i=>i.image))];
  const total=missingVideos.length+missingImages.length;
  if(!total)return;

  let done=0,skipped=false;
  let resolveGate;
  const gate=new Promise(res=>{resolveGate=res});
  const bump=()=>{
    done++;
    updateLoader(done,total);
    if(done>=total&&!skipped)resolveGate();
  };

  showLoader("Görseller hazırlanıyor…",()=>{
    skipped=true;
    resolveGate();
    if(onSkip)onSkip();
  });
  updateLoader(0,total);

  missingImages.forEach(url=>{preloadStaticImage(url).finally(bump)});

  let idx=0;
  const worker=async()=>{
    while(idx<missingVideos.length){
      const src=missingVideos[idx++];
      const sample=ITEMS.find(i=>i.video===src);
      const url=await makeThumb(sample);
      if(url){
        ITEMS.forEach(i=>{if(i.video===src)i._thumb=url});
        applyThumbToDom(src,url);
      }
      bump();
    }
  };
  const count=Math.min(6,missingVideos.length);
  for(let w=0;w<count;w++)worker();

  await gate;
}

/* ---------- video ön yükleme ---------- */
function getCacheBox(){
  if(cacheBox)return cacheBox;
  cacheBox=document.createElement("div");
  cacheBox.style.cssText="position:fixed;width:1px;height:1px;left:-9999px;top:-9999px;opacity:0;pointer-events:none;overflow:hidden";
  cacheBox.setAttribute("aria-hidden","true");
  document.body.appendChild(cacheBox);
  return cacheBox;
}
function warmBlob(blobUrl){
  return new Promise(res=>{
    const v=document.createElement("video");
    v.muted=true;v.playsInline=true;v.preload="auto";
    const done=()=>{v.onloadeddata=v.onerror=null;clearTimeout(t);v.removeAttribute("src");try{v.load()}catch(e){}res()};
    const t=setTimeout(done,2000);
    v.onloadeddata=done;v.onerror=done;
    v.src=blobUrl;
  });
}
function preloadVideoEl(src){
  return new Promise(res=>{
    const v=document.createElement("video");
    v.muted=true;v.playsInline=true;v.setAttribute("playsinline","");v.preload="auto";
    v.dataset.cached="1";v.dataset.src=src;
    let settled=false,canplayTimer=null;
    const cleanup=()=>{
      clearTimeout(maxTimer);clearTimeout(canplayTimer);
      v.oncanplaythrough=v.oncanplay=v.onerror=null;
    };
    const finish=ok=>{
      if(settled)return;settled=true;cleanup();
      if(ok){const entry={type:"el",el:v};videoCache.set(src,entry);res(entry)}
      else{v.removeAttribute("src");try{v.load()}catch(e){}v.remove();res(null)}
    };
    const maxTimer=setTimeout(()=>finish(v.readyState>=2),15000);
    v.oncanplaythrough=()=>finish(true);
    v.oncanplay=()=>{if(!canplayTimer)canplayTimer=setTimeout(()=>finish(true),2000)};
    v.onerror=()=>finish(false);
    v.src=src;
    getCacheBox().appendChild(v);
    try{v.load()}catch(e){}
  });
}
function preloadVideo(it){
  if(!it||!it.video)return Promise.resolve(null);
  const src=it.video;
  if(videoCache.has(src))return Promise.resolve(videoCache.get(src));
  if(videoPending.has(src))return videoPending.get(src);
  const p=(async()=>{
    try{
      const res=await fetch(src);
      if(!res.ok)throw new Error(res.status);
      const blob=await res.blob();
      if(!blob.size||(blob.type&&blob.type.startsWith("text/")))throw new Error("invalid");
      const url=URL.createObjectURL(blob);
      await warmBlob(url);
      const entry={type:"blob",url};
      videoCache.set(src,entry);
      return entry;
    }catch(e){
      if(thumbPending.has(src))await thumbPending.get(src);
      return preloadVideoEl(src);
    }
  })().finally(()=>videoPending.delete(src));
  videoPending.set(src,p);
  return p;
}
function waitWithTimeout(p,ms){
  return new Promise(res=>{
    let done=false;
    const finish=v=>{if(done)return;done=true;clearTimeout(tid);res(v)};
    const tid=setTimeout(()=>finish(null),ms);
    timers.push(tid);
    Promise.resolve(p).then(finish,()=>finish(null));
  });
}
function prepareNext(){
  if(!ITEMS.length||S.bal<CASE.price)return;
  if(!nextPrize||!BY[nextPrize.id])nextPrize=pick();
  if(nextPrize&&nextPrize.video)preloadVideo(nextPrize);
}

/* ---------- veri ---------- */
const getRar=it=>(RAR&&it&&RAR[it.rarity])||{name:(it&&it.rarity)||"Eşya",color:"var(--r2)",weight:1};
function setup(d){
  DATA=d;
  CASE={...CASE,...(d.case||{})};
  RAR=d.rarities||{};
  ITEMS=Array.isArray(d.items)?d.items:[];
  ITEMS.forEach(i=>{if(i.video&&thumbCache.has(i.video))i._thumb=thumbCache.get(i.video)});
  BY=Object.fromEntries(ITEMS.map(i=>[i.id,i]));
  S.inv=S.inv.filter(id=>BY[id]);
  nextPrize=null;
}
function pick(){
  if(!ITEMS.length)return null;
  return ITEMS[Math.floor(Math.random()*ITEMS.length)];
}

/* ---------- kartlar ---------- */
const card=(it,btn)=>`<div class="card" style="--c:${getRar(it).color}">${thumb(it)}<div class="rr">${esc(getRar(it).name)}</div><div class="nm">${esc(it.name)}</div><div class="pr">${money(it.price)} ₺</div>${btn}</div>`;
const half=it=>Math.floor(it.price/2);

/* ---------- görünümler ---------- */
const cell=(it,cls="")=>`<div class="item ${cls}" style="--c:${getRar(it).color}"><div class="mv">${thumb(it)}</div><div class="nm">${esc(it.name)}</div></div>`;
const strip=(n,w=-1,prize=null)=>{
  if(!ITEMS.length)return "";
  return Array.from({length:n},(_,i)=>i===w&&prize?cell(prize,"is-win"):cell(pick())).join("");
};
const hintText=()=>S.bal<CASE.price?"Bakiye yetersiz":`🎁 Kasayı açmak için tıkla (${CASE.price} ₺)`;

const R={
  ana(){
    V.innerHTML=`<div class="home"><div class="roulette" id="rl" role="button" tabindex="0" aria-label="Kasayı aç">
      <div class="marker"></div><div class="fade l"></div><div class="fade r"></div>
      <div class="track" id="track"></div><div class="hint" id="hint">${hintText()}</div></div>
      <div class="caseinfo">${esc(CASE.name)}: ${CASE.price} ₺</div></div>`;
    $("track").innerHTML=strip(20);
    $("rl").onclick=openCase;
    $("rl").onkeydown=e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();openCase()}};
    prepareNext();
  },
  envanter(){
    const inv=S.inv.map(id=>BY[id]),total=inv.reduce((a,i)=>a+half(i),0);
    V.innerHTML=`<div class="vh"><h2>🧦 Envanter</h2><span class="sub">${inv.length} eşya</span></div>`+
    (inv.length?`<div class="grid">${inv.map((it,i)=>card(it,`${it.video?`<button class="b ghost" data-a="watch" data-i="${i}">▶ İzle</button>`:""}<button class="b" data-a="sell" data-i="${i}">Sat (${money(half(it))} ₺)</button>`)).join("")}</div>
      <p><button class="b ghost" data-a="sellall">Hepsini sat (${money(total)} ₺)</button></p>`
      :`<div class="empty">Envanter boş. Kasa aç ya da mağazadan eşya satın al.</div>`);
  },
  magaza(){
    V.innerHTML=`<div class="vh"><h2>🎅 Mağaza</h2><span class="sub">Satın alınan eşyalar envantere eklenir.</span></div>
    <div class="grid">${ITEMS.map((it,i)=>card(it,`<button class="b" data-a="buy" data-i="${i}" ${S.bal<it.price?"disabled":""}>Satın al</button>`)).join("")}</div>`;
  },
  ayarlar(){
    const row=(k,t,d)=>`<div class="row"><div>${t}<small>${d}</small></div><label class="sw"><input type="checkbox" data-s="${k}" ${S.set[k]?"checked":""} aria-label="${t}"><span></span></label></div>`;
    V.innerHTML=`<div class="vh"><h2>🔔 Ayarlar</h2></div><div class="set">
      ${row("snow","Kar yağışı","Arka plandaki kar animasyonu.")}
      ${row("lights","Işık zinciri","Üstteki yanıp sönen ışıklar.")}
      ${row("count","Yeni yıl geri sayımı","Üst çubuktaki sayaç.")}
      <div class="row"><div>Verileri sıfırla<small>Bakiye 200 ₺ olur, envanter boşalır.</small></div><button class="b ghost" data-a="reset">Sıfırla</button></div></div>`;
  }
};
function show(v){
  if(busy&&v!==cur){msg("Kasa açılıyor…");return}
  cur=v;
  document.querySelectorAll(".nv[data-v]").forEach(b=>b.classList.toggle("on",b.dataset.v===v));
  R[v]();
}

/* ---------- kasa açılışı ---------- */
function openCase(){
  if(busy)return;
  if(!ITEMS.length){msg("Eşya listesi boş.");return}
  if(S.bal<CASE.price){msg("Bakiye yetersiz.");return}
  const prize=(nextPrize&&BY[nextPrize.id])?nextPrize:pick();
  if(!prize){msg("Eşya seçilemedi.");return}
  busy=true;
  const id=++runSeq;
  S.bal-=CASE.price;
  nextPrize=null;
  const preloadP=prize.video?preloadVideo(prize):Promise.resolve(null);
  S.inv.unshift(prize.id);save();setBal();
  $("hint").classList.add("off");
  const track=$("track"),total=70,winIdx=15;
  track.style.transition="none";
  track.innerHTML=strip(total,winIdx,prize);
  const w=track.querySelector(".item").offsetWidth,vw=$("rl").offsetWidth;
  const target=winIdx*w+w/2-vw/2+(Math.random()*0.8-0.4)*w;
  track.style.transform=`translateX(${-(target+45*w)}px)`;
  void track.offsetWidth;
  const dur=6200,reduce=matchMedia("(prefers-reduced-motion: reduce)").matches;
  track.style.transition=reduce?"none":`transform ${dur}ms cubic-bezier(.1,.75,.12,1)`;
  track.style.transform=`translateX(${-target}px)`;
  later(()=>{const el=track.querySelector(".is-win");if(el)el.classList.add("win")},reduce?50:dur+100);
  later(()=>unwrap(prize,preloadP,id),reduce?150:dur+700);
}
function unwrap(prize,preloadP,id){
  canClose=false;
  big.innerHTML=thumb(prize);big.className="big ic";big.style.display="";
  reveal.className="reveal";flash.className="flash";
  ov.classList.add("on");
  later(()=>{big.className="big ic shake"},950);
  later(async()=>{
    if(preloadP)await waitWithTimeout(preloadP,8000);
    if(id!==runSeq||!busy)return;
    burst(prize);
  },1950);
}
function fillReveal(it){
  const r=getRar(it);
  const cached=it.video?videoCache.get(it.video):null;
  const useEl=cached&&cached.type==="el";
  let media;
  if(it.video){
    if(useEl){
      media=`<div class="rv-slot"></div>`;
    }else{
      const src=cached&&cached.type==="blob"?cached.url:it.video;
      media=`<video class="rv" src="${esc(src)}" ${it._thumb?`poster="${esc(it._thumb)}"`:""} controls autoplay playsinline preload="auto" data-f="${esc(it.emoji||"🎬")}"></video>`;
    }
  }else{
    media=`<div class="ic">${pic(it)}</div>`;
  }
  reveal.style.setProperty("--c",r.color);
  reveal.innerHTML=`${media}<div class="rar">${esc(r.name)}</div><div class="rn">${esc(it.name)}</div><div class="tap">${it.video?"Kapatmak için videonun dışına tıkla":"Devam etmek için tıkla"}</div>`;
  reveal.classList.add("on");
  if(it.video){
    let v=reveal.querySelector("video");
    if(!v&&useEl){
      v=cached.el;
      v.className="rv";
      v.controls=true;
      v.playsInline=true;
      v.setAttribute("playsinline","");
      v.dataset.f=it.emoji||"🎬";
      if(it._thumb)v.poster=it._thumb;
      v.muted=false;
      try{v.currentTime=0}catch(e){}
      reveal.querySelector(".rv-slot").replaceWith(v);
    }
    if(v){
      v.onclick=e=>e.stopPropagation();
      v.onerror=()=>{
        if(v.dataset.failed)return;
        v.dataset.failed="1";
        if(it.video)videoCache.delete(it.video);
        const d=document.createElement("div");d.className="ic";d.textContent=v.dataset.f;v.replaceWith(d);msg("Video yüklenemedi.");
      };
      v.play().catch(()=>{v.muted=true;v.play().catch(()=>{})});
    }
  }
}
function watch(it){
  canClose=false;big.style.display="none";flash.className="flash";reveal.className="reveal";
  ov.classList.add("on");fillReveal(it);later(()=>{canClose=true},400);
}
function burst(prize){
  big.className="big ic pop";flash.classList.add("go");
  for(let i=0;i<56;i++){
    const a=Math.random()*Math.PI*2,d=160+Math.random()*320,c=document.createElement("span");
    c.className="conf";
    c.style.cssText=`--k:${CONF_COLORS[i%CONF_COLORS.length]};--dx:${Math.cos(a)*d}px;--dy:${Math.sin(a)*d-80}px;--rot:${Math.random()*900-450}deg`;
    ov.appendChild(c);
  }
  later(()=>{big.style.display="none";fillReveal(prize)},280);
  later(()=>{canClose=true},1100);
}
function closeOv(){
  if(!canClose)return;
  canClose=false;
  runSeq++;
  const rv=reveal.querySelector("video");
  if(rv){
    rv.pause();
    if(rv.dataset.cached==="1"){
      rv.onclick=null;
      rv.onerror=null;
      rv.muted=true;
      getCacheBox().appendChild(rv);
    }
  }
  ov.classList.remove("on");
  reveal.innerHTML="";
  ov.querySelectorAll(".conf").forEach(n=>n.remove());
  timers.forEach(clearTimeout);timers=[];
  busy=false;
  if(cur==="ana")R.ana();
}
ov.onclick=closeOv;
document.addEventListener("keydown",e=>{
  if(!ov.classList.contains("on"))return;
  const hasV=!!reveal.querySelector("video");
  if(e.key==="Escape"||(!hasV&&(e.key==="Enter"||e.key===" "))){e.preventDefault();closeOv()}
});

/* ---------- mağaza / envanter / ayarlar olayları ---------- */
V.addEventListener("click",e=>{
  const b=e.target.closest("[data-a]");if(!b)return;
  const a=b.dataset.a,i=+b.dataset.i;
  if(a==="buy"){
    const it=ITEMS[i];if(S.bal<it.price){msg("Bakiye yetersiz.");return}
    S.bal-=it.price;S.inv.unshift(it.id);save();setBal();show("magaza");msg(it.name+" envantere eklendi.");
  }else if(a==="sell"){
    const it=BY[S.inv[i]];S.bal+=half(it);S.inv.splice(i,1);save();setBal();show("envanter");msg(it.name+" satıldı.");
  }else if(a==="watch"){
    watch(BY[S.inv[i]]);
  }else if(a==="sellall"){
    S.bal+=S.inv.reduce((t,id)=>t+half(BY[id]),0);S.inv=[];save();setBal();show("envanter");msg("Tüm eşyalar satıldı.");
  }else if(a==="reset"){
    if(b.dataset.ok){S.bal=200;S.inv=[];S.set={...DEF};nextPrize=null;save();setBal();applySet();show("ayarlar");msg("Veriler sıfırlandı.")}
    else{b.dataset.ok="1";b.textContent="Emin misin? Tekrar tıkla"}
  }
});
V.addEventListener("change",e=>{
  const k=e.target.dataset.s;if(!k)return;
  S.set[k]=e.target.checked;save();applySet();
});
document.querySelectorAll(".nv").forEach(b=>b.onclick=()=>{b.dataset.v?show(b.dataset.v):msg(b.dataset.m+" bölümü yakında eklenecek.")});
$("brand").onclick=()=>show("ana");
$("brand").onkeydown=e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();show("ana")}};

/* ---------- ışık zinciri + geri sayım ---------- */
const L=$("lights"),COL=["#ff4d5a","#3ddc84","#ffd35a","#6ec6ff"];
function lights(){
  const n=Math.max(6,Math.floor(L.offsetWidth/46));
  L.innerHTML=Array.from({length:n},(_,i)=>`<i style="--c:${COL[i%4]};animation-delay:${(i%5)*.35}s"></i>`).join("");
}
lights();addEventListener("resize",lights);
const target=new Date(2027,0,1,0,0,0),cEl=$("count"),p2=n=>String(n).padStart(2,"0");
function tick(){
  const d=target-new Date();
  if(d<=0){cEl.innerHTML="🎆 Mutlu yıllar!";return}
  const s=Math.floor(d/1000);
  cEl.innerHTML=`🎆 Yeni yıla:<b>${Math.floor(s/86400)} gün ${p2(Math.floor(s%86400/3600))}:${p2(Math.floor(s%3600/60))}:${p2(s%60)}</b>`;
}
tick();setInterval(tick,1000);

/* ---------- başlat: items.json + tüm önizlemeleri hazırla ---------- */
applySet();setBal();
// items.json okunamazsa (örn. dosya çift tıklanıp açıldıysa) yerleşik kopya kullanılır
const FALLBACK={"case": {"name": "Yılbaşı Kasası", "price": 25}, "rarities": {"mil": {"name": "Sıradan", "color": "var(--r2)", "weight": 7992}, "lim": {"name": "Özel", "color": "var(--r3)", "weight": 1598}, "cls": {"name": "Nadir", "color": "var(--r4)", "weight": 320}, "cov": {"name": "Efsanevi", "color": "var(--r5)", "weight": 64}, "gold": {"name": "Altın", "color": "var(--r6)", "weight": 26}}, "items": [{"id": "video-1", "name": "Video 1", "rarity": "mil", "price": 50, "emoji": "🎬", "image": "", "video": "https://files.catbox.moe/73cr5j.mp4"}]};

(async()=>{
  showLoader("Eşya listesi yükleniyor…");
  let usedFallback=false,data=null;
  const jsonP=fetch("https://files.catbox.moe/3lec62.json")
    .then(r=>{if(!r.ok)throw new Error(r.status);return r.json()})
    .catch(()=>{usedFallback=true;return FALLBACK});
  [data]=await Promise.all([jsonP,readAllSavedThumbs()]);
  setup(data);save();setBal();
  await preloadAllAssets();
  hideLoader();
  show("ana");
  if(usedFallback)msg("items.json okunamadı, yerleşik eşya listesi kullanılıyor.");
})();