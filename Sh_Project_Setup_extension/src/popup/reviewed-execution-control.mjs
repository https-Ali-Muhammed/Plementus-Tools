import { REVIEWED_SCOPE } from '../background/reviewed-sandbox-execution.mjs';
export { REVIEWED_SCOPE };

export function matchesReviewedScope(review) {
  return review?.repository === REVIEWED_SCOPE.repository &&
    review.sourceBranch === REVIEWED_SCOPE.sourceBranch &&
    review.newBranch === REVIEWED_SCOPE.newBranch &&
    review.destination === `https://github.com/${REVIEWED_SCOPE.repository}/branches`;
}

const exactScope = value => value && Object.keys(value).length === Object.keys(REVIEWED_SCOPE).length &&
  Object.entries(REVIEWED_SCOPE).every(([key,expected]) => Object.hasOwn(value,key) && value[key]===expected);

async function bounded(send,message,limit) {
  let timer;
  try { return await Promise.race([Promise.resolve(send(message)),
    new Promise(resolve => {timer=setTimeout(()=>resolve(undefined),limit);})]); }
  finally {clearTimeout(timer);}
}

// UI sends intent only. The worker owns authority, durable claims and provider verification.
export function createReviewedExecutionControl({send,isCurrent,render,onStart}) {
  let generation=0, review=null, ready=false, attempted=false;
  const show=(state,detail)=>render({visible:!!review,ready,state,detail,attempted});
  function invalidate() {
    if(attempted)return;
    generation++;review=null;ready=false;show('HIDDEN','');
  }
  async function inspect(candidate) {
    if(attempted)return;
    invalidate();
    if(!matchesReviewedScope(candidate)||!isCurrent(candidate))return;
    review=candidate;const ticket=generation;
    show('CHECKING','Checking worker configuration; no approval or provider action is implied.');
    let response;
    try{response=await bounded(send,{type:'REVIEWED_SANDBOX_STATUS'},3000);}catch{}
    if(ticket!==generation||attempted)return;
    if(!isCurrent(candidate)){invalidate();return;}
    ready=response?.state==='CONFIGURED'&&response.reason==='AUTHORIZATION_REQUIRED_ON_START';
    show(ready?'CONFIGURED':'BLOCKED',ready?'The worker will independently check authorization on Start.':
      'Automatic creation is unavailable. Trusted authorization or required services are not available.');
  }
  async function start(confirmed) {
    if(confirmed!==true||attempted||!ready||!review||!isCurrent(review))return;
    attempted=true;ready=false;generation++;onStart();
    show('RUNNING','One execution request submitted. Do not retry.');
    let response;
    try{response=await bounded(send,{type:'REVIEWED_SANDBOX_CREATE',acknowledged:true},40000);}catch{}
    if(exactScope(response?.scope)&&response.state==='REFS_MATCHED'&&response.reserved===true&&response.dispatched===true&&
       response.clickConfirmed===true&&response.postcondition==='MATCHED')
      show('REFS_MATCHED','Exact Git refs matched after dispatch. Independent external review remains required.');
    else if(exactScope(response?.scope)&&response.state==='BLOCKED'&&response.dispatched===false&&response.clickConfirmed===false)
      show('BLOCKED','Worker stopped before dispatch. Do not retry; review the recorded attempt.');
    else show('OUTCOME_UNKNOWN','Outcome unconfirmed. Reconcile independently; do not retry.');
  }
  return Object.freeze({inspect,invalidate,start});
}
