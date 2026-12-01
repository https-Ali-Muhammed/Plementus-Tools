import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { ACTIVATION, activated } from '../src/background/reviewed-sandbox-execution.mjs';
// Exact next gate for the shipped build: NOT_ACTIVATED, or (no grants in this profile) the permission/authority gate.
const live=activated(ACTIVATION,undefined,Date.now());

// Disposable empty profile, actual unpacked worker, no GitHub navigation or
// account reuse. This tests the blocked installed path, not live dispatch.
const extension = fileURLToPath(new URL('../',import.meta.url));
const profile = await mkdtemp(join(tmpdir(),'plementus-runtime-gate-'));
let context, external=0;
try {
  context=await chromium.launchPersistentContext(profile,{
    headless:false,
    ...(process.env.CHROMIUM_EXECUTABLE?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{}),
    args:['--headless=new','--no-first-run','--disable-background-networking','--disable-component-update','--disable-sync',
      `--disable-extensions-except=${extension}`,`--load-extension=${extension}`],
  });
  await context.route(/^https?:\/\//,route=>{external++;return route.abort();});
  const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker',{timeout:10000});
  const id=new URL(worker.url()).hostname;
  assert.match(id,/^[a-p]{32}$/);
  assert.equal(new URL(worker.url()).pathname,'/src/background.js');
  const page=await context.newPage();
  await page.goto(`chrome-extension://${id}/src/popup/popup.html?workspace=1`,{timeout:10000});
  const send=m=>page.evaluate(message=>chrome.runtime.sendMessage(message),m);
  assert.deepEqual(await send({type:'SANDBOX_PREPARATION_STATUS'}),{ok:true,record:null});
  assert.deepEqual(await send({type:'REVIEWED_SANDBOX_STATUS'}),
    {state:'BLOCKED',reason:live?'PERMISSION_REQUIRED':'NOT_ACTIVATED'});
  assert.equal(await page.locator('#reviewed-execution-panel').isHidden(),true);
  await page.locator('#customer-name').fill('Disposable test');
  await page.locator('#subscription').selectOption('customer');
  await page.locator('#subscription-reference').fill('synthetic-reference');
  await page.locator('#continue').click();
  await page.locator('#github-organization').fill('https-Ali-Muhammed');
  await page.locator('#repository-mode').selectOption('existing');
  await page.locator('#repository').fill('plementus-mvp-sandbox');
  await page.locator('#continue').click();
  await page.locator('#production').fill('main');
  await page.locator('#staging').fill('plementus-mvp-test02');
  await page.locator('#continue').click();
  await page.locator('#prepare').click();
  await page.locator('#workspace-branch-acknowledgment').check();
  await page.locator('#workspace-branch-review').click();
  await page.locator('#reviewed-execution-panel').waitFor({state:'visible'});
  assert.match(await page.locator('#reviewed-execution-panel').textContent(),/072833552870034a3772d58a4ff552868fb1eeab/);
  assert.match(await page.locator('#reviewed-execution-state').textContent(),/BLOCKED/);
  assert.equal(await page.locator('#reviewed-execution-start').isDisabled(),true);
  const inspect=()=>worker.evaluate(async()=>({databases:(await indexedDB.databases()).map(d=>d.name),session:await chrome.storage.session.get(null)}));
  const before=await inspect();
  assert.ok(!before.databases.includes('plementus-reviewed-sandbox-execution-v1-plementus-mvp-test02'));
  const request={type:'REVIEWED_SANDBOX_CREATE',acknowledged:true};
  const check=(result,reason)=>{
    assert.equal(result.state,'BLOCKED');assert.equal(result.reason,reason);
    assert.equal(result.reserved,false);assert.equal(result.dispatched,false);
    assert.equal(result.clickConfirmed,false);assert.equal(result.postcondition,'NOT_CHECKED');
  };
  // Forged and wrong-sender requests first: after an attempt every request reports ALREADY_ATTEMPTED.
  check(await send({...request,securityApprovalReference:'fabricated'}),'INVALID_REQUEST');
  check(await send({...request,refs:[]}), 'INVALID_REQUEST');
  const popup=await context.newPage();
  await popup.goto(`chrome-extension://${id}/src/popup/popup.html`,{timeout:10000});
  check(await popup.evaluate(m=>chrome.runtime.sendMessage(m),request),'INVALID_REQUEST');
  check(await send(request),live?'INDEPENDENT_APPROVAL_UNAVAILABLE':'NOT_ACTIVATED');
  for(const result of await page.evaluate(message=>Promise.all(Array.from({length:10},()=>chrome.runtime.sendMessage(message))),request))
    check(result,(live?['INDEPENDENT_APPROVAL_UNAVAILABLE','OPERATION_CONFLICT','ALREADY_ATTEMPTED']:['NOT_ACTIVATED']).includes(result.reason)?result.reason:'unexpected');
  assert.deepEqual(await inspect(),before);
  assert.deepEqual(await send({type:'SANDBOX_PREPARATION_STATUS'}),{ok:true,record:null});
  assert.ok(context.pages().every(p=>!/^https?:/.test(p.url())));
  assert.equal(external,0);
  console.log('PASS: actual unpacked worker; exact workspace requests blocked without native authority, fake evidence and popup refused, 10 concurrent requests refused, ordinary preparation status unchanged, no ledger database or GitHub tab, zero intercepted external page requests.');
}finally{
  if(context)await context.close();
  await rm(profile,{recursive:true,force:true});
}
