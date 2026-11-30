import { validateProjectSubscription, validateGithub, validateUtilities, validateEnvironment } from "./validation.mjs";
import { createDemoPlan, createDemoRunner } from "./demo-simulation.mjs";
import { assessTabObservation } from "./tab-observation.mjs";
import { readGithubPage, validateGithubPageResult, sameGithubTab } from "./github-page-observation.mjs";
import { createHandoff, handoffKey, consumeHandoff } from "./observation-handoff.mjs";
import { validateSandboxBranchRequest, matchesSandboxBranchesTab, prepareNativeBranchForm } from "./sandbox-branch-assistant.mjs";
import { reviewWorkspaceBranch } from "./workspace-branch-navigation.mjs";
import { createReviewedExecutionControl, REVIEWED_SCOPE } from "./reviewed-execution-control.mjs";

const workspaceLaunch = document.querySelector("#workspace-launch");
const workspaceMode = new URL(location.href).searchParams.get("workspace") === "1";
document.body.classList.toggle("workspace", workspaceMode);
const currentPreparation = document.querySelector("#current-sandbox-preparation");
const currentPreparationState = document.querySelector("#current-sandbox-state");
currentPreparation.hidden = !workspaceMode;
const activePreparationStates = new Set(["ADMITTED", "NAVIGATION_PENDING", "OPENING_DIALOG", "WAITING_FOR_DIALOG", "PREPARING_FORM"]);
// Longer than Chrome's idle window so status reads do not keep the worker alive.
const STATUS_POLL_MS = 45000;
const STATUS_WAIT_MS = 3000;
let statusTimer;
let statusInFlight = false;
let statusPending = false;
function showPreparationStatus(response) {
  if (!response?.ok) {
    currentPreparationState.textContent = `${response?.reason || "SESSION_UNAVAILABLE"}: Current operation status is unavailable.`;
    if (workspaceBranchOperationId) workspaceBranchState.textContent = currentPreparationState.textContent;
    return;
  }
  const record = response.record;
  currentPreparationState.textContent = record
    ? `${record.state} · Operation ${record.operationId} · ${record.repository} · ${record.sourceBranch} → ${record.newBranch}. ${
      record.state === "FORM_PREPARED" ? "Prepared at the recorded time; the dialog is not verified now. No branch was created." :
      record.state === "INTERRUPTED" ? "Worker stopped before completion; review manually before any new attempt." :
      record.state === "PREPARATION_UNCERTAIN" ? "Browser action may have completed; inspect the tab manually." :
      "Controller status from this browser session; no branch submission."}`
    : "No current sandbox preparation in this browser session.";
  if (record && record.operationId === workspaceBranchOperationId && workspaceBranchReview &&
      record.repository === workspaceBranchReview.repository &&
      record.sourceBranch === workspaceBranchReview.sourceBranch &&
      record.newBranch === workspaceBranchReview.newBranch)
    workspaceBranchState.textContent = currentPreparationState.textContent;
}
async function refreshPreparationStatus() {
  if (statusInFlight) { statusPending = true; return; }
  clearTimeout(statusTimer);
  statusInFlight = true;
  let timeout;
  let active = false;
  try {
    const response = await Promise.race([
      chrome.runtime.sendMessage({ type: "SANDBOX_PREPARATION_STATUS" }),
      new Promise((_, reject) => { timeout = setTimeout(() => reject(Error("status timeout")), STATUS_WAIT_MS); }),
    ]);
    showPreparationStatus(response);
    active = response?.ok && activePreparationStates.has(response.record?.state);
  } catch {
    showPreparationStatus({ ok: false, reason: "SESSION_UNAVAILABLE" });
  } finally {
    clearTimeout(timeout);
    statusInFlight = false;
    if (statusPending) { statusPending = false; void refreshPreparationStatus(); }
    // An open workspace observes controller-only failures even if session storage emits no change.
    else if (active) statusTimer = setTimeout(() => void refreshPreparationStatus(), STATUS_POLL_MS);
  }
}
if (workspaceMode) {
  void refreshPreparationStatus();
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "session" && Object.hasOwn(changes, "sandboxPreparation.current.v1"))
      void refreshPreparationStatus();
  });
}
workspaceLaunch.hidden = workspaceMode;
const tabObservation = document.querySelector("#tab-observation");
tabObservation.hidden = workspaceMode;
const sandboxSection = document.querySelector("#sandbox-branch-assistant");
sandboxSection.hidden = workspaceMode;
const sandboxFields = {
  repository: document.querySelector("#sandbox-repository"),
  sourceBranch: document.querySelector("#sandbox-source"),
  newBranch: document.querySelector("#sandbox-new-branch"),
  acknowledged: document.querySelector("#sandbox-acknowledgment"),
};
const sandboxState = document.querySelector("#sandbox-branch-state");
const sandboxPreview = document.querySelector("#sandbox-preview");
const sandboxPreviewButton = document.querySelector("#sandbox-preview-button");
const sandboxOpen = document.querySelector("#sandbox-open-button");
const sandboxPrepare = document.querySelector("#sandbox-prepare-button");
const sandboxInstructions = document.querySelector("#sandbox-instructions");
let sandboxReview = null;
let sandboxBusy = false;

function sandboxValues() {
  return { repository: sandboxFields.repository.value, sourceBranch: sandboxFields.sourceBranch.value,
    newBranch: sandboxFields.newBranch.value, acknowledged: sandboxFields.acknowledged.checked };
}
function currentSandboxReview(review) {
  if (!review || sandboxReview !== review) return false;
  const current = validateSandboxBranchRequest(sandboxValues());
  return current.state === "PREVIEW_READY" && current.repository === review.repository &&
    current.sourceBranch === review.sourceBranch && current.newBranch === review.newBranch;
}
function renderSandboxControls() {
  for (const field of Object.values(sandboxFields)) field.disabled = sandboxBusy;
  sandboxPreviewButton.disabled = sandboxBusy;
  sandboxOpen.disabled = sandboxBusy || !currentSandboxReview(sandboxReview);
  sandboxPrepare.disabled = sandboxOpen.disabled;
}
function resetSandboxReview() {
  sandboxReview = null;
  sandboxState.textContent = "NOT_CONFIGURED";
  sandboxPreview.hidden = true;
  renderSandboxControls();
}
for (const field of Object.values(sandboxFields)) {
  field.addEventListener("input", resetSandboxReview);
  field.addEventListener("change", resetSandboxReview);
}
sandboxPreviewButton.addEventListener("click", () => {
  if (sandboxBusy) return;
  const review = validateSandboxBranchRequest(sandboxValues());
  if (review.state !== "PREVIEW_READY") {
    resetSandboxReview();
    sandboxInstructions.textContent = "Enter an exact disposable repository, distinct valid branches and the acknowledgment. New names must begin plementus-mvp-.";
    return;
  }
  sandboxReview = Object.freeze(review);
  document.querySelector("#sandbox-preview-repository").textContent = review.repository;
  document.querySelector("#sandbox-preview-source").textContent = review.sourceBranch;
  document.querySelector("#sandbox-preview-new").textContent = review.newBranch;
  document.querySelector("#sandbox-destination").textContent = review.destination;
  sandboxPreview.hidden = false;
  sandboxState.textContent = "PREVIEW_READY";
  renderSandboxControls();
  sandboxInstructions.textContent = "After opening the page, invoke the extension again on that GitHub tab for a fresh activeTab grant. Open the native New branch dialog yourself.";
});
sandboxOpen.addEventListener("click", async () => {
  if (sandboxBusy) return;
  const review = sandboxReview;
  if (!currentSandboxReview(review)) {
    resetSandboxReview();
    return;
  }
  sandboxBusy = true;
  renderSandboxControls();
  try {
    await chrome.tabs.create({ url: review.destination });
    if (!currentSandboxReview(review)) { resetSandboxReview(); return; }
    sandboxState.textContent = "NATIVE_PAGE_OPENED";
    sandboxInstructions.textContent = "Invoke the extension again on the opened GitHub tab for a fresh activeTab grant. Re-enter and review the exact target; then open GitHub's native New branch dialog yourself.";
  } catch {
    if (!currentSandboxReview(review)) { resetSandboxReview(); return; }
    sandboxState.textContent = "FAILED";
    sandboxInstructions.textContent = "Could not open GitHub branch management. Review the target and try again.";
  } finally {
    sandboxBusy = false;
    renderSandboxControls();
  }
});
sandboxPrepare.addEventListener("click", async () => {
  if (sandboxBusy) return;
  const review = sandboxReview;
  if (!currentSandboxReview(review)) {
    resetSandboxReview();
    return;
  }
  sandboxBusy = true;
  renderSandboxControls();
  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!currentSandboxReview(review)) { resetSandboxReview(); return; }
    const selected = Array.isArray(tabs) && tabs.length === 1 ? tabs[0] : null;
    if (!matchesSandboxBranchesTab(selected, review.repository)) {
      sandboxState.textContent = "UNSUPPORTED_PAGE";
      sandboxInstructions.textContent = "Open the exact reviewed GitHub branches page, then invoke the extension there.";
      return;
    }
    if (!currentSandboxReview(review)) { resetSandboxReview(); return; }
    const result = await chrome.scripting.executeScript({
      target: { tabId: selected.id, frameIds: [0] }, func: prepareNativeBranchForm,
      args: [review.repository, review.sourceBranch, review.newBranch],
    });
    if (!currentSandboxReview(review)) { resetSandboxReview(); return; }
    const after = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!currentSandboxReview(review)) { resetSandboxReview(); return; }
    if (!Array.isArray(after) || after.length !== 1 || !matchesSandboxBranchesTab(after[0], review.repository) ||
        after[0].id !== selected.id || after[0].windowId !== selected.windowId) {
      sandboxState.textContent = "UNSUPPORTED_PAGE";
      return;
    }
    const outcome = Array.isArray(result) && result.length === 1 && result[0]?.frameId === 0 ? result[0].result : null;
    sandboxState.textContent = ["FORM_PREPARED", "MANUAL_ACTION_REQUIRED", "UNSUPPORTED_PAGE"].includes(outcome)
      ? outcome : "FAILED";
    sandboxInstructions.textContent = outcome === "FORM_PREPARED"
      ? "Native form prepared only. This does not mean the branch exists. Final Create branch submission is manual and requires separate F04.02 authorization."
      : "Open the exact page and a visible native New branch dialog with the expected source branch. If recognition fails, enter the branch name manually; do not infer a write.";
  } catch {
    if (!currentSandboxReview(review)) { resetSandboxReview(); return; }
    sandboxState.textContent = "FAILED";
    sandboxInstructions.textContent = "Could not prepare the native form. Use GitHub manually after separate authorization.";
  } finally {
    sandboxBusy = false;
    renderSandboxControls();
  }
});
const inspectCurrentTab = document.querySelector("#inspect-current-tab");
const observationState = document.querySelector("#tab-observation-state");
const observationDetails = document.querySelector("#tab-observation-details");
const repositoryRow = document.querySelector("#tab-observation-repository-row");
const repositoryValue = document.querySelector("#tab-observation-repository");
const readGithubPageButton = document.querySelector("#read-github-page");
const githubPageState = document.querySelector("#github-page-state");
const githubPageDetails = document.querySelector("#github-page-details");
const openObservedWorkspace = document.querySelector("#open-observed-workspace");
let reviewedTab = null;
let observedCandidate = null;
let transferInProgress = false;
function requireReinspection() {
  reviewedTab = null;
  observedCandidate = null;
  openObservedWorkspace.hidden = true;
  readGithubPageButton.hidden = true;
  for (const details of [observationDetails, githubPageDetails]) {
    details.hidden = true;
    details.querySelectorAll("dd").forEach(value => { value.textContent = ""; });
  }
}

inspectCurrentTab.addEventListener("click", async () => {
  if (transferInProgress) return;
  reviewedTab = null;
  observedCandidate = null;
  openObservedWorkspace.hidden = true;
  readGithubPageButton.hidden = true;
  readGithubPageButton.disabled = true;
  githubPageState.textContent = "Not read";
  githubPageDetails.hidden = true;
  observationState.textContent = "Inspecting";
  observationDetails.hidden = true;
  inspectCurrentTab.disabled = true;
  try {
    if (!chrome.tabs?.query) {
      observationState.textContent = "Access unavailable";
      return;
    }
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const selected = Array.isArray(tabs) && tabs.length === 1 ? tabs[0] : undefined;
    const result = assessTabObservation(selected);
    observationState.textContent = {
      github: "GitHub tab observed",
      unsupported: "Unsupported tab",
      "access-unavailable": "Access unavailable",
    }[result.state];
    if (result.state === "github") {
      document.querySelector("#tab-observation-provider").textContent = "GitHub";
      document.querySelector("#tab-observation-source").textContent = "browser tab metadata";
      repositoryRow.hidden = !result.repositoryCandidate;
      repositoryValue.hidden = !result.repositoryCandidate;
      repositoryValue.textContent = result.repositoryCandidate || "";
      observationDetails.hidden = false;
      if (result.repositoryCandidate) {
        reviewedTab = { id: selected.id, windowId: selected.windowId, url: selected.url,
          repositoryCandidate: result.repositoryCandidate };
        readGithubPageButton.hidden = false;
        readGithubPageButton.disabled = false;
      }
    }
  } catch {
    observationState.textContent = "Observation failed";
  } finally {
    inspectCurrentTab.disabled = false;
  }
});

readGithubPageButton.addEventListener("click", async () => {
  if (!reviewedTab || transferInProgress) return;
  observedCandidate = null;
  openObservedWorkspace.hidden = true;
  githubPageState.textContent = "Reading";
  githubPageDetails.hidden = true;
  readGithubPageButton.disabled = true;
  inspectCurrentTab.disabled = true;
  try {
    if (!chrome.tabs?.query || !chrome.scripting?.executeScript) {
      githubPageState.textContent = "Access unavailable";
      requireReinspection();
      return;
    }
    const before = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!Array.isArray(before) || before.length !== 1 ||
        assessTabObservation(before[0]).state === "access-unavailable") {
      githubPageState.textContent = "Access unavailable";
      requireReinspection();
      return;
    }
    if (!sameGithubTab(before[0], reviewedTab)) {
      githubPageState.textContent = "Page changed / reinspection required";
      requireReinspection();
      return;
    }

    let injections;
    try {
      injections = await chrome.scripting.executeScript({
        target: { tabId: reviewedTab.id, frameIds: [0] },
        func: readGithubPage,
        args: [reviewedTab.repositoryCandidate],
      });
    } catch {
      githubPageState.textContent = "Read failed";
      return;
    }

    const after = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!Array.isArray(after) || after.length !== 1 ||
        assessTabObservation(after[0]).state === "access-unavailable") {
      githubPageState.textContent = "Access unavailable";
      requireReinspection();
      return;
    }
    if (!sameGithubTab(after[0], reviewedTab)) {
      githubPageState.textContent = "Page changed / reinspection required";
      requireReinspection();
      return;
    }

    const page = Array.isArray(injections) && injections.length === 1 && injections[0]?.frameId === 0
      ? validateGithubPageResult(injections[0].result, reviewedTab.repositoryCandidate) : null;
    if (!page) {
      githubPageState.textContent = "Read failed";
      return;
    }
    document.querySelector("#github-page-repository").textContent = page.repositoryCandidate;
    document.querySelector("#github-page-title").textContent = page.title;
    document.querySelector("#github-page-heading").textContent = page.heading || "Not determined";
    document.querySelector("#github-page-source").textContent = "Read-only GitHub page observation";
    githubPageDetails.hidden = false;
    githubPageState.textContent = "Page observed";
    observedCandidate = page.repositoryCandidate;
    openObservedWorkspace.hidden = false;
  } catch {
    githubPageState.textContent = "Access unavailable";
    requireReinspection();
  } finally {
    inspectCurrentTab.disabled = false;
    readGithubPageButton.disabled = !reviewedTab;
  }
});

openObservedWorkspace.addEventListener("click", async () => {
  if (!reviewedTab || !observedCandidate || transferInProgress) return;
  const error = document.querySelector("#workspace-error");
  error.hidden = true;
  transferInProgress = true;
  openObservedWorkspace.disabled = true;
  inspectCurrentTab.disabled = true;
  readGithubPageButton.disabled = true;
  let key;
  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!Array.isArray(tabs) || tabs.length !== 1 || !sameGithubTab(tabs[0], reviewedTab)) {
      githubPageState.textContent = "Page changed / reinspection required";
      requireReinspection();
      return;
    }
    const id = crypto.randomUUID();
    const record = createHandoff(observedCandidate, id, Date.now());
    if (!record) throw Error("Invalid observed repository");
    key = handoffKey(id);
    await chrome.storage.session.set({ [key]: record });
    await chrome.tabs.create({ url: chrome.runtime.getURL(`src/popup/popup.html?workspace=1&handoff=${id}`) });
    key = null;
  } catch {
    if (key) {
      try { await chrome.storage.session.remove(key); } catch { /* Workspace rejects unavailable handoffs. */ }
    }
    error.textContent = "Could not open the observed workspace. Please try again.";
    error.hidden = false;
  } finally {
    transferInProgress = false;
    openObservedWorkspace.disabled = false;
    inspectCurrentTab.disabled = false;
    readGithubPageButton.disabled = !reviewedTab;
  }
});

document.querySelector("#open-workspace").addEventListener("click", async event => {
  const button = event.currentTarget;
  const error = document.querySelector("#workspace-error");
  error.hidden = true;
  button.disabled = true;
  try {
    await chrome.tabs.create({ url: chrome.runtime.getURL("src/popup/popup.html?workspace=1") });
  } catch {
    error.textContent = "Could not open the workspace. Please try again.";
    error.hidden = false;
  } finally {
    button.disabled = false;
  }
});

const form = document.querySelector("#project-subscription-form");
form.addEventListener("submit", event => event.preventDefault());
const fields = {
  projectName: form.elements.projectName,
  subscriptionMode: form.elements.subscriptionMode,
  subscriptionReference: form.elements.subscriptionReference,
};
const errors = {
  projectName: document.querySelector("#customer-name-error"),
  subscriptionMode: document.querySelector("#subscription-error"),
  subscriptionReference: document.querySelector("#subscription-reference-error"),
};
const touchedFields = new Set();

function currentValues() {
  return Object.fromEntries(
    Object.entries(fields).map(([name, field]) => [name, field.value]),
  );
}

const githubFields = {
  organization: document.querySelector("#github-organization"),
  mode: document.querySelector("#repository-mode"),
  repository: document.querySelector("#repository"),
};
const githubErrors = {
  organization: document.querySelector("#github-organization-error"),
  repository: document.querySelector("#repository-error"),
  mode: document.querySelector("#repository-mode-error"),
};
const githubTouched = new Set();
const observedCard = document.querySelector("#observed-repository-card");
let suggestedRepository = null;
document.querySelector("#use-observed-repository").addEventListener("click", () => {
  if (!suggestedRepository || prepared) return;
  githubFields.organization.value = suggestedRepository.organization;
  githubFields.repository.value = suggestedRepository.repository;
  githubFields.mode.value = suggestedRepository.mode;
  Object.keys(githubFields).forEach(name => githubTouched.add(name));
  validateGithubFields();
  renderSummary();
  observedCard.hidden = true;
  document.querySelector("#observation-import-status").textContent =
    "Values copied from an unverified browser observation. Review and edit them before preparing the setup plan.";
  document.querySelector("#observation-import-status").hidden = false;
  suggestedRepository = null;
});
document.querySelector("#dismiss-observed-repository").addEventListener("click", () => {
  observedCard.hidden = true;
  suggestedRepository = null;
});

if (workspaceMode) {
  const url = new URL(location.href);
  const id = url.searchParams.get("handoff");
  if (url.searchParams.has("handoff")) {
    void (async () => {
      try {
        const suggestion = await consumeHandoff(chrome.storage.session, id);
        if (suggestion && !prepared) {
          suggestedRepository = suggestion;
          document.querySelector("#observed-repository-candidate").textContent =
            `${suggestion.organization}/${suggestion.repository}`;
          observedCard.hidden = false;
        }
      } catch {
        // A storage failure leaves the workspace as a fresh form.
      } finally {
        history.replaceState(null, "", `${location.pathname}?workspace=1`);
      }
    })();
  }
}

function showError(field, error, message) {
  error.textContent = message;
  error.hidden = !message;
  if (message) field.setAttribute("aria-invalid", "true");
  else field.removeAttribute("aria-invalid");
}

function validateGithubFields() {
  const values = Object.fromEntries(Object.entries(githubFields).map(([name, field]) => [name, field.value]));
  const validation = validateGithub(values);
  for (const name of githubTouched) showError(githubFields[name], githubErrors[name], validation[name]);
}

for (const [name, field] of Object.entries(githubFields)) {
  field.addEventListener("blur", () => {
    field.value = field.value.trim();
    githubTouched.add(name);
    validateGithubFields();
  });
  field.addEventListener("input", validateGithubFields);
  field.addEventListener("change", validateGithubFields);
}

const utilityList = document.querySelector("#utilities-list");
let nextUtilityId = 0;

function validateUtilityFields() {
  const rows = [...utilityList.querySelectorAll("fieldset")];
  const validation = validateUtilities(rows.map(row => ({
    url: row.querySelector(".utility-url").value,
    path: row.querySelector(".utility-path").value,
  })));
  rows.forEach((row, index) => {
    for (const name of ["url", "path"]) {
      const field = row.querySelector(`.utility-${name}`);
      if (field.dataset.touched) showError(field, row.querySelector(`.utility-${name}-error`), validation[index][name]);
    }
  });
}

document.querySelector("#add-utility").addEventListener("click", () => {
  const row = document.querySelector("#utility-template").content.cloneNode(true).querySelector("fieldset");
  const id = ++nextUtilityId;
  row.querySelector("legend").textContent = `Utilities repository ${id}`;
  for (const name of ["url", "path"]) {
    const field = row.querySelector(`.utility-${name}`);
    const error = row.querySelector(`.utility-${name}-error`);
    error.id = `utility-${id}-${name}-error`;
    field.setAttribute("aria-describedby", error.id);
    field.addEventListener("blur", () => {
      field.value = field.value.trim();
      field.dataset.touched = "true";
      validateUtilityFields();
    });
    field.addEventListener("input", validateUtilityFields);
  }
  const removeUtility = () => {
    row.remove();
    validateUtilityFields();
    document.querySelector("#add-utility").focus();
  };
  const removeButton = row.querySelector(".remove-utility");
  // Remove before blur validation can move the button away from a pointer click.
  removeButton.addEventListener("pointerdown", removeUtility);
  removeButton.addEventListener("click", removeUtility);
  utilityList.append(row);
  row.querySelector(".utility-url").focus();
});

function renderError(name, message) {
  const field = fields[name];
  const error = errors[name];

  error.textContent = message;
  error.hidden = !message;
  field.toggleAttribute("aria-invalid", Boolean(message));
}

function validateTouchedFields() {
  const validation = validateProjectSubscription(currentValues());

  for (const name of touchedFields) {
    renderError(name, validation[name]);
  }
}

for (const [name, field] of Object.entries(fields)) {
  field.addEventListener("blur", () => {
    if (field.type !== "select-one") {
      field.value = field.value.trim();
    }
    touchedFields.add(name);
    validateTouchedFields();
  });

  field.addEventListener("input", () => {
    if (touchedFields.has(name)) {
      validateTouchedFields();
    }
  });

  field.addEventListener("change", () => {
    if (touchedFields.has(name)) {
      validateTouchedFields();
    }
  });
}

const environmentFields = Object.fromEntries([
  ["production", "production"], ["staging", "staging"], ["domainMode", "domain-mode"],
  ["productionDomain", "production-domain"], ["stagingDomain", "staging-domain"],
].map(([name, id]) => [name, document.getElementById(id)]));
const environmentTouched = new Set();
function updateEnvironment() {
  const values = Object.fromEntries(Object.entries(environmentFields).map(([name, field]) => [name, field.value]));
  const validation = validateEnvironment(values);
  document.querySelector("#custom-domains").hidden = values.domainMode !== "custom";
  for (const name of environmentTouched) {
    const field = environmentFields[name];
    showError(field, document.getElementById(`${field.id}-error`), validation[name]);
  }
}
for (const [name, field] of Object.entries(environmentFields)) {
  field.addEventListener("blur", () => {
    if (field.type !== "select-one") field.value = field.value.trim();
    environmentTouched.add(name);
    updateEnvironment();
    renderSummary();
  });
  field.addEventListener("input", updateEnvironment);
  field.addEventListener("change", updateEnvironment);
}
function renderSummary() {
  const summary = document.querySelector("#review-summary");
  const entries = [
    ["Customer or project", fields.projectName.value],
    ["Subscription type", fields.subscriptionMode.selectedOptions[0]?.textContent],
    ["Subscription reference", fields.subscriptionReference.value ? "Provided (hidden)" : "Not provided"],
    ["GitHub organization", githubFields.organization.value],
    ["Repository selection", githubFields.mode.selectedOptions[0]?.textContent],
    ["Repository", githubFields.repository.value],
    ...[...utilityList.querySelectorAll("fieldset")].map((row, index) => [
      `Utilities ${index + 1}`, `${row.querySelector(".utility-url").value} — ${row.querySelector(".utility-path").value}`,
    ]),
    ["Production branch", environmentFields.production.value],
    ["Staging branch", environmentFields.staging.value],
    ["Domain preference", environmentFields.domainMode.selectedOptions[0]?.textContent],
    ["Modules", "Unavailable"],
    ...(environmentFields.domainMode.value === "custom" ? [
      ["Production hostname", environmentFields.productionDomain.value],
      ["Staging hostname", environmentFields.stagingDomain.value],
    ] : []),
  ];
  summary.replaceChildren();
  for (const [label, value] of entries) {
    const term = document.createElement("dt");
    const detail = document.createElement("dd");
    term.textContent = label;
    detail.textContent = value || "Not provided";
    summary.append(term, detail);
  }
}
form.addEventListener("input", renderSummary);
form.addEventListener("change", renderSummary);
utilityList.addEventListener("click", renderSummary);
document.querySelector("#add-utility").addEventListener("click", renderSummary);
updateEnvironment();
renderSummary();

const steps = [...form.querySelectorAll(":scope > section")];
const progress = [...document.querySelectorAll(".progress li")];
const backButton = document.querySelector("#back");
const continueButton = document.querySelector("#continue");
const prepareButton = document.querySelector("#prepare");
const startSimulationButton = document.querySelector("#start-simulation");
const scenarioSelect = document.querySelector("#simulation-scenario");
const pauseSimulationButton = document.querySelector("#pause-simulation");
const resumeSimulationButton = document.querySelector("#resume-simulation");
const cancelSimulationButton = document.querySelector("#cancel-simulation");
let stepIndex = 0;
let prepared = false;
let demoRunner;
let demoPlan;
const workspaceBranchSection = document.querySelector("#workspace-branch-navigation");
const workspaceBranchAck = document.querySelector("#workspace-branch-acknowledgment");
const workspaceBranchReviewButton = document.querySelector("#workspace-branch-review");
const workspaceBranchStart = document.querySelector("#workspace-branch-start");
const workspaceBranchPreview = document.querySelector("#workspace-branch-preview");
const workspaceBranchState = document.querySelector("#workspace-branch-state");
let workspaceBranchReview = null;
let workspaceBranchOperationId = null;
let workspaceBranchBusy = false;
let workspaceBranchAttempted = false;
let workspacePermissionAtReview = null;
const reviewedPanel = document.querySelector("#reviewed-execution-panel");
const reviewedConfirm = document.querySelector("#reviewed-execution-confirm");
const reviewedStart = document.querySelector("#reviewed-execution-start");
const reviewedState = document.querySelector("#reviewed-execution-state");
document.querySelector("#reviewed-execution-sha").textContent = REVIEWED_SCOPE.sourceSha;
let reviewedView = {visible:false,ready:false,attempted:false};
const reviewedControl = createReviewedExecutionControl({
  send: message => chrome.runtime.sendMessage(message),
  isCurrent: review => matchesWorkspaceBranch(review) && !workspaceBranchAttempted,
  render: view => {
    reviewedView = view;
    reviewedPanel.hidden = !view.visible;
    reviewedState.textContent = `${view.state}: ${view.detail}`;
    reviewedConfirm.disabled = view.attempted;
    if (!view.visible) reviewedConfirm.checked = false;
    reviewedStart.disabled = !view.ready || !reviewedConfirm.checked || view.attempted;
  },
  onStart: () => {
    workspaceBranchStart.disabled = true;
    workspaceBranchReviewButton.disabled = true;
    workspaceBranchAck.disabled = true;
  },
});
reviewedConfirm.addEventListener("change", () => {
  reviewedStart.disabled = !reviewedView.ready || !reviewedConfirm.checked || reviewedView.attempted;
});
reviewedStart.addEventListener("click", () => void reviewedControl.start(reviewedConfirm.checked));
form.addEventListener("input", () => reviewedControl.invalidate());
form.addEventListener("change", () => reviewedControl.invalidate());

function currentWorkspaceBranch() {
  return reviewWorkspaceBranch({
    github: demoPlan?.github, branches: demoPlan?.branches,
  }, workspaceBranchAck.checked);
}

function matchesWorkspaceBranch(review) {
  if (!prepared || !workspaceMode || !review || workspaceBranchReview !== review) return false;
  const current = currentWorkspaceBranch();
  return current.state === "PREVIEW_READY" && current.repository === review.repository &&
    current.sourceBranch === review.sourceBranch && current.newBranch === review.newBranch &&
    current.destination === review.destination &&
    githubFields.organization.value === demoPlan.github.organization &&
    githubFields.repository.value === demoPlan.github.repository &&
    githubFields.mode.value === demoPlan.github.mode &&
    environmentFields.production.value === demoPlan.branches.production &&
    environmentFields.staging.value === demoPlan.branches.staging;
}

workspaceBranchAck.addEventListener("change", () => {
  if (workspaceBranchAttempted) return;
  reviewedControl.invalidate();
  workspaceBranchReview = null;
  workspacePermissionAtReview = null;
  workspaceBranchPreview.hidden = true;
  workspaceBranchStart.disabled = true;
  workspaceBranchState.textContent = "NOT_CONFIGURED";
});
workspaceBranchReviewButton.addEventListener("click", async () => {
  if (!prepared || !workspaceMode || workspaceBranchBusy || workspaceBranchAttempted) return;
  const result = currentWorkspaceBranch();
  const ackError = document.querySelector("#workspace-branch-acknowledgment-error");
  ackError.textContent = result.errors.acknowledged || "";
  ackError.hidden = !result.errors.acknowledged;
  workspaceBranchAck.toggleAttribute("aria-invalid", Boolean(result.errors.acknowledged));
  const otherErrors = document.querySelector("#workspace-branch-errors");
  otherErrors.replaceChildren();
  for (const [field, message] of Object.entries(result.errors)) {
    if (field === "acknowledged") continue;
    const item = document.createElement("p");
    item.textContent = message;
    otherErrors.append(item);
  }
  otherErrors.hidden = !otherErrors.childElementCount;
  workspaceBranchReview = null;
  workspacePermissionAtReview = null;
  workspaceBranchPreview.hidden = true;
  workspaceBranchStart.disabled = true;
  if (result.state !== "PREVIEW_READY") {
    workspaceBranchState.textContent = "NOT_CONFIGURED";
    return;
  }
  workspaceBranchReview = Object.freeze({ repository: result.repository,
    sourceBranch: result.sourceBranch, newBranch: result.newBranch, destination: result.destination });
  document.querySelector("#workspace-branch-repository").textContent = result.repository;
  document.querySelector("#workspace-branch-source").textContent = result.sourceBranch;
  document.querySelector("#workspace-branch-new").textContent = result.newBranch;
  document.querySelector("#workspace-branch-destination").textContent = result.destination;
  workspaceBranchPreview.hidden = false;
  workspaceBranchState.textContent = "PREVIEW_READY";
  const review = workspaceBranchReview;
  try {
    const existing = await chrome.permissions.contains({ origins: ["https://github.com/*"] });
    if (workspaceBranchReview !== review) return;
    workspacePermissionAtReview = existing === true;
  } catch {
    if (workspaceBranchReview !== review) return;
    workspacePermissionAtReview = false;
  }
  if (workspaceBranchReview === review && !workspaceBranchAttempted) {
    document.querySelector("#workspace-branch-permission").textContent = workspacePermissionAtReview
      ? "GitHub-origin access was already available at review."
      : "Start will request optional access to https://github.com/* (all GitHub HTTPS paths).";
    workspaceBranchStart.disabled = false;
    await reviewedControl.inspect(review);
  }
});
workspaceBranchStart.addEventListener("click", async () => {
  if (workspaceBranchBusy || workspaceBranchAttempted) return;
  reviewedControl.invalidate();
  const review = workspaceBranchReview;
  if (!matchesWorkspaceBranch(review)) {
    workspaceBranchReview = null;
    workspaceBranchPreview.hidden = true;
    workspaceBranchStart.disabled = true;
    workspaceBranchState.textContent = "STALE_PLAN: Review the current operation again.";
    return;
  }
  workspaceBranchBusy = true;
  workspaceBranchAttempted = true;
  workspaceBranchStart.disabled = true;
  workspaceBranchReviewButton.disabled = true;
  workspaceBranchAck.disabled = true;
  // Request while the reviewed Start click still has its user gesture.
  let permissionRequest = Promise.resolve(true);
  if (workspacePermissionAtReview !== true) {
    try { permissionRequest = chrome.permissions.request({ origins: ["https://github.com/*"] }).catch(() => false); }
    catch { permissionRequest = Promise.resolve("MISSING"); }
  }
  try {
    const granted = await permissionRequest;
    if (!matchesWorkspaceBranch(review)) {
      workspaceBranchState.textContent = "STALE_PLAN: Review the current operation again.";
      return;
    }
    if (granted !== true) {
      workspaceBranchState.textContent = `${granted === "MISSING" ? "PERMISSION_MISSING" : "PERMISSION_DENIED"}: GitHub access unavailable; preparation stopped.`;
      return;
    }
    const response = await chrome.runtime.sendMessage({ type: "SANDBOX_PREPARATION_START",
      operationId: crypto.randomUUID(), repository: review.repository, sourceBranch: review.sourceBranch,
      newBranch: review.newBranch, acknowledged: true });
    if (!response?.ok) workspaceBranchState.textContent = `${response?.reason || "SESSION_UNAVAILABLE"}: Sandbox preparation was rejected.`;
    else { workspaceBranchOperationId = response.record.operationId; void refreshPreparationStatus(); }
  } catch {
    workspaceBranchState.textContent = "SESSION_UNAVAILABLE: Current operation status could not be confirmed.";
  } finally {
    workspaceBranchBusy = false;
    workspaceBranchAck.disabled = workspaceBranchAttempted;
    workspaceBranchReviewButton.disabled = workspaceBranchAttempted;
    workspaceBranchStart.disabled = workspaceBranchAttempted || !matchesWorkspaceBranch(workspaceBranchReview);
  }
});

function renderSimulation(snapshot) {
  document.querySelector("#simulation-panel").hidden = false;
  document.querySelector("#simulation-progress").value = snapshot.completed;
  document.querySelector("#simulation-count").textContent = `${snapshot.completed} of ${snapshot.steps.length} steps`;
  const timeline = document.querySelector("#simulation-timeline");
  timeline.replaceChildren(...snapshot.steps.map(step => {
    const item = document.createElement("li");
    const name = document.createElement("strong");
    const state = document.createElement("span");
    const detail = document.createElement("p");
    name.textContent = step.name;
    state.textContent = step.state;
    state.className = `simulation-state state-${step.state.toLowerCase()}`;
    detail.textContent = step.detail;
    item.append(name, state, detail);
    return item;
  }));
  const running = snapshot.steps.find(step => step.state === "RUNNING");
  document.querySelector("#simulation-run-state").textContent = snapshot.runState;
  document.querySelector("#simulation-current").textContent = snapshot.summary ||
    (running ? `${running.name}: RUNNING` : `${snapshot.completed} of ${snapshot.steps.length} steps complete`);
  const finish = document.querySelector("#simulation-finish");
  finish.hidden = !snapshot.summary;
  finish.textContent = snapshot.summary;
  const active = snapshot.runState === "RUNNING" || snapshot.runState === "PAUSED";
  pauseSimulationButton.hidden = snapshot.runState !== "RUNNING";
  resumeSimulationButton.hidden = snapshot.runState !== "PAUSED";
  cancelSimulationButton.hidden = !active;
  scenarioSelect.disabled = snapshot.runState !== "IDLE";
  const report = document.querySelector("#simulation-report");
  report.hidden = !snapshot.report;
  if (snapshot.report) {
    const values = [
      ["Demo scenario", scenarioSelect.selectedOptions[0].textContent],
      ["Terminal run state", snapshot.report.runState],
      ["Locally simulated steps", `${snapshot.report.simulatedCount} locally simulated steps: ${snapshot.report.simulatedSteps.join(", ") || "None"}`],
      ["Not-configured steps", snapshot.report.notConfiguredSteps.join(", ") || "None"],
      ["Pending or unattempted steps", `${snapshot.report.pendingSteps.length} pending or unattempted steps: ${snapshot.report.pendingSteps.join(", ") || "None"}`],
      ["Attempted but unfinished step", snapshot.report.unfinishedStep || "None"],
      ["Manual handoffs", snapshot.report.manualHandoffs.join(", ")],
      ["External provisioning", snapshot.report.externalProvisioning],
    ];
    const details = document.querySelector("#simulation-report-details");
    details.replaceChildren();
    for (const [label, value] of values) {
      const term = document.createElement("dt");
      const detail = document.createElement("dd");
      term.textContent = label;
      detail.textContent = value;
      details.append(term, detail);
    }
  }
}

startSimulationButton.addEventListener("click", () => {
  if (!workspaceMode || !demoPlan || startSimulationButton.disabled) return;
  startSimulationButton.disabled = true;
  demoRunner = createDemoRunner(demoPlan, renderSimulation, undefined, scenarioSelect.value);
  void demoRunner.start();
});
pauseSimulationButton.addEventListener("click", () => demoRunner?.pause());
resumeSimulationButton.addEventListener("click", () => demoRunner?.resume());
cancelSimulationButton.addEventListener("click", () => demoRunner?.cancel());

function showStep(index, focus = true) {
  stepIndex = index;
  steps.forEach((section, position) => { section.hidden = position !== index; });
  progress.forEach((item, position) => {
    item.classList.toggle("current", position === index);
    if (position === index) item.setAttribute("aria-current", "step");
    else item.removeAttribute("aria-current");
  });
  backButton.disabled = prepared || index === 0;
  continueButton.hidden = index === steps.length - 1;
  prepareButton.hidden = index !== steps.length - 1;
  if (focus) steps[index].querySelector("h2").focus();
}

function firstInvalidField(index) {
  if (index === 0) {
    Object.keys(fields).forEach(name => touchedFields.add(name));
    validateTouchedFields();
    const validation = validateProjectSubscription(currentValues());
    const name = Object.keys(fields).find(key => validation[key]);
    return name ? fields[name] : null;
  }
  if (index === 1) {
    Object.keys(githubFields).forEach(name => githubTouched.add(name));
    validateGithubFields();
    const rows = [...utilityList.querySelectorAll("fieldset")];
    rows.forEach(row => row.querySelectorAll(".utility-url, .utility-path")
      .forEach(field => { field.dataset.touched = "true"; }));
    validateUtilityFields();
    const githubValidation = validateGithub(Object.fromEntries(
      Object.entries(githubFields).map(([name, field]) => [name, field.value]),
    ));
    const githubName = Object.keys(githubFields).find(name => githubValidation[name]);
    if (githubName) return githubFields[githubName];
    const utilitiesValidation = validateUtilities(rows.map(row => ({
      url: row.querySelector(".utility-url").value,
      path: row.querySelector(".utility-path").value,
    })));
    for (const [position, errors] of utilitiesValidation.entries()) {
      for (const name of ["url", "path"]) {
        if (errors[name]) return rows[position].querySelector(`.utility-${name}`);
      }
    }
  }
  if (index === 2) {
    Object.keys(environmentFields).forEach(name => environmentTouched.add(name));
    updateEnvironment();
    const validation = validateEnvironment(Object.fromEntries(
      Object.entries(environmentFields).map(([name, field]) => [name, field.value]),
    ));
    const name = Object.keys(environmentFields).find(key => validation[key]);
    if (name) return environmentFields[name];
  }
  return null;
}

backButton.addEventListener("click", () => {
  if (!prepared && stepIndex > 0) showStep(stepIndex - 1);
});
continueButton.addEventListener("click", () => {
  if (prepared || stepIndex >= steps.length - 1) return;
  const invalid = firstInvalidField(stepIndex);
  if (invalid) return invalid.focus();
  if (stepIndex === steps.length - 2) renderSummary();
  showStep(stepIndex + 1);
});
prepareButton.addEventListener("click", () => {
  if (prepared || stepIndex !== steps.length - 1) return;
  for (let index = 0; index < steps.length - 1; index++) {
    const invalid = firstInvalidField(index);
    if (invalid) {
      showStep(index);
      invalid.focus();
      return;
    }
  }
  renderSummary();
  demoPlan = createDemoPlan({
    ...currentValues(),
    organization: githubFields.organization.value,
    repository: githubFields.repository.value,
    repositoryMode: githubFields.mode.value,
    utilities: [...utilityList.querySelectorAll("fieldset")].map(row => ({
      url: row.querySelector(".utility-url").value,
      path: row.querySelector(".utility-path").value,
    })),
    ...Object.fromEntries(Object.entries(environmentFields).map(([name, field]) => [name, field.value])),
  });
  prepared = true;
  observedCard.hidden = true;
  suggestedRepository = null;
  document.querySelector("#plan-status").textContent =
    "Setup plan prepared locally. Provisioning has not started.";
  form.querySelectorAll("input, select, button").forEach(control => {
    if (!control.closest("#simulation-setup, #simulation-controls")) control.disabled = true;
  });
  if (workspaceMode) {
    workspaceBranchSection.hidden = false;
    document.querySelector("#simulation-setup").hidden = false;
    document.querySelector("#simulation-status").hidden = false;
    startSimulationButton.hidden = false;
    startSimulationButton.disabled = false;
  }
});
showStep(0, false);
