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
     - Header: `Genki Member Workbench` · `Independent Genki-inspired local prototype · Shared Member Journey: Sofia Morales (Bogotá) · SQLite WAL`
     - Scope banner: `This independent prototype organizes member evidence and displays recorded partner updates. Coverage, reimbursement, and payment decisions belong to the relevant insurer or assistance partner.`
     - Active tab: **1. Claims Episode Builder** (`2 to resolve`)
     - KPIs: **`6 PDFs`**, **`5 dates`** (`2026-10-18 → 2026-10-28`), **`COP 4,308,500`**, **`2 Blocker(s)`** (`0 mock packets sent`).

---

## 2. Reset Between Takes (5 Seconds)

Reset the disposable recording database cleanly to the exact opening state before any retake:

```bash
curl -s -X POST http://127.0.0.1:4210/api/reset > /dev/null
```

Or click **Reset Demo** in the top-right bar, then click **1. Claims Episode Builder** and verify `6 PDFs`, `5 dates`, `2 Blocker(s)`, and `0 mock packets sent`.

---

## 3. 75–90 Second Beat Sheet (Exact Clicks & Expected States)

> **Opening framing line:**
> *"This is an independent Genki-inspired local prototype—built on React, TypeScript, and SQLite WAL with synthetic PDFs and simulated partner events. It organizes member evidence and displays recorded partner updates across three member-facing workflows."*

### Beat 1 · 0:00–0:35 · Claims Episode Builder *(Lead Demo)*
**Goal:** Show multiple Bogotá visits grouped in one episode with preserved visit dates, the missing itemized invoice and bilingual clinic slip, one valid immutable mock submission, and a lab supplement that leaves the original packet unchanged.

1. **Opening view (already on `1. Claims Episode Builder`):**
   - **Expected state:** Shows **6 PDFs** across **5 dates** (`2026-10-18 → 2026-10-28`) under Sofia Morales’s Bogotá knee episode, with **2 Blocker(s)**:
     - Suspected re-scan duplicate (`04_imagensalud_mri_2026-10-21_mobile_rescan.pdf`)
     - Missing itemized invoice on card terminal slip (`05_ortopedia_andina_card_slip_2026-10-24.pdf`)
2. **Click `Submit Episode Packet to Mock Insurer`** *(2-second proof of hard gate)*:
   - **Expected state:** Red banner displays **`[409 SUBMISSION_BLOCKED] Normal mock submission blocked (2 unresolved blockers). Zero packets were sent.`** (`0 mock packets sent`).
3. **Click `Clinic Request Slip (EN/ES)`** on the red missing-itemized-invoice blocker:
   - **Expected state:** Opens the ready-to-copy/print **Bilingual Clinic Request Slip — Ortopedia Andina Consultorio, Bogota (2026-10-24)** in both **English** and **Español** (`Solicitud de Factura Electrónica Detallada`), with `Copy EN + ES Slip` and `Print Slip` buttons.
4. **Resolve both blockers cleanly:**
   - Click **`Inspect Document`** on the suspected duplicate (`04_imagensalud_mri_2026-10-21_mobile_rescan.pdf`) → click **`Dismiss as Duplicate`**.
   - Click **`Attach Itemized Invoice PDF`** on the missing-itemized-invoice blocker.
   - **Expected state:** Readiness flips to **`Ready to Submit`**, active total updates to **`COP 2,888,500`** (`5` complete expenses across `5` preserved visit dates; Oct 24 now lists both the Card Slip and Itemized Invoice PDF).
5. **Click `Submit Episode Packet to Mock Insurer`:**
   - **Expected state:** Green card shows **`Original Packet v1 (Immutable · Standard Submission)`** with Packet ID `pkt_ep_sofia_bogota_2026_knee_v1`, SHA-256 hash (`Locked · Unchanged`), `5 expenses · 6 documents · COP 2,888,500`. *(Optional 1-second click on `Test Repeat Submit Click (Must Not Duplicate)` confirms zero duplicate packets.)*
6. **Scroll to the dashed `Simulated Partner Console · Demo Only` box and click `Mock Insurer: Request Pre-Op Lab Results (REQ-LAB-01)`:**
   - **Expected state:** Amber member callout **`Mock Insurer Follow-Up Request (REQ-LAB-01)`** appears asking for pre-op lab results only.
7. **Click `Attach Lab Results PDF Only (Versioned Supplement)`:**
   - **Expected state:** Teal diff card **`Versioned Supplement #1 Attached (08_colcan_lab_results_2026-10-25.pdf)`** confirms `Added 1 supplemental document` and **`Verified Original Packet Hash Unchanged`** matching `Original Packet v1`.

---

### Beat 2 · 0:35–0:58 · Policy Transition Timeline
**Goal:** Open the linked pre-transition Claims PDF, show that its visit date still maps to the earlier policy version despite being uploaded after renewal, and briefly show the pending Traveler-to-Native transition.

1. **Click `2. Policy Transition Timeline`:**
   - **Expected state:** Top comparison banner shows Genki’s **September 1, 2026 Native terms** (launched late September 2026 on `2026-09-24`) taking effect on **`2026-11-01`** for **Sofia Morales** (`native-2026-09` on Nov 10) vs **`2027-08-15`** for **Lukas Weber** (`native-2025-09` on Nov 10). Badge notes `Version Lookup ≠ Claim Eligibility`.
2. **Scroll to `Select an Existing Claims PDF for Policy-Version Lookup (Sofia Morales)`:**
   - Confirm `01_clinica_del_country_er_2026-10-18.pdf` (`2026-10-18`) is selected with Upload Date `2026-11-18` (after Sofia’s November 1 renewal), then click **`Use Selected Claims PDF for Policy Lookup`**.
   - **Expected state:** Banner and table row show visit date **`2026-10-18`**, uploaded **`2026-11-18`**, resolved to the earlier version **`native-2025-09`** (not `native-2026-09`).
3. **Click `Open Linked PDF: 01_clinica_del_country_er_2026-10-18.pdf`** (briefly flash the original local PDF tab, then return):
   - **Expected state:** Opens the actual local synthetic ER invoice PDF (`/api/documents/doc_seed_01/pdf`).
4. **Click `Elena Rossi (Traveler → Native)`:**
   - **Expected state:** Shows confirmed **Genki Traveler** ending **`2026-12-15`** without automatic renewal, red **`Coverage Gap Flagged (4 days: 2026-12-16 to 2026-12-19)`** banner, and proposed **Genki Native** starting `2026-12-20` held inactive in **`Pending confirmation · Inactive`** until the simulated insurer confirms.

---

### Beat 3 · 0:58–1:25 · Hospital Payment Handoff Tracker
**Goal:** Show the guarantee issued with hospital receipt unconfirmed, demonstrate duplicate and older events being ignored without regressing state, separate receipt confirmation from direct-billing acceptance, and make clear that partner events are simulated.

1. **Click `3. Hospital Payment Handoff Tracker`:**
   - **Expected state:** Shows Sofia’s planned inpatient meniscus repair (`Case CASE-GEN-2026-0842`, `Ref GOP-MCI-99214`), `Under review by assistance`, 3 required milestones all `Pending`, and the clearly separated dashed **`Simulated Partner Feed · Demo Controls Only`** panel below. *(State clearly on narration: "All partner events below come from a local simulator.")*
2. **In `Simulated Partner Feed · Demo Controls Only`, click `1. MCI Assist: Issue GOP (rev 2)` then `2. Hospital: Report Not Received (rev 1)`:**
   - **Expected state:** Combined status switches to amber **`Issued by assistance · Receipt unconfirmed`**, displaying **both timestamps** (`2026-12-09T09:15:00Z` vs `2026-12-09T11:40:00Z`), Next Action Owner `Hospital billing / Member follow-up`, and the **Simulated Follow-Up Route** directing the hospital straight to MCI Assist.
3. **Click `3. Replay Duplicate GOP Event (rev 2)` then `4. Deliver Older “Under Review” (rev 1)`:**
   - **Expected state:** Append-only SQLite event log records both as **`IGNORED_DUPLICATE`** and **`IGNORED_STALE_EVENT`** while current verified status stays **`Issued by assistance · Receipt unconfirmed`**.
4. **Click `5. Hospital: Confirm Receipt (rev 2)`:**
   - **Expected state:** Status updates to **`Receipt confirmed by hospital`** (Milestone 2 flips to `Verified`, while Milestone 3 **`3. Direct Billing Accepted (Hospital Billing)`** stays **`Pending`**).
5. **Click `6. Hospital: Accept Direct Billing (rev 3)`:**
   - **Expected state:** Status advances to green **`Direct billing accepted`** (`Next Action Owner: None — Ready for scheduled admission`, all 3 milestones `Verified`).

### Outro · 1:25–1:30
- Hold briefly on the verified handoff state (or click back to **1. Claims Episode Builder**) and close:
  > *"Independent Genki-inspired local prototype—Claims Episode Builder, Policy Transition Timeline, and Hospital Payment Handoff Tracker."*

---

## 4. Clean Up After Recording

Stop the server (`Ctrl+C`) and remove the disposable recording database:
```bash
rm -f /tmp/genki-demo-recording.sqlite3 /tmp/genki-demo-recording.sqlite3-wal /tmp/genki-demo-recording.sqlite3-shm
```
