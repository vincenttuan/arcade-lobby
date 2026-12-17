import { createArcadeAuth } from './shared/arcade-auth.js?v=1';
import { mountLineHandoff } from './shared/line-browser.js?v=1';
const $=id=>document.getElementById(id);
let arcade,busy=false,lastSessions=[];
function render(sessions=lastSessions){
  lastSessions=sessions;
  const logged=sessions.filter(s=>s.googleSubject);
  const same=logged.length===3 && new Set(logged.map(s=>s.googleSubject)).size===1;
  for(const session of sessions){
    const el=document.querySelector(`[data-session="${session.id}"]`);
    el.classList.toggle('ready',!!session.googleSubject);
    el.textContent=session.googleSubject?`已登入 · ${session.user.displayName || 'Google 玩家'}`:'尚未登入';
  }
  $('account-status').textContent=busy?'正在同步三款遊戲的登入狀態，請稍候…':same?`${logged[0].user.displayName||'玩家'}，歡迎回來！三款遊戲皆已登入，可以直接選擇遊戲。`:logged.length?`已登入 ${logged.length} 款遊戲。請按下方按鈕，將三款遊戲同步為同一個 Google 帳號。`:'選擇 Google 帳號後，會一次登入三款遊戲。';
  $('login').disabled=busy;
  $('login').textContent=busy?'登入同步中…':same?'切換 Google 帳號':'Google 登入三款遊戲';
  $('logout').hidden=!logged.length;$('logout').disabled=busy;
}
function showError(error){
  const messages={'auth/popup-closed-by-user':'已取消登入，可隨時再試。','auth/popup-blocked':'請允許登入彈出視窗，再按一次 Google 登入。','auth/network-request-failed':'網路連線不穩定，請確認連線後重試。','auth/unauthorized-domain':'目前網址尚未授權登入，請使用 GitHub 正式大廳。','auth/operation-not-allowed':'其中一款遊戲的 Google 登入尚未啟用，請稍後再試。'};
  $('auth-error').textContent=messages[error.code]||(error.code?.startsWith('arcade/')?error.message:'登入未完成，請稍後重試。');$('auth-error').hidden=false;
}
$('copy-link').onclick=async()=>{try{await navigator.clipboard.writeText('https://vincenttuan.github.io/arcade-lobby/');$('copy-status').textContent='已複製連結';}catch{$('copy-status').textContent='請複製網址列的大廳連結。';}};
$('login').onclick=()=>{
  if(!arcade||busy)return;
  if(/Line\/|FBAN|FBAV|Instagram/i.test(navigator.userAgent)){showError({code:'arcade/browser',message:'請從右上角選單選擇「在瀏覽器開啟」，再登入 Google。'});return;}
  busy=true;$('auth-error').hidden=true;render();
  arcade.signIn().catch(showError).finally(()=>{busy=false;render(arcade.sessions());});
};
$('logout').onclick=async()=>{
  if(!arcade||busy)return;busy=true;$('auth-error').hidden=true;render();
  try{await arcade.signOutAll();}catch(error){showError(error);}finally{busy=false;render(arcade.sessions());}
};
async function boot(){
  if(mountLineHandoff()){
    $('account-status').textContent='請在外部瀏覽器使用 Google 共用登入。';
    $('login').textContent='請用外部瀏覽器開啟';
    document.querySelectorAll('[data-session]').forEach(el=>el.textContent='外部瀏覽器開啟後可登入');
    return;
  }
  try{
    const base='https://www.gstatic.com/firebasejs/13.5.0/';
    const [appSdk,authSdk]=await Promise.all([import(base+'firebase-app.js'),import(base+'firebase-auth.js')]);
    arcade=await createArcadeAuth({appSdk,authSdk});arcade.watch(render);render(arcade.sessions());
  }catch{
    $('account-status').textContent='暫時無法連接登入服務，仍可使用下方遊戲連結。';
    $('login').textContent='登入暫時無法使用';$('login').disabled=true;
    document.querySelectorAll('[data-session]').forEach(el=>el.textContent='登入狀態暫時無法確認');
  }
}
void boot();
