import { createSandboxPreparationController, isPreparationIdle } from "./background/sandbox-preparation-controller.mjs";
import { createReviewedSandboxExecution, NATIVE_REF_READ_CANDIDATE } from "./background/reviewed-sandbox-execution.mjs";
import { createReviewedAttemptLedger } from "./background/reviewed-attempt-ledger.mjs";
import { createSandboxOperationGate } from "./background/sandbox-operation-gate.mjs";

import { createMainRefCheck, createMainRefReadService } from "./background/reviewed-main-ref-check.mjs";

const refService = createMainRefReadService(chrome);
const mainRefCheck = createMainRefCheck(chrome, refService);
const ledger = createReviewedAttemptLedger(globalThis.indexedDB);
const operationGate = createSandboxOperationGate({
  ordinaryIdle: async sender => isPreparationIdle(await sandboxPreparation.handle({type:"SANDBOX_PREPARATION_STATUS"}, sender)),
  hasReviewedCheckpoint: ledger.hasCheckpoint,
});
const sandboxPreparation = createSandboxPreparationController(chrome, undefined, {operationGate});
// Authority and refs both come from the worker-owned native host; without a
// valid host record the route fails closed before any reservation. The shared
// gate serializes ordinary preparation and reviewed execution. Messages cannot
// provide either service or choose timing profiles.
const reviewedExecution = createReviewedSandboxExecution({
  api: chrome,
  ledger,
  operationGate,
  authorize: refService.authorize,
  readRefs: refService.readRefs,
  refReadProfile: NATIVE_REF_READ_CANDIDATE,
});
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === "REVIEWED_MAIN_REF_CHECK") {
    void mainRefCheck(message, sender).then(sendResponse, () =>
      sendResponse({ok:false, reason:"READ_UNAVAILABLE"}));
    return true;
  }
  if (message?.type === "REVIEWED_SANDBOX_STATUS") {
    void reviewedExecution.status(message, sender).then(sendResponse, () =>
      sendResponse({state:"BLOCKED", reason:"AUTHORIZATION_UNAVAILABLE"}));
    return true;
  }
  if (message?.type === "REVIEWED_SANDBOX_CREATE") {
    void reviewedExecution.run(message, sender).then(sendResponse, () =>
      sendResponse({ state: "BLOCKED", reason: "RUNTIME_UNAVAILABLE", reserved: false,
        dispatched: false, clickConfirmed: false, postcondition: "NOT_CHECKED" }));
    return true;
  }
  void sandboxPreparation.handle(message, sender).then(sendResponse, () =>
    sendResponse({ ok: false, reason: "SESSION_UNAVAILABLE" }));
  return true;
});
chrome.runtime.onInstalled.addListener(() => {});
