// Advisory UI only. Never authorizes play, writes balances, or sends a request.
const DAY=86400000,PREFIX='arcade:usage:v1:';
function validUsage(u){
  if(!u||u.schemaVersion!==1||u.status!=='ok'||u.windowMs!==DAY||u.limit!==1000||
    !Number.isSafeInteger(u.count)||u.count<0||u.count>1000||!Number.isSafeInteger(u.asOf)||u.asOf<=0||
    u.warning!==(u.count===1000)||u.isLowerBound!==(u.count===1000))return null;
  const expiry=u.nextExpiryAt;
  if(u.count===0?expiry!==null:!Number.isSafeInteger(expiry)||expiry<=u.asOf||expiry>u.asOf+DAY)return null;
  if(u.warning?u.warningClearsAt!==expiry:u.warningClearsAt!==null)return null;
  return {schemaVersion:1,status:'ok',windowMs:DAY,limit:1000,count:u.count,isLowerBound:u.isLowerBound,
    warning:u.warning,asOf:u.asOf,nextExpiryAt:expiry,warningClearsAt:u.warningClearsAt};
}
function newer(a,b){return !b||a.asOf>b.asOf||(a.asOf===b.asOf&&(a.count>b.count||(a.count===b.count&&(a.warningClearsAt||0)>(b.warningClearsAt||0))));}
function defaultStorage(){try{return globalThis.localStorage;}catch{return null;}}
export function createUsageNotice({container,gameId,getAccountKey,storage=defaultStorage(),clock=Date.now,
  schedule=globalThis.setTimeout,cancel=globalThis.clearTimeout,eventTarget=globalThis,crypto=globalThis.crypto}={}){
  if(!container||typeof getAccountKey!=='function')throw new TypeError('Usage notice requires a container and account getter');
  const doc=container.ownerDocument,box=doc.createElement('div'),title=doc.createElement('strong'),detail=doc.createElement('div');
  box.className='arcade-usage-notice';box.setAttribute('role','status');box.setAttribute('aria-live','polite');
  box.style.cssText='box-sizing:border-box;max-width:100%;padding:10px 12px;margin:8px 0;border:1px solid #d4a347;border-radius:8px;background:#fff4d6;color:#493315;font:13px/1.5 system-ui,sans-serif;text-align:left;overflow-wrap:anywhere';
  detail.style.cssText='font-size:12px;margin-top:4px';box.append(title,detail);container.append(box);box.hidden=true;
  let destroyed=false,generation=0,account=null,storageKey=null,binding=Promise.resolve(),snapshot=null,receivedAt=0,uncertain=false,timer=null;
  const accountNow=()=>{try{const v=getAccountKey();return typeof v==='string'&&v.length>0?v:null;}catch{return null;}};
  function clearTimer(){if(timer!==null){cancel(timer);timer=null;}}
  function render(){
    clearTimer();if(destroyed)return;
    box.hidden=!snapshot?.warning;
    if(box.hidden){title.textContent='';detail.textContent='';return;}
    const remaining=snapshot.warningClearsAt-snapshot.asOf-Math.max(0,clock()-receivedAt);
    if(remaining<=0){title.textContent='上次用量提醒已到預計解除時間';detail.textContent='下次正常操作會自動確認最近 24 小時用量；不會額外發送查詢。';return;}
    title.textContent='近 24 小時已記錄至少 1,000 次服務連線，建議稍後再玩，讓其他玩家也能使用。';
    const when=new Intl.DateTimeFormat('zh-TW',{timeZone:'Asia/Taipei',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(snapshot.warningClearsAt));
    detail.textContent=(uncertain?'暫時無法更新用量。':'')+`若不再產生新呼叫，預計 ${when} 後可解除；持續操作會延後。三款遊戲合計，僅提醒，不限制遊戲。`;
    timer=schedule(render,Math.max(1,Math.min(remaining,2147483647)));
  }
  function parseSaved(raw){
    if(typeof raw!=='string'||raw.length>2000)return null;
    try{const p=JSON.parse(raw),u=validUsage(p.usage);if(!u||!Number.isFinite(p.receivedAt)||p.receivedAt>clock()+300000||clock()-p.receivedAt>2*DAY)return null;return {usage:u,receivedAt:p.receivedAt};}catch{return null;}
  }
  function readSaved(){try{return storageKey?parseSaved(storage?.getItem(storageKey)):null;}catch{return null;}}
  function applySaved(saved){if(saved&&newer(saved.usage,snapshot)){snapshot=saved.usage;receivedAt=saved.receivedAt;uncertain=false;render();}}
  function refresh(){
    if(destroyed)return Promise.resolve();
    if(generation>0&&accountNow()===account){applySaved(readSaved());return binding;}
    const gen=++generation;account=accountNow();const captured=account;storageKey=null;snapshot=null;uncertain=false;clearTimer();render();
    binding=(async()=>{
      if(!captured||!crypto?.subtle)return;
      try{
        const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode('arcade-usage-v1|google.com|'+captured));
        const key=PREFIX+Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
        if(destroyed||gen!==generation||accountNow()!==captured)return;
        storageKey=key;applySaved(readSaved());
      }catch{/* Memory-only display if private storage/crypto is unavailable. */}
    })();return binding;
  }
  async function observe(usage){
    if(destroyed)return false;
    if(accountNow()!==account)refresh();
    const gen=generation,captured=account;await binding;
    if(destroyed||gen!==generation||accountNow()!==captured)return false;
    if(usage?.schemaVersion===1&&usage.status==='unavailable'){uncertain=true;render();return false;}
    const next=validUsage(usage);if(!next)return false;
    applySaved(readSaved());if(!newer(next,snapshot))return false;
    snapshot=next;receivedAt=clock();uncertain=false;render();
    try{if(storageKey)storage?.setItem(storageKey,JSON.stringify({usage:snapshot,receivedAt}));}catch{}
    return true;
  }
  function storageChanged(event){if(!destroyed&&storageKey&&event.key===storageKey&&accountNow()===account)applySaved(parseSaved(event.newValue));}
  eventTarget?.addEventListener?.('storage',storageChanged);refresh();
  return {observe,refresh,destroy(){destroyed=true;generation++;clearTimer();eventTarget?.removeEventListener?.('storage',storageChanged);box.remove();}};
}
