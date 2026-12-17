// Virtual-point transfers. The server alone owns balances and settlement.
export const TRANSFER_GAMES = [
  {id:'small-mary',title:'小瑪莉'},
  {id:'golden-poker-5pk',title:'金撲克 5PK'},
  {id:'golden-poker-7pk',title:'金撲克 7PK'},
];
export const TRANSFER_LIMIT = 100000;
export const TRANSFER_ENDPOINT = 'https://script.google.com/macros/s/AKfycbzaDRoyYMY_QJFUdRIEADV1AAKuHKma5bvLy2Nqo2ukWiPennHsXJR92GY-nOgFSO0G/exec';
const title = id => TRANSFER_GAMES.find(game=>game.id===id)?.title || id;
const fault = (code,message) => Object.assign(new Error(message),{code});
export const validTransferAmount = amount => Number.isSafeInteger(amount) && amount>=1 && amount<=TRANSFER_LIMIT;
const validId = value => typeof value==='string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
const validRequest = value => typeof value==='string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value);
const googleSubject = user => user?.providerData?.find(item=>item.providerId==='google.com')?.uid;

export function createTransferClient({gameId,getUser,getState,endpoint=TRANSFER_ENDPOINT,
  storage=globalThis.localStorage,fetch:fetcher=globalThis.fetch,uuid=()=>globalThis.crypto.randomUUID()}) {
  if(!TRANSFER_GAMES.some(game=>game.id===gameId))throw new Error('Unknown transfer game');
  const user = () => {
    const current=getUser(gameId);
    if(!current?.uid || current.uid!==getState().uid)throw fault('unauthenticated','請先登入，並等待遊戲同步完成。');
    return current;
  };
  const key = uid => `arcade-transfer:v1:${gameId}:${uid}`;
  function pending() {
    const uid=user().uid;
    const raw=storage.getItem(key(uid));
    if(!raw)return null;
    let stored;try{stored=JSON.parse(raw);}catch{throw fault('pending-corrupt','待確認轉帳紀錄無法讀取，請保留此頁並聯絡管理員。');}
    const args=stored?.args;
    if(stored.uid!==uid||args?.sourceGame!==gameId||!validRequest(args.requestId)||!validId(args.targetUid)||
      !TRANSFER_GAMES.some(game=>game.id===args.targetGame)||!['self','other'].includes(args.recipientMode)||
      !validTransferAmount(args.amount)||!Number.isSafeInteger(args.sourceRevision)||args.sourceRevision<0)
      throw fault('pending-corrupt','待確認轉帳紀錄不完整，請聯絡管理員；不會建立另一筆轉帳。');
    return stored;
  }
  async function request(action,args,needsTarget=false) {
    const source=user(),uid=source.uid;
    const body={idToken:await source.getIdToken(),command:{action,args}};
    if(needsTarget){
      const target=getUser(args.targetGame);
      if(!target || target.uid!==args.targetUid || !googleSubject(source) || googleSubject(source)!==googleSubject(target))
        throw fault('target-login','請先讓兩款遊戲登入同一個 Google 帳號，再轉到自己的帳戶。');
      body.targetIdToken=await target.getIdToken();
    }
    if(user().uid!==uid)throw fault('account-changed','帳號已切換，請以原帳號查看這筆轉帳。');
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),25000);
    let response;
    try {
      response=await fetcher(endpoint,{method:'POST',headers:{'Content-Type':'text/plain;charset=UTF-8'},body:JSON.stringify(body),signal:controller.signal,credentials:'omit',redirect:'follow'});
      if(!response.ok)throw fault('unavailable','目前無法確認轉帳，請重試同一筆。');
      const value=await response.json();
      if(user().uid!==uid)throw fault('account-changed','帳號已切換，請以原帳號查看這筆轉帳。');
      if(value?.ok!==true)throw fault(value?.error?.code||'unavailable',value?.error?.message||'目前無法確認轉帳，請稍後重試同一筆。');
      return value.data;
    } catch(error) {
      if(error.name==='AbortError')throw fault('timeout','回覆逾時，這筆轉帳仍待確認。請查詢或重試同一筆，避免重複送出。');
      throw error;
    } finally {clearTimeout(timer);}
  }
  function settled(stored,result) {
    if(!result || !['pending','completed','rejected','not-found'].includes(result.status))throw fault('invalid-response','轉帳回覆不完整，請查詢同一筆。');
    if(result.requestId!==stored.args.requestId)throw fault('invalid-response','轉帳編號不符，請保留紀錄並稍後查詢。');
    if(['completed','rejected'].includes(result.status)){
      if(user().uid!==stored.uid)throw fault('account-changed','帳號已切換，請以原帳號查詢。');
      const current=storage.getItem(key(stored.uid));
      if(current&&JSON.parse(current).args?.requestId===stored.args.requestId)storage.removeItem(key(stored.uid));
    }
    return result;
  }
  async function submit(stored) {
    return settled(stored,await request('arcadeTransfer',stored.args,stored.args.recipientMode==='self'));
  }
  return {
    pending,
    search:(targetGame,query='',offset=0)=>request('arcadeSearch',{sourceGame:gameId,targetGame,query,offset}),
    history:()=>request('arcadeHistory',{sourceGame:gameId}),
    async send({targetGame,targetUid,recipientMode,amount}) {
      const current=user(),state=getState();
      if(pending())throw fault('pending-exists','還有一筆轉帳待確認，請先處理原轉帳。');
      if(!validTransferAmount(amount)||amount>state.credits)throw fault('invalid-amount','請輸入 1～100,000 的整數，且不可超過可用點數。');
      if(!state.canSend)throw fault('not-ready',state.reason||'請先完成本局並收分，再轉帳。');
      if(!TRANSFER_GAMES.some(game=>game.id===targetGame)||!validId(targetUid)||!['self','other'].includes(recipientMode)||
        !Number.isSafeInteger(state.revision)||state.revision<0)throw fault('invalid-target','請重新選擇轉入遊戲與收款人。');
      if(targetGame===gameId&&targetUid===current.uid)throw fault('same-account','請選擇其他遊戲，或轉給另一位玩家。');
      if(recipientMode==='self'){
        const target=getUser(targetGame);
        if(!target||target.uid!==targetUid||!googleSubject(current)||googleSubject(current)!==googleSubject(target))throw fault('target-login','請先在兩款遊戲登入同一個 Google 帳號。');
      }
      const stored={uid:current.uid,args:{sourceGame:gameId,targetGame,targetUid,recipientMode,amount,sourceRevision:state.revision,requestId:uuid()}};
      // Persist before network I/O; never persist Firebase tokens.
      storage.setItem(key(current.uid),JSON.stringify(stored));
      if(storage.getItem(key(current.uid))!==JSON.stringify(stored))throw fault('storage-unavailable','無法保存轉帳編號，請允許網站儲存資料後再試。');
      return submit(stored);
    },
    async status(){const stored=pending();return stored?settled(stored,await request('arcadeStatus',{sourceGame:gameId,requestId:stored.args.requestId})):null;},
    async retry(){const stored=pending();if(!stored)return null;return submit(stored);},
  };
}

export function mountArcadeTransfers({gameId,button,getState,getUser,onChanged=()=>{},endpoint,
  document:doc=globalThis.document,storage=globalThis.localStorage}) {
  if(!button||!doc)throw new Error('Transfer entry button is required');
  const client=createTransferClient({gameId,getUser,getState,endpoint,storage});
  const style=doc.createElement('style');
  style.textContent=`.arcade-transfer{box-sizing:border-box;width:min(540px,calc(100vw - 24px));max-height:calc(100dvh - 24px);overflow:auto;padding:22px;border:1px solid #8a967b;border-radius:16px;background:#17251f;color:#f5f3e5;font:16px/1.6 system-ui,sans-serif;text-align:left}.arcade-transfer::backdrop{background:rgb(0 0 0/.75)}.arcade-transfer *{box-sizing:border-box}.arcade-transfer h2{margin:0;font-size:22px}.arcade-transfer h3{margin:14px 0 8px;font-size:17px}.arcade-transfer p{margin:10px 0}.arcade-transfer label{display:block;margin:12px 0 5px}.arcade-transfer button,.arcade-transfer select,.arcade-transfer input{font:inherit;min-height:44px;border:1px solid #7e8c73;border-radius:7px;padding:9px 12px}.arcade-transfer input,.arcade-transfer select{width:100%;background:#0d1914;color:#fff}.arcade-transfer button{background:#ead394;color:#15251b;font-weight:600;cursor:pointer}.arcade-transfer button:disabled{opacity:.5;cursor:default}.arcade-transfer [hidden]{display:none!important}.arcade-transfer .at-actions{display:flex;gap:10px;flex-wrap:wrap;margin-top:16px}.arcade-transfer .at-actions button{flex:1}.arcade-transfer .at-muted{color:#c4d2bd;font-size:14px}.arcade-transfer .at-close{float:right;background:transparent;color:#eee;min-width:44px}.arcade-transfer .at-person{display:block;width:100%;text-align:left;margin-top:8px;background:#263a2e;color:#fff;overflow-wrap:anywhere}.arcade-transfer small{display:block;font-size:12px;font-weight:400;overflow-wrap:anywhere}.arcade-transfer .at-summary{padding:14px;background:#263a2e;border-radius:8px;white-space:pre-line;overflow-wrap:anywhere}.arcade-transfer [role=status]{white-space:pre-line;overflow-wrap:anywhere}.arcade-transfer ul{padding-left:20px}.arcade-transfer li{margin:10px 0;overflow-wrap:anywhere}.arcade-transfer :focus-visible{outline:3px solid #fff;outline-offset:2px}@media(max-width:380px){.arcade-transfer{padding:16px}.arcade-transfer h2{font-size:20px}}`;
  doc.head.append(style);
  const dialog=doc.createElement('dialog');dialog.className='arcade-transfer';dialog.setAttribute('aria-label','遊戲點數轉帳');
  dialog.innerHTML=`<button type="button" class="at-close" data-at="close" aria-label="關閉轉帳">×</button><h2>遊戲點數轉帳</h2><p class="at-muted" data-at="balance"></p><p role="status" aria-live="polite" data-at="status"></p>
    <section data-at="form"><label>轉入哪一個遊戲<select data-at="game"></select></label><label>轉給誰<select data-at="mode"><option value="self">自己的帳戶</option><option value="other">其他玩家</option></select></label>
    <div data-at="search"><label>搜尋收款玩家<input data-at="query" maxlength="40" placeholder="玩家名稱或編號" autocomplete="off"></label><button type="button" data-at="find">搜尋玩家</button><div data-at="results"></div><button type="button" data-at="more" hidden>顯示更多</button></div>
    <p class="at-summary" data-at="recipient"></p><label>轉帳點數（每筆最多 100,000 點）<input data-at="amount" type="number" inputmode="numeric" min="1" max="100000" step="1" value="50"></label><p class="at-muted" data-at="after"></p><div class="at-actions"><button type="button" data-at="next">核對轉帳內容</button></div></section>
    <section data-at="confirm" hidden><h3>請確認收款人與遊戲</h3><p class="at-summary" data-at="summary"></p><p class="at-muted">確認送出後將從可用點數扣除，請仔細核對。</p><div class="at-actions"><button type="button" data-at="back">返回修改</button><button type="button" data-at="send">確認轉帳</button></div></section>
    <section data-at="pending" hidden><h3>這筆轉帳待確認</h3><p class="at-summary" data-at="pending-summary"></p><p class="at-muted">關閉畫面不會取消轉帳。請查詢或重試這一筆，系統會沿用原轉帳編號。</p><div class="at-actions"><button type="button" data-at="check">查詢進度</button><button type="button" data-at="retry">重試同一筆</button></div></section>
    <section data-at="done" hidden><p class="at-summary" data-at="result"></p><div class="at-actions"><button type="button" data-at="again">再轉一筆</button></div></section>
    <details data-at="history"><summary>最近的轉入／轉出紀錄</summary><ul data-at="history-list"></ul></details>`;
  doc.body.append(dialog);
  const $=name=>dialog.querySelector(`[data-at="${name}"]`),fmt=n=>Number(n).toLocaleString('zh-TW');
  for(const game of TRANSFER_GAMES){const option=doc.createElement('option');option.value=game.id;option.textContent=game.title;$('game').append(option);}
  $('game').value=TRANSFER_GAMES.find(game=>game.id!==gameId).id;
  let recipient=null,busy=false,stage='form',sequence=0,sessionUid=null,offset=0,timer,confirmed=null,destroyed=false;
  const status=text=>{$('status').textContent=text||'';};
  function setStage(next){stage=next;for(const part of ['form','confirm','pending','done'])$(part).hidden=part!==next;refresh();}
  function ownRecipient(){
    const source=getUser(gameId),target=getUser($('game').value);
    return target&&googleSubject(source)&&googleSubject(source)===googleSubject(target)?{uid:target.uid,name:target.displayName||'我的帳戶'}:null;
  }
  function refresh(){
    if(destroyed)return;
    const state=getState(),uid=state.uid;
    button.disabled=!uid||state.enabled===false;
    if(sessionUid&&uid!==sessionUid){sequence++;clearTimeout(timer);dialog.close();recipient=null;confirmed=null;busy=false;sessionUid=null;}
    if(!dialog.open)return;
    $('balance').textContent=`轉出：${title(gameId)} · 可用 ${fmt(state.credits)} 點`;
    $('search').hidden=$('mode').value!=='other';
    if($('mode').value==='self')recipient=ownRecipient();
    $('recipient').textContent=recipient?`收款人：${recipient.name}\n玩家編號：${recipient.uid}`:($('mode').value==='self'?'請先在轉入遊戲登入同一個 Google 帳號，並進入該遊戲建立存檔。':'請搜尋並選擇收款玩家。');
    const amount=Number($('amount').value),same=$('game').value===gameId&&recipient?.uid===uid;
    const valid=validTransferAmount(amount)&&amount<=state.credits;
    $('amount').max=String(Math.min(TRANSFER_LIMIT,state.credits||0));
    $('after').textContent=!state.canSend?(state.reason||'請先完成本局並收分。'):same?'自己的點數請轉到另一款遊戲。':valid?`轉出後剩下 ${fmt(state.credits-amount)} 點。`:'請輸入 1～100,000 的整數，且不可超過可用點數。';
    for(const name of ['game','mode','amount','query','find','more','back','again','check','retry'])$(name).disabled=busy;
    $('next').disabled=busy||!state.canSend||!recipient||!valid||same;
    $('send').disabled=busy||!state.canSend||!confirmed||state.revision!==confirmed.revision;
    $('close').disabled=false;
  }
  function reset(){sequence++;confirmed=null;recipient=null;status('');$('results').replaceChildren();$('query').value='';$('amount').value='50';$('more').hidden=true;setStage('form');}
  function showPending(stored){
    const a=stored.args;
    $('pending-summary').textContent=`${title(a.sourceGame)} → ${title(a.targetGame)}\n收款玩家：${a.targetUid}\n${fmt(a.amount)} 點\n編號：${a.requestId}`;
    setStage('pending');
  }
  async function history(){
    const uid=sessionUid;
    try{
      const value=await client.history();if(uid!==sessionUid||!dialog.open)return;
      $('history-list').replaceChildren();
      for(const row of (value.transfers||[]).slice(0,20)){
        const incoming=row.direction==='received'||(row.targetGame===gameId&&row.targetUid===uid);
        const li=doc.createElement('li');
        li.textContent=`${incoming?'轉入 +':'轉出 −'}${fmt(row.amount)} 點 · ${title(row.sourceGame)} → ${title(row.targetGame)} · ${incoming?row.sourceName:row.targetName} · ${{completed:'完成',pending:'處理中',rejected:'未轉出'}[row.status]||'待確認'}`;
        const small=doc.createElement('small');small.textContent=`${new Date(row.at).toLocaleString('zh-TW')} · ${row.requestId}`;li.append(small);$('history-list').append(li);
      }
      if(!$('history-list').children.length){const li=doc.createElement('li');li.textContent='尚無轉帳紀錄。';$('history-list').append(li);}
    }catch(error){if(uid===sessionUid){$('history-list').textContent=error.message||'暫時無法讀取紀錄。';}}
  }
  function displayResult(result){
    if(!result)return;
    if(['pending','not-found'].includes(result.status)){
      const stored=client.pending();if(stored)showPending(stored);
      status(result.status==='not-found'?'尚未收到這筆請求，請按「重試同一筆」。':'轉帳正在處理中，稍後可查詢進度。');
    }else{
      setStage('done');status('');
      $('result').textContent=result.status==='completed'?`已完成轉帳 ${fmt(result.amount)} 點\n${title(result.sourceGame)} → ${title(result.targetGame)}\n收款人：${result.targetName}\n編號：${result.requestId}`:`未轉出點數：${result.message||'這筆轉帳未通過確認，請重新核對。'}\n編號：${result.requestId}`;
      Promise.resolve().then(()=>onChanged()).catch(()=>{});void history();
    }
  }
  async function perform(action){
    if(busy)return;
    busy=true;const uid=sessionUid;refresh();status('正在確認轉出與入帳…');
    try{const result=await action();if(uid===sessionUid&&getState().uid===uid)displayResult(result);}
    catch(error){if(uid===sessionUid){try{const stored=client.pending();if(stored)showPending(stored);}catch{}status(error.message||'回覆未確認，請重試同一筆。');}}
    finally{if(uid===sessionUid){busy=false;refresh();}}
  }
  async function find(more=false){
    const request=++sequence,targetGame=$('game').value,query=$('query').value.trim();
    if(!more){offset=0;$('results').replaceChildren();recipient=null;}
    $('more').hidden=true;status('正在搜尋玩家…');refresh();
    try{
      const result=await client.search(targetGame,query,more?offset+20:0);
      if(request!==sequence||!dialog.open||stage!=='form'||$('mode').value!=='other')return;
      offset=result.offset;
      for(const player of result.players||[]){
        const select=doc.createElement('button');select.type='button';select.className='at-person';select.textContent=player.name;
        const small=doc.createElement('small');small.textContent=player.uid;select.append(small);
        select.onclick=()=>{recipient=player;status('已選擇收款玩家，請核對編號並輸入點數。');refresh();$('amount').focus();};
        $('results').append(select);
      }
      $('more').hidden=!result.hasMore;status(result.players?.length?'請選擇收款玩家。':'找不到玩家；對方須先進入這款遊戲建立存檔。');
    }catch(error){if(request===sequence)status(error.message||'搜尋失敗，請稍後再試。');}
  }
  const open=()=>{
    if(button.disabled)return;
    sessionUid=getState().uid;busy=false;reset();dialog.showModal();refresh();
    try{const stored=client.pending();if(stored){showPending(stored);void perform(()=>client.status());}}catch(error){setStage('done');$('again').disabled=true;status(error.message);}
    void history();
  };
  button.addEventListener('click',open);
  $('close').onclick=()=>dialog.close();
  dialog.addEventListener('close',()=>{sequence++;clearTimeout(timer);});
  for(const name of ['game','mode'])$(name).onchange=()=>{sequence++;recipient=null;confirmed=null;$('results').replaceChildren();$('more').hidden=true;status('');refresh();};
  $('query').oninput=()=>{clearTimeout(timer);sequence++;timer=setTimeout(()=>void find(),800);};
  $('query').onkeydown=event=>{if(event.key==='Enter'){event.preventDefault();clearTimeout(timer);void find();}};
  $('find').onclick=()=>{clearTimeout(timer);void find();};$('more').onclick=()=>void find(true);
  $('amount').oninput=refresh;
  $('next').onclick=()=>{
    refresh();if($('next').disabled)return;
    const state=getState();confirmed={targetGame:$('game').value,targetUid:recipient.uid,recipientMode:$('mode').value,amount:Number($('amount').value),revision:state.revision};
    $('summary').textContent=`轉出：${title(gameId)}\n轉入：${title(confirmed.targetGame)}\n收款人：${recipient.name}\n玩家編號：${recipient.uid}\n點數：${fmt(confirmed.amount)}\n轉出後剩下：${fmt(state.credits-confirmed.amount)} 點`;
    status('');setStage('confirm');$('send').focus();
  };
  $('back').onclick=()=>{confirmed=null;status('');setStage('form');};
  $('send').onclick=()=>{
    refresh();if($('send').disabled){status('積分或牌局已更新，請返回重新核對。');return;}
    const {targetGame,targetUid,recipientMode,amount}=confirmed;void perform(()=>client.send({targetGame,targetUid,recipientMode,amount}));
  };
  $('check').onclick=()=>void perform(()=>client.status());$('retry').onclick=()=>void perform(()=>client.retry());
  $('again').onclick=()=>{try{const stored=client.pending();if(stored){showPending(stored);return;}reset();}catch(error){status(error.message);}};
  refresh();
  return {refresh,destroy(){destroyed=true;clearTimeout(timer);sequence++;button.removeEventListener('click',open);dialog.remove();style.remove();}};
}
