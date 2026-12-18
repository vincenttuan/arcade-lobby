import test from 'node:test';
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import {createUsageNotice} from '../shared/arcade-usage.js';
const DAY=86400000,START=1797600000000;
class Element{constructor(doc){this.ownerDocument=doc;this.style={};this.children=[];this.hidden=false;this.value='';}setAttribute(){}append(...children){for(const c of children){this.children.push(c);c.parent=this;}}set textContent(v){this.value=v;this.children=[];}get textContent(){return this.value+this.children.map(c=>c.textContent).join('');}remove(){this.parent.children=this.parent.children.filter(c=>c!==this);}}
function fixture(shared=new Map()){
 const doc={createElement(){return new Element(doc);}},container=new Element(doc),handlers=new Set(),timers=new Map();let account='google-subject-a',now=START,id=0;
 const storage={getItem:k=>shared.get(k)??null,setItem:(k,v)=>shared.set(k,v)};
 const notice=createUsageNotice({container,gameId:'small-mary',getAccountKey:()=>account,storage,clock:()=>now,crypto:webcrypto,
   schedule:(fn,ms)=>{timers.set(++id,{fn,ms});return id;},cancel:key=>timers.delete(key),eventTarget:{addEventListener:(_,fn)=>handlers.add(fn),removeEventListener:(_,fn)=>handlers.delete(fn)}});
 return {notice,container,shared,timers,handlers,storage,get text(){return container.textContent;},get visible(){return !container.children[0]?.hidden;},set account(v){account=v;},set now(v){now=v;}};
}
function usage(count=1000,asOf=START){return {schemaVersion:1,status:'ok',windowMs:DAY,limit:1000,count,isLowerBound:count===1000,warning:count===1000,asOf,nextExpiryAt:count?asOf+10000:null,warningClearsAt:count===1000?asOf+10000:null};}
test('warning is nonblocking, hashes identity and stores only aggregate statistics',async()=>{
 const f=fixture();await f.notice.observe(usage());assert.ok(f.visible);assert.match(f.text,/至少 1,000/);assert.match(f.text,/不限制遊戲/);
 assert.ok(!JSON.stringify([...f.shared]).includes('google-subject-a'));assert.equal(f.shared.size,1);f.notice.destroy();
});
test('below threshold clears only from a newer server snapshot; stale replies cannot bring it back',async()=>{
 const f=fixture();await f.notice.observe(usage());await f.notice.observe(usage(999,START+100));assert.equal(f.visible,false);
 await f.notice.observe(usage(1000,START));assert.equal(f.visible,false);f.notice.destroy();
});
test('local expiry is awaiting update, never a made-up global reset or network request',async()=>{
 const f=fixture();await f.notice.observe(usage());f.now=START+10001;[...f.timers.values()][0].fn();
 assert.match(f.text,/預計解除時間/);assert.match(f.text,/下次正常操作/);assert.equal(f.timers.size,0);
 await f.notice.observe(usage(0,START+10002));assert.equal(f.visible,false);f.notice.destroy();
});
test('unavailable statistics retain warning and do not publish zero',async()=>{
 const f=fixture();await f.notice.observe(usage());const stored=[...f.shared.values()][0];await f.notice.observe({schemaVersion:1,status:'unavailable'});
 assert.match(f.text,/暫時無法更新/);assert.equal([...f.shared.values()][0],stored);f.notice.destroy();
});
test('auth switch and a late pending digest cannot leak an old account notice',async()=>{
 const f=fixture();const pending=f.notice.observe(usage());f.account='google-subject-b';await f.notice.refresh();await pending;
 assert.equal(f.visible,false);assert.equal(f.shared.size,0);f.notice.destroy();
});
test('same-account three-game storage event synchronizes warning and logout does not reset counters',async()=>{
 const shared=new Map(),a=fixture(shared),b=fixture(shared);await b.notice.refresh();await a.notice.observe(usage());
 const [key,newValue]=[...shared][0];for(const fn of b.handlers)fn({key,newValue});assert.equal(b.visible,true);
 b.account=null;await b.notice.refresh();assert.equal(b.visible,false);assert.equal(shared.size,1);
 b.account='google-subject-a';await b.notice.refresh();assert.equal(b.visible,true);a.notice.destroy();b.notice.destroy();
});
test('missing identity does not create a shared anonymous storage entry',async()=>{
 const f=fixture();f.account=null;await f.notice.refresh();await f.notice.observe(usage());assert.equal(f.shared.size,0);assert.equal(f.visible,true);f.notice.destroy();
});
test('malformed usage cannot clear an established warning',async()=>{
 const f=fixture();await f.notice.observe(usage());await f.notice.observe({...usage(0,START+100),limit:2000});assert.equal(f.visible,true);f.notice.destroy();
});
test('same-account refresh preserves memory-only warning and original expiry',async()=>{
 const f=fixture();f.storage.getItem=()=>{throw new Error('blocked');};f.storage.setItem=()=>{throw new Error('blocked');};
 await f.notice.observe(usage());const before=f.text;await f.notice.refresh();assert.equal(f.visible,true);assert.equal(f.text,before);assert.equal(f.timers.size,1);f.notice.destroy();
});
