import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const source=readFileSync(new URL('../server/usage-library.gs',import.meta.url),'utf8');
const DAY=86400000;
function fixture(){
 let now=1797600000000,locked=false,busy=false,fail=false;const db=new Map(),counts={reads:0,writes:0,scans:0,deletes:0},logs=[];
 const api={getProperty(k){counts.reads++;return db.get(k)??null;},setProperty(k,v){counts.writes++;if(fail)throw Error('storage');assert.ok(v.length<=8500);db.set(k,v);},getProperties(){counts.scans++;return Object.fromEntries(db);},deleteProperty(k){counts.deletes++;db.delete(k);}};
 const c=vm.createContext({Date:{now:()=>now},console:{log:s=>logs.push(JSON.parse(s))},PropertiesService:{getScriptProperties:()=>api},LockService:{getScriptLock:()=>({tryLock(ms){assert.equal(ms,150);if(busy||locked)return false;locked=true;return true;},releaseLock(){locked=false;}})},Utilities:{DigestAlgorithm:{SHA_256:'sha256'},Charset:{UTF_8:'utf8'},computeDigest:(alg,s)=>[...createHash(alg).update(s).digest()]}});
 vm.runInContext(source,c);
 return {c,db,counts,logs,get now(){return now;},set now(v){now=v;},set busy(v){busy=v;},set fail(v){fail=v;},get locked(){return locked;},record(subject,count=1,at=now,gameId='small-mary'){return c.recordUsage({googleSubject:subject,gameId,events:[{at,count}]});}};
}
test('three games share a verified identity, other identities and diagnostic counters stay separate',()=>{
 const f=fixture();assert.equal(f.record('googleA',600).count,600);
 assert.equal(f.record('googleA',300,f.now,'golden-poker-5pk').count,900);
 assert.equal(f.record('googleA',100,f.now,'golden-poker-7pk').warning,true);
 assert.equal(f.record('googleB',1).count,1);
 assert.equal(f.c.recordDiagnosticUsage({runId:'googleA',gameId:'small-mary',events:[{at:f.now,count:1}]}).count,1);
 assert.equal(f.db.size,3);assert.ok([...f.db.keys()].every(k=>!k.includes('googleA')));
});
test('exact 24-hour boundary clears warning, not midnight or 24 hours after showing it',()=>{
 const f=fixture(),start=f.now;f.record('a',999);f.now+=10000;
 const warning=f.record('a',1);assert.equal(warning.warningClearsAt,start+DAY);
 f.now=start+DAY-1;assert.equal(f.c.usageSnapshot_(f.c.usageMerge_(f.c.usageDecode_([...f.db.values()][0]),[],f.now),f.now).warning,true);
 f.now=start+DAY;const next=f.record('a',1);assert.equal(next.count,2);assert.equal(next.warning,false);
});
test('saturation keeps newest 1000 attempts and correct warning expiry',()=>{
 const f=fixture(),start=f.now;f.record('a',1000);f.now+=2000;
 const next=f.record('a',1000);assert.equal(next.count,1000);assert.equal(next.isLowerBound,true);assert.equal(next.warningClearsAt,start+2000+DAY);
 const decoded=f.c.usageDecode_([...f.db.values()][0]);assert.equal(decoded.length,1);assert.equal(decoded[0].at,start+2000);
});
test('late execution reports merge by attempt time rather than arrival order',()=>{
 const f=fixture();f.record('a',700);f.now+=2000;f.record('a',500);
 const n=f.record('a',300,f.now-5000);assert.equal(n.count,1000);assert.equal(n.warningClearsAt,f.now-2000+DAY);
});
test('genuine retries consume new attempts; one report read/write, no network service exists',()=>{
 const f=fixture();f.record('a',3);const before={...f.counts};assert.equal(f.record('a',2).count,5);
 assert.equal(f.counts.reads-before.reads,1);assert.equal(f.counts.writes-before.writes,1);assert.equal(f.counts.scans-before.scans,0);
 assert.equal(f.logs.at(-1).attempts,2);assert.equal(f.logs.at(-1).status,'ok');assert.ok(!JSON.stringify(f.logs).includes('googleSubject'));
});
test('busy lock, corrupt storage and write failure return unknown, never zero',()=>{
 const f=fixture();f.record('a',1000);f.busy=true;assert.equal(f.record('a').reason,'lock-busy');assert.equal(f.locked,false);
 f.busy=false;f.fail=true;const failure=f.record('a');assert.equal(failure.status,'unavailable');assert.equal(failure.count,undefined);assert.equal(f.locked,false);
 f.fail=false;f.db.set([...f.db.keys()][0],'broken');assert.equal(f.record('a').status,'unavailable');assert.equal([...f.db.values()][0],'broken');
});
test('malformed identity, game, future events and malformed counters do not write',()=>{
 const f=fixture();for(const input of [null,{googleSubject:'x',gameId:'other',events:[]},{googleSubject:'email@example.com',gameId:'small-mary',events:[{at:f.now,count:1}]},{googleSubject:'x',gameId:'small-mary',events:[{at:f.now+6000,count:1}]},{googleSubject:'x',gameId:'small-mary',events:[{at:f.now,count:-1}]}])assert.equal(f.c.recordUsage(input).status,'unavailable');
 assert.equal(f.db.size,0);assert.equal(f.counts.writes,0);
});
test('1000 separated timestamps fit property cap and round trip',()=>{
 const f=fixture(),events=Array.from({length:1000},(_,i)=>({at:f.now-DAY+1+i*86400,count:1}));
 const encoded=f.c.usageEncode_(events);assert.ok(encoded.length<8000);
 assert.equal(JSON.stringify(f.c.usageDecode_(encoded)),JSON.stringify(events));
});
test('newest-1000 representation agrees with complete event history through expiry',()=>{
 const f=fixture();let all=[],kept=[];let seed=7;
 for(let i=0;i<4000;i++){seed=(Math.imul(seed,1664525)+1013904223)>>>0;f.now+=seed%60000;const e={at:f.now,count:1+(seed%7)};all.push(e);kept=f.c.usageMerge_(kept,[e],f.now);}
 for(let offset=0;offset<=DAY;offset+=600000){const now=f.now+offset,total=all.filter(e=>e.at>now-DAY).reduce((s,e)=>s+e.count,0),snapshot=f.c.usageSnapshot_(f.c.usageMerge_(kept,[],now),now);assert.equal(snapshot.warning,total>=1000);assert.equal(snapshot.count,Math.min(total,1000));}
});
test('pure editor verification uses no properties or network',()=>{
 const f=fixture();assert.equal(f.c.verifyUsagePureRuntime().verified,true);assert.deepEqual(f.counts,{reads:0,writes:0,scans:0,deletes:0});
});
