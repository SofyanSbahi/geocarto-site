/* Service worker GéoCarto : fonctionnement hors-ligne fiable et jamais de page sans style.
   Principes (voir docs/CHARGEMENT.md) :
   - à l'installation, les fichiers essentiels sont téléchargés ENSEMBLE dans le cache de la nouvelle version ; si l'un manque, l'installation
     échoue et l'ancienne version (et son cache) reste en service ; l'ancien cache n'est supprimé qu'à l'activation, donc nouveau cache complet ;
   - navigation : réseau avec un délai de 3 s, puis cache ; jamais de réponse « page d'accueil » pour autre chose qu'une navigation ;
   - fichiers statiques : depuis le cache, mis à jour en arrière-plan (stale-while-revalidate) ; les fichiers dont l'adresse porte ?v=… sont
     immuables : une mise à jour change leur adresse, donc les revalider ne pourrait que mélanger deux versions. */
const ID='3.1.0-pres3-tab6';
const V='geocarto-v4-stage4-v3.1.0-pres3-tab6';
const ASSETS=['index.html','css/app.css?v=3.1.0-pres3-tab6','css/stage.css?v=3.1.0-pres3-tab6','config.js?v=3.1.0-pres3-tab6','dist/app.js?v=3.1.0-pres3-tab6','manifest.webmanifest','icon.svg','icon-512.png','apple-touch-icon.png'];
const SCOPE=self.registration.scope,INDEX=new URL('index.html',SCOPE).href,WAIT=3000;
const abs=u=>new URL(u,SCOPE).href;
const OFFLINE='<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>GéoCarto – hors connexion</title><body style="font:16px system-ui;margin:0;padding:32px 20px;max-width:34em"><h1 style="font-size:1.3rem">GéoCarto n\'est pas encore disponible hors connexion</h1><p>Ouvre le site une première fois avec une connexion Internet, et attends que la page s\'affiche : il fonctionnera ensuite sans réseau.</p><p><button onclick="location.reload()" style="font:inherit;padding:10px 18px">Réessayer</button></p></body>';

/* un fichier est « bon » s'il a le bon type : jamais du HTML à la place d'une feuille de style ou d'un script */
function good(url,res){
  if(!res||!res.ok||res.type==='opaque'||res.type==='error')return false;
  const ct=res.headers.get('content-type')||'',p=new URL(url).pathname;
  if(/\.css$/.test(p))return /text\/css/.test(ct);
  if(/\.js$/.test(p))return /javascript|ecmascript/.test(ct);
  return true;
}
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function fetchGood(url,init,tries=4){
  let err;
  for(let i=0;i<tries;i++){
    try{const r=await fetch(new Request(url,init));if(good(url,r))return r;err=new Error(url+' : réponse '+r.status)}catch(e){err=e}
    await sleep(600*(i+1));
  }
  throw err;
}

self.addEventListener('install',e=>e.waitUntil((async()=>{
  const cache=await caches.open(V);
  try{
    /* index.html d'abord : il doit appartenir à CETTE version (s'il porte des adresses ?v=…, elles doivent être celles de ce service worker) */
    const ri=await fetchGood(abs('index.html'),{cache:'reload'});
    const html=await ri.clone().text();
    if(/\?v=/.test(html)&&!html.includes('?v='+ID))throw new Error('index.html appartient à une autre version');
    await cache.put(INDEX,ri);
    await Promise.all(ASSETS.filter(a=>a!=='index.html').map(async a=>{
      /* adresses versionnées : le cache HTTP est sûr ; les autres sont revalidées */
      const r=await fetchGood(abs(a),{cache:/\?v=/.test(a)?'default':'reload'});
      await cache.put(abs(a),r);
    }));
  }catch(err){await caches.delete(V);throw err}   // installation incomplète : rien n'est gardé, l'ancienne version continue
  await self.skipWaiting();                        // seulement une fois le nouveau cache complet
})()));

self.addEventListener('activate',e=>e.waitUntil((async()=>{
  for(const k of await caches.keys())if(k!==V&&k.startsWith('geocarto-'))await caches.delete(k);   // uniquement nos caches (l'origine est partagée avec d'autres sites)
  await self.clients.claim();
})()));

self.addEventListener('fetch',e=>{
  const r=e.request;
  if(r.method!=='GET'||!r.url.startsWith(SCOPE))return;
  e.respondWith(r.mode==='navigate'?navigate(e):asset(e));
});

/* navigation : réseau (3 s au plus), puis cache ; sans cache, on attend le réseau */
async function navigate(e){
  const network=fetch(e.request).then(res=>{
    if(res.ok&&/text\/html/.test(res.headers.get('content-type')||''))e.waitUntil(caches.open(V).then(c=>c.put(INDEX,res.clone())).catch(()=>{}));
    return res;
  }).catch(()=>null);
  e.waitUntil(network);
  const first=await Promise.race([network,sleep(WAIT).then(()=>null)]);
  if(first&&first.ok)return first;
  const cached=await (await caches.open(V)).match(INDEX);
  if(cached)return cached;
  const res=first||await network;
  return res||new Response(OFFLINE,{status:503,headers:{'content-type':'text/html; charset=utf-8'}});
}

/* fichiers statiques : cache d'abord, mise à jour en arrière-plan ; jamais index.html à la place d'un fichier */
async function asset(e){
  const r=e.request,cache=await caches.open(V),hit=await cache.match(r);
  if(hit){
    if(!new URL(r.url).searchParams.has('v'))e.waitUntil(fetch(new Request(r.url,{cache:'no-cache'})).then(res=>good(r.url,res)?cache.put(r,res):0).catch(()=>{}));
    return hit;
  }
  try{
    const res=await fetch(r);
    if(good(r.url,res))e.waitUntil(cache.put(r,res.clone()).catch(()=>{}));
    return res;
  }catch(err){return Response.error()}
}
