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
 assert.equal(f.db.size,6);assert.ok([...f.db.keys()].every(k=>!k.includes('googleA')));
});
test('exact 24-hour boundary clears warning, not midnight or 24 hours after showing it',()=>{
 const f=fixture(),start=f.now;f.record('a',999);f.now+=10000;
 const warning=f.record('a',1);assert.equal(warning.warningClearsAt,start+DAY);
 f.now=start+DAY-1;assert.equal(f.c.usageSnapshot_(f.c.usageMerge_(f.c.usageDecode_([...f.db].find(([k])=>k.startsWith('u1:'))[1]),[],f.now),f.now).warning,true);
 f.now=start+DAY;const next=f.record('a',1);assert.equal(next.count,2);assert.equal(next.warning,false);
});
test('saturation keeps newest 1000 attempts and correct warning expiry',()=>{
 const f=fixture(),start=f.now;f.record('a',1000);f.now+=2000;
 const next=f.record('a',1000);assert.equal(next.count,1000);assert.equal(next.isLowerBound,true);assert.equal(next.warningClearsAt,start+2000+DAY);
 const decoded=f.c.usageDecode_([...f.db].find(([k])=>k.startsWith('u1:'))[1]);assert.equal(decoded.length,1);assert.equal(decoded[0].at,start+2000);
});
test('late execution reports merge by attempt time rather than arrival order',()=>{
 const f=fixture();f.record('a',700);f.now+=2000;f.record('a',500);
 const n=f.record('a',300,f.now-5000);assert.equal(n.count,1000);assert.equal(n.warningClearsAt,f.now-2000+DAY);
});
test('genuine retries consume new attempts; two bounded counter read/writes, no network service exists',()=>{
 const f=fixture();f.record('a',3);const before={...f.counts};assert.equal(f.record('a',2).count,5);
 assert.equal(f.counts.reads-before.reads,2);assert.equal(f.counts.writes-before.writes,2);assert.equal(f.counts.scans-before.scans,0);
 assert.equal(f.logs.at(-1).attempts,2);assert.equal(f.logs.at(-1).status,'ok');assert.ok(!JSON.stringify(f.logs).includes('googleSubject'));
});
test('busy lock, corrupt storage and write failure return unknown, never zero',()=>{
 const f=fixture();f.record('a',1000);f.busy=true;assert.equal(f.record('a').reason,'lock-busy');assert.equal(f.locked,false);
 f.busy=false;f.fail=true;const failure=f.record('a');assert.equal(failure.status,'unavailable');assert.equal(failure.count,undefined);assert.equal(f.locked,false);
 f.fail=false;const key=[...f.db.keys()].find(k=>k.startsWith('u1:'));f.db.set(key,'broken');assert.equal(f.record('a').status,'unavailable');assert.equal(f.db.get(key),'broken');
});
test('malformed game, future events and malformed counters do not write',()=>{
 const f=fixture();for(const input of [null,{googleSubject:'x',gameId:'other',events:[]},{googleSubject:'x',gameId:'small-mary',events:[{at:f.now+1,count:1}]},{googleSubject:'x',gameId:'small-mary',events:[{at:f.now,count:-1}]}])assert.equal(f.c.recordUsage(input).status,'unavailable');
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
 const f=fixture();assert.equal(f.c.verifyUsagePureRuntime().verified,true);assert.equal(f.c.verifyQuotaMonitorPureRuntime().verified,true);assert.deepEqual(f.counts,{reads:0,writes:0,scans:0,deletes:0});
});

test('aggregate is not truncated at 1000 and unknown identities never create a personal counter',()=>{
 const f=fixture();f.record(null,2000);f.record('email@example.com',3000,f.now,'golden-poker-5pk');f.record('a',4000,f.now,'golden-poker-7pk');
 const s=f.c.getQuotaSummary();assert.equal(s.recordedTotal,9000);assert.equal(s.status,'ok');assert.equal(s.referenceRemaining,null);assert.equal(s.actualRemaining,null);assert.equal(s.completeWindow,false);
 assert.equal([...f.db.keys()].filter(k=>k.startsWith('u1:')).length,1);assert.ok(!JSON.stringify([...f.db]).includes('email@example.com'));
});
test('initial or partial collection does not claim a free balance; complete window only offers a reference',()=>{
 const f=fixture();let s=f.c.getQuotaSummary();assert.equal(s.recordedTotal,null);assert.equal(s.referenceRemaining,null);
 for(const g of ['small-mary','golden-poker-5pk','golden-poker-7pk'])f.record(null,100,f.now,g);
 f.now+=DAY+60000;for(const g of ['small-mary','golden-poker-5pk','golden-poker-7pk'])f.record(null,200,f.now,g);
 s=f.c.getQuotaSummary();assert.equal(s.recordedTotal,600);assert.equal(s.completeWindow,true);assert.equal(s.referenceRemaining,19400);assert.equal(s.actualRemaining,null);
 f.record(null,10000);f.record(null,10000);assert.equal(f.c.getQuotaSummary().referenceRemaining,0);
});
test('minute boundary retains up to 59 extra seconds then expires without writing or polling',()=>{
 const f=fixture();f.now=Math.floor(f.now/60000)*60000+100;f.record(null,50);const start=f.now,before=f.counts.writes;
 f.now=start+DAY+59000;assert.equal(f.c.getQuotaSummary().recordedTotal,50);
 f.now=start+DAY+60000;assert.equal(f.c.getQuotaSummary().recordedTotal,0);assert.equal(f.counts.writes,before);
});
test('corrupt aggregate remains unavailable and cannot erase independent personal warning',()=>{
 const f=fixture();const initial=f.record('a',1000);assert.equal(initial.aggregateRecorded,true);f.db.set('q2:small-mary','broken');const warning=f.record('a',1);assert.equal(warning.warning,true);assert.equal(warning.aggregateRecorded,false);assert.equal(f.db.get('q2:small-mary'),'broken');
 const s=f.c.getQuotaSummary();assert.equal(s.recordedTotal,null);assert.equal(s.referenceRemaining,null);assert.equal(s.games[0].status,'unavailable');
 f.busy=true;assert.equal(f.c.getQuotaSummary().status,'unavailable');assert.equal(f.locked,false);
});
test('only explicit true exhaustion records a dated observation; cooldown zero events cannot extend it',()=>{
 const f=fixture();f.c.recordUsage({gameId:'small-mary',googleSubject:null,events:[{at:f.now,count:1}],quotaExhausted:true});const at=f.now;f.now+=1000;
 f.c.recordUsage({gameId:'small-mary',googleSubject:null,events:[],quotaExhausted:true});assert.equal(f.c.getQuotaSummary().lastQuotaErrorAt,at);
 f.c.recordUsage({gameId:'small-mary',googleSubject:null,events:[{at:f.now,count:1}],quotaExhausted:'true'});assert.equal(f.c.getQuotaSummary().lastQuotaErrorAt,at);
});
test('diagnostic aggregate and personal warning probes cannot pollute real totals',()=>{
 const f=fixture();f.c.recordDiagnosticUsage({gameId:'small-mary',runId:'probe',events:[{at:f.now,count:1000}]});
 for(const [gameId,count] of [['small-mary',600],['golden-poker-5pk',300],['golden-poker-7pk',100]])f.c.recordDiagnosticQuota({runId:'qprobe',gameId,events:[{at:f.now,count}]});
 assert.equal(f.c.getDiagnosticQuotaSummary({runId:'qprobe'}).recordedTotal,1000);assert.equal(f.c.getQuotaSummary().recordedTotal,null);
 assert.equal(f.c.getDiagnosticQuotaSummary({runId:'qprobe'}).referenceRemaining,null);
});
test('full minute record fits Properties size and safe integer corruption is rejected',()=>{
 const f=fixture(),minute=Math.floor(f.now/60000),p={v:2,startedAt:f.now-DAY-60000,updatedAt:f.now,lastQuotaErrorAt:null,buckets:Array.from({length:1441},(_,i)=>({minute:minute-1440+i,count:14}))};
 const raw=f.c.quotaEncode_(p);assert.ok(raw.length<8500);assert.equal(f.c.quotaDecode_(raw,f.now).buckets.length,1441);
 assert.throws(()=>f.c.quotaAdd_(Number.MAX_SAFE_INTEGER,1));
});
