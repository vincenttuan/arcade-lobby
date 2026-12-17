import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ARCADE_GAMES,createArcadeAuth} from '../shared/arcade-auth.js';
function fixture({failLogin,failLogout,mismatch,popupFailure,noCredential,legacyUser}={}){
  const apps=[],calls=[],auths=new Map();
  const user=(id,sub='google-person')=>({uid:`uid-${id}`,displayName:'測試玩家',providerData:[{providerId:'google.com',uid:sub}]});
  const appSdk={getApps:()=>apps,initializeApp(options,name='[DEFAULT]'){if(apps.some(a=>a.name===name))throw new Error('duplicate');const app={name,options};apps.push(app);return app;}};
  let resolvePopup;
  class GoogleAuthProvider{setCustomParameters(){}static credentialFromResult(){return noCredential?null:{accessToken:'memory-only-access',idToken:'wrong-project-audience'};}static credential(idToken,accessToken){assert.equal(idToken,null);return {accessToken};}}
  const authSdk={browserLocalPersistence:'LOCAL',GoogleAuthProvider,
    getAuth(app){if(!auths.has(app.name))auths.set(app.name,{app,currentUser:app.name==='[DEFAULT]'?legacyUser:null,async authStateReady(){}});return auths.get(app.name);},
    async setPersistence(auth,persistence){calls.push(['persist',auth.app.name,persistence]);},
    signInWithPopup(auth){calls.push(['popup',auth.app.name]);if(popupFailure)return Promise.reject({code:'auth/popup-closed-by-user'});return new Promise(resolve=>{resolvePopup=()=>{auth.currentUser=user(auth.app.name);resolve({user:auth.currentUser});};});},
    async signInWithCredential(auth,credential){calls.push(['credential',auth.app.name]);assert.equal(credential.accessToken,'memory-only-access');if(auth.app.name===failLogin)throw {code:'auth/network-request-failed'};auth.currentUser=user(auth.app.name,auth.app.name===mismatch?'different-person':'google-person');return {user:auth.currentUser};},
    async signOut(auth){calls.push(['logout',auth.app.name]);if(auth.app.name===failLogout)throw new Error('failed');auth.currentUser=null;},
    async updateCurrentUser(auth,u){calls.push(['migrate',auth.app.name]);auth.currentUser=u;},
    onAuthStateChanged(auth,callback){callback(auth.currentUser);return ()=>calls.push(['unwatch',auth.app.name]);}
  };
  return {appSdk,authSdk,calls,auths,completePopup:()=>resolvePopup(),user};
}
test('one popup creates three persistent named sessions without changing project UIDs',async()=>{
  const f=fixture(),statuses=[];const hub=await createArcadeAuth({...f,onSyncStatus:s=>statuses.push(s.status)});
  assert.deepEqual(f.calls.filter(c=>c[0]==='persist').map(c=>c[1]),ARCADE_GAMES.map(g=>g.id));
  const promise=hub.signIn();assert.equal(f.calls.at(-1)[0],'popup');f.completePopup();await promise;
  assert.equal(f.calls.filter(c=>c[0]==='popup').length,1);assert.equal(f.calls.filter(c=>c[0]==='credential').length,2);
  assert.equal(new Set(hub.sessions().map(s=>s.googleSubject)).size,1);assert.equal(new Set(hub.sessions().map(s=>s.user.uid)).size,3);
  assert.deepEqual(statuses,['syncing','ready']);
});
test('each game starts the central popup and receives its own Firebase user',async()=>{
  for(const game of ARCADE_GAMES){const f=fixture();const c=await createArcadeAuth({...f,gameId:game.id});const p=c.signIn();f.completePopup();const result=await p;assert.equal(f.calls.find(c=>c[0]==='popup')[1],'small-mary');assert.equal(c.sessions().filter(s=>s.user).length,3);assert.equal(result.user.uid,'uid-'+game.id);}
});
test('legacy poker session migrates without signing in again and cannot resurrect after logout',async()=>{
  const old={uid:'preserved-id',providerData:[{providerId:'google.com',uid:'google-person'}]};
  const f=fixture({legacyUser:old});const c=await createArcadeAuth({...f,gameId:'golden-poker-5pk',migrateLegacyDefault:true});
  assert.equal(c.auth.currentUser.uid,'preserved-id');assert.equal(f.auths.get('[DEFAULT]').currentUser,null);await c.signOutAll();assert.equal(c.auth.currentUser,null);assert.equal(f.calls.filter(c=>c[0]==='popup').length,0);
});
test('new named session wins over obsolete default session',async()=>{
  const f=fixture({legacyUser:{uid:'old'}});const game=ARCADE_GAMES[1];const app=f.appSdk.initializeApp(game.config,game.id);f.authSdk.getAuth(app).currentUser={uid:'new'};
  const c=await createArcadeAuth({...f,gameId:game.id,migrateLegacyDefault:true});assert.equal(c.auth.currentUser.uid,'new');assert.equal(f.auths.get('[DEFAULT]').currentUser,null);
});
test('partial failure names the affected game and never reports complete',async()=>{
  const f=fixture({failLogin:'golden-poker-7pk'}),statuses=[];const c=await createArcadeAuth({...f,onSyncStatus:s=>statuses.push(s.status)});const p=c.signIn();f.completePopup();await assert.rejects(p,e=>e.code==='arcade/partial-sync'&&e.details[0].id==='golden-poker-7pk');assert.equal(statuses.at(-1),'partial');assert.equal(c.sessions().filter(s=>s.user).length,2);
});
test('provider identity mismatch is signed out and reported',async()=>{
  const f=fixture({mismatch:'golden-poker-5pk'});const c=await createArcadeAuth(f);const p=c.signIn();f.completePopup();await assert.rejects(p,{code:'arcade/partial-sync'});assert.equal(f.auths.get('golden-poker-5pk').currentUser,null);
});
test('popup cancellation does not log into the other projects',async()=>{
  const f=fixture({popupFailure:true});const c=await createArcadeAuth(f);await assert.rejects(c.signIn(),{code:'auth/popup-closed-by-user'});assert.equal(f.calls.filter(c=>c[0]==='credential').length,0);
});
test('missing credential fails explicitly',async()=>{const f=fixture({noCredential:true});const c=await createArcadeAuth(f);const p=c.signIn();f.completePopup();await assert.rejects(p,{code:'arcade/missing-credential'});});
test('concurrent sign-in and sign-out cannot race within the controller',async()=>{
  const f=fixture();const c=await createArcadeAuth(f);const p=c.signIn();await assert.rejects(c.signIn(),{code:'arcade/busy'});await assert.rejects(c.signOutAll(),{code:'arcade/busy'});f.completePopup();await p;await c.signOutAll();assert.ok(c.sessions().every(s=>!s.user));
});
test('sign-out attempts all projects even if one fails',async()=>{const f=fixture({failLogout:'small-mary'});const c=await createArcadeAuth(f);await assert.rejects(c.signOutAll(),{code:'arcade/partial-signout'});assert.equal(f.calls.filter(c=>c[0]==='logout').length,3);});
test('watch unsubscribes all auth observers',async()=>{const f=fixture();const c=await createArcadeAuth(f);const stop=c.watch(s=>assert.equal(s.length,3));stop();assert.equal(f.calls.filter(c=>c[0]==='unwatch').length,3);});
test('unknown game and conflicting config are rejected',async()=>{const f=fixture();await assert.rejects(createArcadeAuth({...f,gameId:'unknown'}));f.appSdk.initializeApp({apiKey:'wrong'},'small-mary');await assert.rejects(createArcadeAuth(f),/configuration mismatch/);});

function holdInitialization(f,id){
  let resolve,reject;
  const wait=new Promise((yes,no)=>{resolve=yes;reject=no;});
  const original=f.authSdk.setPersistence;
  f.authSdk.setPersistence=(auth,persistence)=>{original(auth,persistence);return auth.app.name===id?wait:Promise.resolve();};
  return {resolve,reject};
}
test('a stalled secondary does not block primary and is not falsely signed out',async()=>{
  const f=fixture(),held=holdInitialization(f,'golden-poker-7pk');
  const c=await createArcadeAuth({...f,initializationTimeoutMs:50});
  const snapshots=[];const stop=c.watch(s=>snapshots.push(s));
  assert.equal(c.sessions()[2].loading,true);assert.equal(c.sessions()[0].loading,false);
  f.auths.get('golden-poker-7pk').currentUser=f.user('golden-poker-7pk');
  held.resolve();await new Promise(resolve=>setImmediate(resolve));
  assert.equal(snapshots.at(-1)[2].googleSubject,'google-person');assert.equal(snapshots.at(-1)[2].loading,false);stop();
});
test('a failed secondary stays explicit without rejecting primary startup',async()=>{
  const f=fixture(),held=holdInitialization(f,'golden-poker-7pk');const c=await createArcadeAuth(f);
  held.reject({code:'auth/network-request-failed'});await new Promise(resolve=>setImmediate(resolve));
  assert.equal(c.sessions()[2].errorCode,'auth/network-request-failed');assert.equal(c.sessions()[2].loading,false);
  const p=c.signIn();f.completePopup();await assert.rejects(p,e=>e.code==='arcade/partial-sync'&&e.details[0].id==='golden-poker-7pk');
});
test('popup starts in click turn while secondary loads, without credential races',async()=>{
  const f=fixture(),held=holdInitialization(f,'golden-poker-7pk');const c=await createArcadeAuth(f);
  const p=c.signIn();assert.equal(f.calls.at(-1)[0],'popup');f.completePopup();await new Promise(resolve=>setImmediate(resolve));
  assert.equal(f.calls.some(x=>x[0]==='credential'&&x[1]==='golden-poker-7pk'),false);
  held.resolve();await p;assert.ok(c.sessions().every(s=>s.googleSubject));
});
test('primary initialization times out without starting login or losing an existing session',async()=>{
  const f=fixture(),held=holdInitialization(f,'small-mary');
  await assert.rejects(createArcadeAuth({...f,initializationTimeoutMs:5}),{code:'arcade/initialization-timeout'});
  assert.equal(f.calls.some(x=>['popup','logout','credential'].includes(x[0])),false);held.resolve();
});
test('sign-out waits for restoration and cannot resurrect a late secondary session',async()=>{
  const f=fixture(),held=holdInitialization(f,'golden-poker-7pk');const c=await createArcadeAuth(f);const p=c.signOutAll();
  f.auths.get('golden-poker-7pk').currentUser=f.user('golden-poker-7pk');held.resolve();await p;
  assert.ok(c.sessions().every(s=>!s.user&&!s.loading));
});
test('timed-out secondary sign-out stays partial and can be retried after recovery',async()=>{
  const f=fixture(),held=holdInitialization(f,'golden-poker-7pk');const c=await createArcadeAuth({...f,initializationTimeoutMs:5});
  await assert.rejects(c.signOutAll(),{code:'arcade/partial-signout'});
  f.auths.get('golden-poker-7pk').currentUser=f.user('golden-poker-7pk');held.resolve();await c.signOutAll();assert.ok(c.sessions().every(s=>!s.user));
});
test('unsubscribe also stops background initialization notifications',async()=>{
  const f=fixture(),held=holdInitialization(f,'golden-poker-7pk');const c=await createArcadeAuth(f);let count=0;
  const stop=c.watch(()=>count++);stop();const before=count;held.resolve();await new Promise(resolve=>setImmediate(resolve));assert.equal(count,before);
});
