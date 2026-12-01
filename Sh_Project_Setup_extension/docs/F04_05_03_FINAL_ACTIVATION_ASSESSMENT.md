# F04.05.03 final activation assessment — 2026-11-27 (Africa/Cairo)

**Latest continuation:** the owner deleted the ZIP and directed work to continue. The local implementation and verification below supersede the initial candidate inventory; the initial assessment is retained as historical evidence.

**BLOCKED / REVIEW REQUIRED. Production NO_GO.** This is a local read-only candidate and policy assessment, not acceptance, security concurrence, or permission for a live write. Official progress remains the owner-supplied 57/72 micro-phases, 11/20 parent phases, and 3/6 functional MVP milestones.

## Candidate reconciliation

The checkout is `feature/sh-project-setup-extension-clean` at `7b7c1eacab3672a392e6bcd278404cfc4b6bc444`. No expected execution-control file is changed in the working tree. The untracked root archive `F04.05.03_reviewed_execution_control_patch.zip` passes ZIP integrity verification and contains the nine expected code/test paths. Byte comparison shows six archive files differ from their installed counterparts and three archive files are absent from the checkout: `src/github/reviewed-sandbox-scope.mjs`, `src/popup/reviewed-execution-control.mjs`, and `test/reviewed-execution-control.test.mjs`. The patch is **not applied**. No source, test, fixture, manifest, or policy file was modified here; the archive was not extracted.

The archive's own report and logs claim **15/15 focused and 3,148/3,148 full Node tests** in a separate environment. They do not prove local acceptance. Its browser log ends in `ERR_MODULE_NOT_FOUND` for `playwright`, so successful actual-worker browser verification is **not evidenced by that archive**, contrary to the expected successful browser baseline. Because the candidate is absent, no local focused/full Node or browser test was run for it. ZIP integrity and the nine-path comparison are the only fresh candidate checks.

## Installed execution boundary and smallest remaining work

The installed `src/background.js` shares the authenticated native ref reader and operation gate with the reviewed coordinator but supplies no `authorize` dependency. `createReviewedSandboxExecution` therefore returns `TRUSTED_SERVICES_UNAVAILABLE` before provider reads, ledger writes, navigation, or submission. The current popup has no execution control. The ZIP proposes a guarded popup control and worker status route; its worker still omits `authorize`. The coordinator already validates the exact sandbox/source SHA/destination, acquires the gate, checks fresh refs, commits reservation and one-use dispatch claims in IndexedDB, prepares the native dialog, dispatches one document-bound native button click, and checks the postcondition. These paths remain unactivated and have no live-write proof.

The smallest activation change after separate candidate acceptance is a trusted worker-owned authorization provider passed to the existing coordinator. It must independently verify provenance, current scope, owner authority, branch-specific security disposition, distinct operator/reviewer identities, freshness, expiry, and revocation; workspace messages, approval strings, or the archive's synthetic services cannot supply authority. Preserve the existing operation gate, native reader, ledger, no-retry semantics and uncertain-outcome retention. Re-run focused, full Node, and actual installed-worker browser verification after applying a reviewed candidate, then independently check live refs immediately before any separately cleared automatic submission.

## Security applicability and next gate

The owner has already authorized **one** automatic branch creation in `https-Ali-Muhammed/plementus-mvp-sandbox`, from `main` at `072833552870034a3772d58a4ff552868fb1eeab` to `plementus-mvp-test01`, under `F04.05-SANDBOX-APPROVAL-01`. Do not request that owner confirmation again. [Security and secrets](09_SECURITY_AND_SECRETS.md) requires explicit approval for each branch write and fresh target/permission checks. [Phase 09.03 R0](Phases/phase09/PHASE_09_03_READINESS.md) and [R1](Phases/phase09/PHASE_09_03_OWNER_SECURITY_DECISIONS.md) expressly address **new private repository creation**; their full repository-creation checklist does not automatically govern this branch-only effect. They nevertheless document that owner direction and a ChatGPT/Codex review do not supply independent human security concurrence. No reviewed branch-specific exception or concurrence was found. The installed coordinator independently enforces different operator and reviewer identifiers.

Next, the owner should review this discrepancy and direct whether the supplied ZIP is the intended candidate for a separate, explicit application/review. Before activation, provide a documented branch-specific independent human security concurrence or an approved, policy-consistent exception identifying authority, exact amended requirement, scope and duration. Neither path is established here. No real write, retry, deletion, staging, commit, push, or subsequent phase was performed.

## Continuation: new local execution-control candidate

After the owner deleted the ZIP and said to continue, a new local candidate was implemented without restoring or extracting the archive. `src/background/reviewed-sandbox-execution.mjs` now exposes a read-only, exact-sender status method; `src/background.js` routes its closed message. `src/popup/reviewed-execution-control.mjs`, `src/popup/popup.js`, and `src/popup/popup.html` show a one-attempt control only for the exact reviewed workspace operation, display the fixed source SHA, and require a fresh checkbox confirmation. The UI treats configuration as separate from authorization, rejects stale review responses, sends only the existing closed execution intent, and retains uncertain outcomes without a retry. The installed worker still omits `authorize`, so Start remains disabled and the write path remains blocked. Existing ledger, native reader, operation gate, submission adapter, manifest, and policies were not changed.

Changed code/test paths: `src/background.js`, `src/background/reviewed-sandbox-execution.mjs`, `src/popup/popup.html`, `src/popup/popup.js`, `src/popup/reviewed-execution-control.mjs` (new), `test/reviewed-execution-control.test.mjs` (new), `test/reviewed-runtime-gate.test.mjs`, and `test/reviewed-runtime-gate-browser.mjs`. This report is the ninth changed path.

Test-first evidence: the focused Node run failed on the missing new module and status route before implementation. Final focused Node: **12/12 pass**. Full Node: **3,145/3,145 pass**, 0 fail/skip/cancelled. Actual unpacked-worker Chromium test: **PASS** for exact workspace panel shown but blocked, exact SHA displayed, forged requests rejected, no ledger database, no GitHub tab, and zero external page requests. Existing workspace preparation browser regression: **PASS**. These are local fixture and installed-worker checks, not a live GitHub write or authenticated postcondition. The deleted archive's separate 3,148 count and failed browser log remain historical and do not describe this local candidate.

Remaining before activation: independent review of this candidate; documented branch-specific human security concurrence or approved policy-consistent exception; a trusted worker-owned authorization provider that verifies both the recorded owner authorization and the separate security disposition; and fresh local/actual-worker verification of that final integration. No real write, staging, commit, push, checkpoint reset, or next phase occurred. Production stays **NO_GO**.

Preservation exception: an unscoped `git diff --stat` during final verification included `.idea/plemo-chats.xml` in its summary (356 added lines). Its content was not displayed or edited, but Git may have read or hashed it internally. Subsequent diff inspection named only the six changed tracked extension paths; no staging or commit occurred. The protected file's content stability is not claimed.

## Continuation: offline native authority provider — 2026-11-30 (Africa/Cairo)

**OFFLINE IMPLEMENTATION ONLY. Not activated. Production NO_GO.** The owner accepted the technical design for offline implementation. No policy amendment is approved; the independent-review requirement (`operator !== reviewer` in `approvalMatches`) is unchanged.

Implemented on the existing main native host (no new host, permission or infrastructure):
- Bridge: closed `READ_SANDBOX_AUTHORITY_V1` request kind and `createReviewedNativeAuthorityReader` (2 s budget, nonce-bound, validated with the coordinator's own `approvalMatches`).
- Host: `readAuthorityFile` reads `ROOT/authority.json` only if regular, non-symlink, owned by the host's OS user, mode with no group/other bits, ≤2 KiB, unexpired and in exact scope. Absence or a sibling `authority.json.revoked` marker revokes it, checked before and after every read. **This is OS-user trust, not cryptographic authorization.**
- Stable expiry: the host returns the record's fixed `expiresAt`; the coordinator's three authorization calls must see identical values.
- Worker: `refService.authorize` (exact scope object, `nativeMessaging` checked before/after, shared busy slot) is injected into the coordinator. `status()` now performs a real authority read and returns `CONFIGURED` only for a valid record; it returns `ALREADY_ATTEMPTED` once this worker's attempt has started.
- Installer fingerprints refreshed for all eight copied files; four were stale before this change (coordinator, bridge, preparation controller, host). A test now pins them. **The installed host was not reinstalled**; it rejects the new request kind, so authorization fails closed until a separately approved reinstall.

Verification (synthetic authority only): focused new/updated tests pass; full Node **3,155/3,155**, 0 fail/skip/cancelled; actual unpacked-worker Chromium gate test PASS (blocked without native authority, forged/popup senders refused, no ledger database, zero external requests); reviewed execution, workspace preparation, preparation controller and ledger restart browser tests PASS. No live GitHub read or write.

Remaining before activation: formal owner amendment (or independent human reviewer) for the security disposition; review of this candidate; unregister/reinstall of the main host; writing a live authority record immediately before Start; fresh live verification. Restart before reservation still permits a new authorized attempt; after reservation the durable ledger blocks any repeat.

## Completion: F04.05.03 technically complete (fixture) — 2026-11-30 (Africa/Cairo)

**TECHNICALLY COMPLETE IN FIXTURES. Not activated; no live write. Production NO_GO.** The independent-review requirement is unchanged and is the only remaining blocker.

Defects fixed after the authority-provider continuation:
- **Attempt burned by a missing grant:** the GitHub-origin grant was first checked after the durable reservation. It is now checked before the reservation (`PERMISSION_REQUIRED`), and `status()` reports it.
- **Permissions never requested:** the reviewed path needs `nativeMessaging` + `https://github.com/*`, but nothing requested both. The existing reviewed ref-check page now requests both in its click gesture.
- **Postcondition race:** a single read immediately after the click reported `OUTCOME_UNKNOWN` whenever GitHub refs lagged. The coordinator now does read-only polling (500 ms spacing, window 9×wait = 18 s) only after a confirmed click, never a second click. Run budget raised to 60 s (popup 70 s); dispatch is refused unless 20 s remain for click and verification.
- **Worker lock after harmless failure:** a block before any reservation no longer locks the worker; reserved attempts still do, and the ledger still guards every write.
- **No upgrade path:** the installer refused whenever its directory existed. New `--upgrade-read-only-test` verifies fingerprints, stages files, swaps them in, keeps the previous tree, and preserves the exact registration, launcher and extension ID.
- **No safe authority writer:** new `--write-authority` (scope read from the installed coordinator, operator ≠ reviewer, ≤300 s, mode 0600, atomic replace) and `--revoke-authority`.
- Popup shows the actual block reason and says when nothing was recorded.

Verification: full Node **3,160/3,160** (0 fail/skip/cancelled). New end-to-end fixture runs status → `CONFIGURED`, then one run through the real host handler reading a real 0600 authority file, native bridge and worker service → one click → `REFS_MATCHED` → durable outcome, with replay refused in the same and a fresh coordinator. Installer test in an isolated HOME: install, authority unavailable, same-identity refused, write, installed launcher returns the record, upgrade preserves registration and expiry, revoke, reinstall refused. Browser: runtime gate, reviewed execution, ledger restart, workspace preparation, preparation controller and submission tests all PASS.

### Remaining blocker (owner decision)
The authority record needs a **reviewer distinct from the operator** (R1 §4 / `approvalMatches`). Either designate an independent human reviewer, or formally approve a branch-specific amendment (and a separately reviewed code change to that check). Authority is OS-user file trust, not a signature.

### Activation steps (only after that decision)
1. Reload the unpacked extension and note its ID.
2. Upgrade the installed host: `python3 tools/setup-reviewed-main-ref-host.py --upgrade-read-only-test --extension-root <extension dir>`. The installed host predates the authority request and fails closed until upgraded.
3. Open `chrome-extension://<id>/src/popup/reviewed-ref-check.html`, click Read, and grant both permissions; confirm the source SHA and absent destination are reported.
4. Immediately before use: `python3 tools/setup-reviewed-main-ref-host.py --write-authority --operator <operator> --reviewer <independent reviewer> --security-reference <reference> --seconds 300`.
5. Open the workspace (`popup.html?workspace=1`), configure the sandbox exactly (`https-Ali-Muhammed/plementus-mvp-sandbox`, existing repository, production `main`, staging `plementus-mvp-test01`), acknowledge and Review. The panel must show `CONFIGURED`.
6. Tick the confirmation and press Start once. Expect `REFS_MATCHED`. On `OUTCOME_UNKNOWN`, do not retry; reconcile with the ref-check page.
7. Afterwards run `--revoke-authority`. The durable ledger permanently blocks a second attempt in this browser profile.

## Final implementation — 2026-12-01 (Africa/Cairo)

**TECHNICALLY COMPLETE IN FIXTURES; NOT ACTIVATED; no live write. Production NO_GO.**

Added in this pass:
- **Explicit activation:** `ACTIVATION` in `reviewed-sandbox-execution.mjs` is `null`. While it is null, `status()` and `run()` return `NOT_ACTIVATED` before any read, gate, ledger or navigation. When it is set by a reviewed code change, the authority record must carry exactly its `reference` and `reviewer`, and both the record and the activation must be unexpired, re-checked throughout the run. A locally written file alone can never enable a write.
- **Uncertain reservations fail closed:** once a reservation write starts, the worker stays locked even if the write timed out or threw (`RESERVATION_UNCONFIRMED`). The popup says "nothing was recorded" only for reasons that occur before any reservation write.
- **Authority file read:** opened with `O_NOFOLLOW|O_NONBLOCK`, so a FIFO, device or directory is rejected immediately. The read is capped at 2,049 bytes and must equal the stat size.

### Draft owner amendment F04.05.03-AMEND-01 — PENDING

Not approved. Recorded as a draft only.

- **Authority:** the project owner, as owner of the security policies (precedent: SEC-01 Option B and the uncertain-time amendments were owner-approved).
- **Amends:** for this scope only, the Phase 09.03 R1 §4 / R0-13 requirement for a designated independent human security reviewer.
- **Scope:** `https-Ali-Muhammed/plementus-mvp-sandbox`, `main` at `072833552870034a3772d58a4ff552868fb1eeab` → `plementus-mvp-test01`, under `F04.05-SANDBOX-APPROVAL-01`. Exactly one automatic attempt, never retried if uncertain.
- **Expiry:** `<owner-supplied date/time, Africa/Cairo>`.
- **Accepted risk:** authority rests on OS-user file trust (owner, mode 0600, no symlink), not a cryptographic signature. Any process running as that OS user could create authority during the activation window.
- **Unchanged:** production NO_GO; SEC-01; Phase 09.03 repository-creation gates; GitHub authentication decisions D-04/B-02; all other writes.
- **Record values on approval:** reference `F04.05.03-AMEND-01`, reviewer `owner-amendment:F04.05.03-AMEND-01`.

### Activation and execution (only after the amendment is signed)
1. Set `ACTIVATION = Object.freeze({reference:'F04.05.03-AMEND-01', reviewer:'owner-amendment:F04.05.03-AMEND-01', expiresAt:<epoch ms of the amendment expiry>})`. Refresh the installer `EXPECTED` pins and rerun the focused, full and browser tests.
2. Reload the unpacked extension in Brave.
3. Upgrade the host: `python3 tools/setup-reviewed-main-ref-host.py --upgrade-read-only-test --extension-root <extension dir>`.
4. Open `chrome-extension://<id>/src/popup/reviewed-ref-check.html` and click Read. Grant Native Messaging and GitHub access. It must report `main` = `0728335…` and no `plementus-mvp-test01`.
5. Write the authority record: `python3 tools/setup-reviewed-main-ref-host.py --write-authority --operator <operator> --reviewer owner-amendment:F04.05.03-AMEND-01 --security-reference F04.05.03-AMEND-01 --seconds 300`.
6. Open `popup.html?workspace=1`. Set repository `https-Ali-Muhammed/plementus-mvp-sandbox` (existing), production `main`, staging `plementus-mvp-test01`; acknowledge; Review. The panel must show `CONFIGURED`.
7. Tick the confirmation and press Start once.
8. Verify independently: re-run the ref-check page, or `git ls-remote https://github.com/https-Ali-Muhammed/plementus-mvp-sandbox refs/heads/plementus-mvp-test01`. The SHA must equal `0728335…`. On `OUTCOME_UNKNOWN`, do not retry.
9. Run `--revoke-authority`, then reset `ACTIVATION` to `null` in a follow-up change.

### Final verification — 2026-12-01
Full Node **3,163/3,163** pass, 0 fail, 0 skipped, 0 cancelled. Browser, all exit 0 / PASS: reviewed runtime gate (shipped build `NOT_ACTIVATED`), reviewed sandbox execution, attempt ledger restart, workspace branch preparation, preparation controller, sandbox submission. The first final run hung in `sandbox-operation-gate.test.mjs`, and the execution browser fixture would have failed the same way: both build the coordinator without an activation, so with the shipped `ACTIVATION = null` they now stop before the gate. Both test fixtures now pass a synthetic activation; production code is unchanged.
