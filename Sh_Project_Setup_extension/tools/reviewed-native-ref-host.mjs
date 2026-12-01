// Read-only Native Messaging host for Linux. No write, credential API,
// arbitrary command, URL or caller-chosen path. The authority read trusts the
// OS user only (file owner and mode); it is not a cryptographic signature.
import { endianness } from 'node:os';
import { constants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createReviewedGitRefReader } from './reviewed-git-ref-reader.mjs';
import { REVIEWED_SCOPE } from '../src/background/reviewed-sandbox-execution.mjs';
import { validRequest, validSnapshot, validAuthorityRequest, validAuthority } from '../src/background/reviewed-native-ref-bridge.mjs';
// Installed layout: ROOT/host/tools/<this file>, so the record is ROOT/authority.json.
const CAP_FILE=2048;
export const AUTHORITY_FILE=fileURLToPath(new URL('../../authority.json',import.meta.url));
async function revoked(file){
  try{await lstat(file+'.revoked');return true;}catch(e){return e?.code!=='ENOENT';}
}
// Absent file or a sibling `.revoked` marker means revoked; checked on every call.
export async function readAuthorityFile(file=AUTHORITY_FILE,now=Date.now){
  if(await revoked(file))return null;
  // O_NONBLOCK: a FIFO or device must be rejected, never waited on. Read is capped at CAP_FILE+1.
  const handle=await open(file,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  let value;
  try{
    const st=await handle.stat();
    if(!st.isFile()||st.uid!==process.getuid()||(st.mode&0o077)!==0||st.size<1||st.size>CAP_FILE)return null;
    const buffer=Buffer.alloc(CAP_FILE+1), {bytesRead}=await handle.read(buffer,0,CAP_FILE+1,0);
    if(bytesRead!==st.size)return null;
    value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(buffer.subarray(0,bytesRead)));
  }finally{await handle.close();}
  return !await revoked(file)&&validAuthority(value,now())?value:null;
}
const CAP=512;
const LE=endianness()==='LE';
const fail=reason=>({ok:false,reason});
export function validOrigin(id,origin){
  return typeof id==='string' && /^[a-p]{32}$/.test(id) &&
    (origin===`chrome-extension://${id}`||origin===`chrome-extension://${id}/`);
}
export function frame(value){
  const body=Buffer.from(JSON.stringify(value),'utf8');
  if(body.length<1||body.length>4096)throw Error('frame bound');
  const header=Buffer.alloc(4); LE?header.writeUInt32LE(body.length):header.writeUInt32BE(body.length);
  return Buffer.concat([header,body]);
}
// One request per process. A complete first frame does not require EOF
// (Chrome keeps the pipe open). Extra bytes already received are rejected;
// later bytes are never handled. Bound both input size and input wait.
export function readOne(input,waitMs=1500){
  return new Promise(resolve=>{
    let buffer=Buffer.alloc(0), done=false;
    function finish(value){if(done)return;done=true;clearTimeout(timer);input.removeListener('data',data);input.removeListener('end',end);input.removeListener('error',end);input.pause();resolve(value);}
    function end(){finish(null);}
    function data(chunk){
      if(!Buffer.isBuffer(chunk)||chunk.length>CAP+4-buffer.length)return finish(null);
      buffer=Buffer.concat([buffer,chunk]);
      if(buffer.length<4)return;
      const length=LE?buffer.readUInt32LE():buffer.readUInt32BE();
      if(length<1||length>CAP||buffer.length>length+4)return finish(null);
      if(buffer.length!==length+4)return;
      try {finish(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(buffer.subarray(4))));}catch{finish(null);}
    }
    const timer=setTimeout(end,waitMs);
    input.on('data',data);input.once('end',end);input.once('error',end);
  });
}
export async function handleRequest(request,reader,authority=readAuthorityFile){
  if(validAuthorityRequest(request)){
    try{
      const value=await authority();
      return value?{ok:true,nonce:request.nonce,authority:value}:fail('AUTHORITY_UNAVAILABLE');
    }catch{return fail('AUTHORITY_UNAVAILABLE');}
  }
  if(!validRequest(request))return fail('INVALID_REQUEST');
  try{
    const response=await reader(REVIEWED_SCOPE.repository);
    if(response?.ok!==true||!validSnapshot(response.snapshot))return fail('READ_UNAVAILABLE');
    return {ok:true,nonce:request.nonce,snapshot:response.snapshot};
  }catch{return fail('READ_UNAVAILABLE');}
}
// The future reviewed launcher must fix the ID; it is not supplied by JSON.
// OS user, launcher and registration are trusted prerequisites, not attested
// by this protocol. No test override is exposed through the executable CLI.
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [flag,id,origin,...extra]=process.argv.slice(2);
  const allowed=flag==='--allowed-extension-id'&&extra.length===0&&validOrigin(id,origin);
  const request=allowed?await readOne(process.stdin):null;
  const result=allowed?await handleRequest(request,createReviewedGitRefReader()):fail('ORIGIN_REFUSED');
  process.stdin.destroy();
  await new Promise((resolve,reject)=>process.stdout.write(frame(result),e=>e?reject(e):resolve()));
}
