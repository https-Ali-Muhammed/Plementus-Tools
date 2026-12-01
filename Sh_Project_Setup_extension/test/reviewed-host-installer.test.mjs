import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, rm, readdir, readFile, stat } from 'node:fs/promises';
import { tmpdir, endianness } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { frame } from '../tools/reviewed-native-ref-host.mjs';
import { AUTHORITY_KIND } from '../src/background/reviewed-native-ref-bridge.mjs';

// Isolated HOME/XDG: never touches the real Brave registration or installed host.
const extension=fileURLToPath(new URL('../',import.meta.url));
const script=join(extension,'tools/setup-reviewed-main-ref-host.py');
const id='b'.repeat(32), nonce='33333333-3333-4333-8333-333333333333';
function setup(env,...args){return spawnSync('python3',[script,...args],{env,encoding:'utf8',timeout:20000});}
function ask(root){
  return new Promise((resolve,reject)=>{
    const child=spawn('python3',[join(root,'launch-host.py'),`chrome-extension://${id}/`],{stdio:['pipe','pipe','ignore']});
    const out=[];child.stdout.on('data',d=>out.push(d));child.on('error',reject);
    child.on('close',()=>{const data=Buffer.concat(out);if(data.length<4)return resolve(null);
      const size=endianness()==='LE'?data.readUInt32LE():data.readUInt32BE();resolve(JSON.parse(data.subarray(4,4+size)));});
    child.stdin.end(frame({kind:AUTHORITY_KIND,nonce}));
  });
}
test('installer install, authority write/revoke and in-place upgrade work against the installed launcher',async t=>{
  const home=await mkdtemp(join(tmpdir(),'plementus-installer-'));t.after(()=>rm(home,{recursive:true,force:true}));
  const config=join(home,'config');await mkdir(join(config,'BraveSoftware/Brave-Browser'),{recursive:true});
  const env={HOME:home,XDG_CONFIG_HOME:config,PATH:process.env.PATH};
  const root=join(home,'.local/share/plementus-reviewed-ref-main-v1');
  let r=setup(env,'--install-read-only-test','--extension-root',extension,'--extension-id',id);assert.equal(r.status,0,r.stderr);
  assert.equal((await ask(root)).reason,'AUTHORITY_UNAVAILABLE');
  r=setup(env,'--write-authority','--operator','fixture-operator','--reviewer','fixture-operator','--security-reference','synthetic-01');
  assert.notEqual(r.status,0);
  r=setup(env,'--write-authority','--operator','fixture-operator','--reviewer','fixture-reviewer','--security-reference','synthetic-01','--seconds','120');
  assert.equal(r.status,0,r.stderr);
  assert.equal((await stat(join(root,'authority.json'))).mode&0o777,0o600);
  const first=await ask(root);assert.equal(first.ok,true);assert.equal(first.nonce,nonce);assert.equal(first.authority.reviewer,'fixture-reviewer');
  const registration=await readFile(join(config,'BraveSoftware/Brave-Browser/NativeMessagingHosts/com.plementus.reviewed_git_refs_main.json'));
  r=setup(env,'--upgrade-read-only-test','--extension-root',extension);assert.equal(r.status,0,r.stderr);
  assert.ok((await readdir(root)).some(n=>n.startsWith('host.previous-')));
  assert.deepEqual(await readFile(join(config,'BraveSoftware/Brave-Browser/NativeMessagingHosts/com.plementus.reviewed_git_refs_main.json')),registration);
  assert.equal((await ask(root)).authority.expiresAt,first.authority.expiresAt);
  r=setup(env,'--revoke-authority');assert.equal(r.status,0,r.stderr);
  assert.equal((await ask(root)).reason,'AUTHORITY_UNAVAILABLE');
  r=setup(env,'--install-read-only-test','--extension-root',extension,'--extension-id',id);assert.notEqual(r.status,0);
});
