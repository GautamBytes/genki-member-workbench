import express, { type Express, type NextFunction, type Request, type Response } from "express";
import fs from "node:fs";
import path from "node:path";
import type {
  ClaimDisposition,
  CurrencyCode,
  DocumentRole,
  DuplicateResolution,
  ExtractedLineItem,
  HandoffEventType,
  HandoffParty
} from "../shared/types.js";
import { GenkiWorkbenchStore, HttpError } from "./db.js";
import { EPISODE_ID } from "./seedData.js";

const SIMULATED_HANDOFF_PRESETS: Record<
  string,
  {
    eventId: string;
    sourceParty: HandoffParty;
    eventType: HandoffEventType;
    statusLabel: string;
    detail: string;
    eventTime: string;
    sourceRevision: number;
  }
> = {
  mci_issue_gop: {
    eventId: "ev_mci_gop_issued_r2",
    sourceParty: "MCI_ASSIST",
    eventType: "GOP_ISSUED",
    statusLabel: "Guarantee of payment issued",
    detail:
      "MCI Assist issued Guarantee of Payment GOP-MCI-99214 (ceiling COP 14,800,000) and transmitted PDF to Clínica del Country billing inbox.",
    eventTime: "2026-12-09T09:15:00Z",
    sourceRevision: 2
  },
  hospital_not_received: {
    eventId: "ev_hosp_not_received_r1",
    sourceParty: "HOSPITAL_BILLING",
    eventType: "HOSPITAL_RECEIPT_NOT_RECEIVED",
    statusLabel: "Hospital reports GOP not received",
    detail:
      "Clínica del Country International Admissions checked billing queue and reported no Guarantee of Payment on file for Sofia Morales.",
    eventTime: "2026-12-09T11:40:00Z",
    sourceRevision: 1
  },
  replay_duplicate_gop: {
    eventId: "ev_mci_gop_issued_r2",
    sourceParty: "MCI_ASSIST",
    eventType: "GOP_ISSUED",
    statusLabel: "Guarantee of payment issued (duplicate webhook replay)",
    detail:
      "Simulated duplicate webhook delivery of MCI Assist rev 2 GOP_ISSUED event.",
    eventTime: "2026-12-09T09:15:00Z",
    sourceRevision: 2
  },
  deliver_older_under_review: {
    eventId: "ev_mci_late_under_review_r1",
    sourceParty: "MCI_ASSIST",
    eventType: "GOP_UNDER_REVIEW",
    statusLabel: "Under review by assistance (delayed old event)",
    detail:
      "Delayed partner message from earlier in the queue (rev 1, 08:10 UTC) stating GOP is still under review.",
    eventTime: "2026-12-09T08:10:00Z",
    sourceRevision: 1
  },
  hospital_confirm_receipt: {
    eventId: "ev_hosp_receipt_confirmed_r2",
    sourceParty: "HOSPITAL_BILLING",
    eventType: "HOSPITAL_RECEIPT_CONFIRMED",
    statusLabel: "Receipt confirmed by hospital",
    detail:
      "Hospital billing confirmed receipt of re-transmitted GOP-MCI-99214 PDF after contacting MCI Assist directly. Billing review pending direct billing acceptance.",
    eventTime: "2026-12-09T13:20:00Z",
    sourceRevision: 2
  },
  hospital_accept_direct_billing: {
    eventId: "ev_hosp_direct_billing_r3",
    sourceParty: "HOSPITAL_BILLING",
    eventType: "HOSPITAL_DIRECT_BILLING_ACCEPTED",
    statusLabel: "Direct billing accepted",
    detail:
      "Clínica del Country International Billing formally accepted GOP-MCI-99214 for direct billing; no upfront surgical deposit required.",
    eventTime: "2026-12-09T14:05:00Z",
    sourceRevision: 3
  },
  authoritative_reopen: {
    eventId: "ev_hosp_authoritative_reopen_r4",
    sourceParty: "HOSPITAL_BILLING",
    eventType: "AUTHORITATIVE_CORRECTION_REOPENED",
    statusLabel: "Authoritative correction — amended GOP required",
    detail:
      "Hospital billing updated inpatient surgical room & implant coding (+COP 1,900,000 above original ceiling) and reopened the handoff pending an amended GOP from MCI Assist.",
    eventTime: "2026-12-09T15:10:00Z",
    sourceRevision: 4
  }
};

export function createApp(store: GenkiWorkbenchStore, clientDistDir?: string): Express {
  const app = express();
  app.use(express.json({ limit: "12mb" }));

  app.get("/api/health", (_req, res) => {
    res.json({
      ok: true,
      dbPath: store.dbPath,
      prototypeNotice:
        "Independent Genki-inspired local prototype. Organizes evidence and displays recorded partner decisions."
    });
  });

  app.post("/api/reset", (_req, res) => {
    store.resetDemo();
    res.json({
      ok: true,
      episode: store.getEpisodeSummary(EPISODE_ID),
      policyTimeline: store.getPolicyTimeline(),
      handoff: store.getHandoffState()
    });
  });

  // -------------------------------------------------------------------------
  // Feature 1: Claims Episode Builder
  // -------------------------------------------------------------------------

  app.get("/api/episode", (_req, res) => {
    res.json(store.getEpisodeSummary(EPISODE_ID));
  });

  app.get("/api/documents/:id/pdf", (req, res) => {
    const doc = store.getDocumentPdf(String(req.params.id));
    if (!fs.existsSync(doc.pdfPath)) {
      throw new HttpError(404, "PDF_FILE_MISSING", `Local PDF file ${doc.filename} missing.`);
    }
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `inline; filename="${doc.filename}"`);
    res.sendFile(path.resolve(doc.pdfPath));
  });

  app.patch("/api/documents/:id", (req, res) => {
    const body = req.body as {
      provider?: string;
      visitDate?: string | null;
      invoiceNumber?: string | null;
      currency?: CurrencyCode;
      amount?: number;
      lineItems?: ExtractedLineItem[];
      diagnosis?: string | null;
      role?: DocumentRole;
    };
    const episode = store.correctDocumentExtraction(String(req.params.id), body);
    res.json(episode);
  });

  app.post("/api/documents/:id/disposition", (req, res) => {
    const body = req.body as {
      disposition?: ClaimDisposition;
      targetExpenseId?: string | null;
      note?: string;
    };
    if (!body.disposition) {
      throw new HttpError(400, "MISSING_DISPOSITION", "disposition is required.");
    }
    const episode = store.updateDocumentDisposition(String(req.params.id), {
      disposition: body.disposition,
      targetExpenseId: body.targetExpenseId ?? null,
      note: body.note
    });
    res.json(episode);
  });

  app.post("/api/documents/:id/resolve-duplicate", (req, res) => {
    const body = req.body as { resolution?: DuplicateResolution; note?: string };
    if (!body.resolution) {
      throw new HttpError(400, "MISSING_RESOLUTION", "resolution is required.");
    }
    const episode = store.resolveDuplicate(String(req.params.id), body.resolution, body.note);
    res.json(episode);
  });

  app.post("/api/episode/draft", (req, res) => {
    const body = req.body as { memberNote?: string };
    const episode = store.saveDraft(EPISODE_ID, body.memberNote ?? "");
    res.json(episode);
  });

  app.post("/api/episode/attach-document", (req, res) => {
    const body = req.body as {
      fixtureFilename?: string;
      uploadedFilename?: string;
      base64Pdf?: string;
      linkToExpenseId?: string | null;
      replaceDocumentId?: string | null;
    };
    const result = store.attachInvoiceToDraft(EPISODE_ID, body);
    res.json(result);
  });

  app.post("/api/episode/submit", (_req, res) => {
    const result = store.submitEpisodeNormal(EPISODE_ID);
    res.json(result);
  });

  app.post("/api/episode/submit-manual-review", (req, res) => {
    const body = req.body as { reason?: string };
    const result = store.submitManualReviewPath(EPISODE_ID, body.reason ?? "");
    res.json(result);
  });

  app.post("/api/partner/mock-insurer/request-labs", (_req, res) => {
    const episode = store.simulateInsurerLabRequest(EPISODE_ID);
    res.json(episode);
  });

  app.post("/api/episode/supplements", (req, res) => {
    const body = req.body as {
      fixtureFilename?: string;
      uploadedFilename?: string;
      base64Pdf?: string;
      requestId?: string | null;
    };
    const result = store.attachVersionedSupplement(EPISODE_ID, body);
    res.json(result);
  });

  // -------------------------------------------------------------------------
  // Feature 2: Policy Transition Timeline
  // -------------------------------------------------------------------------

  app.get("/api/policy/timeline", (_req, res) => {
    res.json(store.getPolicyTimeline());
  });

  app.post("/api/policy/visits", (req, res) => {
    const body = req.body as {
      memberId?: string;
      title?: string;
      provider?: string;
      visitDate?: string | null;
      uploadedAt?: string;
      conflictingDate?: string | null;
      ambiguousDateText?: string | null;
      documentRef?: string;
      linkedDocumentId?: string | null;
    };
    if (!body.memberId) {
      throw new HttpError(400, "MISSING_MEMBER_ID", "memberId is required.");
    }
    const result = store.addPolicyVisit(body.memberId, {
      title: body.title,
      provider: body.provider,
      visitDate: body.visitDate ?? null,
      uploadedAt: body.uploadedAt,
      conflictingDate: body.conflictingDate ?? null,
      ambiguousDateText: body.ambiguousDateText ?? null,
      documentRef: body.documentRef,
      linkedDocumentId: body.linkedDocumentId ?? null
    });
    res.json(result);
  });

  app.post("/api/partner/mock-insurer/confirm-contract", (req, res) => {
    const body = req.body as { memberId?: string; confirmedStartDate?: string };
    const memberId = body.memberId ?? "mem_elena";
    const timeline = store.confirmPendingContract(memberId, body.confirmedStartDate);
    res.json(timeline);
  });

  app.get("/api/policy/evals", (_req, res) => {
    res.json(store.runPolicyEvalSuite());
  });

  // -------------------------------------------------------------------------
  // Feature 3: Hospital Payment Handoff Tracker
  // -------------------------------------------------------------------------

  app.get("/api/handoff", (_req, res) => {
    res.json(store.getHandoffState());
  });

  app.post("/api/partner/handoff/simulate", (req, res) => {
    const body = req.body as {
      preset?: string;
      eventId?: string;
      sourceParty?: HandoffParty;
      eventType?: HandoffEventType;
      statusLabel?: string;
      detail?: string;
      eventTime?: string;
      sourceRevision?: number;
    };

    if (body.preset) {
      const preset = SIMULATED_HANDOFF_PRESETS[body.preset];
      if (!preset) {
        throw new HttpError(400, "UNKNOWN_PRESET", `Unknown simulated event preset: ${body.preset}`);
      }
      const { state, appendedSeq } = store.appendHandoffEvent({
        ...preset,
        isSimulatedPartner: true
      });
      const appendedEvent = state.events.find((e) => e.seq === appendedSeq) ?? null;
      res.json({ state, appendedEvent });
      return;
    }

    if (!body.eventId || !body.sourceParty || !body.eventType || !body.eventTime || !body.sourceRevision) {
      throw new HttpError(
        400,
        "INVALID_HANDOFF_EVENT",
        "Provide either a valid preset or eventId, sourceParty, eventType, eventTime, and sourceRevision."
      );
    }

    const { state, appendedSeq } = store.appendHandoffEvent({
      eventId: body.eventId,
      sourceParty: body.sourceParty,
      eventType: body.eventType,
      statusLabel: body.statusLabel ?? body.eventType,
      detail: body.detail ?? "",
      eventTime: body.eventTime,
      sourceRevision: Number(body.sourceRevision),
      isSimulatedPartner: true
    });
    const appendedEvent = state.events.find((e) => e.seq === appendedSeq) ?? null;
    res.json({ state, appendedEvent });
  });

  // Serve built React static client in production
  if (clientDistDir && fs.existsSync(clientDistDir)) {
    app.use(express.static(clientDistDir));
    app.get(/^\/(?!api\/).*/, (_req, res) => {
      res.sendFile(path.join(clientDistDir, "index.html"));
    });
  }

  // Error handler
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof HttpError) {
      res.status(err.status).json({
        error: err.code,
        message: err.message,
        details: err.details ?? null
      });
      return;
    }
    console.error("Unhandled server error:", err);
    res.status(500).json({
      error: "INTERNAL_ERROR",
      message: err instanceof Error ? err.message : "Unexpected server error"
    });
  });

  return app;
}
