import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, writeFile, chmod, symlink, rm, readFile, mkdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REVIEWED_SCOPE as scope } from '../src/background/reviewed-sandbox-execution.mjs';
import { AUTHORITY_KIND, READ_KIND, MAIN_NATIVE_HOST, createReviewedNativeAuthorityReader } from '../src/background/reviewed-native-ref-bridge.mjs';
import { createMainRefReadService } from '../src/background/reviewed-main-ref-check.mjs';
import { handleRequest, readAuthorityFile } from '../tools/reviewed-native-ref-host.mjs';

// Synthetic records only. No live authority file is read or written.
const nonce='22222222-2222-4222-8222-222222222222';
const record=(patch={})=>({scope:{...scope},securityApprovalReference:'synthetic-review-01',operator:'fixture-operator',
  reviewer:'fixture-independent-reviewer',expiresAt:Date.now()+60000,...patch});

test('bridge sends only the closed authority kind and returns a stable record',async()=>{
  const value=record(), sent=[];
  const read=createReviewedNativeAuthorityReader({runtime:{sendNativeMessage:async(h,r)=>{sent.push([h,r]);return {ok:true,nonce:r.nonce,authority:value};}},nonce:()=>nonce});
  const a=await read(), b=await read();
  assert.deepEqual(sent[0],[MAIN_NATIVE_HOST,{kind:AUTHORITY_KIND,nonce}]);
  assert.deepEqual(a,value);assert.equal(a.expiresAt,b.expiresAt);
});
test('bridge refuses wrong nonce, extra fields, expired, over-long, same identity, wrong scope and timeout',async()=>{
  for(const response of [{ok:true,nonce:'x',authority:record()},{ok:true,nonce,authority:record(),extra:1},{ok:true,nonce,authority:{...record(),extra:1}},
    {ok:true,nonce,authority:record({expiresAt:Date.now()-1})},{ok:true,nonce,authority:record({expiresAt:Date.now()+400000})},
    {ok:true,nonce,authority:record({reviewer:'fixture-operator'})},{ok:true,nonce,authority:record({scope:{...scope,newBranch:'other'}})},
    {ok:false,reason:'AUTHORITY_UNAVAILABLE'}]){
    const read=createReviewedNativeAuthorityReader({runtime:{sendNativeMessage:async()=>response},nonce:()=>nonce});
    assert.equal(await read(),null);
  }
  const slow=createReviewedNativeAuthorityReader({runtime:{sendNativeMessage:()=>new Promise(()=>{})},nonce:()=>nonce,waitMs:10});
  assert.equal(await slow(),null);
  assert.equal(await createReviewedNativeAuthorityReader({runtime:{}})(),null);
});

async function dir(t){const d=await mkdtemp(join(tmpdir(),'plementus-authority-'));t.after(()=>rm(d,{recursive:true,force:true}));return d;}
async function put(file,value,mode=0o600){await writeFile(file,typeof value==='string'?value:JSON.stringify(value));await chmod(file,mode);}

test('host reads an owner-only regular record and returns it unchanged',async t=>{
  const file=join(await dir(t),'authority.json'), value=record();await put(file,value);
  assert.deepEqual(await readAuthorityFile(file),value);
});
test('host refuses missing, revoked, group/world readable, symlinked, malformed, expired and same-identity records',async t=>{
  const d=await dir(t), file=join(d,'authority.json');
  await assert.rejects(readAuthorityFile(file));
  await put(file,record());await writeFile(file+'.revoked','');assert.equal(await readAuthorityFile(file),null);await rm(file+'.revoked');
  for(const mode of [0o640,0o604])assert.equal((await put(file,record(),mode),await readAuthorityFile(file)),null);
  await put(file,'{');await assert.rejects(readAuthorityFile(file));
  for(const bad of [record({expiresAt:Date.now()-1}),record({reviewer:'fixture-operator'}),{...record(),extra:true}])
    assert.equal((await put(file,bad),await readAuthorityFile(file)),null);
  const target=join(d,'real.json'), link=join(d,'link.json');await put(target,record());await symlink(target,link);
  await assert.rejects(readAuthorityFile(link));
});
test('host dispatches authority requests separately and keeps the ref read contract',async()=>{
  const value=record(), refs=[];
  const reader=async repo=>{refs.push(repo);return {ok:true,snapshot:{repository:scope.repository,complete:true,observedAt:1000,heads:[{ref:'refs/heads/main',sha:scope.sourceSha}]}};};
  assert.deepEqual(await handleRequest({kind:AUTHORITY_KIND,nonce},reader,async()=>value),{ok:true,nonce,authority:value});
  for(const authority of [async()=>null,async()=>{throw Error('private');}])
    assert.deepEqual(await handleRequest({kind:AUTHORITY_KIND,nonce},reader,authority),{ok:false,reason:'AUTHORITY_UNAVAILABLE'});
  assert.deepEqual(await handleRequest({kind:AUTHORITY_KIND,nonce,path:'/etc/passwd'},reader,async()=>value),{ok:false,reason:'INVALID_REQUEST'});
  assert.equal(refs.length,0);
  assert.equal((await handleRequest({kind:READ_KIND,nonce},reader,async()=>{throw Error('not used');})).ok,true);
});

test('service authorize needs exact scope object, permission before and after, and shares the busy slot',async()=>{
  let allowed=true, hold=null, calls=0;
  const api={runtime:{sendNativeMessage:async(h,r)=>{calls++;if(hold)await hold;return r.kind===AUTHORITY_KIND?{ok:true,nonce:r.nonce,authority:record()}:
    {ok:true,nonce:r.nonce,snapshot:{repository:scope.repository,complete:true,observedAt:Date.now(),heads:[{ref:'refs/heads/main',sha:scope.sourceSha}]}};}},
    permissions:{contains:async()=>allowed}};
  const s=createMainRefReadService(api);
  assert.equal(await s.authorize({...scope}),null);assert.equal(calls,0);
  assert.equal((await s.authorize(scope)).operator,'fixture-operator');
  allowed=false;assert.equal(await s.authorize(scope),null);assert.equal(calls,1);allowed=true;
  let release;hold=new Promise(r=>release=r);const pending=s.authorize(scope);await new Promise(r=>setImmediate(r));
  assert.equal(await s.readRefs(scope.repository),null);allowed=false;release();assert.equal(await pending,null);
});

test('installer pins the current bytes of every file it copies',async()=>{
  const py=await readFile(new URL('../tools/setup-reviewed-main-ref-host.py',import.meta.url),'utf8');
  const expected=JSON.parse(py.match(/EXPECTED = (\{[^}]*\})/)[1].replaceAll("'",'"'));
  for(const [relative,sha] of Object.entries(expected))
    assert.equal(createHash('sha256').update(await readFile(new URL(`../${relative}`,import.meta.url))).digest('hex'),sha,relative);
});
test('host rejects FIFO, directory and oversize files without blocking',async t=>{
  const d=await dir(t), fifo=join(d,'fifo.json'), folder=join(d,'folder.json'), big=join(d,'big.json');
  assert.equal(spawnSync('mkfifo',['-m','600',fifo]).status,0);
  const started=Date.now();assert.equal(await readAuthorityFile(fifo),null);assert.ok(Date.now()-started<1000);
  await mkdir(folder,{mode:0o700});assert.equal(await readAuthorityFile(folder),null);
  await put(big,JSON.stringify({...record(),pad:'x'.repeat(3000)}));assert.equal(await readAuthorityFile(big),null);
});
