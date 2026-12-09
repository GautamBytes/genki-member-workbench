# Genki Member Workbench — 75–90s Demo Recording Runbook

An **independent Genki-inspired local prototype** built on React, TypeScript, Node.js, and SQLite WAL. It organizes synthetic member evidence and displays recorded partner updates—coverage, reimbursement, and payment decisions belong exclusively to the relevant insurer or assistance partner. All PDFs, contract records, and partner events are strictly local synthetic fixtures (zero live APIs, real patient data, emails, or payments).

---

## 1. Portable Setup From the Repository Root

Run all commands below from the repository root. If starting from a fresh checkout, install dependencies first (`npm ci` or `npm install`).

1. **Build the local production bundle:**
   ```bash
   npm run build
   ```
2. **Start the production server against a fresh disposable recording database:**
   ```bash
   rm -f /tmp/genki-demo-recording.sqlite3 /tmp/genki-demo-recording.sqlite3-wal /tmp/genki-demo-recording.sqlite3-shm
   HOST=127.0.0.1 PORT=4210 GENKI_DB=/tmp/genki-demo-recording.sqlite3 node dist/server/server/index.js
   ```
   Wait for:
   ```text
   Genki Member Workbench listening at http://127.0.0.1:4210
   SQLite WAL database: /tmp/genki-demo-recording.sqlite3
   ```
3. **Browser framing & opening screen check:**
   - Open `http://127.0.0.1:4210` in a clean browser window (`1440×900` or `1280×800`, 100% zoom, Light mode, OS notifications muted).
   - Confirm the **opening screen** shows:
     - Top bar: `gm` mark · `Genki Member Workbench` · subtitle `Independent Genki-inspired local prototype · Shared Member Journey: Sofia Morales (Bogotá)` · top-right lime badge `Local Synthetic Prototype` and **`Reset Demo`** button.
     - Prototype banner: **`Independent prototype:`** `Organizes member evidence and displays recorded partner updates. Coverage, reimbursement, and payment decisions belong to the relevant insurer or assistance partner.` with right-aligned **`SQLite WAL · Zero live APIs`**.
     - Active tab: **`1` `Claims Episode Builder`** (`2 to resolve`).
     - Opening hero card (`Compensation · Treatment Episode` / `Left Knee Meniscus Injury — Outpatient Diagnosis & Rehab`): coral pill CTA **`Submit Episode Packet to Mock Insurer`**, **`Next Steps Before Submission (2 blockers)`** with **`Clinic Request Slip (EN/ES)`** in its header row, and KPI strip underneath showing **`6 PDFs`**, **`5 dates`** (`2026-10-18 → 2026-10-28`), **`COP 4,308,500`**, **`2 Blocker(s)`** (`0 mock packets sent`).

---

## 2. Reset Between Takes (5 Seconds)

Reset the disposable recording database cleanly to the exact opening state before any retake:

```bash
curl -s -X POST http://127.0.0.1:4210/api/reset > /dev/null
```

Or click **`Reset Demo`** in the top-right bar, then click the **`Claims Episode Builder`** tab (`1`) and verify `6 PDFs`, `5 dates`, `2 Blocker(s)`, and `0 mock packets sent`.

---

## 3. 75–90 Second Beat Sheet (Exact Clicks & Expected States)

> **Opening framing line:**
> *"This is an independent Genki-inspired local prototype—built on React, TypeScript, and SQLite WAL with synthetic PDFs and simulated partner events. It organizes member evidence and displays recorded partner updates across three member-facing workflows."*

### Beat 1 · 0:00–0:35 · Claims Episode Builder *(Lead Demo)*
**Goal:** Show multiple Bogotá visits grouped in one episode with preserved visit dates, the missing itemized invoice and bilingual clinic slip, one valid immutable mock submission, and a lab supplement that leaves the original packet unchanged.

1. **Opening view (already on `1` `Claims Episode Builder`):**
   - **Expected state:** Top card leads with **`Next Steps Before Submission (2 blockers)`** right above the KPI strip (**`6 PDFs`** across **`5 dates`**, `2026-10-18 → 2026-10-28`, `COP 4,308,500`, `2 Blocker(s)` / `0 mock packets sent`):
     - Amber blocker — **`Suspected Duplicate Needs Confirmation:`** (`04_imagensalud_mri_2026-10-21_mobile_rescan.pdf`)
     - Burgundy-red blocker — **`Missing Itemized Invoice (Blocks Normal Submit):`** (`05_ortopedia_andina_card_slip_2026-10-24.pdf`)
2. **Click the coral pill `Submit Episode Packet to Mock Insurer`** *(2-second proof of hard gate)*:
   - **Expected state:** Burgundy-red feedback callout displays **`[409 SUBMISSION_BLOCKED] Normal mock submission blocked (2 unresolved blockers). Zero packets were sent.`** (`0 mock packets sent`).
3. **Click `Clinic Request Slip (EN/ES)`** in the **`Next Steps Before Submission (2 blockers)`** header row (top-right of the blockers section; or `Open EN/ES Clinic Slip` after inspecting the card slip):
   - **Expected state:** Opens the pale-sky **`Bilingual Clinic Request Slip — Ortopedia Andina Consultorio, Bogota (2026-10-24)`** panel directly below the blockers in both **English** and **Español (Para facturación en Bogotá)**, with **`Copy EN + ES Slip`** and **`Print Slip`** buttons (the toggle button switches to `Hide Clinic Request Slip`).
4. **Resolve both blockers cleanly:**
   - Click **`Inspect Document`** on the amber suspected-duplicate blocker (`04_imagensalud_mri_2026-10-21_mobile_rescan.pdf`), scroll down to **`Source Document & Extracted Evidence`**, and click **`Dismiss as Duplicate`** inside **`Suspected Re-Scan Duplicate Detected`**.
   - Return to **`Next Steps Before Submission`** in the top card and click **`Attach Itemized Invoice PDF`** on the burgundy-red missing-itemized-invoice blocker.
   - **Expected state:** The clinic slip panel closes, the KPI strip flips to **`Ready to Submit`** and **`COP 2,888,500`** (`5` complete expenses across `5` preserved visit dates; Oct 24 now lists both the `Card Slip` and `Invoice PDF` in `Expenses by Visit Date & Supporting Documents`).
5. **Click the coral pill `Submit Episode Packet to Mock Insurer`:**
   - **Expected state:** Green card shows **`Original Packet v1 (Immutable · Standard Submission)`** with `5 expenses · 6 documents · COP 2,888,500`, badge **`Locked · Unchanged`**, and secondary metadata `Packet pkt_ep_sofia_bogota_2026_knee_v1 · SHA-256 ...`. The top-right button switches to **`Test Repeat Submit Click (Must Not Duplicate)`** and the tab badge switches to **`Submitted`**. *(Optional 1-second repeat click confirms zero duplicate packets.)*
6. **Scroll to the visually separated `Simulated Partner Console · Demo Only` (`Mock Insurer Follow-Up Simulator`) box at the bottom and click `Mock Insurer: Request Pre-Op Lab Results (REQ-LAB-01)`:**
   - **Expected state:** Scroll back up to the top card—amber callout **`Mock Insurer Follow-Up Request (REQ-LAB-01): Pre-operative lab & inflammatory marker test results (Oct 25, 2026)`** (`Open · Action Needed`) appears right beneath `Original Packet v1`.
7. **Click the coral `Attach Lab Results PDF Only (Versioned Supplement)` button inside that amber callout:**
   - **Expected state:** Pale-lime diff card **`Versioned Supplement #1 Attached (08_colcan_lab_results_2026-10-25.pdf)`** (`Original Packet v1 Intact`) confirms `Added 1 supplemental document` and **`Verified Original Packet Hash Unchanged:`** matching `Original Packet v1`.

---

### Beat 2 · 0:35–0:58 · Policy Transition Timeline
**Goal:** Open the linked pre-transition Claims PDF, show that its visit date still maps to the earlier policy version despite being uploaded after renewal, and briefly show the pending Traveler-to-Native transition.

1. **Click the `Policy Transition Timeline` tab (`2`):**
   - **Expected state:** Top card (`Member Center · Contract & Document Version Timeline` / `Policy Transition Timeline`) shows Genki’s **September 1, 2026 Native terms** (launched `2026-09-24`) with badge `Version Lookup ≠ Claim Eligibility` and **`Run Policy Eval Suite (10 cases)`**, followed by two side-by-side comparison cards: pale-lime **Sofia Morales** (`Effective 2026-11-01`, active on `2026-11-10`: **`native-2026-09`**) and pale-sky **Lukas Weber** (`Effective 2027-08-15`, active on `2026-11-10`: **`native-2025-09`**).
2. **Scroll past `Recorded Contract Periods` to the pale-sky `Evidence-Backed Lookup · Connected to Claims Episode` card (`Select an Existing Claims PDF for Policy-Version Lookup (Sofia Morales)`):**
   - Confirm `01_clinica_del_country_er_2026-10-18.pdf` (`2026-10-18`) is selected with Upload Date `2026-11-18` (after Sofia’s November 1 renewal), then click the coral **`Use Selected Claims PDF for Policy Lookup`** button.
   - **Expected state:** Pale-lime status banner and the visits table row show visit date **`2026-10-18`**, uploaded **`2026-11-18`**, resolved to the earlier version **`native-2025-09`** (pale-lime badge, not `native-2026-09`).
3. **Click `Open Linked PDF: 01_clinica_del_country_er_2026-10-18.pdf`** in the visits table row (or **`Open Original PDF (01_clinica_del_country_er_2026-10-18.pdf)`** in the lookup header), briefly flash the original local PDF tab, then return:
   - **Expected state:** Opens the actual local synthetic ER invoice PDF (`/api/documents/doc_seed_01/pdf`).
4. **Scroll up to the member switcher and click `Elena Rossi (Traveler → Native)`:**
   - **Expected state:** Shows burgundy-red **`Coverage Gap Flagged (4 days: 2026-12-16 to 2026-12-19):`** above `Recorded Contract Periods (2)`: confirmed **Genki Traveler · Worldwide excl. USA** (`2026-06-15 → 2026-12-15`, `Ends on 2026-12-15 without automatic renewal.`) and amber **Genki Native · Basic · Worldwide excl. USA** (`2026-12-20 → 2027-12-19`) held inactive in **`Pending confirmation · Inactive`** until the simulated insurer confirms in the bottom `Simulated Partner Console · Demo Only` zone.

---

### Beat 3 · 0:58–1:25 · Hospital Payment Handoff Tracker
**Goal:** Show the guarantee issued with hospital receipt unconfirmed, demonstrate duplicate and older events being ignored without regressing state, separate receipt confirmation from direct-billing acceptance, and make clear that partner events are simulated.

1. **Click the `Hospital Payment Handoff Tracker` tab (`3`):**
   - **Expected state:** Member-facing top card (`Planned Inpatient Stay · Payment Guarantee Handoff`) displays Sofia’s planned stay (`Planned Arthroscopic Left Medial Meniscus Repair (1-Night Inpatient)`), `Case CASE-GEN-2026-0842 · Ref GOP-MCI-99214`, **`Current Handoff Status`**: `Under review by assistance`, **`Who Acts Next`**: `MCI Assist`, **`Three Required Milestones for GOP-MCI-99214`** (all 3 `Pending`), and `Last Verified Status by Party`. Below the dashed divider sits the visually separated **`Simulated Partner Feed · Demo Controls Only`** zone (`Simulate MCI Assist & Hospital Billing Partner Events` and `Append-Only SQLite Event Log`). *(State clearly on narration: "All partner events below come from a local simulator.")*
2. **In `Simulate MCI Assist & Hospital Billing Partner Events` (`Core Handoff Sequence`), click `1. MCI Assist: Issue GOP (rev 2)` then `2. Hospital: Report Not Received (rev 1)`:**
   - **Expected state:** Hero banner flips to amber **`Issued by assistance · Receipt unconfirmed`** with **`Who Acts Next`** = `Hospital billing / Member follow-up`. Right beneath the milestones (Milestone 1 `Verified`, Milestones 2–3 `Pending`), the pale-lime **`Member Action · Recommended Follow-Up Route`** card appears with coral button **`Copy Hospital-to-MCI Follow-Up Script`**, and `Last Verified Status by Party` displays both timestamps (`2026-12-09T09:15:00Z` vs `2026-12-09T11:40:00Z`).
3. **Under `Idempotency, Out-of-Order & Authoritative Reopen Tests`, click `3. Replay Duplicate GOP Event (rev 2)` then `4. Deliver Older “Under Review” (rev 1)`:**
   - **Expected state:** **`Append-Only SQLite Event Log`** records both as **`IGNORED_DUPLICATE`** and **`IGNORED_STALE_EVENT`** (`2 duplicate/stale ignored`) while `Current Handoff Status` stays **`Issued by assistance · Receipt unconfirmed`**.
4. **Under `Core Handoff Sequence`, click `5. Hospital: Confirm Receipt (rev 2)`:**
   - **Expected state:** `Current Handoff Status` updates to **`Receipt confirmed by hospital`** (Milestone 2 flips to `Verified`, while Milestone 3 **`3. Direct Billing Accepted (Hospital Billing)`** stays **`Pending`**).
5. **Click `6. Hospital: Accept Direct Billing (rev 3)`:**
   - **Expected state:** `Current Handoff Status` advances to green **`Direct billing accepted`** (`Who Acts Next`: `None — Ready for scheduled admission`, all 3 milestones `Verified`).

### Outro · 1:25–1:30
- Hold briefly on the verified handoff state (or click back to the **`Claims Episode Builder`** tab) and close:
  > *"Independent Genki-inspired local prototype—Claims Episode Builder, Policy Transition Timeline, and Hospital Payment Handoff Tracker."*

---

## 4. Clean Up After Recording

Stop the server (`Ctrl+C`) and remove the disposable recording database:
```bash
rm -f /tmp/genki-demo-recording.sqlite3 /tmp/genki-demo-recording.sqlite3-wal /tmp/genki-demo-recording.sqlite3-shm
```
