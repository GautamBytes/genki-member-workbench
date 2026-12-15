import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type {
  ClaimDisposition,
  ClaimDocumentRecord,
  ClaimEpisodeSummary,
  ClaimExpenseItem,
  ClassificationConfidence,
  ClinicRequestSlip,
  CurrencyCode,
  DocumentRole,
  DuplicateResolution,
  ExtractedLineItem,
  HandoffEventType,
  HandoffParty,
  HandoffProjectedState,
  InsurerInfoRequest,
  LinkedClaimDocumentSummary,
  MemberContractPeriod,
  MemberPolicyProfile,
  MemberPolicyVisit,
  MockInsurerPacket,
  PolicyEvalSuiteResult,
  PolicyTimelinePayload,
  SupplementOutcome,
  UploadOutcome
} from "../shared/types.js";
import { ensureSyntheticPdfFixtures } from "./generateFixtures.js";
import { projectHandoffState, type RawHandoffEventRow } from "./handoffProjector.js";
import { convertToEurEstimate, parseSyntheticInvoicePdf } from "./pdfExtractor.js";
import {
  detectContractGaps,
  parseIsoDay,
  resolvePolicyVersionForVisit,
  runPolicyEvalSuite
} from "./policyEngine.js";
import {
  EPISODE_ID,
  INITIAL_EPISODE_PDFS,
  LAB_RESULTS_SUPPLEMENT_PDF,
  MISSING_ITEMIZED_FIXTURE_PDF,
  SEED_CONTRACT_PERIODS,
  SEED_HANDOFF_EVENTS,
  SEED_HANDOFF_META,
  SEED_POLICY_MEMBERS,
  SEED_POLICY_VERSIONS,
  SEED_POLICY_VISITS
} from "./seedData.js";

const LATEST_SCHEMA_VERSION = 1;

export class HttpError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

function nowIso(): string {
  return new Date().toISOString();
}

function sha256Hex(value: unknown): string {
  return crypto
    .createHash("sha256")
    .update(typeof value === "string" ? value : JSON.stringify(value))
    .digest("hex");
}

function normalizeText(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function formatMoney(amount: number, currency: CurrencyCode): string {
  const formatted = amount.toLocaleString("en-US", {
    maximumFractionDigits: currency === "COP" ? 0 : 2
  });
  return `${currency} ${formatted}`;
}


function evaluateDocumentReadiness(doc: ClaimDocumentRecord): string[] {
  const issues: string[] = [];
  if (doc.role === "UNCERTAIN" || doc.classificationConfidence === "UNCERTAIN") {
    issues.push(
      `Unclassified document (${doc.role}): ${doc.classificationReason || "manual classification required"}`
    );
  } else if (doc.role !== "ITEMIZED_INVOICE") {
    issues.push(
      `Classified as ${doc.role.replace(/_/g, " ")}, not an itemized medical invoice`
    );
  }

  if (!doc.provider || !doc.provider.trim()) {
    issues.push("Missing provider name");
  }
  if (!doc.visitDate || parseIsoDay(doc.visitDate) === null) {
    issues.push(doc.visitDate ? "Invalid visit date" : "Missing visit date");
  }
  if (!doc.invoiceNumber || !doc.invoiceNumber.trim()) {
    issues.push("Missing invoice number");
  }
  if (!Number.isFinite(doc.amount) || doc.amount <= 0) {
    issues.push("Missing or zero total amount");
  }
  if (!doc.lineItems || doc.lineItems.length === 0) {
    issues.push("Missing itemized line items");
  }
  return issues;
}

export class GenkiWorkbenchStore {
  readonly dbPath: string;
  readonly fixturesDir: string;
  readonly uploadsDir: string;
  private db: DatabaseSync;

  constructor(dbPath: string, fixturesDir: string) {
    this.dbPath = dbPath;
    this.fixturesDir = fixturesDir;
    ensureSyntheticPdfFixtures(fixturesDir);

    if (dbPath !== ":memory:") {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
      this.uploadsDir = path.join(path.dirname(dbPath), "genki-uploads");
    } else {
      this.uploadsDir = path.join("/tmp", `genki-uploads-${process.pid}-${Date.now()}`);
    }
    fs.mkdirSync(this.uploadsDir, { recursive: true });

    this.db = new DatabaseSync(dbPath);
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec("PRAGMA foreign_keys = ON;");
    this.db.exec("PRAGMA busy_timeout = 5000;");
    this.initSchema();
    this.seedIfEmpty();
  }

  close(): void {
    this.db.close();
  }

  private withTx<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE;");
    try {
      const result = fn();
      this.db.exec("COMMIT;");
      return result;
    } catch (err) {
      try {
        this.db.exec("ROLLBACK;");
      } catch {
        // ignore rollback error
      }
      throw err;
    }
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS episodes (
        episode_id TEXT PRIMARY KEY,
        member_id TEXT NOT NULL,
        member_name TEXT NOT NULL,
        title TEXT NOT NULL,
        city TEXT NOT NULL,
        country TEXT NOT NULL,
        status TEXT NOT NULL,
        draft_saved_at TEXT,
        member_note TEXT NOT NULL DEFAULT ''
      );

      CREATE TABLE IF NOT EXISTS episode_documents (
        document_id TEXT PRIMARY KEY,
        episode_id TEXT NOT NULL,
        expense_id TEXT,
        filename TEXT NOT NULL,
        pdf_path TEXT NOT NULL,
        sha256 TEXT NOT NULL,
        uploaded_at TEXT NOT NULL,
        is_supplement INTEGER NOT NULL DEFAULT 0,
        supplement_seq INTEGER,
        role TEXT NOT NULL,
        classification_confidence TEXT NOT NULL DEFAULT 'HIGH',
        classification_reason TEXT NOT NULL DEFAULT '',
        claim_disposition TEXT NOT NULL DEFAULT 'CLAIMED_EXPENSE',
        disposition_note TEXT,
        extracted_provider TEXT NOT NULL,
        extracted_visit_date TEXT,
        extracted_invoice_number TEXT,
        extracted_currency TEXT NOT NULL,
        extracted_amount REAL NOT NULL,
        extracted_line_items_json TEXT NOT NULL,
        extracted_diagnosis TEXT,
        raw_text TEXT NOT NULL,
        provider TEXT NOT NULL,
        visit_date TEXT,
        invoice_number TEXT,
        currency TEXT NOT NULL,
        amount REAL NOT NULL,
        line_items_json TEXT NOT NULL,
        diagnosis TEXT,
        edited_by_member INTEGER NOT NULL DEFAULT 0,
        edited_at TEXT,
        suspected_duplicate_of_id TEXT,
        duplicate_reason TEXT,
        duplicate_resolution TEXT NOT NULL DEFAULT 'PENDING',
        duplicate_resolution_note TEXT
      );

      CREATE TABLE IF NOT EXISTS mock_insurer_submissions (
        packet_id TEXT PRIMARY KEY,
        episode_id TEXT NOT NULL,
        submission_type TEXT NOT NULL,
        version INTEGER NOT NULL,
        packet_hash TEXT NOT NULL,
        submitted_at TEXT NOT NULL,
        document_count INTEGER NOT NULL,
        expense_count INTEGER NOT NULL,
        total_cop REAL NOT NULL,
        total_eur_estimate REAL NOT NULL,
        review_path_reason TEXT,
        snapshot_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS insurer_info_requests (
        request_id TEXT PRIMARY KEY,
        episode_id TEXT NOT NULL,
        expected_role TEXT NOT NULL DEFAULT 'LAB_RESULTS',
        requested_item TEXT NOT NULL,
        reason TEXT NOT NULL,
        requested_at TEXT NOT NULL,
        status TEXT NOT NULL,
        pending_review_filename TEXT,
        pending_review_note TEXT,
        fulfilled_by_document_id TEXT,
        fulfilled_at TEXT
      );

      CREATE TABLE IF NOT EXISTS packet_supplements (
        supplement_id TEXT PRIMARY KEY,
        packet_id TEXT NOT NULL,
        episode_id TEXT NOT NULL,
        supplement_seq INTEGER NOT NULL,
        request_id TEXT,
        added_document_id TEXT NOT NULL,
        added_filename TEXT NOT NULL,
        supplement_hash TEXT NOT NULL,
        original_packet_hash_unchanged TEXT NOT NULL,
        diff_summary TEXT NOT NULL,
        submitted_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS member_contract_periods (
        period_id TEXT PRIMARY KEY,
        member_id TEXT NOT NULL,
        product TEXT NOT NULL,
        tier TEXT NOT NULL,
        policy_version_id TEXT NOT NULL,
        status TEXT NOT NULL,
        start_date TEXT NOT NULL,
        end_date TEXT,
        auto_renews INTEGER NOT NULL,
        transition_notice_date TEXT,
        transition_source_label TEXT NOT NULL,
        confirmed_at TEXT,
        notes TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS member_policy_visits (
        visit_id TEXT PRIMARY KEY,
        member_id TEXT NOT NULL,
        title TEXT NOT NULL,
        provider TEXT NOT NULL,
        visit_date TEXT,
        uploaded_at TEXT NOT NULL,
        conflicting_date TEXT,
        ambiguous_date_text TEXT,
        document_ref TEXT NOT NULL,
        linked_document_id TEXT
      );

      CREATE TABLE IF NOT EXISTS handoff_events (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        event_id TEXT NOT NULL,
        case_ref TEXT NOT NULL,
        guarantee_ref TEXT NOT NULL,
        source_party TEXT NOT NULL,
        event_type TEXT NOT NULL,
        status_label TEXT NOT NULL,
        detail TEXT NOT NULL,
        event_time TEXT NOT NULL,
        receipt_time TEXT NOT NULL,
        source_revision INTEGER NOT NULL,
        is_simulated_partner INTEGER NOT NULL DEFAULT 1
      );
    `);

    const verRow = this.db
      .prepare("SELECT COALESCE(MAX(version), 0) AS v FROM schema_migrations")
      .get() as { v: number };
    if (Number(verRow.v) < LATEST_SCHEMA_VERSION) {
      this.db
        .prepare(
          "INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (?, 'initial_genki_workbench_schema', ?)"
        )
        .run(LATEST_SCHEMA_VERSION, nowIso());
      this.db.exec(`PRAGMA user_version = ${LATEST_SCHEMA_VERSION};`);
    }
  }

  private seedIfEmpty(): void {
    const cnt = (this.db.prepare("SELECT COUNT(*) AS c FROM episodes").get() as { c: number }).c;
    if (cnt > 0) return;
    this.resetDemo();
  }

  resetDemo(): void {
    this.withTx(() => {
      this.db.exec(`
        DELETE FROM packet_supplements;
        DELETE FROM insurer_info_requests;
        DELETE FROM mock_insurer_submissions;
        DELETE FROM episode_documents;
        DELETE FROM episodes;
        DELETE FROM member_policy_visits;
        DELETE FROM member_contract_periods;
        DELETE FROM handoff_events;
        DELETE FROM sqlite_sequence WHERE name = 'handoff_events';
      `);

      // 1. Seed Claims Episode Builder (Sofia Morales — Bogotá Knee Episode, 6 PDFs across 5 visit dates)
      this.db
        .prepare(
          `INSERT INTO episodes (episode_id, member_id, member_name, title, city, country, status, draft_saved_at, member_note)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          EPISODE_ID,
          "mem_sofia",
          "Sofia Morales",
          "Left Knee Meniscus Injury — Outpatient Diagnosis & Rehab",
          "Bogotá",
          "Colombia",
          "DRAFT",
          "2026-11-05T15:10:00Z",
          "Assembling all five Bogotá visits from my October knee injury into one episode instead of combining them into a single PDF."
        );

      const uploadTimestamps = [
        "2026-11-05T14:40:00Z",
        "2026-11-05T14:42:00Z",
        "2026-11-05T14:45:00Z",
        "2026-11-05T14:57:00Z",
        "2026-11-05T15:01:00Z",
        "2026-11-05T15:06:00Z"
      ];

      INITIAL_EPISODE_PDFS.forEach((filename, idx) => {
        const pdfPath = path.join(this.fixturesDir, filename);
        this.insertParsedPdfTx(EPISODE_ID, {
          documentId: `doc_seed_0${idx + 1}`,
          filename,
          pdfPath,
          uploadedAt: uploadTimestamps[idx],
          isSupplement: false,
          supplementSeq: null
        });
      });

      // 2. Seed Policy Transition Timeline
      const insertPeriod = this.db.prepare(`
        INSERT INTO member_contract_periods (
          period_id, member_id, product, tier, policy_version_id, status,
          start_date, end_date, auto_renews, transition_notice_date,
          transition_source_label, confirmed_at, notes
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const p of SEED_CONTRACT_PERIODS) {
        insertPeriod.run(
          p.periodId,
          p.memberId,
          p.product,
          p.tier,
          p.policyVersionId,
          p.status,
          p.startDate,
          p.endDate,
          p.autoRenews ? 1 : 0,
          p.transitionNoticeDate,
          p.transitionSourceLabel,
          p.confirmedAt,
          p.notes
        );
      }

      const insertVisit = this.db.prepare(`
        INSERT INTO member_policy_visits (
          visit_id, member_id, title, provider, visit_date, uploaded_at,
          conflicting_date, ambiguous_date_text, document_ref, linked_document_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const v of SEED_POLICY_VISITS) {
        insertVisit.run(
          v.visitId,
          v.memberId,
          v.title,
          v.provider,
          v.visitDate,
          v.uploadedAt,
          v.conflictingDate,
          v.ambiguousDateText,
          v.documentRef,
          v.linkedDocumentId
        );
      }

      // 3. Seed Hospital Payment Handoff Tracker (append-only events)
      const insertEvent = this.db.prepare(`
        INSERT INTO handoff_events (
          event_id, case_ref, guarantee_ref, source_party, event_type,
          status_label, detail, event_time, receipt_time, source_revision, is_simulated_partner
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const ev of SEED_HANDOFF_EVENTS) {
        insertEvent.run(
          ev.eventId,
          ev.caseRef,
          ev.guaranteeRef,
          ev.sourceParty,
          ev.eventType,
          ev.statusLabel,
          ev.detail,
          ev.eventTime,
          ev.receiptTime,
          ev.sourceRevision,
          ev.isSimulatedPartner ? 1 : 0
        );
      }
    });
  }

  private loadDocuments(episodeId: string): ClaimDocumentRecord[] {
    const rows = this.db
      .prepare("SELECT * FROM episode_documents WHERE episode_id = ? ORDER BY uploaded_at ASC, document_id ASC")
      .all(episodeId) as Record<string, unknown>[];

    return rows.map((r) => ({
      documentId: String(r.document_id),
      episodeId: String(r.episode_id),
      expenseId: r.expense_id ? String(r.expense_id) : null,
      filename: String(r.filename),
      pdfPath: String(r.pdf_path),
      sha256: String(r.sha256),
      uploadedAt: String(r.uploaded_at),
      isSupplement: Number(r.is_supplement) === 1,
      supplementSeq: r.supplement_seq !== null ? Number(r.supplement_seq) : null,
      role: String(r.role) as DocumentRole,
      classificationConfidence: String(
        r.classification_confidence ?? "HIGH"
      ) as ClassificationConfidence,
      classificationReason: String(r.classification_reason ?? ""),
      claimDisposition: String(r.claim_disposition ?? "CLAIMED_EXPENSE") as ClaimDisposition,
      dispositionNote: r.disposition_note ? String(r.disposition_note) : null,
      extractedProvider: String(r.extracted_provider),
      extractedVisitDate: r.extracted_visit_date ? String(r.extracted_visit_date) : null,
      extractedInvoiceNumber: r.extracted_invoice_number ? String(r.extracted_invoice_number) : null,
      extractedCurrency: String(r.extracted_currency) as CurrencyCode,
      extractedAmount: Number(r.extracted_amount),
      extractedLineItems: JSON.parse(String(r.extracted_line_items_json)) as ExtractedLineItem[],
      extractedDiagnosis: r.extracted_diagnosis ? String(r.extracted_diagnosis) : null,
      rawText: String(r.raw_text),
      provider: String(r.provider),
      visitDate: r.visit_date ? String(r.visit_date) : null,
      invoiceNumber: r.invoice_number ? String(r.invoice_number) : null,
      currency: String(r.currency) as CurrencyCode,
      amount: Number(r.amount),
      lineItems: JSON.parse(String(r.line_items_json)) as ExtractedLineItem[],
      diagnosis: r.diagnosis ? String(r.diagnosis) : null,
      editedByMember: Number(r.edited_by_member) === 1,
      editedAt: r.edited_at ? String(r.edited_at) : null,
      suspectedDuplicateOfId: r.suspected_duplicate_of_id ? String(r.suspected_duplicate_of_id) : null,
      duplicateReason: r.duplicate_reason ? String(r.duplicate_reason) : null,
      duplicateResolution: String(r.duplicate_resolution) as DuplicateResolution,
      duplicateResolutionNote: r.duplicate_resolution_note ? String(r.duplicate_resolution_note) : null
    }));
  }

  private insertParsedPdfTx(
    episodeId: string,
    opts: {
      documentId: string;
      filename: string;
      pdfPath: string;
      uploadedAt: string;
      isSupplement: boolean;
      supplementSeq: number | null;
      linkToExpenseId?: string | null;
    }
  ): ClaimDocumentRecord {
    const buf = fs.readFileSync(opts.pdfPath);
    const parsed = parseSyntheticInvoicePdf(buf, opts.filename);
    const existing = this.loadDocuments(episodeId).filter(
      (d) => !d.isSupplement && d.claimDisposition !== "EXCLUDED_NON_EXPENSE"
    );

    let suspectedDuplicateOfId: string | null = null;
    let duplicateReason: string | null = null;
    let expenseId: string | null = opts.linkToExpenseId ?? null;

    if (!opts.isSupplement) {
      // 1. If uploading an ITEMIZED_INVOICE that pairs with an existing PAYMENT_SLIP_ONLY on same date & provider/amount,
      // link it to that expense so both documents support the same expense!
      if (!expenseId && parsed.role === "ITEMIZED_INVOICE") {
        const matchingSlip = existing.find(
          (d) =>
            d.role === "PAYMENT_SLIP_ONLY" &&
            d.visitDate === parsed.visitDate &&
            (normalizeText(d.provider) === normalizeText(parsed.provider) ||
              (d.amount === parsed.amount && d.currency === parsed.currency))
        );
        if (matchingSlip && matchingSlip.expenseId) {
          expenseId = matchingSlip.expenseId;
        }
      }

      // 2. Duplicate detection against earlier itemized invoices (invoice number OR same provider+date+amount)
      if (!expenseId && parsed.role === "ITEMIZED_INVOICE") {
        const dup = existing.find((d) => {
          if (d.role !== "ITEMIZED_INVOICE") return false;
          const sameInv =
            Boolean(parsed.invoiceNumber) &&
            Boolean(d.invoiceNumber) &&
            normalizeText(d.invoiceNumber!) === normalizeText(parsed.invoiceNumber!);
          const sameCore =
            d.visitDate === parsed.visitDate &&
            normalizeText(d.provider) === normalizeText(parsed.provider) &&
            Math.abs(d.amount - parsed.amount) < 0.01 &&
            d.currency === parsed.currency;
          return sameInv || sameCore;
        });

        if (dup) {
          suspectedDuplicateOfId = dup.documentId;
          duplicateReason =
            parsed.invoiceNumber && dup.invoiceNumber === parsed.invoiceNumber
              ? `Matches ${dup.filename}: identical Invoice # ${parsed.invoiceNumber}, visit date (${parsed.visitDate}), and total (${formatMoney(parsed.amount, parsed.currency)}). Likely a re-scan.`
              : `Matches ${dup.filename}: same provider, visit date (${parsed.visitDate}), and total (${formatMoney(parsed.amount, parsed.currency)}).`;
        }
      }

      if (!expenseId) {
        expenseId = `exp_${opts.documentId}`;
      }
    }

    this.db
      .prepare(
        `INSERT INTO episode_documents (
          document_id, episode_id, expense_id, filename, pdf_path, sha256, uploaded_at,
          is_supplement, supplement_seq, role, classification_confidence, classification_reason,
          claim_disposition, disposition_note,
          extracted_provider, extracted_visit_date, extracted_invoice_number, extracted_currency,
          extracted_amount, extracted_line_items_json, extracted_diagnosis, raw_text,
          provider, visit_date, invoice_number, currency, amount, line_items_json, diagnosis,
          edited_by_member, edited_at, suspected_duplicate_of_id, duplicate_reason,
          duplicate_resolution, duplicate_resolution_note
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'CLAIMED_EXPENSE', NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, ?, ?, ?, NULL)`
      )
      .run(
        opts.documentId,
        episodeId,
        expenseId,
        opts.filename,
        opts.pdfPath,
        parsed.sha256,
        opts.uploadedAt,
        opts.isSupplement ? 1 : 0,
        opts.supplementSeq,
        parsed.role,
        parsed.classificationConfidence,
        parsed.classificationReason,
        parsed.provider,
        parsed.visitDate,
        parsed.invoiceNumber,
        parsed.currency,
        parsed.amount,
        JSON.stringify(parsed.lineItems),
        parsed.diagnosis,
        parsed.rawText,
        parsed.provider,
        parsed.visitDate,
        parsed.invoiceNumber,
        parsed.currency,
        parsed.amount,
        JSON.stringify(parsed.lineItems),
        parsed.diagnosis,
        suspectedDuplicateOfId,
        duplicateReason,
        suspectedDuplicateOfId ? "PENDING" : "KEPT_SEPARATE"
      );

    return this.loadDocuments(episodeId).find((d) => d.documentId === opts.documentId)!;
  }

  getDocumentPdf(documentId: string): { filename: string; pdfPath: string } {
    const row = this.db
      .prepare("SELECT filename, pdf_path FROM episode_documents WHERE document_id = ?")
      .get(documentId) as { filename: string; pdf_path: string } | undefined;
    if (!row) {
      throw new HttpError(404, "DOCUMENT_NOT_FOUND", `Document ${documentId} not found.`);
    }
    return { filename: row.filename, pdfPath: row.pdf_path };
  }

  getEpisodeSummary(episodeId: string = EPISODE_ID): ClaimEpisodeSummary {
    const ep = this.db
      .prepare("SELECT * FROM episodes WHERE episode_id = ?")
      .get(episodeId) as Record<string, unknown> | undefined;
    if (!ep) {
      throw new HttpError(404, "EPISODE_NOT_FOUND", `Episode ${episodeId} not found.`);
    }

    const documents = this.loadDocuments(episodeId);
    const primaryDocs = documents.filter((d) => !d.isSupplement);
    const excludedDocuments = primaryDocs.filter(
      (d) => d.claimDisposition === "EXCLUDED_NON_EXPENSE"
    );
    const claimedOrLinkedDocs = primaryDocs.filter(
      (d) => d.claimDisposition !== "EXCLUDED_NON_EXPENSE"
    );

    // Group claimed & linked supporting documents by expenseId
    const expenseBuckets = new Map<string, ClaimDocumentRecord[]>();
    for (const doc of claimedOrLinkedDocs) {
      const key = doc.expenseId ?? `exp_${doc.documentId}`;
      const list = expenseBuckets.get(key) ?? [];
      list.push(doc);
      expenseBuckets.set(key, list);
    }

    const expenses: ClaimExpenseItem[] = [];
    const blockers: ClaimEpisodeSummary["blockers"] = [];
    const clinicRequestSlips: ClinicRequestSlip[] = [];

    for (const [expenseId, docs] of expenseBuckets.entries()) {
      const claimedDocs = docs.filter((d) => d.claimDisposition === "CLAIMED_EXPENSE");
      const itemizedDoc = claimedDocs.find((d) => d.role === "ITEMIZED_INVOICE");
      const slipOnlyDoc = claimedDocs.find((d) => d.role === "PAYMENT_SLIP_ONLY");
      const primary = itemizedDoc ?? claimedDocs[0] ?? docs[0];

      // If only linked supporting docs ended up in an orphaned bucket, treat as Needs review
      if (claimedDocs.length === 0) {
        const orphanIssues = [
          "Supporting document is not attached to a valid claimed expense"
        ];
        blockers.push({
          code: "NEEDS_REVIEW_DOCUMENT",
          documentId: primary.documentId,
          expenseId,
          missingFields: orphanIssues,
          message: `${primary.filename}: ${orphanIssues.join("; ")}.`
        });
        expenses.push({
          expenseId,
          episodeId,
          visitDate: primary.visitDate ?? "Missing date",
          provider: primary.provider,
          currency: primary.currency,
          amount: 0,
          eurEstimate: 0,
          status: "NEEDS_REVIEW",
          supportingDocumentIds: docs.map((d) => d.documentId),
          lineItems: [],
          missingReason: orphanIssues.join("; "),
          missingFields: orphanIssues
        });
        continue;
      }

      // Check if this expense bucket is exclusively a dismissed duplicate
      if (
        claimedDocs.every(
          (d) => d.suspectedDuplicateOfId && d.duplicateResolution === "DISMISSED_DUPLICATE"
        )
      ) {
        expenses.push({
          expenseId,
          episodeId,
          visitDate: primary.visitDate ?? "Missing date",
          provider: primary.provider,
          currency: primary.currency,
          amount: primary.amount,
          eurEstimate: convertToEurEstimate(primary.amount, primary.currency),
          status: "DISMISSED_DUPLICATE",
          supportingDocumentIds: docs.map((d) => d.documentId),
          lineItems: primary.lineItems,
          missingReason: null,
          missingFields: []
        });
        continue;
      }

      // Check unresolved duplicate
      for (const d of claimedDocs) {
        if (d.suspectedDuplicateOfId && d.duplicateResolution === "PENDING") {
          blockers.push({
            code: "UNRESOLVED_DUPLICATE",
            documentId: d.documentId,
            expenseId,
            message: `Confirm whether ${d.filename} is a re-scan duplicate or a separate expense before submitting.`
          });
        }
      }

      // Check missing itemized invoice on payment slip
      if (!itemizedDoc && slipOnlyDoc) {
        const missingReason =
          "Only a card payment slip is attached. Attach the clinic's itemized invoice (Factura Electrónica detallada) showing individual services and diagnosis before normal submission.";
        blockers.push({
          code: "MISSING_ITEMIZED_INVOICE",
          documentId: slipOnlyDoc.documentId,
          expenseId,
          missingFields: ["Itemized service breakdown", "Diagnosis / clinical note"],
          message: `${slipOnlyDoc.provider} (${slipOnlyDoc.visitDate ?? "date missing"}): payment slip lacks an itemized invoice.`
        });

        const amountFormatted = formatMoney(slipOnlyDoc.amount, slipOnlyDoc.currency);
        clinicRequestSlips.push({
          expenseId,
          memberName: String(ep.member_name),
          provider: slipOnlyDoc.provider,
          visitDate: slipOnlyDoc.visitDate ?? "Date to confirm",
          amountFormatted,
          englishText: [
            `Request for Itemized Medical Invoice (Copy / Print for Clinic Billing)`,
            `Patient: ${String(ep.member_name)}`,
            `Provider: ${slipOnlyDoc.provider}`,
            `Visit Date: ${slipOnlyDoc.visitDate ?? "N/A"} · Amount Paid: ${amountFormatted}`,
            `Please issue an itemized invoice showing: (1) patient full name, (2) exact treatment date, (3) itemized breakdown of each service and individual charge, (4) diagnosis / ICD-10 code, and (5) clinic tax ID and physician signature.`
          ].join("\n"),
          spanishText: [
            `Solicitud de Factura Electrónica Detallada (Para Facturación de la Clínica)`,
            `Paciente: ${String(ep.member_name)}`,
            `Clínica / Proveedor: ${slipOnlyDoc.provider}`,
            `Fecha de atención: ${slipOnlyDoc.visitDate ?? "N/A"} · Valor pagado: ${amountFormatted}`,
            `Por favor emitir factura detallada (no solo comprobante de datáfono) con: (1) nombre completo del paciente, (2) fecha exacta de consulta, (3) detalle desglosado de cada servicio y su valor individual, (4) diagnóstico / código CIE-10 y (5) NIT de la clínica y firma del médico tratante.`
          ].join("\n")
        });

        expenses.push({
          expenseId,
          episodeId,
          visitDate: slipOnlyDoc.visitDate ?? "Missing date",
          provider: slipOnlyDoc.provider,
          currency: slipOnlyDoc.currency,
          amount: slipOnlyDoc.amount,
          eurEstimate: convertToEurEstimate(slipOnlyDoc.amount, slipOnlyDoc.currency),
          status: "MISSING_ITEMIZED_INVOICE",
          supportingDocumentIds: docs.map((d) => d.documentId),
          lineItems: [],
          missingReason,
          missingFields: ["Itemized invoice PDF", "Diagnosis / clinical note"]
        });
        continue;
      }

      // Server-side readiness check for unclassified files OR invoices missing required fields
      const candidate = itemizedDoc ?? primary;
      const readinessIssues = evaluateDocumentReadiness(candidate);
      if (readinessIssues.length > 0) {
        const isUnclassified =
          candidate.role === "UNCERTAIN" ||
          candidate.classificationConfidence === "UNCERTAIN" ||
          candidate.role !== "ITEMIZED_INVOICE";
        blockers.push({
          code: isUnclassified ? "NEEDS_REVIEW_DOCUMENT" : "INCOMPLETE_EXPENSE_FIELDS",
          documentId: candidate.documentId,
          expenseId,
          missingFields: readinessIssues,
          message: `${candidate.filename} needs review before submission: ${readinessIssues.join("; ")}.`
        });

        expenses.push({
          expenseId,
          episodeId,
          visitDate: candidate.visitDate ?? "Missing date",
          provider: candidate.provider,
          currency: candidate.currency,
          amount: 0,
          eurEstimate: 0,
          status: "NEEDS_REVIEW",
          supportingDocumentIds: docs.map((d) => d.documentId),
          lineItems: candidate.lineItems,
          missingReason: readinessIssues.join("; "),
          missingFields: readinessIssues
        });
        continue;
      }

      // Valid COMPLETE itemized invoice (linked supporting docs do NOT change amount!)
      expenses.push({
        expenseId,
        episodeId,
        visitDate: primary.visitDate!,
        provider: primary.provider,
        currency: primary.currency,
        amount: primary.amount,
        eurEstimate: convertToEurEstimate(primary.amount, primary.currency),
        status: "COMPLETE",
        supportingDocumentIds: docs.map((d) => d.documentId),
        lineItems: primary.lineItems,
        missingReason: null,
        missingFields: []
      });
    }

    expenses.sort((a, b) => a.visitDate.localeCompare(b.visitDate) || a.expenseId.localeCompare(b.expenseId));

    // Only COMPLETE and MISSING_ITEMIZED_INVOICE expenses contribute to claimed totals;
    // NEEDS_REVIEW, DISMISSED_DUPLICATE, and EXCLUDED_NON_EXPENSE contribute 0!
    const countableExpenses = expenses.filter(
      (e) => e.status === "COMPLETE" || e.status === "MISSING_ITEMIZED_INVOICE"
    );
    const totalActiveCop = countableExpenses
      .filter((e) => e.currency === "COP")
      .reduce((acc, e) => acc + e.amount, 0);
    const totalActiveEurEstimate =
      Math.round(countableExpenses.reduce((acc, e) => acc + e.eurEstimate, 0) * 100) / 100;
    const distinctVisitDates = [
      ...new Set(
        countableExpenses
          .map((e) => e.visitDate)
          .filter((d) => parseIsoDay(d) !== null)
      )
    ].sort();

    const packetRow = this.db
      .prepare("SELECT * FROM mock_insurer_submissions WHERE episode_id = ? ORDER BY version ASC LIMIT 1")
      .get(episodeId) as Record<string, unknown> | undefined;

    const originalPacket: MockInsurerPacket | null = packetRow
      ? {
          packetId: String(packetRow.packet_id),
          episodeId: String(packetRow.episode_id),
          submissionType: String(packetRow.submission_type) as MockInsurerPacket["submissionType"],
          version: Number(packetRow.version),
          packetHash: String(packetRow.packet_hash),
          submittedAt: String(packetRow.submitted_at),
          documentCount: Number(packetRow.document_count),
          expenseCount: Number(packetRow.expense_count),
          totalCop: Number(packetRow.total_cop),
          totalEurEstimate: Number(packetRow.total_eur_estimate),
          reviewPathReason: packetRow.review_path_reason ? String(packetRow.review_path_reason) : null,
          snapshotJson: String(packetRow.snapshot_json)
        }
      : null;

    const infoRequests = (
      this.db
        .prepare("SELECT * FROM insurer_info_requests WHERE episode_id = ? ORDER BY requested_at ASC")
        .all(episodeId) as Record<string, unknown>[]
    ).map((r) => ({
      requestId: String(r.request_id),
      episodeId: String(r.episode_id),
      expectedRole: String(r.expected_role ?? "LAB_RESULTS") as DocumentRole,
      requestedItem: String(r.requested_item),
      reason: String(r.reason),
      requestedAt: String(r.requested_at),
      status: String(r.status) as InsurerInfoRequest["status"],
      pendingReviewFilename: r.pending_review_filename ? String(r.pending_review_filename) : null,
      pendingReviewNote: r.pending_review_note ? String(r.pending_review_note) : null,
      fulfilledByDocumentId: r.fulfilled_by_document_id ? String(r.fulfilled_by_document_id) : null,
      fulfilledAt: r.fulfilled_at ? String(r.fulfilled_at) : null
    }));

    const supplements = (
      this.db
        .prepare("SELECT * FROM packet_supplements WHERE episode_id = ? ORDER BY supplement_seq ASC")
        .all(episodeId) as Record<string, unknown>[]
    ).map((r) => ({
      supplementId: String(r.supplement_id),
      packetId: String(r.packet_id),
      episodeId: String(r.episode_id),
      supplementSeq: Number(r.supplement_seq),
      requestId: r.request_id ? String(r.request_id) : null,
      addedDocumentId: String(r.added_document_id),
      addedFilename: String(r.added_filename),
      supplementHash: String(r.supplement_hash),
      originalPacketHashUnchanged: String(r.original_packet_hash_unchanged),
      diffSummary: String(r.diff_summary),
      submittedAt: String(r.submitted_at)
    }));

    const hasReviewPathTrigger = blockers.some(
      (b) =>
        b.code === "MISSING_ITEMIZED_INVOICE" ||
        b.code === "NEEDS_REVIEW_DOCUMENT" ||
        b.code === "INCOMPLETE_EXPENSE_FIELDS"
    );

    return {
      episodeId,
      memberId: String(ep.member_id),
      memberName: String(ep.member_name),
      title: String(ep.title),
      city: String(ep.city),
      country: String(ep.country),
      status: String(ep.status) as ClaimEpisodeSummary["status"],
      draftSavedAt: ep.draft_saved_at ? String(ep.draft_saved_at) : null,
      memberNote: String(ep.member_note ?? ""),
      documents,
      excludedDocuments,
      expenses,
      blockers,
      canSubmitNormal: blockers.length === 0 && originalPacket === null,
      hasUnavailablePaperworkReviewPath: hasReviewPathTrigger && originalPacket === null,
      clinicRequestSlips,
      infoRequests,
      originalPacket,
      supplements,
      totalActiveCop,
      totalActiveEurEstimate,
      distinctVisitDates
    };
  }

  correctDocumentExtraction(
    documentId: string,
    patch: {
      provider?: string;
      visitDate?: string | null;
      invoiceNumber?: string | null;
      currency?: CurrencyCode;
      amount?: number;
      lineItems?: ExtractedLineItem[];
      diagnosis?: string | null;
      role?: DocumentRole;
    }
  ): ClaimEpisodeSummary {
    return this.withTx(() => {
      const existing = this.db
        .prepare("SELECT * FROM episode_documents WHERE document_id = ?")
        .get(documentId) as Record<string, unknown> | undefined;
      if (!existing) {
        throw new HttpError(404, "DOCUMENT_NOT_FOUND", `Document ${documentId} not found.`);
      }
      const episodeId = String(existing.episode_id);
      const alreadySubmitted = this.db
        .prepare("SELECT 1 FROM mock_insurer_submissions WHERE episode_id = ?")
        .get(episodeId);
      if (alreadySubmitted && Number(existing.is_supplement) === 0) {
        throw new HttpError(
          409,
          "ORIGINAL_PACKET_IMMUTABLE",
          "Original submitted documents are immutable. Attach a versioned supplement instead."
        );
      }

      const nextProvider = patch.provider !== undefined ? patch.provider.trim() : String(existing.provider);
      const nextVisitDate = patch.visitDate !== undefined ? patch.visitDate : (existing.visit_date ? String(existing.visit_date) : null);
      const nextInvoiceNum =
        patch.invoiceNumber !== undefined
          ? patch.invoiceNumber
          : existing.invoice_number
            ? String(existing.invoice_number)
            : null;
      const nextCurrency = patch.currency ?? (String(existing.currency) as CurrencyCode);
      const nextAmount = patch.amount !== undefined ? Number(patch.amount) : Number(existing.amount);
      const nextLineItems =
        patch.lineItems !== undefined
          ? patch.lineItems
          : (JSON.parse(String(existing.line_items_json)) as ExtractedLineItem[]);
      const nextDiagnosis =
        patch.diagnosis !== undefined
          ? patch.diagnosis
          : existing.diagnosis
            ? String(existing.diagnosis)
            : null;
      const nextRole = patch.role ?? (String(existing.role) as DocumentRole);
      const nextConfidence =
        patch.role === "ITEMIZED_INVOICE"
          ? "HIGH"
          : String(existing.classification_confidence ?? "HIGH");
      const nextReason =
        patch.role === "ITEMIZED_INVOICE"
          ? "Verified and corrected by member as an itemized invoice."
          : String(existing.classification_reason ?? "");

      if (!nextProvider) {
        throw new HttpError(400, "INVALID_PROVIDER", "Provider name cannot be empty.");
      }
      if (!Number.isFinite(nextAmount) || nextAmount < 0) {
        throw new HttpError(400, "INVALID_AMOUNT", "Amount must be a non-negative number.");
      }

      this.db
        .prepare(
          `UPDATE episode_documents
           SET provider = ?, visit_date = ?, invoice_number = ?, currency = ?, amount = ?,
               line_items_json = ?, diagnosis = ?, role = ?, classification_confidence = ?,
               classification_reason = ?, edited_by_member = 1, edited_at = ?
           WHERE document_id = ?`
        )
        .run(
          nextProvider,
          nextVisitDate,
          nextInvoiceNum,
          nextCurrency,
          nextAmount,
          JSON.stringify(nextLineItems),
          nextDiagnosis,
          nextRole,
          nextConfidence,
          nextReason,
          nowIso(),
          documentId
        );

      return this.getEpisodeSummary(episodeId);
    });
  }

  updateDocumentDisposition(
    documentId: string,
    opts: {
      disposition: ClaimDisposition;
      targetExpenseId?: string | null;
      note?: string;
    }
  ): ClaimEpisodeSummary {
    return this.withTx(() => {
      const existing = this.db
        .prepare("SELECT * FROM episode_documents WHERE document_id = ?")
        .get(documentId) as Record<string, unknown> | undefined;
      if (!existing) {
        throw new HttpError(404, "DOCUMENT_NOT_FOUND", `Document ${documentId} not found.`);
      }
      const episodeId = String(existing.episode_id);
      const alreadySubmitted = this.db
        .prepare("SELECT 1 FROM mock_insurer_submissions WHERE episode_id = ?")
        .get(episodeId);
      if (alreadySubmitted) {
        throw new HttpError(
          409,
          "ORIGINAL_PACKET_IMMUTABLE",
          "Original submitted packet is immutable."
        );
      }
      if (Number(existing.is_supplement) === 1) {
        throw new HttpError(400, "CANNOT_CHANGE_SUPPLEMENT", "Supplements cannot change draft disposition.");
      }

      if (opts.disposition === "EXCLUDED_NON_EXPENSE") {
        this.db
          .prepare(
            `UPDATE episode_documents
             SET claim_disposition = 'EXCLUDED_NON_EXPENSE', disposition_note = ?
             WHERE document_id = ?`
          )
          .run(
            opts.note?.trim() || "Explicitly removed from claimed expenses by member (file retained for reference).",
            documentId
          );
      } else if (opts.disposition === "LINKED_SUPPORTING_DOC") {
        const targetId = opts.targetExpenseId?.trim();
        if (!targetId) {
          throw new HttpError(400, "TARGET_EXPENSE_REQUIRED", "Select a valid expense to link this supporting document to.");
        }
        const summary = this.getEpisodeSummary(episodeId);
        const targetExpense = summary.expenses.find(
          (e) => e.expenseId === targetId && e.status === "COMPLETE"
        );
        if (!targetExpense) {
          throw new HttpError(
            400,
            "INVALID_TARGET_EXPENSE",
            `Target expense ${targetId} must be a valid COMPLETE expense.`
          );
        }
        if (targetExpense.supportingDocumentIds.includes(documentId) && String(existing.expense_id) === targetId && String(existing.claim_disposition) === "CLAIMED_EXPENSE") {
          throw new HttpError(400, "CANNOT_SELF_LINK", "Cannot link a document to its own expense.");
        }
        this.db
          .prepare(
            `UPDATE episode_documents
             SET claim_disposition = 'LINKED_SUPPORTING_DOC', expense_id = ?, disposition_note = ?
             WHERE document_id = ?`
          )
          .run(
            targetId,
            opts.note?.trim() || `Linked as supporting document for ${targetExpense.provider} (${targetExpense.visitDate}) without altering claimed total.`,
            documentId
          );
      } else if (opts.disposition === "CLAIMED_EXPENSE") {
        this.db
          .prepare(
            `UPDATE episode_documents
             SET claim_disposition = 'CLAIMED_EXPENSE', expense_id = ?, disposition_note = NULL
             WHERE document_id = ?`
          )
          .run(`exp_${documentId}`, documentId);
      } else {
        throw new HttpError(400, "INVALID_DISPOSITION", "Unsupported document disposition.");
      }

      this.db
        .prepare("UPDATE episodes SET draft_saved_at = ? WHERE episode_id = ?")
        .run(nowIso(), episodeId);

      return this.getEpisodeSummary(episodeId);
    });
  }

  resolveDuplicate(
    documentId: string,
    resolution: DuplicateResolution,
    note?: string
  ): ClaimEpisodeSummary {
    return this.withTx(() => {
      const existing = this.db
        .prepare("SELECT episode_id, suspected_duplicate_of_id FROM episode_documents WHERE document_id = ?")
        .get(documentId) as { episode_id: string; suspected_duplicate_of_id: string | null } | undefined;
      if (!existing) {
        throw new HttpError(404, "DOCUMENT_NOT_FOUND", `Document ${documentId} not found.`);
      }
      if (!existing.suspected_duplicate_of_id) {
        throw new HttpError(400, "NOT_A_DUPLICATE_FLAG", "This document is not flagged as a suspected duplicate.");
      }
      if (!["DISMISSED_DUPLICATE", "KEPT_SEPARATE", "PENDING"].includes(resolution)) {
        throw new HttpError(400, "INVALID_RESOLUTION", "Invalid duplicate resolution.");
      }

      const alreadySubmitted = this.db
        .prepare("SELECT 1 FROM mock_insurer_submissions WHERE episode_id = ?")
        .get(existing.episode_id);
      if (alreadySubmitted) {
        throw new HttpError(409, "ORIGINAL_PACKET_IMMUTABLE", "Original submitted packet is immutable.");
      }

      this.db
        .prepare(
          `UPDATE episode_documents
           SET duplicate_resolution = ?, duplicate_resolution_note = ?
           WHERE document_id = ?`
        )
        .run(resolution, note?.trim() ?? null, documentId);

      return this.getEpisodeSummary(existing.episode_id);
    });
  }

  saveDraft(episodeId: string, memberNote: string): ClaimEpisodeSummary {
    return this.withTx(() => {
      const exists = this.db.prepare("SELECT 1 FROM episodes WHERE episode_id = ?").get(episodeId);
      if (!exists) {
        throw new HttpError(404, "EPISODE_NOT_FOUND", `Episode ${episodeId} not found.`);
      }
      this.db
        .prepare("UPDATE episodes SET member_note = ?, draft_saved_at = ? WHERE episode_id = ?")
        .run(memberNote, nowIso(), episodeId);
      return this.getEpisodeSummary(episodeId);
    });
  }

  attachInvoiceToDraft(
    episodeId: string,
    opts: {
      fixtureFilename?: string;
      uploadedFilename?: string;
      base64Pdf?: string;
      linkToExpenseId?: string | null;
      replaceDocumentId?: string | null;
    }
  ): {
    episode: ClaimEpisodeSummary;
    uploadOutcome: UploadOutcome;
    documentId: string;
    message: string;
  } {
    return this.withTx(() => {
      const alreadySubmitted = this.db
        .prepare("SELECT 1 FROM mock_insurer_submissions WHERE episode_id = ?")
        .get(episodeId);
      if (alreadySubmitted) {
        throw new HttpError(
          409,
          "ORIGINAL_PACKET_IMMUTABLE",
          "Original case packet is already submitted and immutable. Use the supplemental upload flow instead."
        );
      }

      let filename: string;
      let rawBuf: Buffer;
      let fixtureSourcePath: string | null = null;
      if (opts.base64Pdf && opts.uploadedFilename) {
        const safeName = path.basename(opts.uploadedFilename).replace(/[^a-zA-Z0-9._-]/g, "_");
        filename = safeName.endsWith(".pdf") ? safeName : `${safeName}.pdf`;
        rawBuf = Buffer.from(opts.base64Pdf, "base64");
      } else {
        filename = path.basename(opts.fixtureFilename ?? MISSING_ITEMIZED_FIXTURE_PDF);
        fixtureSourcePath = path.join(this.fixturesDir, filename);
        if (!fs.existsSync(fixtureSourcePath)) {
          throw new HttpError(404, "FIXTURE_NOT_FOUND", `Fixture PDF ${filename} not found.`);
        }
        rawBuf = fs.readFileSync(fixtureSourcePath);
      }

      // Deduplicate strictly by content identity (SHA-256 of PDF bytes), NEVER by filename!
      const contentSha256 = crypto.createHash("sha256").update(rawBuf).digest("hex");
      const existingByHash = this.db
        .prepare(
          "SELECT document_id, filename FROM episode_documents WHERE episode_id = ? AND sha256 = ? AND is_supplement = 0"
        )
        .get(episodeId, contentSha256) as { document_id: string; filename: string } | undefined;

      if (existingByHash) {
        const renameNote =
          existingByHash.filename !== filename
            ? ` (originally uploaded as ${existingByHash.filename})`
            : "";
        return {
          episode: this.getEpisodeSummary(episodeId),
          uploadOutcome: "DEDUPED_IDENTICAL_BYTES",
          documentId: existingByHash.document_id,
          message: `Skipped duplicate upload: ${filename} has identical file bytes (SHA-256 ${contentSha256.slice(0, 12)}) to existing document ${existingByHash.document_id}${renameNote}. Kept 1 copy.`
        };
      }

      const docId = `doc_att_${crypto.randomBytes(4).toString("hex")}`;
      let pdfPath: string;
      if (fixtureSourcePath) {
        pdfPath = fixtureSourcePath;
      } else {
        pdfPath = path.join(this.uploadsDir, `${Date.now()}_${docId}_${filename}`);
        fs.writeFileSync(pdfPath, rawBuf);
      }

      const inserted = this.insertParsedPdfTx(episodeId, {
        documentId: docId,
        filename,
        pdfPath,
        uploadedAt: nowIso(),
        isSupplement: false,
        supplementSeq: null,
        linkToExpenseId: opts.linkToExpenseId
      });

      if (opts.replaceDocumentId) {
        this.db
          .prepare(
            `UPDATE episode_documents
             SET claim_disposition = 'EXCLUDED_NON_EXPENSE', disposition_note = ?
             WHERE document_id = ? AND episode_id = ?`
          )
          .run(`Replaced by ${filename} (${inserted.documentId})`, opts.replaceDocumentId, episodeId);
      }

      this.db
        .prepare("UPDATE episodes SET draft_saved_at = ? WHERE episode_id = ?")
        .run(nowIso(), episodeId);

      const sameNameCount = (
        this.db
          .prepare(
            "SELECT COUNT(*) AS c FROM episode_documents WHERE episode_id = ? AND filename = ? AND is_supplement = 0"
          )
          .get(episodeId, filename) as { c: number }
      ).c;

      const distinctNameNote =
        sameNameCount > 1
          ? ` Stored alongside another file named ${filename} because their PDF bytes differ (distinct ID ${inserted.documentId}).`
          : "";

      return {
        episode: this.getEpisodeSummary(episodeId),
        uploadOutcome: "ADDED",
        documentId: inserted.documentId,
        message: `Uploaded and parsed ${filename} (ID ${inserted.documentId}, SHA-256 ${inserted.sha256.slice(0, 12)}).${distinctNameNote}`
      };
    });
  }

  submitEpisodeNormal(episodeId: string): {
    episode: ClaimEpisodeSummary;
    packet: MockInsurerPacket;
    idempotentReplay: boolean;
  } {
    return this.withTx(() => {
      const summary = this.getEpisodeSummary(episodeId);

      // Idempotency guard: repeated clicks MUST NOT create a second packet!
      if (summary.originalPacket) {
        return {
          episode: summary,
          packet: summary.originalPacket,
          idempotentReplay: true
        };
      }

      if (summary.blockers.length > 0) {
        throw new HttpError(
          409,
          "SUBMISSION_BLOCKED",
          `Normal mock submission blocked (${summary.blockers.length} unresolved blocker${summary.blockers.length === 1 ? "" : "s"}). Zero packets were sent.`,
          { blockers: summary.blockers }
        );
      }

      const activeExpenses = summary.expenses.filter((e) => e.status === "COMPLETE");
      const activeDocIds = new Set(activeExpenses.flatMap((e) => e.supportingDocumentIds));
      const submittedDocs = summary.documents.filter((d) => !d.isSupplement && activeDocIds.has(d.documentId));

      const immutableSnapshot = {
        schema: "genki-prototype-episode-packet-v1",
        episodeId,
        memberId: summary.memberId,
        memberName: summary.memberName,
        title: summary.title,
        distinctVisitDates: summary.distinctVisitDates,
        totalCop: summary.totalActiveCop,
        totalEurEstimate: summary.totalActiveEurEstimate,
        expenses: activeExpenses,
        documents: submittedDocs.map((d) => ({
          documentId: d.documentId,
          filename: d.filename,
          sha256: d.sha256,
          role: d.role,
          provider: d.provider,
          visitDate: d.visitDate,
          invoiceNumber: d.invoiceNumber,
          currency: d.currency,
          amount: d.amount,
          lineItems: d.lineItems,
          diagnosis: d.diagnosis,
          editedByMember: d.editedByMember
        }))
      };

      const snapshotJson = JSON.stringify(immutableSnapshot);
      const packetHash = sha256Hex(snapshotJson).slice(0, 24);
      const packetId = `pkt_${episodeId}_v1`;
      const submittedAt = nowIso();

      this.db
        .prepare(
          `INSERT INTO mock_insurer_submissions (
            packet_id, episode_id, submission_type, version, packet_hash, submitted_at,
            document_count, expense_count, total_cop, total_eur_estimate, review_path_reason, snapshot_json
          ) VALUES (?, ?, 'STANDARD_IMMUTABLE', 1, ?, ?, ?, ?, ?, ?, NULL, ?)`
        )
        .run(
          packetId,
          episodeId,
          packetHash,
          submittedAt,
          submittedDocs.length,
          activeExpenses.length,
          summary.totalActiveCop,
          summary.totalActiveEurEstimate,
          snapshotJson
        );

      this.db
        .prepare("UPDATE episodes SET status = 'SUBMITTED', draft_saved_at = ? WHERE episode_id = ?")
        .run(submittedAt, episodeId);

      const updated = this.getEpisodeSummary(episodeId);
      return {
        episode: updated,
        packet: updated.originalPacket!,
        idempotentReplay: false
      };
    });
  }

  submitManualReviewPath(
    episodeId: string,
    reason: string
  ): {
    episode: ClaimEpisodeSummary;
    packet: MockInsurerPacket;
    idempotentReplay: boolean;
  } {
    return this.withTx(() => {
      const summary = this.getEpisodeSummary(episodeId);
      if (summary.originalPacket) {
        return {
          episode: summary,
          packet: summary.originalPacket,
          idempotentReplay: true
        };
      }

      const unresolvedDup = summary.blockers.find((b) => b.code === "UNRESOLVED_DUPLICATE");
      if (unresolvedDup) {
        throw new HttpError(
          409,
          "UNRESOLVED_DUPLICATE",
          "Resolve suspected duplicate documents first before using the unavailable-paperwork review path."
        );
      }

      const cleanedReason = reason.trim();
      if (cleanedReason.length < 12) {
        throw new HttpError(
          400,
          "REVIEW_REASON_REQUIRED",
          "Explain briefly why the itemized invoice is unavailable or ambiguous (at least 12 characters)."
        );
      }

      const activeExpenses = summary.expenses.filter((e) => e.status !== "DISMISSED_DUPLICATE");
      const activeDocIds = new Set(activeExpenses.flatMap((e) => e.supportingDocumentIds));
      const submittedDocs = summary.documents.filter((d) => !d.isSupplement && activeDocIds.has(d.documentId));

      const snapshotJson = JSON.stringify({
        schema: "genki-prototype-manual-review-v1",
        episodeId,
        reviewPathReason: cleanedReason,
        expenses: activeExpenses,
        documents: submittedDocs.map((d) => ({
          documentId: d.documentId,
          filename: d.filename,
          sha256: d.sha256,
          role: d.role
        }))
      });
      const packetHash = sha256Hex(snapshotJson).slice(0, 24);
      const packetId = `pkt_${episodeId}_review_v1`;
      const submittedAt = nowIso();

      this.db
        .prepare(
          `INSERT INTO mock_insurer_submissions (
            packet_id, episode_id, submission_type, version, packet_hash, submitted_at,
            document_count, expense_count, total_cop, total_eur_estimate, review_path_reason, snapshot_json
          ) VALUES (?, ?, 'MANUAL_REVIEW_PATH', 1, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          packetId,
          episodeId,
          packetHash,
          submittedAt,
          submittedDocs.length,
          activeExpenses.length,
          summary.totalActiveCop,
          summary.totalActiveEurEstimate,
          cleanedReason,
          snapshotJson
        );

      this.db
        .prepare("UPDATE episodes SET status = 'MANUAL_REVIEW_SUBMITTED', draft_saved_at = ? WHERE episode_id = ?")
        .run(submittedAt, episodeId);

      const updated = this.getEpisodeSummary(episodeId);
      return {
        episode: updated,
        packet: updated.originalPacket!,
        idempotentReplay: false
      };
    });
  }

  simulateInsurerLabRequest(episodeId: string): ClaimEpisodeSummary {
    return this.withTx(() => {
      const summary = this.getEpisodeSummary(episodeId);
      if (!summary.originalPacket) {
        throw new HttpError(
          409,
          "NOT_SUBMITTED",
          "Submit the initial episode packet before simulating a mock insurer follow-up request."
        );
      }

      const existingReq = this.db
        .prepare("SELECT request_id FROM insurer_info_requests WHERE episode_id = ? AND request_id = 'REQ-LAB-01'")
        .get(episodeId);
      if (existingReq) {
        return summary;
      }

      this.db
        .prepare(
          `INSERT INTO insurer_info_requests (
            request_id, episode_id, expected_role, requested_item, reason, requested_at, status,
            pending_review_filename, pending_review_note, fulfilled_by_document_id, fulfilled_at
          ) VALUES (?, ?, 'LAB_RESULTS', ?, ?, ?, 'OPEN', NULL, NULL, NULL, NULL)`
        )
        .run(
          "REQ-LAB-01",
          episodeId,
          "Pre-operative lab & inflammatory marker test results (Oct 25, 2026)",
          "Simulated insurer reviewer requested supporting diagnostic laboratory results tied to the Oct 24 orthopedic consult. Please attach only the lab results without resubmitting the full packet.",
          nowIso()
        );

      this.db
        .prepare("UPDATE episodes SET status = 'INFO_REQUESTED' WHERE episode_id = ?")
        .run(episodeId);

      return this.getEpisodeSummary(episodeId);
    });
  }

  attachVersionedSupplement(
    episodeId: string,
    opts: {
      fixtureFilename?: string;
      uploadedFilename?: string;
      base64Pdf?: string;
      requestId?: string | null;
    }
  ): {
    episode: ClaimEpisodeSummary;
    supplementOutcome: SupplementOutcome;
    documentId: string | null;
    message: string;
  } {
    return this.withTx(() => {
      const summary = this.getEpisodeSummary(episodeId);
      if (!summary.originalPacket) {
        throw new HttpError(
          409,
          "NOT_SUBMITTED",
          "Cannot attach a post-submission supplement before an original packet exists."
        );
      }

      let filename: string;
      let rawBuf: Buffer;
      let fixtureSourcePath: string | null = null;
      if (opts.base64Pdf && opts.uploadedFilename) {
        const safeName = path.basename(opts.uploadedFilename).replace(/[^a-zA-Z0-9._-]/g, "_");
        filename = safeName.endsWith(".pdf") ? safeName : `${safeName}.pdf`;
        rawBuf = Buffer.from(opts.base64Pdf, "base64");
      } else {
        filename = path.basename(opts.fixtureFilename ?? LAB_RESULTS_SUPPLEMENT_PDF);
        fixtureSourcePath = path.join(this.fixturesDir, filename);
        if (!fs.existsSync(fixtureSourcePath)) {
          throw new HttpError(404, "FIXTURE_NOT_FOUND", `Fixture PDF ${filename} not found.`);
        }
        rawBuf = fs.readFileSync(fixtureSourcePath);
      }

      const contentSha256 = crypto.createHash("sha256").update(rawBuf).digest("hex");

      // 1. Deduplicate strictly by content identity (SHA-256), even if filename changed
      const existingSuppByHash = this.db
        .prepare(
          "SELECT document_id, filename FROM episode_documents WHERE episode_id = ? AND sha256 = ? AND is_supplement = 1"
        )
        .get(episodeId, contentSha256) as { document_id: string; filename: string } | undefined;

      if (existingSuppByHash) {
        const renameNote =
          existingSuppByHash.filename !== filename
            ? ` (already attached as ${existingSuppByHash.filename})`
            : "";
        return {
          episode: summary,
          supplementOutcome: "DEDUPED_IDENTICAL_BYTES",
          documentId: existingSuppByHash.document_id,
          message: `Identical supplement bytes (SHA-256 ${contentSha256.slice(0, 12)}) already submitted${renameNote}. Kept 1 supplement; original Packet v1 hash unchanged.`
        };
      }

      // 2. Parse PDF and validate against open/pending insurer request BEFORE creating any supplement or fulfilling!
      const parsed = parseSyntheticInvoicePdf(rawBuf, filename);
      const targetRequest =
        (opts.requestId
          ? summary.infoRequests.find((r) => r.requestId === opts.requestId)
          : summary.infoRequests.find((r) => r.status === "OPEN" || r.status === "NEEDS_REVIEW")) ??
        null;

      if (targetRequest && targetRequest.status !== "FULFILLED") {
        if (targetRequest.expectedRole === "LAB_RESULTS") {
          if (parsed.role === "UNCERTAIN" || parsed.classificationConfidence === "UNCERTAIN") {
            // Uncertain classification -> show review state, create ZERO submitted supplements, do NOT fulfill!
            const note = `Uploaded file "${filename}" could not be reliably classified as laboratory results (${parsed.classificationReason}). Request ${targetRequest.requestId} is held in Needs Review with 0 supplements submitted; attach the verified laboratory report to fulfill it.`;
            this.db
              .prepare(
                `UPDATE insurer_info_requests
                 SET status = 'NEEDS_REVIEW', pending_review_filename = ?, pending_review_note = ?
                 WHERE request_id = ? AND episode_id = ?`
              )
              .run(filename, note, targetRequest.requestId, episodeId);

            return {
              episode: this.getEpisodeSummary(episodeId),
              supplementOutcome: "NEEDS_REVIEW",
              documentId: null,
              message: note
            };
          }

          if (parsed.role !== "LAB_RESULTS") {
            // Clearly wrong document type (e.g., PAYMENT_SLIP_ONLY or ITEMIZED_INVOICE) -> reject with 422, 0 supplements, leave request OPEN!
            throw new HttpError(
              422,
              "SUPPLEMENT_TYPE_MISMATCH",
              `Rejected supplement "${filename}": detected ${parsed.role.replace(/_/g, " ")} (${parsed.classificationReason}), but ${targetRequest.requestId} requires laboratory/test results. Request stays ${targetRequest.status} and 0 supplements were submitted.`,
              {
                detectedRole: parsed.role,
                expectedRole: targetRequest.expectedRole,
                requestId: targetRequest.requestId
              }
            );
          }
        }
      }

      const nextSeq = summary.supplements.length + 1;
      const docId = `doc_supp_${nextSeq}_${crypto.randomBytes(3).toString("hex")}`;
      const submittedAt = nowIso();
      let pdfPath: string;
      if (fixtureSourcePath) {
        pdfPath = fixtureSourcePath;
      } else {
        pdfPath = path.join(this.uploadsDir, `${Date.now()}_${docId}_${filename}`);
        fs.writeFileSync(pdfPath, rawBuf);
      }

      const doc = this.insertParsedPdfTx(episodeId, {
        documentId: docId,
        filename,
        pdfPath,
        uploadedAt: submittedAt,
        isSupplement: true,
        supplementSeq: nextSeq
      });

      const supplementPayload = {
        parentPacketId: summary.originalPacket.packetId,
        parentPacketHash: summary.originalPacket.packetHash,
        supplementSeq: nextSeq,
        addedDocumentId: doc.documentId,
        addedFilename: doc.filename,
        addedSha256: doc.sha256
      };
      const supplementHash = sha256Hex(supplementPayload).slice(0, 24);
      const requestId = targetRequest?.status !== "FULFILLED" ? targetRequest?.requestId ?? null : null;

      const diffSummary = `Added 1 supplemental document (${doc.filename}, SHA-256 ${doc.sha256.slice(0, 12)}). Original Packet v1 (${summary.originalPacket.documentCount} documents, hash ${summary.originalPacket.packetHash}) remained byte-for-byte unchanged.`;

      this.db
        .prepare(
          `INSERT INTO packet_supplements (
            supplement_id, packet_id, episode_id, supplement_seq, request_id,
            added_document_id, added_filename, supplement_hash,
            original_packet_hash_unchanged, diff_summary, submitted_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          `supp_${episodeId}_v${nextSeq}`,
          summary.originalPacket.packetId,
          episodeId,
          nextSeq,
          requestId,
          doc.documentId,
          doc.filename,
          supplementHash,
          summary.originalPacket.packetHash,
          diffSummary,
          submittedAt
        );

      if (requestId) {
        this.db
          .prepare(
            `UPDATE insurer_info_requests
             SET status = 'FULFILLED', pending_review_filename = NULL, pending_review_note = NULL,
                 fulfilled_by_document_id = ?, fulfilled_at = ?
             WHERE request_id = ? AND episode_id = ?`
          )
          .run(doc.documentId, submittedAt, requestId, episodeId);
      }

      this.db
        .prepare("UPDATE episodes SET status = 'SUPPLEMENT_ATTACHED' WHERE episode_id = ?")
        .run(episodeId);

      const updated = this.getEpisodeSummary(episodeId);
      return {
        episode: updated,
        supplementOutcome: "FULFILLED_ADDED",
        documentId: doc.documentId,
        message: `Attached ${doc.filename} as Versioned Supplement #${nextSeq}${requestId ? ` and fulfilled ${requestId}` : ""}. Original Packet v1 hash (${summary.originalPacket.packetHash}) remains unchanged.`
      };
    });
  }

  // -------------------------------------------------------------------------
  // Feature 2: Policy Transition Timeline
  // -------------------------------------------------------------------------

  private loadPeriods(memberId: string): MemberContractPeriod[] {
    const rows = this.db
      .prepare("SELECT * FROM member_contract_periods WHERE member_id = ? ORDER BY start_date ASC")
      .all(memberId) as Record<string, unknown>[];
    return rows.map((r) => ({
      periodId: String(r.period_id),
      memberId: String(r.member_id),
      product: String(r.product) as MemberContractPeriod["product"],
      tier: String(r.tier),
      policyVersionId: String(r.policy_version_id),
      status: String(r.status) as MemberContractPeriod["status"],
      startDate: String(r.start_date),
      endDate: r.end_date ? String(r.end_date) : null,
      autoRenews: Number(r.auto_renews) === 1,
      transitionNoticeDate: r.transition_notice_date ? String(r.transition_notice_date) : null,
      transitionSourceLabel: String(r.transition_source_label),
      confirmedAt: r.confirmed_at ? String(r.confirmed_at) : null,
      notes: String(r.notes)
    }));
  }

  getPolicyTimeline(): PolicyTimelinePayload {
    const versionMap = new Map(SEED_POLICY_VERSIONS.map((v) => [v.versionId, v]));

    const members: MemberPolicyProfile[] = SEED_POLICY_MEMBERS.map((m) => {
      const periods = this.loadPeriods(m.memberId);
      const detectedGaps = detectContractGaps(periods);
      const visitRows = this.db
        .prepare("SELECT * FROM member_policy_visits WHERE member_id = ? ORDER BY uploaded_at ASC, visit_id ASC")
        .all(m.memberId) as Record<string, unknown>[];

      const visits: MemberPolicyVisit[] = visitRows.map((r) => {
        const visitDate = r.visit_date ? String(r.visit_date) : null;
        const uploadedAt = String(r.uploaded_at);
        const conflictingDate = r.conflicting_date ? String(r.conflicting_date) : null;
        const ambiguousDateText = r.ambiguous_date_text ? String(r.ambiguous_date_text) : null;
        const linkedDocumentId = r.linked_document_id ? String(r.linked_document_id) : null;
        return {
          visitId: String(r.visit_id),
          memberId: m.memberId,
          title: String(r.title),
          provider: String(r.provider),
          visitDate,
          uploadedAt,
          conflictingDate,
          ambiguousDateText,
          documentRef: String(r.document_ref),
          linkedDocumentId,
          linkedDocumentUrl: linkedDocumentId
            ? `/api/documents/${encodeURIComponent(linkedDocumentId)}/pdf`
            : null,
          resolution: resolvePolicyVersionForVisit(periods, versionMap, {
            visitDate,
            uploadedAt,
            conflictingDate,
            ambiguousDateText
          })
        };
      });

      return {
        memberId: m.memberId,
        name: m.name,
        nationality: m.nationality,
        roleDescription: m.roleDescription,
        renewalAnniversaryLabel: m.renewalAnniversaryLabel,
        nativeTerms2026EffectiveDate: m.nativeTerms2026EffectiveDate,
        periods,
        detectedGaps,
        visits
      };
    });

    const sofiaPeriods = this.loadPeriods("mem_sofia");
    const lukasPeriods = this.loadPeriods("mem_lukas");
    const sofiaNov10 = resolvePolicyVersionForVisit(sofiaPeriods, versionMap, {
      visitDate: "2026-11-10"
    });
    const lukasNov10 = resolvePolicyVersionForVisit(lukasPeriods, versionMap, {
      visitDate: "2026-11-10"
    });

    const claimDocuments: LinkedClaimDocumentSummary[] = this.loadDocuments(EPISODE_ID).map((d) => ({
      documentId: d.documentId,
      filename: d.filename,
      provider: d.provider,
      visitDate: d.visitDate,
      extractedVisitDate: d.extractedVisitDate,
      uploadedAt: d.uploadedAt.slice(0, 10),
      role: d.role,
      isSupplement: d.isSupplement,
      pdfUrl: `/api/documents/${encodeURIComponent(d.documentId)}/pdf`,
      expenseId: d.expenseId
    }));

    return {
      versions: SEED_POLICY_VERSIONS,
      members,
      claimDocuments,
      comparison: {
        termsLaunchDate: "2026-09-24",
        termsLabel: "September 1, 2026 Genki Native Terms (launched late September 2026)",
        members: [
          {
            memberId: "mem_sofia",
            name: "Sofia Morales",
            effectiveDate: "2026-11-01",
            activeOnNov10_2026: sofiaNov10.policyVersionId ?? "Unknown"
          },
          {
            memberId: "mem_lukas",
            name: "Lukas Weber",
            effectiveDate: "2027-08-15",
            activeOnNov10_2026: lukasNov10.policyVersionId ?? "Unknown"
          }
        ]
      }
    };
  }

  addPolicyVisit(
    memberId: string,
    input: {
      title?: string;
      provider?: string;
      visitDate?: string | null;
      uploadedAt?: string;
      conflictingDate?: string | null;
      ambiguousDateText?: string | null;
      documentRef?: string;
      linkedDocumentId?: string | null;
    }
  ): { timeline: PolicyTimelinePayload; visit: MemberPolicyVisit } {
    return this.withTx(() => {
      const validMember = SEED_POLICY_MEMBERS.some((m) => m.memberId === memberId);
      if (!validMember) {
        throw new HttpError(404, "MEMBER_NOT_FOUND", `Member ${memberId} not found.`);
      }

      let title = input.title?.trim() || "Uploaded Visit Invoice";
      let provider = input.provider?.trim() || "Clinic Record";
      let visitDate =
        input.visitDate && input.visitDate.trim() ? input.visitDate.trim() : null;
      let uploadedAt = input.uploadedAt?.trim() || nowIso().slice(0, 10);
      let conflictingDate =
        input.conflictingDate && input.conflictingDate.trim()
          ? input.conflictingDate.trim()
          : null;
      const ambiguousDateText =
        input.ambiguousDateText && input.ambiguousDateText.trim()
          ? input.ambiguousDateText.trim()
          : null;
      let documentRef = input.documentRef?.trim() || "uploaded_invoice.pdf";
      let linkedDocumentId: string | null = null;

      if (input.linkedDocumentId) {
        const ownsEpisode = this.db.prepare(
          "SELECT 1 FROM episodes WHERE episode_id = ? AND member_id = ?"
        ).get(EPISODE_ID, memberId);
        if (!ownsEpisode) {
          throw new HttpError(409, "MEMBER_MISMATCH", "Choose a document from this member’s own episode.");
        }
        const linked = this.loadDocuments(EPISODE_ID).find(
          (d) => d.documentId === input.linkedDocumentId
        );
        if (!linked) {
          throw new HttpError(
            404,
            "LINKED_DOCUMENT_NOT_FOUND",
            `Claims document ${input.linkedDocumentId} not found.`
          );
        }
        linkedDocumentId = linked.documentId;
        documentRef = linked.filename;
        provider = linked.provider;
        visitDate = linked.visitDate;
        uploadedAt = input.uploadedAt?.trim() || linked.uploadedAt.slice(0, 10);
        if (!input.title?.trim()) {
          title = `Linked Claims PDF · ${linked.provider}`;
        }

        // Auto-detect contradicting evidence on the linked Claims PDF:
        // (1) Member-edited visit date conflicts with PDF's original extracted visit date
        if (
          !conflictingDate &&
          linked.extractedVisitDate &&
          linked.visitDate &&
          linked.extractedVisitDate !== linked.visitDate
        ) {
          conflictingDate = linked.extractedVisitDate;
        }
        // (2) Another supporting document on the same expense carries a different visit date
        if (!conflictingDate && linked.expenseId && linked.visitDate) {
          const siblingConflict = this.loadDocuments(EPISODE_ID).find(
            (other) =>
              other.documentId !== linked.documentId &&
              other.expenseId === linked.expenseId &&
              other.visitDate &&
              other.visitDate !== linked.visitDate
          );
          if (siblingConflict?.visitDate) {
            conflictingDate = siblingConflict.visitDate;
          }
        }
      }

      const visitId = `pv_${crypto.randomBytes(4).toString("hex")}`;
      this.db
        .prepare(
          `INSERT INTO member_policy_visits (
            visit_id, member_id, title, provider, visit_date, uploaded_at,
            conflicting_date, ambiguous_date_text, document_ref, linked_document_id
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          visitId,
          memberId,
          title,
          provider,
          visitDate,
          uploadedAt,
          conflictingDate,
          ambiguousDateText,
          documentRef,
          linkedDocumentId
        );

      const timeline = this.getPolicyTimeline();
      const member = timeline.members.find((m) => m.memberId === memberId)!;
      const visit = member.visits.find((v) => v.visitId === visitId)!;
      return { timeline, visit };
    });
  }

  confirmPendingContract(memberId: string, confirmedStartDate?: string): PolicyTimelinePayload {
    return this.withTx(() => {
      const pending = this.db
        .prepare(
          "SELECT * FROM member_contract_periods WHERE member_id = ? AND status = 'PENDING_CONFIRMATION' LIMIT 1"
        )
        .get(memberId) as Record<string, unknown> | undefined;
      if (!pending) {
        return this.getPolicyTimeline();
      }
      const nextStart = confirmedStartDate?.trim() || String(pending.start_date);
      if (parseIsoDay(nextStart) === null) {
        throw new HttpError(400, "INVALID_START_DATE", "Use a valid calendar date for the start.");
      }
      this.db
        .prepare(
          `UPDATE member_contract_periods
           SET status = 'CONFIRMED', start_date = ?, confirmed_at = ?,
               notes = ?
           WHERE period_id = ?`
        )
        .run(
          nextStart,
          nowIso(),
          `Mock insurer confirmed effective start on ${nextStart}. Contract is now active from ${nextStart}.`,
          String(pending.period_id)
        );
      return this.getPolicyTimeline();
    });
  }

  runPolicyEvalSuite(): PolicyEvalSuiteResult {
    return runPolicyEvalSuite(SEED_POLICY_VERSIONS, {
      sofia: SEED_CONTRACT_PERIODS.filter((p) => p.memberId === "mem_sofia"),
      lukas: SEED_CONTRACT_PERIODS.filter((p) => p.memberId === "mem_lukas"),
      elena: SEED_CONTRACT_PERIODS.filter((p) => p.memberId === "mem_elena")
    });
  }

  // -------------------------------------------------------------------------
  // Feature 3: Hospital Payment Handoff Tracker (Append-Only Event Log)
  // -------------------------------------------------------------------------

  getHandoffState(): HandoffProjectedState {
    const rows = this.db
      .prepare("SELECT * FROM handoff_events ORDER BY seq ASC")
      .all() as Record<string, unknown>[];

    const rawEvents: RawHandoffEventRow[] = rows.map((r) => ({
      seq: Number(r.seq),
      eventId: String(r.event_id),
      caseRef: String(r.case_ref),
      guaranteeRef: String(r.guarantee_ref),
      sourceParty: String(r.source_party) as HandoffParty,
      eventType: String(r.event_type) as HandoffEventType,
      statusLabel: String(r.status_label),
      detail: String(r.detail),
      eventTime: String(r.event_time),
      receiptTime: String(r.receipt_time),
      sourceRevision: Number(r.source_revision),
      isSimulatedPartner: Number(r.is_simulated_partner) === 1
    }));

    return projectHandoffState(SEED_HANDOFF_META, rawEvents);
  }

  appendHandoffEvent(input: {
    eventId: string;
    sourceParty: HandoffParty;
    eventType: HandoffEventType;
    statusLabel: string;
    detail: string;
    eventTime: string;
    sourceRevision: number;
    isSimulatedPartner?: boolean;
  }): { state: HandoffProjectedState; appendedSeq: number } {
    return this.withTx(() => {
      // Deterministic simulated receipt clock: always after the event's own timestamp
      // and strictly monotonic with delivery order in the append-only log.
      const eventMs = Date.parse(input.eventTime);
      const lastRow = this.db
        .prepare("SELECT receipt_time FROM handoff_events ORDER BY seq DESC LIMIT 1")
        .get() as { receipt_time?: string } | undefined;
      const lastReceiptMs = lastRow?.receipt_time ? Date.parse(lastRow.receipt_time) : Number.NaN;
      const baseEventReceiptMs = Number.isFinite(eventMs) ? eventMs + 12_000 : Date.now();
      const receiptMs = Number.isFinite(lastReceiptMs)
        ? Math.max(baseEventReceiptMs, lastReceiptMs + 15_000)
        : baseEventReceiptMs;
      const receiptTime = new Date(receiptMs).toISOString().replace(/\.\d{3}Z$/, "Z");
      const res = this.db
        .prepare(
          `INSERT INTO handoff_events (
            event_id, case_ref, guarantee_ref, source_party, event_type,
            status_label, detail, event_time, receipt_time, source_revision, is_simulated_partner
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          input.eventId,
          SEED_HANDOFF_META.caseRef,
          SEED_HANDOFF_META.guaranteeRef,
          input.sourceParty,
          input.eventType,
          input.statusLabel,
          input.detail,
          input.eventTime,
          receiptTime,
          input.sourceRevision,
          input.isSimulatedPartner === false ? 0 : 1
        );

      const state = this.getHandoffState();
      return {
        state,
        appendedSeq: Number(res.lastInsertRowid)
      };
    });
  }

  // Diagnostic stats for verification tests
  getLedgerCounts(): {
    submissionCount: number;
    supplementCount: number;
    handoffEventCount: number;
    episodeDocumentCount: number;
  } {
    return {
      submissionCount: (
        this.db.prepare("SELECT COUNT(*) AS c FROM mock_insurer_submissions").get() as { c: number }
      ).c,
      supplementCount: (
        this.db.prepare("SELECT COUNT(*) AS c FROM packet_supplements").get() as { c: number }
      ).c,
      handoffEventCount: (
        this.db.prepare("SELECT COUNT(*) AS c FROM handoff_events").get() as { c: number }
      ).c,
      episodeDocumentCount: (
        this.db.prepare("SELECT COUNT(*) AS c FROM episode_documents").get() as { c: number }
      ).c
    };
  }
}
