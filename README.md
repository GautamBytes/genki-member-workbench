# Genki Member Workbench

[Watch the 3:13 demo](https://drive.google.com/file/d/1VQjA4tnOHJ7aBegDFSCIINRoPj8CQlUF/view)

An **independent Genki-inspired local prototype** exploring three calm, member-facing workflows built around a shared synthetic cross-border journey (**Sofia Morales** in Bogotá, plus **Lukas Weber** and **Elena Rossi** for staggered contract transitions).

> **Scope & Boundary Notice:** This prototype runs strictly locally with synthetic PDFs and mock partner events. It organizes member evidence and displays recorded partner updates. Coverage, reimbursement, and payment decisions belong exclusively to the relevant insurer or assistance partner. No live API calls, real patient data, emails, payments, or external submissions are performed.

---

## Features (3 Screens, Leading with Claims Episode Builder)

### 1. Claims Episode Builder *(Lead Demo)*
- **Multi-visit episode assembly:** Seeds **6 real local synthetic PDFs** (`fixtures/pdfs/01..06_*.pdf`) spanning **5 distinct visit dates** (`2026-10-18` through `2026-10-28`) instead of combining receipts into one PDF with one guessed date.
- **Side-by-side PDF & editable extraction:** Parses real local PDF text streams into provider, visit date, invoice number, amount, currency, diagnosis, and itemized line items; lets the member edit extraction errors while preserving original extracted values for audit.
- **Duplicate & missing-document gates:** Flags the mobile re-scan duplicate (`04_imagensalud_mri_2026-10-21_mobile_rescan.pdf`) for explicit keep/dismiss confirmation and blocks normal mock submission (`409 SUBMISSION_BLOCKED`, **`0` packets sent**) while the card payment slip (`05_ortopedia_andina_card_slip_2026-10-24.pdf`) lacks an itemized invoice.
- **Bilingual clinic request slip & manual review path:** Generates a copyable/printable **English + Spanish** clinic billing request slip for the missing itemized invoice, supports **Save Draft** persistence across reloads, and provides a separate **Unavailable / Ambiguous Paperwork Review Path** where supported by the simulated insurer.
- **Immutable submission + versioned follow-up supplement:** Submitting after resolving blockers creates **exactly 1 immutable packet** (`Packet v1`, SHA-256 hash; repeated clicks are idempotent and create zero duplicate packets). When the mock insurer requests pre-op lab results (`REQ-LAB-01`), attaching only `08_colcan_lab_results_2026-10-25.pdf` appends a versioned supplement (`Supplement #1`) with an explicit diff while keeping `Packet v1` byte-for-byte unchanged.

### 2. Policy Transition Timeline
- **Staggered September 1, 2026 Native rollout:** Models the September 1, 2026 Genki Native terms version (`native-2026-09`) launched in late September 2026 (`2026-09-24`) taking effect on **November 1, 2026** for Sofia Morales and **August 15, 2027** for Lukas Weber.
- **Visit-date vs upload-date accuracy:** Uploading a pre-transition invoice *after* renewal still references the earlier recorded policy version (`native-2025-09`). Missing, ambiguous, or conflicting dates return **`Needs review`**. Policy-version lookup is explicitly separated from claim eligibility.
- **Traveler-to-Native gap & pending confirmation:** Shows Elena Rossi’s confirmed Traveler end date (`2026-12-15`, no auto-renewal), flags the **4-day coverage gap** (`2026-12-16` to `2026-12-19`), and keeps her proposed Native start (`2026-12-20`) inactive in **`Pending confirmation`** until the simulated insurer confirms the effective start.
- **Labeled evaluation suite:** Runs **10 labeled test cases** (`10 / 10 passed`) covering staggered anniversaries, late uploads, boundary dates, missing/conflicting dates, gaps, and pending transitions.

### 3. Hospital Payment Handoff Tracker
- **Append-only SQLite event log:** Tracks Sofia Morales’s planned inpatient knee arthroscopy (`CASE-GEN-2026-0842`, `GOP-MCI-99214`) across **Member**, **MCI Assist**, and **Hospital Billing** with `source_party`, `event_id`, `event_time`, `receipt_time`, and `source_revision`.
- **Visible uncertainty & monotonic projection:** Surfaces **`Issued by assistance · Receipt unconfirmed`** with both timestamps and a simulated Hospital-to-MCI follow-up route when MCI Assist issues the GOP and Hospital Billing reports not receiving it. Replaying a duplicate GOP event (`IGNORED_DUPLICATE`) or delivering an older `"Under review"` event (`IGNORED_STALE_EVENT`) never regresses verified state.
- **Explicit two-stage hospital acceptance + authoritative reopen:** Transitions to **`Receipt confirmed by hospital`** on receipt confirmation, shows **`Direct billing accepted`** only after a separate explicit hospital-billing acceptance event, and allows a newer authoritative correction (`rev 4`) to reopen the handoff cleanly.
- **Separated demo controls:** Simulated partner actions live in a clearly labeled dashed **Simulated Partner Console** distinct from member-facing controls.

---

## Quickstart (Node.js 22+ · Local SQLite WAL)

```bash
npm install
npm run build
```

Run the production build against a **disposable SQLite database**:

```bash
rm -f /tmp/genki-member-workbench.sqlite3 /tmp/genki-member-workbench.sqlite3-wal /tmp/genki-member-workbench.sqlite3-shm
HOST=127.0.0.1 PORT=4210 GENKI_DB=/tmp/genki-member-workbench.sqlite3 node dist/server/server/index.js
```

Open `http://127.0.0.1:4210` in your browser. Click **Reset Demo** (or run `curl -s -X POST http://127.0.0.1:4210/api/reset`) at any time to restore the exact opening state.

For the local workflow checks and expected states, see [docs/local-verification.md](docs/local-verification.md).

---

## Verification Commands

```bash
npm run typecheck   # Client & server TypeScript strict checks
npm test            # 22 end-to-end & regression tests + 10-case policy transition eval suite
npm run build       # Production Vite client + compiled Node server
```

To regenerate the 8 synthetic PDFs in `fixtures/pdfs/`:
```bash
npm run generate:pdfs
```

---

## Limitations (By Design for Local Prototype)
- **Simulated partner feeds:** Live deployment of the Hospital Payment Handoff Tracker and Policy Transition confirmation would require agreed webhook/status feeds from MCI Assist, hospital billing systems, and the insurer.
- **Local synthetic PDF parsing:** The built-in PDF parser reads uncompressed text streams from local synthetic PDFs; production scanned multilingual receipts would continue to rely on OCR / Claim OS document parsing.
- **Illustrative FX rate:** COP-to-EUR display estimates use a fixed local rate (`1 EUR = 4,413 COP`) for offline determinism.
- **No coverage adjudication:** Policy-version lookups and episode readiness checks do not determine claim eligibility or reimbursement.
