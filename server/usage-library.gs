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
  var key,events,lock,locked=false,result;
  try {
    if(!input||ARCADE_USAGE_GAMES_.indexOf(input.gameId)<0) return usageUnavailable_('invalid-input');
    var subject=diagnostic?input.runId:input.googleSubject;
    if(typeof subject!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(subject)||
      !Array.isArray(input.events)||input.events.length<1||input.events.length>128)return usageUnavailable_('invalid-input');
    var checkNow=Date.now();
    events=input.events.map(function(e){
      if(!e||!usageInteger_(e.at)||e.at>checkNow||!Number.isSafeInteger(e.count)||e.count<1||e.count>10000)throw new Error('Invalid input');
      return {at:e.at,count:e.count};
    });
    key=(diagnostic?'d1:':'u1:')+usageHash_('arcade-usage-v1|google.com|'+subject);
    lock=LockService.getScriptLock();locked=lock.tryLock(150);
    if(!locked){result=usageUnavailable_('lock-busy');return result;}
    var now=Date.now(),properties=PropertiesService.getScriptProperties(),raw=properties.getProperty(key);
    var previous=usageDecode_(raw),merged=usageMerge_(previous,events,now);
    if(raw===null)usagePruneForNewKey_(properties,now);
    properties.setProperty(key,usageEncode_(merged));
    result=usageSnapshot_(merged,now);return result;
  } catch(error) {result=usageUnavailable_('storage-unavailable');return result;}
  finally {
    if(locked){try {lock.releaseLock();} catch(ignore) {}}
    if(key&&events)usageLog_(input.gameId,key,events,result||usageUnavailable_('storage-unavailable'));
  }
}
/** Record one verified execution's attempts; invoke at most once, never retry. */
function recordUsage(input) { return usageRecord_(input,false); }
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
