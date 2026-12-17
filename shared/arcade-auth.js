// Public Firebase web configuration. Keep OAuth credentials in memory only.
export const ARCADE_GAMES = [
  {id:'small-mary', title:'小瑪莉', config:{projectId:'small-mary-vincenttuan',appId:'1:806245253343:web:1f0fb2ff8d1433b091a96a',apiKey:'AIzaSyBcGwQcS20y0LnRs3mzRhBQwJs7zvew_Nc',authDomain:'small-mary-vincenttuan.firebaseapp.com',messagingSenderId:'806245253343',databaseURL:'https://small-mary-vincenttuan-default-rtdb.asia-southeast1.firebasedatabase.app'}},
  {id:'golden-poker-5pk',title:'金撲克 5PK',config:{projectId:'golden-5pk-vincenttuan',appId:'1:644110469594:web:70ded976f64772e080d8e3',apiKey:'AIzaSyAkAjElxz3xvDRbOy4zvBliHIwkm_dm3uc',authDomain:'golden-5pk-vincenttuan.firebaseapp.com',messagingSenderId:'644110469594',databaseURL:'https://golden-5pk-vincenttuan-default-rtdb.asia-southeast1.firebasedatabase.app'}},
  {id:'golden-poker-7pk',title:'金撲克 7PK',config:{projectId:'golden-7pk-vincenttuan',appId:'1:831862483112:web:0615da69d3da87c7773a9d',apiKey:'AIzaSyDejJwGUXBzBfBXppNJFIMI1yGv_LrYvlk',authDomain:'golden-7pk-vincenttuan.firebaseapp.com',messagingSenderId:'831862483112',databaseURL:'https://golden-7pk-vincenttuan-default-rtdb.asia-southeast1.firebasedatabase.app'}}
];

const googleSubject = user => user?.providerData?.find(p => p.providerId === 'google.com')?.uid || null;
const failure = (code,message,details=[]) => Object.assign(new Error(message),{code,details});

export async function createArcadeAuth({appSdk,authSdk,gameId='small-mary',migrateLegacyDefault=false,onSyncStatus=()=>{},initializationTimeoutMs=15000}) {
  if (!ARCADE_GAMES.some(game=>game.id===gameId)) throw new Error('Unknown arcade game');
  const entries = ARCADE_GAMES.map(game=>{
    const existing=appSdk.getApps().find(app=>app.name===game.id);
    if(existing && existing.options.apiKey!==game.config.apiKey) throw new Error('Arcade Firebase app configuration mismatch');
    const app=existing || appSdk.initializeApp(game.config,game.id);
    const auth=authSdk.getAuth(app);auth.languageCode='zh-TW';
    return {...game,app,auth,state:'loading',error:null};
  });
  const observers=new Set();
  const notify=()=>{for(const callback of observers){try{callback(sessions());}catch{/* UI callbacks do not own auth state. */}}};
  const sessions=()=>entries.map(({id,title,auth,state,error})=>({id,title,user:state==='ready'?auth.currentUser:null,googleSubject:state==='ready'?googleSubject(auth.currentUser):null,loading:state==='loading',errorCode:error?.code||null}));
  function bounded(promise,title){
    let timer;
    return Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(failure('arcade/initialization-timeout',`${title} 登入狀態讀取逾時，請確認網路後重新整理。`)),initializationTimeoutMs);})]).finally(()=>clearTimeout(timer));
  }
  // Start all projects concurrently, but a slow secondary must not block play.
  // Handle every background rejection; an unknown session is never signed-out.
  for(const entry of entries){
    entry.ready=(async()=>{
      try{
        await authSdk.setPersistence(entry.auth,authSdk.browserLocalPersistence);
        await entry.auth.authStateReady();entry.state='ready';
      }catch(error){entry.state='error';entry.error=error;}
      notify();
    })();
  }
  async function waitReady(entry){
    await bounded(entry.ready,entry.title);
    if(entry.state==='error') throw entry.error;
  }
  const primary=entries.find(entry=>entry.id===gameId);
  await waitReady(primary);
  // One existing OAuth client/redirect handler; separate Firebase identities.
  const googleEntry=entries.find(entry=>entry.id==='small-mary');
  // Older poker releases used [DEFAULT]. Copy only this project's session with
  // the official API, then clear the old slot so sign-out cannot resurrect it.
  if(migrateLegacyDefault){
    let legacyApp=appSdk.getApps().find(app=>app.name==='[DEFAULT]');
    if(!legacyApp) legacyApp=appSdk.initializeApp(primary.config);
    if(legacyApp.options.apiKey===primary.config.apiKey){
      const legacy=authSdk.getAuth(legacyApp);await bounded(legacy.authStateReady(),primary.title);
      if(!primary.auth.currentUser && legacy.currentUser) await authSdk.updateCurrentUser(primary.auth,legacy.currentUser);
      if(legacy.currentUser) await authSdk.signOut(legacy);
    }
  }
  let pending=false;
  function report(status,failed=[]){
    const detail={status,failed};
    try {onSyncStatus(detail);} catch {/* UI callbacks must not interrupt authentication. */}
    if(typeof globalThis.dispatchEvent==='function' && typeof CustomEvent==='function') globalThis.dispatchEvent(new CustomEvent('arcade-auth-status',{detail}));
  }
  function watch(callback){
    observers.add(callback);
    const unsubscribes=entries.map(({auth})=>authSdk.onAuthStateChanged(auth,()=>callback(sessions())));
    return ()=>{observers.delete(callback);unsubscribes.forEach(unsubscribe=>unsubscribe());};
  }
  function signIn(){
    if(pending) return Promise.reject(failure('arcade/busy','登入同步中，請稍候。'));
    pending=true;report('syncing');
    const provider=new authSdk.GoogleAuthProvider();provider.setCustomParameters({prompt:'select_account'});
    // Start the popup in the user's click handler, before any await.
    let popup;
    try {popup=authSdk.signInWithPopup(googleEntry.auth,provider);} catch(error){pending=false;report('error');return Promise.reject(error);}
    return Promise.resolve(popup).then(async result=>{
      await waitReady(googleEntry);
      const source=authSdk.GoogleAuthProvider.credentialFromResult(result);
      const subject=googleSubject(result.user);
      if(!source?.accessToken || !subject) throw failure('arcade/missing-credential','未取得共用登入授權，請重新登入。');
      // Access-token-only avoids carrying a project-specific ID-token audience.
      const credential=authSdk.GoogleAuthProvider.credential(null,source.accessToken);
      const targets=entries.filter(entry=>entry.id!==googleEntry.id);
      const results=await Promise.allSettled(targets.map(async entry=>{
        await waitReady(entry);
        const linked=await authSdk.signInWithCredential(entry.auth,credential);
        if(googleSubject(linked.user)!==subject){
          await authSdk.signOut(entry.auth);
          throw failure('arcade/account-mismatch','Google 帳號不一致，已停止同步。');
        }
      }));
      const failed=results.flatMap((result,index)=>result.status==='rejected'?[{id:targets[index].id,title:targets[index].title,code:result.reason?.code||'auth/network-request-failed'}]:[]);
      if(failed.length) throw failure('arcade/partial-sync',`${failed.map(game=>game.title).join('、')} 尚未完成登入，請回大廳重試。`,failed);
      report('ready');return {...result,user:primary.auth.currentUser};
    }).catch(error=>{report(error.code==='arcade/partial-sync'?'partial':'error',error.details||[]);throw error;}).finally(()=>{pending=false;});
  }
  async function signOutAll(){
    if(pending) throw failure('arcade/busy','登入同步中，請稍候再登出。');
    pending=true;report('signing-out');
    try {
      const results=await Promise.allSettled(entries.map(async entry=>{await waitReady(entry);await authSdk.signOut(entry.auth);}));
      const failed=results.flatMap((result,index)=>result.status==='rejected'?[{id:entries[index].id,title:entries[index].title}]:[]);
      if(failed.length) throw failure('arcade/partial-signout','部分遊戲尚未登出，請重試。',failed);
      report('signed-out');
    }catch(error){report('error',error.details||[]);throw error;}finally{pending=false;}
  }
  return {app:primary.app,auth:primary.auth,signIn,signOutAll,sessions,watch};
}
