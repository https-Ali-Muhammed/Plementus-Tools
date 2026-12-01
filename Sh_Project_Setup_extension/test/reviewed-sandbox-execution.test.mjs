import test from 'node:test';
import assert from 'node:assert/strict';
import { createReviewedSandboxExecution, REVIEWED_SCOPE as scope, NATIVE_REF_READ_CANDIDATE, ACTIVATION } from '../src/background/reviewed-sandbox-execution.mjs';
import { createMainRefReadService } from '../src/background/reviewed-main-ref-check.mjs';
import { MAIN_NATIVE_HOST, READ_KIND, AUTHORITY_KIND } from '../src/background/reviewed-native-ref-bridge.mjs';
import { createReviewedAttemptLedger } from '../src/background/reviewed-attempt-ledger.mjs';
import { handleRequest, readAuthorityFile } from '../tools/reviewed-native-ref-host.mjs';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const sender={id:'test-extension',origin:'chrome-extension://test-extension',url:'chrome-extension://test-extension/src/popup/popup.html?workspace=1',frameId:0,tab:{id:7,incognito:false}};
const message={type:'REVIEWED_SANDBOX_CREATE',acknowledged:true};
const url=`https://github.com/${scope.repository}/branches`;
const source={ref:'refs/heads/main',sha:scope.sourceSha}, dest={ref:`refs/heads/${scope.newBranch}`,sha:scope.sourceSha};
const events={addListener(){},removeListener(){}};
function setup({ledger=new Map(),authority,refs,add,script,tab,permission,waitMs=100,missing,refReadProfile,nativeTransport=false,hostAuthorityFile,activation:activationOverride}={}){
  const calls=[], session={}, heads=[source];let clicks=0,reads=0,auths=0;
  // Synthetic activation for fixtures only; the shipped ACTIVATION is null.
  const activation=activationOverride===undefined?{reference:'synthetic-review-01',reviewer:'fixture-independent-reviewer',expiresAt:Date.now()+3600000}:activationOverride;
  const decision={scope,securityApprovalReference:'synthetic-review-01',operator:'fixture-operator',reviewer:'fixture-independent-reviewer',expiresAt:Date.now()+60000};
  const api={runtime:{id:sender.id,getURL:p=>`${sender.origin}/${p}`},storage:{session:{setAccessLevel:async()=>{},get:async k=>({[k]:session[k]}),set:async v=>Object.assign(session,structuredClone(v))}},permissions:{contains:async p=>permission?.(p)??true},tabs:{create:async o=>{assert.equal(o.url,url);calls.push('navigate');return {id:42,url};},get:async id=>tab?.(id)??{id,windowId:1,incognito:false,status:'complete',url},onUpdated:events,onRemoved:events},scripting:{executeScript:async o=>{
    const name=o.func.name, mode=name==='reviewedSandboxBranchButton'?o.args.at(-1):null;
    calls.push(mode||name);let result=name==='openNativeBranchDialog'?'DIALOG_OPENED':name==='prepareNativeBranchForm'?'FORM_PREPARED':mode==='inspect'?'READY':true;
    if(mode==='dispatch'){clicks++;heads.push(dest);result='CLICK_DISPATCHED';}
    return script?.(o,result)??[{frameId:0,documentId:'fixture-doc',result}];
  }}};
  const services={api,ledger:{add:async(k,v)=>{calls.push(`ledger:${k}`);if(add)return add(k,v,ledger);if(ledger.has(k))return false;ledger.set(k,structuredClone(v));return true;}},authorize:async()=>{auths++;return authority?authority(decision,auths):decision;},readRefs:async repository=>{reads++;calls.push('refs');return refs?refs(heads,reads):{repository,complete:true,observedAt:Date.now(),heads:structuredClone(heads)};},waitMs,refReadProfile,activation};
  if(nativeTransport){
    const simulatedProvider=services.readRefs;
    api.runtime.sendNativeMessage=async(host,request)=>{
      assert.equal(host,MAIN_NATIVE_HOST);assert.deepEqual(Object.keys(request).sort(),['kind','nonce']);
      // Synthetic authority record only; never a live approval.
      if(request.kind===AUTHORITY_KIND){calls.push('authority');return hostAuthorityFile?handleRequest(request,null,()=>readAuthorityFile(hostAuthorityFile)):{ok:true,nonce:request.nonce,authority:await simulatedAuthority()};}
      assert.equal(request.kind,READ_KIND);
      const snapshot=await simulatedProvider(scope.repository);
      return {ok:true,nonce:request.nonce,snapshot};
    };
    const simulatedAuthority=services.authorize, service=createMainRefReadService(api);
    services.readRefs=service.readRefs;services.authorize=service.authorize;
    services.refReadProfile=NATIVE_REF_READ_CANDIDATE;
  }
  if(missing)delete services[missing];
  return {run:(m=message,s=sender)=>createReviewedSandboxExecution(services).run(m,s),create:()=>createReviewedSandboxExecution(services),calls,ledger,session,get clicks(){return clicks;}};
}
test('offline live-shaped fixture connects actual controller and native adapter only after independent approval and durable claims',async()=>{
  const f=setup();const r=await f.run();assert.equal(r.state,'REFS_MATCHED');assert.equal(r.clickConfirmed,true);assert.equal(f.clicks,1);
  assert.ok(f.calls.indexOf('ledger:reservation')<f.calls.indexOf('navigate'));assert.ok(f.calls.indexOf('ledger:dispatch')<f.calls.indexOf('dispatch'));
  assert.equal(f.ledger.get('outcome').state,'REFS_MATCHED');assert.deepEqual(Object.keys(f.session),['reviewedSandboxExecution.preparation.v1']);
});
test('owner approval alone and absent trusted services are insufficient',async()=>{
  for(const f of [setup({missing:'authorize'}),setup({missing:'readRefs'}),setup({authority:d=>({...d,reviewer:d.operator})}),setup({authority:d=>({...d,securityApprovalReference:''})}),setup({authority:()=>true})]){
    assert.equal((await f.run()).state,'BLOCKED');assert.deepEqual(f.calls,[]);assert.equal(f.ledger.size,0);
  }
});
test('untrusted frame and caller-supplied target or authority are refused',async()=>{
  for(const [m,s] of [[message,{...sender,frameId:1}],[{...message,tabId:42},sender],[{...message,approvalReference:'fake'},sender],[message,{...sender,origin:'https://github.com'}]]){
    const f=setup();assert.equal((await f.run(m,s)).reason,'INVALID_REQUEST');assert.deepEqual(f.calls,[]);
  }
});
test('stale, incomplete, changed source, or existing destination snapshots fail closed',async()=>{
  for(const patch of [{complete:false},{observedAt:Date.now()-10000},{heads:[{...source,sha:'a'.repeat(40)}]},{heads:[source,dest]},{heads:[source,source]}]){
    const f=setup({refs:()=>({repository:scope.repository,complete:true,observedAt:Date.now(),heads:[source],...patch})});assert.equal((await f.run()).reason,'PREFLIGHT_REFS_MISMATCH');assert.equal(f.clicks,0);assert.equal(f.ledger.size,0);
  }
});
test('concurrent and restarted coordinators cannot repeat an immutable reservation',async()=>{
  const ledger=new Map(),a=setup({ledger}),b=setup({ledger});const r=await Promise.all([a.run(),b.run()]);assert.deepEqual(r.map(x=>x.state).sort(),['BLOCKED','REFS_MATCHED']);assert.equal(a.clicks+b.clicks,1);const c=setup({ledger});assert.equal((await c.run()).reason,'RESERVATION_CONFLICT');assert.equal(c.clicks,0);
});
test('final captured document mismatch prevents claim or dispatch',async()=>{
  const f=setup({script:(o,result)=>o.func.name==='verifyPreparedNativeBranchForm'?[{frameId:0,documentId:'different',result}]:null});assert.equal((await f.run()).reason,'PREPARATION_NOT_VERIFIED');assert.equal(f.clicks,0);assert.equal(f.ledger.has('dispatch'),false);
});
test('failed read-only button inspection prevents claim',async()=>{
  const f=setup({script:(o,result)=>o.args?.at(-1)==='inspect'?[{frameId:0,documentId:'fixture-doc',result:'NOT_READY'}]:null});assert.equal((await f.run()).reason,'NATIVE_BUTTON_NOT_VERIFIED');assert.equal(f.ledger.has('dispatch'),false);
});
test('claim rejection, authority loss or changed refs after claim prevents all clicks',async()=>{
  for(const config of [{add:async(k,v,l)=>{if(k==='dispatch')return false;l.set(k,v);return true;}},{refs:(heads,n)=>({repository:scope.repository,complete:true,observedAt:Date.now(),heads:n===2?[source,dest]:heads})},{authority:(d,n)=>n===3?null:d}]){
    const f=setup(config);assert.equal((await f.run()).state,'BLOCKED');assert.equal(f.clicks,0);assert.equal(f.ledger.has('reservation'),true);
  }
});
test('no replay if click response or independent postcondition is unknown',async()=>{
  for(const config of [{script:(o,result)=>o.args?.at(-1)==='dispatch'?[{frameId:0,documentId:'fixture-doc',result:'UNKNOWN'}]:null},{refs:()=>({repository:scope.repository,complete:true,observedAt:Date.now(),heads:[source]})}]){
    const f=setup(config);assert.equal((await f.run()).state,'OUTCOME_UNKNOWN');assert.equal(f.clicks,1);assert.equal((await setup({ledger:f.ledger}).run()).reason,'RESERVATION_CONFLICT');
  }
});
test('unresolved claim never allows late click',async()=>{
  let release;const gate=new Promise(r=>release=r);const f=setup({waitMs:20,add:async(k,v,l)=>{if(k==='dispatch')await gate;l.set(k,v);return true;}});
  const r=await f.run();assert.equal(r.reason,'DISPATCH_CLAIM_UNCONFIRMED');release();await new Promise(r=>setImmediate(r));assert.equal(f.clicks,0);
});
test('ledger resolves only after strict IndexedDB transaction commit and refuses duplicates',async()=>{
  let tx,req,closed=0;const db={close(){closed++},transaction(store,mode,opts){assert.equal(opts.durability,'strict');tx={objectStore(){return{add(){req={};return req;}}}};return tx;}};
  const factory={open(name,version){assert.equal(name,'plementus-reviewed-sandbox-execution-v1-plementus-mvp-test02');const r={result:db};queueMicrotask(()=>r.onsuccess());return r;}};
  const ledger=createReviewedAttemptLedger(factory);let done=false;const p=ledger.add('reservation',{test:true}).then(v=>{done=true;return v;});await new Promise(r=>setImmediate(r));assert.equal(done,false);tx.oncomplete();assert.equal(await p,true);
  const q=ledger.add('reservation',{test:true});await new Promise(r=>setImmediate(r));req.error={name:'ConstraintError'};req.onerror();tx.onabort();assert.equal(await q,false);assert.equal(closed,2);await assert.rejects(ledger.add('reset',{}));
});
test('permission revoked by dispatch claim blocks native click',async()=>{
  let allowed=true;const f=setup({permission:()=>allowed,add:async(k,v,l)=>{l.set(k,v);if(k==='dispatch')allowed=false;return true;}});
  assert.equal((await f.run()).reason,'POST_CLAIM_REVALIDATION_FAILED');assert.equal(f.clicks,0);assert.equal(f.ledger.has('dispatch'),true);
});
test('failed outcome persistence is uncertain and never permits replay',async()=>{
  const f=setup({add:async(k,v,l)=>{if(k==='outcome')return false;l.set(k,v);return true;}});
  assert.equal((await f.run()).state,'OUTCOME_UNKNOWN');assert.equal(f.clicks,1);assert.equal((await setup({ledger:f.ledger}).run()).reason,'RESERVATION_CONFLICT');
});
test('pre-dispatch ref evidence must remain fresh after awaited context checks',async()=>{
  let readCount=0,hold=false;
  const f=setup({waitMs:2000,refs:(heads,n)=>{readCount=n;if(n===2){hold=true;return {repository:scope.repository,complete:true,observedAt:Date.now()-1500,heads:[source]};}return {repository:scope.repository,complete:true,observedAt:Date.now(),heads:structuredClone(heads)};},tab:async id=>{if(hold)await new Promise(r=>setTimeout(r,600));return {id,windowId:1,incognito:false,status:'complete',url};}});
  assert.equal((await f.run()).reason,'POST_CLAIM_REVALIDATION_FAILED');assert.equal(readCount,2);assert.equal(f.clicks,0);assert.equal(f.ledger.has('dispatch'),true);
});

// Native timing is an explicit offline profile, never a workspace request option.
const nativeProfile=NATIVE_REF_READ_CANDIDATE;
const snapshot=(heads,observedAt=Date.now())=>({repository:scope.repository,complete:true,observedAt,heads:structuredClone(heads)});
test('native candidate accepts measured slow acquisition without replacing the provider timestamp',async()=>{
  const f=setup({refReadProfile:nativeProfile,waitMs:1000,refs:async heads=>{
    const proof=snapshot(heads); await new Promise(r=>setTimeout(r,2250)); return proof;
  }});
  const r=await f.run();assert.equal(r.state,'REFS_MATCHED');assert.equal(f.clicks,1);
});
test('legacy profile still refuses slow reads; unknown profiles cannot perform effects',async()=>{
  const f=setup({waitMs:20,refs:async heads=>{await new Promise(r=>setTimeout(r,60));return snapshot(heads);}});
  assert.equal((await f.run()).reason,'PREFLIGHT_REFS_MISMATCH');assert.equal(f.ledger.size,0);assert.equal(f.clicks,0);
  const invalid=setup({refReadProfile:'unknown'});assert.equal((await invalid.run()).reason,'INVALID_TIMING_PROFILE');assert.deepEqual(invalid.calls,[]);
  const injected=setup();assert.equal((await injected.run({...message,refReadProfile:nativeProfile})).reason,'INVALID_REQUEST');assert.deepEqual(injected.calls,[]);
});
test('native candidate rejects a replayed snapshot predating the current acquisition',async t=>{
  // Freeze the wall clock so scheduling cannot turn stale evidence into a current read.
  const now=Date.now();
  t.mock.method(Date,'now',()=>now);
  const f=setup({refReadProfile:nativeProfile,refs:heads=>snapshot(heads,now-1)});
  assert.equal((await f.run()).reason,'PREFLIGHT_REFS_MISMATCH');assert.equal(f.ledger.size,0);assert.equal(f.clicks,0);
});
test('native candidate rejects post-receipt evidence aged by awaited context checks',async()=>{
  let hold=false;
  const f=setup({refReadProfile:nativeProfile,waitMs:2000,refs:(heads,n)=>{if(n===2)hold=true;return snapshot(heads);},
    tab:async id=>{if(hold)await new Promise(r=>setTimeout(r,1150));return {id,windowId:1,incognito:false,status:'complete',url};},
    permission:async()=>{if(hold)await new Promise(r=>setTimeout(r,1150));return true;}});
  assert.equal((await f.run()).reason,'POST_CLAIM_REVALIDATION_FAILED');assert.equal(f.clicks,0);assert.equal(f.ledger.has('dispatch'),true);
});

test('native read service feeds all three coordinator snapshots in a controlled one-click fixture',async()=>{
  const f=setup({nativeTransport:true});const r=await f.run();assert.equal(r.state,'REFS_MATCHED');assert.equal(f.clicks,1);
  assert.equal(f.calls.filter(c=>c==='refs').length,3);assert.equal(f.ledger.get('outcome').postcondition,'MATCHED');
});
test('native permission denial prevents coordinator preflight and reservation',async()=>{
  const f=setup({nativeTransport:true,permission:p=>!p?.permissions?.includes('nativeMessaging')});
  assert.equal((await f.run()).reason,'INDEPENDENT_APPROVAL_UNAVAILABLE');assert.equal(f.calls.includes('refs'),false);assert.equal(f.calls.includes('authority'),false);assert.equal(f.ledger.size,0);assert.equal(f.clicks,0);
});

test('native authority and refs drive the full one-click fixture with three authority reads',async()=>{
  const f=setup({nativeTransport:true});const r=await f.run();
  assert.equal(r.state,'REFS_MATCHED');assert.equal(f.clicks,1);assert.equal(f.calls.filter(c=>c==='authority').length,3);
  assert.ok(f.calls.indexOf('authority')<f.calls.indexOf('ledger:reservation'));
});
test('native authority changing expiry, revoked or same-identity blocks before or after reservation without a click',async()=>{
  for(const [authority,reason] of [[(d,n)=>n===2?{...d,expiresAt:d.expiresAt+1}:d,'AUTHORIZATION_UNAVAILABLE'],[(d,n)=>n===1?d:null,'AUTHORIZATION_UNAVAILABLE'],
    [d=>({...d,reviewer:d.operator}),'INDEPENDENT_APPROVAL_UNAVAILABLE'],[()=>null,'INDEPENDENT_APPROVAL_UNAVAILABLE']]){
    const f=setup({nativeTransport:true,authority});const r=await f.run();
    assert.equal(r.reason,reason);assert.equal(f.clicks,0);assert.equal(f.calls.includes('navigate'),false);
  }
});
test('status is CONFIGURED only for a valid native authority record and never during or after an attempt',async()=>{
  const ok=setup({nativeTransport:true}).create();
  assert.deepEqual(await ok.status({type:'REVIEWED_SANDBOX_STATUS'},sender),{state:'CONFIGURED',reason:'AUTHORIZATION_REQUIRED_ON_START'});
  for(const authority of [()=>null,d=>({...d,reviewer:d.operator}),d=>({...d,expiresAt:Date.now()-1})])
    assert.deepEqual(await setup({nativeTransport:true,authority}).create().status({type:'REVIEWED_SANDBOX_STATUS'},sender),{state:'BLOCKED',reason:'AUTHORIZATION_UNAVAILABLE'});
  const denied=setup({nativeTransport:true,permission:p=>!p?.permissions?.includes('nativeMessaging')});
  assert.deepEqual(await denied.create().status({type:'REVIEWED_SANDBOX_STATUS'},sender),{state:'BLOCKED',reason:'AUTHORIZATION_UNAVAILABLE'});
  assert.equal(denied.calls.includes('authority'),false);
  const f=setup({nativeTransport:true}), c=f.create();const running=c.run(message,sender);
  assert.deepEqual(await c.status({type:'REVIEWED_SANDBOX_STATUS'},sender),{state:'BLOCKED',reason:'ALREADY_ATTEMPTED'});
  assert.equal((await running).state,'REFS_MATCHED');
  assert.deepEqual(await c.status({type:'REVIEWED_SANDBOX_STATUS'},sender),{state:'BLOCKED',reason:'ALREADY_ATTEMPTED'});
});
test('delayed GitHub ref propagation is verified by read-only polling with exactly one click',async()=>{
  const f=setup({refs:(heads,n)=>({repository:scope.repository,complete:true,observedAt:Date.now(),heads:structuredClone(n<5?heads.filter(h=>h.ref==='refs/heads/main'):heads)})});
  const r=await f.run();assert.equal(r.state,'REFS_MATCHED');assert.equal(f.clicks,1);assert.equal(f.calls.filter(c=>c==='refs').length,5);
  assert.equal(f.calls.filter(c=>c==='dispatch').length,1);
});
test('missing GitHub-origin grant blocks before any reservation and status reports it',async()=>{
  const denied=p=>!p?.origins?.includes('https://github.com/*');
  const f=setup({permission:denied});const r=await f.run();
  assert.equal(r.reason,'PERMISSION_REQUIRED');assert.equal(f.ledger.size,0);assert.equal(f.calls.includes('navigate'),false);
  assert.deepEqual(await setup({permission:denied}).create().status({type:'REVIEWED_SANDBOX_STATUS'},sender),{state:'BLOCKED',reason:'PERMISSION_REQUIRED'});
});
test('a pre-reservation block does not lock the worker; a reserved attempt does',async()=>{
  let allow=false;const f=setup({authority:d=>allow?d:null}), c=f.create();
  assert.equal((await c.run(message,sender)).reason,'INDEPENDENT_APPROVAL_UNAVAILABLE');assert.equal(f.ledger.size,0);
  allow=true;assert.equal((await c.run(message,sender)).state,'REFS_MATCHED');
  assert.equal((await c.run(message,sender)).reason,'ALREADY_ATTEMPTED');assert.equal(f.clicks,1);
});
test('end-to-end fixture: real host authority file, native bridge and service, one click, verified outcome, then no replay',async t=>{
  const d=await mkdtemp(join(tmpdir(),'plementus-e2e-'));t.after(()=>rm(d,{recursive:true,force:true}));
  const file=join(d,'authority.json');
  await writeFile(file,JSON.stringify({scope,securityApprovalReference:'synthetic-review-01',operator:'fixture-operator',reviewer:'fixture-independent-reviewer',expiresAt:Date.now()+120000}),{mode:0o600});
  const f=setup({nativeTransport:true,hostAuthorityFile:file}), c=f.create();
  assert.deepEqual(await c.status({type:'REVIEWED_SANDBOX_STATUS'},sender),{state:'CONFIGURED',reason:'AUTHORIZATION_REQUIRED_ON_START'});
  const r=await c.run(message,sender);
  assert.equal(r.state,'REFS_MATCHED');assert.equal(r.postcondition,'MATCHED');assert.equal(f.clicks,1);
  assert.equal(f.calls.filter(x=>x==='authority').length,4);assert.equal(f.ledger.get('outcome').state,'REFS_MATCHED');
  assert.equal((await c.run(message,sender)).reason,'ALREADY_ATTEMPTED');
  assert.equal((await setup({ledger:f.ledger}).run()).reason,'RESERVATION_CONFLICT');assert.equal(f.clicks,1);
  await rm(file);assert.deepEqual(await setup({nativeTransport:true,hostAuthorityFile:file}).create().status({type:'REVIEWED_SANDBOX_STATUS'},sender),{state:'BLOCKED',reason:'AUTHORIZATION_UNAVAILABLE'});
});
test('explicit activation: shipped build is not activated; record must name the activated reference and reviewer',async()=>{
  // Shipped value is null, or exactly the recorded owner amendment within its approved window.
  assert.ok(ACTIVATION===null||(Object.isFrozen(ACTIVATION)&&ACTIVATION.reference==='F04.05.03-AMEND-02'&&
    ACTIVATION.reviewer==='owner-amendment:F04.05.03-AMEND-02'&&ACTIVATION.expiresAt<=1796162340000));
  const status=async o=>(await setup(o).create().status({type:'REVIEWED_SANDBOX_STATUS'},sender)).reason;
  for(const activation of [null,{reference:'synthetic-review-01',reviewer:'fixture-independent-reviewer',expiresAt:Date.now()-1}]){
    const f=setup({activation});assert.equal((await f.run()).reason,'NOT_ACTIVATED');assert.deepEqual(f.calls,[]);
    assert.equal(await status({activation}),'NOT_ACTIVATED');
  }
  for(const activation of [{reference:'other-01',reviewer:'fixture-independent-reviewer',expiresAt:Date.now()+60000},{reference:'synthetic-review-01',reviewer:'someone-else',expiresAt:Date.now()+60000}]){
    const f=setup({activation});assert.equal((await f.run()).reason,'INDEPENDENT_APPROVAL_UNAVAILABLE');assert.equal(f.ledger.size,0);
    assert.equal(await status({activation}),'AUTHORIZATION_UNAVAILABLE');
  }
});
test('uncertain reservation fails closed: the worker stays locked and no click follows',async()=>{
  for(const add of [async()=>new Promise(()=>{}),async()=>{throw Error('disk');}]){
    const f=setup({add:async(k,v,l)=>k==='reservation'?add():(l.set(k,v),true)}), c=f.create();
    const r=await c.run(message,sender);assert.equal(r.reason,'RESERVATION_UNCONFIRMED');assert.equal(f.clicks,0);
    assert.equal((await c.run(message,sender)).reason,'ALREADY_ATTEMPTED');
    assert.deepEqual(await c.status({type:'REVIEWED_SANDBOX_STATUS'},sender),{state:'BLOCKED',reason:'ALREADY_ATTEMPTED'});
  }
});
test('F04.05.03 live failure: one transient read failure after the dispatch claim is retried read-only, then one click',async()=>{
  // Reads: 1 preflight, 2 post-claim (fails like the live 5 s reader limit), 3 retry, then postcondition.
  const f=setup({refs:(heads,n)=>n===2?null:{repository:scope.repository,complete:true,observedAt:Date.now(),heads:structuredClone(heads)}});
  const r=await f.run();assert.equal(r.state,'REFS_MATCHED');assert.equal(f.clicks,1);
  assert.equal(f.calls.filter(c=>c==='dispatch').length,1);
});
test('persistent post-claim read failure blocks without a click and records the outcome durably',async()=>{
  const f=setup({refs:(heads,n)=>n===1?{repository:scope.repository,complete:true,observedAt:Date.now(),heads:structuredClone(heads)}:null});
  const r=await f.run();assert.equal(r.reason,'POST_CLAIM_REVALIDATION_FAILED');assert.equal(f.clicks,0);
  assert.deepEqual({state:f.ledger.get('outcome')?.state,reason:f.ledger.get('outcome')?.reason},{state:'BLOCKED',reason:'POST_CLAIM_REVALIDATION_FAILED'});
});
test('ledger database is bound to the approved scope, so a consumed earlier scope is preserved, not reused',async()=>{
  const {readFile}=await import('node:fs/promises');
  const source=await readFile(new URL('../src/background/reviewed-attempt-ledger.mjs',import.meta.url),'utf8');
  assert.equal(source.match(/const dbName='([^']+)'/)[1],`plementus-reviewed-sandbox-execution-v1-${scope.newBranch}`);
});
