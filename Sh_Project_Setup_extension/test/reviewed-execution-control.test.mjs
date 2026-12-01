import test from 'node:test';
import assert from 'node:assert/strict';
import { createReviewedExecutionControl } from '../src/popup/reviewed-execution-control.mjs';

const review={repository:'https-Ali-Muhammed/plementus-mvp-sandbox',sourceBranch:'main',
  newBranch:'plementus-mvp-test02',destination:'https://github.com/https-Ali-Muhammed/plementus-mvp-sandbox/branches'};
function fixture(send){
  let current=review, started=0;
  const renders=[];
  const control=createReviewedExecutionControl({send,isCurrent:value=>value===current,
    render:value=>renders.push(value),onStart:()=>started++});
  return {control,renders,get started(){return started;},change(value){current=value;}};
}

test('exact review stays blocked when installed worker lacks trusted authorization',async()=>{
  const sent=[];
  const f=fixture(async message=>{sent.push(message);return {state:'BLOCKED',reason:'TRUSTED_SERVICES_UNAVAILABLE'};});
  await f.control.inspect(review);
  assert.deepEqual(sent,[{type:'REVIEWED_SANDBOX_STATUS'}]);
  assert.equal(f.renders.at(-1).visible,true);
  assert.equal(f.renders.at(-1).ready,false);
  await f.control.start(true);
  assert.equal(sent.length,1);
});

test('unrelated review cannot request execution status',async()=>{
  const sent=[];
  const f=fixture(async message=>{sent.push(message);return {};});
  await f.control.inspect({...review,newBranch:'other'});
  assert.equal(f.renders.at(-1).visible,false);
  assert.deepEqual(sent,[]);
});

test('configured review sends one closed intent after confirmation and never retries uncertainty',async()=>{
  const sent=[];
  const f=fixture(async message=>{sent.push(message);return message.type==='REVIEWED_SANDBOX_STATUS'
    ? {state:'CONFIGURED',reason:'AUTHORIZATION_REQUIRED_ON_START'} : undefined;});
  await f.control.inspect(review);
  await f.control.start(false);
  assert.equal(sent.length,1);
  await f.control.start(true);
  await f.control.start(true);
  assert.deepEqual(sent,[{type:'REVIEWED_SANDBOX_STATUS'},{type:'REVIEWED_SANDBOX_CREATE',acknowledged:true}]);
  assert.equal(f.started,1);
  assert.equal(f.renders.at(-1).state,'OUTCOME_UNKNOWN');
});

test('stale review response cannot enable execution',async()=>{
  let resolve;
  const f=fixture(()=>new Promise(r=>{resolve=r;}));
  const pending=f.control.inspect(review);
  f.change(null);
  f.control.invalidate();
  resolve({state:'CONFIGURED',reason:'AUTHORIZATION_REQUIRED_ON_START'});
  await pending;
  assert.equal(f.renders.at(-1).ready,false);
  await f.control.start(true);
  assert.equal(f.started,0);
});
