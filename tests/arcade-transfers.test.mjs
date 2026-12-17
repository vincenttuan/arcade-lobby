import test from 'node:test';
import assert from 'node:assert/strict';
import {createTransferClient,validTransferAmount} from '../shared/arcade-transfers.js';

const id='12345678-1234-4234-8234-123456789abc';
function fixture(){
  const values=new Map(),calls=[];
  const users={
    'small-mary':{uid:'mary-sender',providerData:[{providerId:'google.com',uid:'google-person-1'}],getIdToken:async()=>'source-secret'},
    'golden-poker-5pk':{uid:'poker-self',providerData:[{providerId:'google.com',uid:'google-person-1'}],getIdToken:async()=>'target-secret'},
  };
  let state={uid:'mary-sender',credits:200000,revision:7,canSend:true};
  const storage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
  let handler=body=>({status:'completed',...body.command.args,sourceUid:state.uid,sourceName:'甲',targetName:'乙'});
  const options={gameId:'small-mary',getUser:id=>users[id],getState:()=>state,storage,uuid:()=>id,
    fetch:async(_url,request)=>{const body=JSON.parse(request.body);calls.push(body);const data=await handler(body);return {ok:true,json:async()=>({ok:true,data})};}};
  return {values,calls,users,storage,client:createTransferClient(options),reopen:()=>createTransferClient(options),
    state:()=>state,setState:s=>{state=s;},handle:fn=>{handler=fn;}};
}
const send={targetGame:'golden-poker-5pk',targetUid:'friend',recipientMode:'other',amount:50};

test('amount accepts inclusive integer limits only',()=>{
  for(const amount of [1,50,99999,100000])assert.equal(validTransferAmount(amount),true);
  for(const amount of [0,-1,.5,100001,NaN,Infinity,'50',null])assert.equal(validTransferAmount(amount),false);
});
test('confirmed transfer carries canonical fields and leaves no pending record',async()=>{
  const f=fixture();const receipt=await f.client.send(send);
  assert.equal(receipt.status,'completed');assert.equal(f.client.pending(),null);
  assert.deepEqual(f.calls[0].command,{action:'arcadeTransfer',args:{sourceGame:'small-mary',...send,sourceRevision:7,requestId:id}});
  assert.equal(f.calls[0].idToken,'source-secret');assert.equal('targetIdToken' in f.calls[0],false);
});
test('both ends of amount range are sent unchanged',async()=>{
  for(const amount of [1,100000]){const f=fixture();await f.client.send({...send,amount});assert.equal(f.calls[0].command.args.amount,amount);}
});
test('invalid amount, source phase and insufficient funds never reach network',async()=>{
  for(const amount of [0,-1,1.5,100001]){const f=fixture();await assert.rejects(f.client.send({...send,amount}),{code:'invalid-amount'});assert.equal(f.calls.length,0);}
  const f=fixture();f.setState({...f.state(),credits:20});await assert.rejects(f.client.send(send),{code:'invalid-amount'});
  f.setState({...f.state(),credits:100,canSend:false});await assert.rejects(f.client.send(send),{code:'not-ready'});assert.equal(f.values.size,0);
});
test('lost response survives reopening, retry uses original ID and revision after state changes',async()=>{
  const f=fixture();f.handle(()=>{throw new Error('network dropped after debit');});
  await assert.rejects(f.client.send(send));
  const raw=[...f.values.values()][0];assert.ok(raw.includes(id));assert.ok(!raw.includes('secret'));
  f.setState({...f.state(),revision:10,credits:199950,canSend:false});
  const reopened=f.reopen();assert.equal(reopened.pending().args.sourceRevision,7);
  f.handle(body=>({status:'completed',...body.command.args}));
  await reopened.retry();assert.deepEqual(f.calls[1].command,f.calls[0].command);assert.equal(f.values.size,0);
});
test('pending/not-found never clear original and block a replacement transfer',async()=>{
  const f=fixture();f.handle(()=>({status:'pending',requestId:id}));await f.client.send(send);
  await assert.rejects(f.client.send({...send,amount:100}),{code:'pending-exists'});
  f.handle(()=>({status:'not-found',requestId:id}));await f.client.status();assert.equal(f.client.pending().args.amount,50);
});
test('terminal server rejection clears original without announcing completion',async()=>{
  const f=fixture();f.handle(()=>({status:'rejected',requestId:id,message:'存檔已更新'}));
  const receipt=await f.client.send(send);assert.equal(receipt.status,'rejected');assert.equal(f.client.pending(),null);
});
test('own account requires matching Google identity and adds target token only in memory',async()=>{
  const f=fixture();f.handle(()=>{throw new Error('offline');});
  await assert.rejects(f.client.send({...send,targetUid:'poker-self',recipientMode:'self'}));
  assert.equal(f.calls[0].targetIdToken,'target-secret');assert.ok(![...f.values.values()][0].includes('secret'));
  const g=fixture();g.users['golden-poker-5pk'].providerData[0].uid='different-google';
  await assert.rejects(g.client.send({...send,targetUid:'poker-self',recipientMode:'self'}),{code:'target-login'});assert.equal(g.calls.length,0);
});
test('source and destination game scope matter; identical UID across games is not automatically self',async()=>{
  const f=fixture();await assert.rejects(f.client.send({...send,targetGame:'small-mary',targetUid:'mary-sender'}),{code:'same-account'});
  await f.client.send({...send,targetUid:'mary-sender'});assert.equal(f.calls.length,1);
});
test('another player in same game is allowed',async()=>{
  const f=fixture();await f.client.send({...send,targetGame:'small-mary'});assert.equal(f.calls[0].command.args.targetGame,'small-mary');
});
test('account change during token retrieval prevents sending original request under another user',async()=>{
  const f=fixture();f.users['small-mary'].getIdToken=async()=>{f.users['small-mary']={...f.users['small-mary'],uid:'other-user'};f.setState({...f.state(),uid:'other-user'});return 'original-token';};
  await assert.rejects(f.client.send(send),{code:'account-changed'});assert.equal(f.calls.length,0);
  assert.equal(f.client.pending(),null);assert.equal(f.values.size,1);
});
test('mismatched or malformed settlement cannot erase pending request',async()=>{
  for(const data of [{status:'completed',requestId:'wrong-id'},{status:'oops',requestId:id},null]){
    const f=fixture();f.handle(()=>data);await assert.rejects(f.client.send(send),{code:'invalid-response'});assert.equal(f.client.pending().args.requestId,id);
  }
});
test('storage failure prevents any transfer network call',async()=>{
  const f=fixture();f.storage.setItem=()=>{throw new Error('quota');};await assert.rejects(f.client.send(send));assert.equal(f.calls.length,0);
});
test('corrupted pending prevents starting a replacement',async()=>{
  const f=fixture();f.values.set('arcade-transfer:v1:small-mary:mary-sender','bad JSON');await assert.rejects(f.client.send(send),{code:'pending-corrupt'});assert.equal(f.calls.length,0);
});
test('search/history are authenticated and bind source game',async()=>{
  const f=fixture();f.handle(()=>({players:[],offset:0,hasMore:false}));await f.client.search('golden-poker-7pk','朋友',20);await f.client.history();
  assert.deepEqual(f.calls[0].command,{action:'arcadeSearch',args:{sourceGame:'small-mary',targetGame:'golden-poker-7pk',query:'朋友',offset:20}});
  assert.deepEqual(f.calls[1].command,{action:'arcadeHistory',args:{sourceGame:'small-mary'}});
});
