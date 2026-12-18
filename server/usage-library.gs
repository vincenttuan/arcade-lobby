// Owner-only Apps Script library. No Web App, UrlFetch, trigger or new OAuth scope.
var ARCADE_USAGE_WINDOW_ = 86400000;
var ARCADE_USAGE_LIMIT_ = 1000;
var ARCADE_USAGE_GAMES_ = ['small-mary','golden-poker-5pk','golden-poker-7pk'];

function usageUnavailable_(reason) {
  return {schemaVersion:1,status:'unavailable',reason:reason};
}
function usageHash_(value) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,value,Utilities.Charset.UTF_8)
    .map(function(b){return ('0'+(b&255).toString(16)).slice(-2);}).join('');
}
function usageInteger_(value) { return Number.isSafeInteger(value)&&value>=0; }
function usageDecode_(raw) {
  if(raw===null||raw===undefined)return [];
  if(typeof raw!=='string'||raw.length>8500)throw new Error('Invalid usage record');
  var parts=raw.split('|');
  if(parts.length!==3||parts[0]!=='1'||! /^[0-9a-z]+$/.test(parts[1]))throw new Error('Invalid usage record');
  var at=parseInt(parts[1],36),total=0;
  if(!usageInteger_(at))throw new Error('Invalid usage time');
  if(!parts[2])return [];
  var entries=parts[2].split(';');
  if(entries.length>ARCADE_USAGE_LIMIT_)throw new Error('Too many usage entries');
  return entries.map(function(entry){
    if(!/^[0-9a-z]+,[0-9a-z]+$/.test(entry))throw new Error('Invalid usage entry');
    var pair=entry.split(','),delta=parseInt(pair[0],36),count=parseInt(pair[1],36);
    at+=delta;total+=count;
    if(!usageInteger_(delta)||!usageInteger_(at)||!Number.isSafeInteger(count)||count<1||total>ARCADE_USAGE_LIMIT_)throw new Error('Invalid usage count');
    return {at:at,count:count};
  });
}
function usageMerge_(previous,incoming,now) {
  var events=previous.concat(incoming).filter(function(e){return e.at>now-ARCADE_USAGE_WINDOW_;})
    .map(function(e){return {at:e.at,count:e.count};}).sort(function(a,b){return a.at-b.at;});
  var grouped=[];
  events.forEach(function(e){
    var last=grouped[grouped.length-1];
    if(last&&last.at===e.at)last.count=Math.min(ARCADE_USAGE_LIMIT_,last.count+e.count);
    else grouped.push({at:e.at,count:Math.min(ARCADE_USAGE_LIMIT_,e.count)});
  });
  var kept=[],remaining=ARCADE_USAGE_LIMIT_;
  for(var i=grouped.length-1;i>=0&&remaining>0;i--){
    var count=Math.min(remaining,grouped[i].count);kept.push({at:grouped[i].at,count:count});remaining-=count;
  }
  return kept.reverse();
}
function usageEncode_(events) {
  var base=events.length?events[0].at:0,previous=base;
  var packed='1|'+base.toString(36)+'|'+events.map(function(e){
    var delta=e.at-previous;previous=e.at;return delta.toString(36)+','+e.count.toString(36);
  }).join(';');
  if(packed.length>8500)throw new Error('Usage record exceeds property bound');
  return packed;
}
function usageSnapshot_(events,now) {
  var count=events.reduce(function(sum,e){return sum+e.count;},0),warning=count>=ARCADE_USAGE_LIMIT_;
  var next=events.length?events[0].at+ARCADE_USAGE_WINDOW_:null;
  return {schemaVersion:1,status:'ok',windowMs:ARCADE_USAGE_WINDOW_,limit:ARCADE_USAGE_LIMIT_,count:count,
    isLowerBound:warning,warning:warning,asOf:now,nextExpiryAt:next,warningClearsAt:warning?next:null};
}
function usagePruneForNewKey_(properties,now) {
  // Only a first-seen identity scans the small private store. No per-request scan.
  var all=properties.getProperties(),keys=Object.keys(all),size=keys.reduce(function(n,k){return n+k.length+all[k].length;},0);
  if(size<400000)return;
  var removed=0;
  keys.some(function(key){
    if(!/^[ud]1:[a-f0-9]{64}$/.test(key))return false;
    try {
      var entries=usageDecode_(all[key]);
      if(!entries.length||entries[entries.length-1].at<=now-ARCADE_USAGE_WINDOW_){properties.deleteProperty(key);removed++;}
    } catch(ignore) {}
    return removed>=20;
  });
}
function usageLog_(gameId,key,events,result) {
  try {console.log(JSON.stringify({event:'arcade-usage-v1',gameId:gameId,actorKey:key,
    attempts:events.reduce(function(n,e){return n+e.count;},0),status:result.status,
    asOf:result.asOf||Date.now(),count:result.count,atLeast:result.isLowerBound,reason:result.reason}));} catch(ignore) {}
}
function usageRecord_(input,diagnostic) {
  var key,events,lock,locked=false,result,aggregateRecorded=false;
  try {
    if(!input||ARCADE_USAGE_GAMES_.indexOf(input.gameId)<0) return usageUnavailable_('invalid-input');
    var subject=diagnostic?input.runId:input.googleSubject;
    var subjectValid=typeof subject==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(subject);
    if((diagnostic&&!subjectValid)||!Array.isArray(input.events)||input.events.length<1||input.events.length>128)return usageUnavailable_('invalid-input');
    var checkNow=Date.now();
    events=input.events.map(function(e){
      if(!e||!usageInteger_(e.at)||e.at>checkNow||!Number.isSafeInteger(e.count)||e.count<1||e.count>10000)throw new Error('Invalid input');
      return {at:e.at,count:e.count};
    });
    if(subjectValid)key=(diagnostic?'d1:':'u1:')+usageHash_('arcade-usage-v1|google.com|'+subject);
    lock=LockService.getScriptLock();locked=lock.tryLock(150);
    if(!locked){result=usageUnavailable_('lock-busy');return result;}
    var now=Date.now(),properties=PropertiesService.getScriptProperties();
    // All actual attempts count, even when verification failed. Aggregate errors
    // never erase a personal warning or affect a committed game result.
    if(!diagnostic){try{quotaRecordLocked_(properties,'q2:',input.gameId,events,input.quotaExhausted===true,now);aggregateRecorded=true;}catch(ignore){}}
    if(!subjectValid){result=usageUnavailable_('identity-unavailable');return result;}
    var raw=properties.getProperty(key);
    var previous=usageDecode_(raw),merged=usageMerge_(previous,events,now);
    if(raw===null)usagePruneForNewKey_(properties,now);
    properties.setProperty(key,usageEncode_(merged));
    result=usageSnapshot_(merged,now);return result;
  } catch(error) {result=usageUnavailable_('storage-unavailable');return result;}
  finally {
    if(result&&!diagnostic)result.aggregateRecorded=aggregateRecorded;
    if(locked){try {lock.releaseLock();} catch(ignore) {}}
    if(key&&events)usageLog_(input.gameId,key,events,result||usageUnavailable_('storage-unavailable'));
  }
}
/** Record one verified execution's attempts; invoke at most once, never retry. */
function recordUsage(input) { var result=usageRecord_(input,false);if(typeof result.aggregateRecorded!=='boolean')result.aggregateRecorded=false;return result; }
/** Editor-only integration probes use a separate namespace, never player counters. */
function recordDiagnosticUsage(input) { return usageRecord_(input,true); }

function verifyUsagePureRuntime() {
  var now=1797600000000,old=[{at:now-ARCADE_USAGE_WINDOW_,count:600},{at:now-1000,count:999}];
  var events=usageMerge_(old,[{at:now,count:2}],now),snapshot=usageSnapshot_(events,now);
  if(snapshot.count!==1000||!snapshot.warning||events[0].count!==998)throw new Error('Saturation failed');
  if(JSON.stringify(usageDecode_(usageEncode_(events)))!==JSON.stringify(events))throw new Error('Codec failed');
  var expired=usageSnapshot_(usageMerge_(events,[],now+ARCADE_USAGE_WINDOW_-1000),now+ARCADE_USAGE_WINDOW_-1000);
  if(expired.count!==2||expired.warning)throw new Error('Exact expiry failed');
  var result={verified:true,usageVersion:1,limit:1000,windowMs:86400000,urlFetchCalls:0,propertiesCalls:0,playerDataModified:false};
  console.log(JSON.stringify(result));return result;
}

// Aggregate monitor: a fixed key per game, no identity, no network calls.
var ARCADE_QUOTA_BUCKET_=60000;
function quotaAdd_(a,b){var n=a+b;if(!Number.isSafeInteger(n)||n<0)throw new Error('Invalid aggregate sum');return n;}
function quotaDecode_(raw,now){
  if(raw===null||raw===undefined)return null;
  if(typeof raw!=='string'||raw.length>8500)throw new Error('Invalid aggregate record');
  var p=JSON.parse(raw);
  if(p.v!==2||!usageInteger_(p.startedAt)||p.startedAt>now||!usageInteger_(p.updatedAt)||p.updatedAt>now||p.updatedAt<p.startedAt||
    (p.lastQuotaErrorAt!==null&&(!usageInteger_(p.lastQuotaErrorAt)||p.lastQuotaErrorAt>now))||typeof p.entries!=='string')throw new Error('Invalid aggregate metadata');
  var parts=p.entries.split('|');if(parts.length!==2||!/^[0-9a-z]+$/.test(parts[0]))throw new Error('Invalid aggregate encoding');
  var minute=parseInt(parts[0],36),total=0,entries=parts[1]?parts[1].split(';'):[];
  if(!usageInteger_(minute)||entries.length>1441)throw new Error('Invalid aggregate length');
  p.buckets=entries.map(function(entry,i){
    if(!/^[0-9a-z]+,[0-9a-z]+$/.test(entry))throw new Error('Invalid aggregate bucket');
    var pair=entry.split(','),delta=parseInt(pair[0],36),count=parseInt(pair[1],36);
    if(!usageInteger_(delta)||(i>0&&delta===0)||!Number.isSafeInteger(count)||count<1)throw new Error('Invalid aggregate value');
    minute=quotaAdd_(minute,delta);total=quotaAdd_(total,count);
    if(minute>Math.floor(now/ARCADE_QUOTA_BUCKET_))throw new Error('Future aggregate');
    return {minute:minute,count:count};
  });return p;
}
function quotaEncode_(p){
  var base=p.buckets.length?p.buckets[0].minute:0,previous=base;
  var entries=base.toString(36)+'|'+p.buckets.map(function(e){var delta=e.minute-previous;previous=e.minute;return delta.toString(36)+','+e.count.toString(36);}).join(';');
  var raw=JSON.stringify({v:2,startedAt:p.startedAt,updatedAt:p.updatedAt,lastQuotaErrorAt:p.lastQuotaErrorAt,entries:entries});
  if(raw.length>8500)throw new Error('Aggregate exceeds property bound');return raw;
}
function quotaRecordLocked_(properties,prefix,gameId,events,exhausted,now){
  var key=prefix+gameId,record=quotaDecode_(properties.getProperty(key),now)||{v:2,startedAt:now,updatedAt:now,lastQuotaErrorAt:null,buckets:[]};
  var oldest=Math.floor((now-ARCADE_USAGE_WINDOW_)/ARCADE_QUOTA_BUCKET_),bins={};
  record.buckets.forEach(function(e){if(e.minute>=oldest)bins[e.minute]=e.count;});
  events.forEach(function(e){var minute=Math.floor(e.at/ARCADE_QUOTA_BUCKET_);if(minute>=oldest)bins[minute]=quotaAdd_(bins[minute]||0,e.count);});
  record.buckets=Object.keys(bins).map(function(m){return {minute:Number(m),count:bins[m]};}).sort(function(a,b){return a.minute-b.minute;});
  record.updatedAt=now;if(exhausted)record.lastQuotaErrorAt=now;
  properties.setProperty(key,quotaEncode_(record));
}
function quotaUnknownGame_(gameId,status){return {gameId:gameId,status:status,recorded:null,trackingSince:null,lastRecordedAt:null,lastQuotaErrorAt:null};}
function quotaSummaryLocked_(properties,prefix,now){
  var oldest=Math.floor((now-ARCADE_USAGE_WINDOW_)/ARCADE_QUOTA_BUCKET_);
  var games=ARCADE_USAGE_GAMES_.map(function(gameId){
    try{
      var p=quotaDecode_(properties.getProperty(prefix+gameId),now);
      if(!p)return quotaUnknownGame_(gameId,'not-recorded');
      var total=p.buckets.filter(function(e){return e.minute>=oldest;}).reduce(function(n,e){return quotaAdd_(n,e.count);},0);
      return {gameId:gameId,status:'ok',recorded:total,trackingSince:p.startedAt,lastRecordedAt:p.updatedAt,lastQuotaErrorAt:p.lastQuotaErrorAt};
    }catch(ignore){return quotaUnknownGame_(gameId,'unavailable');}
  });
  var available=games.filter(function(g){return g.status==='ok';}),total=null;
  if(available.length)total=available.reduce(function(n,g){return quotaAdd_(n,g.recorded);},0);
  var complete=available.length===3&&available.every(function(g){return g.trackingSince<=oldest*ARCADE_QUOTA_BUCKET_;});
  var last=available.reduce(function(n,g){return Math.max(n,g.lastQuotaErrorAt||0);},0)||null;
  return {schemaVersion:1,status:available.length===3?'ok':games.every(function(g){return g.status==='unavailable';})?'unavailable':'partial',
    asOf:now,quotaLimit:20000,actualRemaining:null,referenceRemaining:complete?Math.max(0,20000-total):null,
    windowMs:ARCADE_USAGE_WINDOW_,bucketMs:ARCADE_QUOTA_BUCKET_,completeWindow:complete,recordedTotal:total,lastQuotaErrorAt:last,games:games};
}
function quotaUnknownSummary_(now){return {schemaVersion:1,status:'unavailable',asOf:now,quotaLimit:20000,actualRemaining:null,referenceRemaining:null,
  windowMs:ARCADE_USAGE_WINDOW_,bucketMs:ARCADE_QUOTA_BUCKET_,completeWindow:false,recordedTotal:null,lastQuotaErrorAt:null,
  games:ARCADE_USAGE_GAMES_.map(function(gameId){return quotaUnknownGame_(gameId,'unavailable');})};}
function quotaReadSummary_(prefix){
  var lock,locked=false;try{lock=LockService.getScriptLock();locked=lock.tryLock(150);if(!locked)return quotaUnknownSummary_(Date.now());
    return quotaSummaryLocked_(PropertiesService.getScriptProperties(),prefix,Date.now());
  }catch(ignore){return quotaUnknownSummary_(Date.now());}finally{if(locked){try{lock.releaseLock();}catch(ignore){}}}
}
/** Call only after the consumer's existing developer authentication. */
function getQuotaSummary(){return quotaReadSummary_('q2:');}
function quotaDiagnosticPrefix_(input){
  if(!input||typeof input.runId!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(input.runId))throw new Error('A synthetic run ID is required');
  return 'dq2:'+usageHash_(input.runId)+':';
}
/** Owner editor checks: separate namespace, never player or real aggregate data. */
function recordDiagnosticQuota(input){
  var prefix=quotaDiagnosticPrefix_(input),lock,locked=false,now=Date.now();
  if(ARCADE_USAGE_GAMES_.indexOf(input.gameId)<0||!Array.isArray(input.events)||!input.events.length||input.events.length>128)throw new Error('Invalid diagnostic input');
  input.events.forEach(function(e){if(!e||!usageInteger_(e.at)||e.at>now||!Number.isSafeInteger(e.count)||e.count<1||e.count>10000)throw new Error('Invalid diagnostic event');});
  try{lock=LockService.getScriptLock();locked=lock.tryLock(150);if(!locked)return quotaUnknownSummary_(now);
    var properties=PropertiesService.getScriptProperties();quotaRecordLocked_(properties,prefix,input.gameId,input.events,false,now);
    return quotaSummaryLocked_(properties,prefix,now);
  }catch(ignore){return quotaUnknownSummary_(now);}finally{if(locked){try{lock.releaseLock();}catch(ignore){}}}
}
function getDiagnosticQuotaSummary(input){return quotaReadSummary_(quotaDiagnosticPrefix_(input));}
function verifyQuotaMonitorPureRuntime(){
  var now=1797600000000,record={v:2,startedAt:now-86460000,updatedAt:now,lastQuotaErrorAt:null,buckets:[{minute:Math.floor(now/60000),count:12345}]};
  var decoded=quotaDecode_(quotaEncode_(record),now);if(decoded.buckets[0].count!==12345)throw new Error('Aggregate codec failed');
  var result={verified:true,quotaMonitorVersion:2,urlFetchCalls:0,propertiesCalls:0,playerDataModified:false};console.log(JSON.stringify(result));return result;
}
