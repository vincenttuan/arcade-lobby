// Same handoff strategy as Small Mary; no Firebase or external dependencies.
export const isLineBrowser = userAgent => /\bLine\//i.test(userAgent);
export function externalBrowserUrl(href) {
  const url=new URL(href);
  if(!['https:','http:'].includes(url.protocol))throw new Error('Only web URLs can open externally');
  url.searchParams.set('openExternalBrowser','1');
  return url.href;
}
export function chromeBrowserUrl(href,userAgent) {
  const url=new URL(externalBrowserUrl(href));
  if(/Android/i.test(userAgent))return `intent://${url.host}${url.pathname}${url.search}#Intent;scheme=${url.protocol.slice(0,-1)};package=com.android.chrome;S.browser_fallback_url=${encodeURIComponent(url.href)};end`;
  if(/iPhone|iPad|iPod/i.test(userAgent))return url.href.replace(/^https:/,'googlechromes:').replace(/^http:/,'googlechrome:');
  return url.href;
}
export function openChromeFromLine({userAgent,href,navigate,isHidden=()=>false,schedule=setTimeout}) {
  if(!isLineBrowser(userAgent)||new URL(href).searchParams.get('openExternalBrowser')==='1')return false;
  const external=externalBrowserUrl(href),chrome=chromeBrowserUrl(href,userAgent);
  try{navigate(chrome);}catch{/* Visible manual actions remain usable. */}
  if(chrome!==external)schedule(()=>{if(!isHidden()){try{navigate(external);}catch{/* Keep the manual fallback. */}}},1500);
  return true;
}

// Call once before booting Firebase. True means LINE owns this entry screen;
// callers must skip OAuth initialization and show only the handoff controls.
export function mountLineHandoff({window:win=globalThis.window,document:doc=globalThis.document}={}) {
  if(!win||!doc||!isLineBrowser(win.navigator.userAgent)||!/^https?:$/.test(win.location.protocol))return false;
  if(doc.getElementById('line-handoff-dialog'))return true;
  const href=win.location.href,userAgent=win.navigator.userAgent;
  const external=externalBrowserUrl(href),chrome=chromeBrowserUrl(href,userAgent);
  const style=doc.createElement('style');
  style.textContent='#line-handoff-dialog{box-sizing:border-box;width:min(440px,calc(100vw - 32px));max-height:calc(100dvh - 32px);overflow:auto;border:1px solid #6f7c62;border-radius:14px;padding:24px;background:#17251f;color:#f5f3e5;font:16px/1.7 system-ui,sans-serif;text-align:left}#line-handoff-dialog::backdrop{background:rgb(0 0 0 / .72)}#line-handoff-dialog h2{font-size:22px;margin:0 0 12px}#line-handoff-dialog p{margin:12px 0}#line-handoff-dialog a,#line-handoff-dialog button{box-sizing:border-box;display:block;width:100%;text-align:center;margin-top:12px;padding:12px 14px;border:1px solid #8b9177;border-radius:7px;background:#ead394;color:#15251b;font:600 16px/1.5 system-ui,sans-serif;text-decoration:none;cursor:pointer}#line-handoff-dialog button{background:transparent;color:#f5f3e5}#line-handoff-dialog a:focus-visible,#line-handoff-dialog button:focus-visible{outline:3px solid white;outline-offset:3px}#line-handoff-status{font-size:14px;color:#d4dfc9}';
  doc.head.append(style);
  const dialog=doc.createElement('dialog');dialog.id='line-handoff-dialog';dialog.setAttribute('aria-labelledby','line-handoff-title');
  dialog.innerHTML='<h2 id="line-handoff-title">請用外部瀏覽器開啟</h2><p>離開 LINE 內建瀏覽器後，即可使用 Google 登入，並在三款遊戲之間切換。</p><p id="line-handoff-status" role="status"></p><a id="line-handoff-chrome">用 Chrome 開啟</a><a id="line-handoff-external">用預設瀏覽器開啟</a><button id="line-handoff-copy" type="button">複製網址</button><p>若沒有自動開啟，請點上方按鈕，或在 LINE 右上角選單選「在瀏覽器開啟」。</p>';
  doc.body.append(dialog);
  doc.getElementById('line-handoff-chrome').href=chrome;
  doc.getElementById('line-handoff-external').href=external;
  doc.getElementById('line-handoff-copy').onclick=async()=>{
    const status=doc.getElementById('line-handoff-status');
    try{await win.navigator.clipboard.writeText(external);status.textContent='已複製，請貼到 Chrome 或 Safari 開啟。';}
    catch{status.textContent='請長按複製下方網址：';let input=doc.getElementById('line-handoff-url');if(!input){input=doc.createElement('textarea');input.id='line-handoff-url';input.readOnly=true;input.setAttribute('aria-label','外部瀏覽器網址');input.style.cssText='width:100%;min-height:90px;font:14px/1.5 system-ui';dialog.append(input);}input.value=external;input.focus();input.select();}
  };
  dialog.addEventListener('cancel',event=>event.preventDefault());dialog.showModal();
  let handedOff=doc.hidden;
  doc.addEventListener('visibilitychange',()=>{if(doc.hidden)handedOff=true;});
  const requested=openChromeFromLine({userAgent,href,navigate:url=>win.location.replace(url),isHidden:()=>handedOff||doc.hidden,schedule:(fn,ms)=>win.setTimeout(fn,ms)});
  doc.getElementById('line-handoff-status').textContent=requested?'正在嘗試開啟外部瀏覽器…':'請選擇下方按鈕開啟外部瀏覽器。';
  return true;
}
