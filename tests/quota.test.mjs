import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createQuotaGuard, QUOTA_STORAGE_KEY, QUOTA_MAX_WAIT_MS } from '../shared/arcade-quota.js';
const quota = { code:'resource-exhausted', reason:'google-urlfetch-daily', scope:'owner', retryAfterMs:300000 };
function fixture() {
  let time = 1000000;
  const values = new Map();
  const storage = { getItem:key=>values.get(key)||null, setItem:(key,value)=>values.set(key,value) };
  return { values, storage, now:()=>time, advance:ms=>time+=ms };
}
test('one owner quota response backs off all three paths in the same browser',()=>{
  const f=fixture(),mary=createQuotaGuard(f),five=createQuotaGuard(f),seven=createQuotaGuard(f);
  assert.equal(mary.observe(quota),true);
  for(const guard of [mary,five,seven])assert.throws(()=>guard.assertAllowed(),e=>e.code==='resource-exhausted'&&e.retryAfterMs===300000);
  f.advance(300000);for(const guard of [mary,five,seven])assert.doesNotThrow(()=>guard.assertAllowed());
});
test('project budgets, short throttles, untyped errors and network failures do not spread',()=>{
  const f=fixture(),guard=createQuotaGuard(f);
  for(const error of [{...quota,scope:'project'},{...quota,reason:'rate-limit'},{code:'resource-exhausted'},{code:'unavailable'},{...quota,code:'quota-exhausted'},null])assert.equal(guard.observe(error),false);
  assert.equal(guard.remainingMs(),0);assert.equal(f.values.size,0);
});
test('expiry permits a manual retry, and unrelated successful replies do not clear backoff',()=>{
  const f=fixture(),guard=createQuotaGuard(f);guard.observe({...quota,retryAfterMs:10000});
  f.advance(9999);assert.equal(guard.remainingMs(),1);guard.observe({ok:true});assert.throws(()=>guard.assertAllowed());
  f.advance(1);assert.equal(guard.remainingMs(),0);assert.doesNotThrow(()=>guard.assertAllowed());
});
test('only quota metadata is stored, not identity, command, token or message',()=>{
  const f=fixture(),guard=createQuotaGuard(f);guard.observe({...quota,uid:'private',token:'secret',requestId:'original',message:'sensitive'});
  assert.deepEqual(JSON.parse(f.values.get(QUOTA_STORAGE_KEY)),{version:1,reason:'google-urlfetch-daily',at:1000000,until:1300000});
});
test('delay is bounded and invalid values cannot impose a permanent block',()=>{
  for(const value of [NaN,Infinity,-1,0,'300000']){const f=fixture(),guard=createQuotaGuard(f);assert.equal(guard.observe({...quota,retryAfterMs:value}),false);assert.equal(guard.remainingMs(),0);}
  const f=fixture(),guard=createQuotaGuard(f);guard.observe({...quota,retryAfterMs:1e12});assert.equal(guard.remainingMs(),QUOTA_MAX_WAIT_MS);
});
test('blocked or damaged browser storage falls back to bounded in-memory backoff',()=>{
  const f=fixture(),storage={getItem(){throw new Error('blocked');},setItem(){throw new Error('blocked');}};
  const guard=createQuotaGuard({...f,storage});guard.observe(quota);assert.throws(()=>guard.assertAllowed());f.advance(300001);assert.doesNotThrow(()=>guard.assertAllowed());
  f.values.set(QUOTA_STORAGE_KEY,'not-json');assert.equal(createQuotaGuard(f).remainingMs(),0);
});
test('tampered records and clock rollback cannot create an unbounded delay',()=>{
  const f=fixture();f.values.set(QUOTA_STORAGE_KEY,JSON.stringify({version:1,reason:quota.reason,at:f.now(),until:f.now()+1e12}));
  assert.equal(createQuotaGuard(f).remainingMs(),0);
  const guard=createQuotaGuard(f);guard.observe(quota);f.advance(-100000);assert.equal(guard.remainingMs(),0);
});
test('a new instance reads the remaining delay without resetting it to five minutes',()=>{
  const f=fixture(),first=createQuotaGuard(f);first.observe(quota);f.advance(200000);
  const next=createQuotaGuard(f);assert.equal(next.remainingMs(),100000);next.observe({...quota,retryAfterMs:1000});assert.equal(next.remainingMs(),100000);
  assert.equal(first.remainingMs(),100000);
});
