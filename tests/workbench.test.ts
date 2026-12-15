import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/server/app.js";
import { GenkiWorkbenchStore } from "../src/server/db.js";
import { buildSyntheticPdfBuffer } from "../src/server/pdfGenerator.js";
import type {
  ClaimEpisodeSummary,
  HandoffProjectedState,
  PolicyEvalSuiteResult,
  PolicyTimelinePayload
} from "../src/shared/types.js";

const REPO_ROOT = path.resolve(process.cwd());
const FIXTURES_DIR = path.join(REPO_ROOT, "fixtures", "pdfs");

describe("Genki Member Workbench — End-to-End Acceptance & Invariant Suite", () => {
  let tmpDir: string;
  let dbPath: string;
  let store: GenkiWorkbenchStore;
  let server: http.Server;
  let baseUrl: string;

  async function reqJson<T>(
    urlPath: string,
    init?: RequestInit
  ): Promise<{ status: number; data: T }> {
    const res = await fetch(`${baseUrl}${urlPath}`, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        ...(init?.headers ?? {})
      }
    });
    const data = (await res.json()) as T;
    return { status: res.status, data };
  }

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "genki-workbench-test-"));
    dbPath = path.join(tmpDir, "test.sqlite3");
    store = new GenkiWorkbenchStore(dbPath, FIXTURES_DIR);
    const app = createApp(store);
    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const addr = server.address();
        if (addr && typeof addr === "object") {
          baseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });
  });

  beforeEach(async () => {
    const res = await reqJson<{ ok: boolean }>("/api/reset", { method: "POST" });
    expect(res.status).toBe(200);
    expect(res.data.ok).toBe(true);
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("1. Claims Episode Builder: seeds 6 real local PDFs across 5 visit dates, detects re-scan duplicate + missing itemized invoice, and generates EN/ES clinic slip", async () => {
    const { status, data: ep } = await reqJson<ClaimEpisodeSummary>("/api/episode");
    expect(status).toBe(200);
    expect(ep.documents).toHaveLength(6);
    expect(ep.distinctVisitDates).toEqual([
      "2026-10-18",
      "2026-10-19",
      "2026-10-21",
      "2026-10-24",
      "2026-10-28"
    ]);

    // Real local PDF is served over HTTP
    const pdfRes = await fetch(`${baseUrl}/api/documents/${ep.documents[0].documentId}/pdf`);
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers.get("content-type")).toContain("application/pdf");
    const pdfBytes = Buffer.from(await pdfRes.arrayBuffer());
    expect(pdfBytes.subarray(0, 8).toString("latin1")).toBe("%PDF-1.4");

    // Suspected duplicate and missing itemized invoice both flagged
    const dupDoc = ep.documents.find((d) => d.filename.includes("mobile_rescan"));
    expect(dupDoc?.suspectedDuplicateOfId).toBe("doc_seed_03");
    expect(dupDoc?.duplicateResolution).toBe("PENDING");

    const slipDoc = ep.documents.find((d) => d.role === "PAYMENT_SLIP_ONLY");
    expect(slipDoc?.filename).toContain("card_slip");
    expect(ep.blockers.map((b) => b.code).sort()).toEqual([
      "MISSING_ITEMIZED_INVOICE",
      "UNRESOLVED_DUPLICATE"
    ]);
    expect(ep.canSubmitNormal).toBe(false);

    // EN/ES clinic request slip ready
    expect(ep.clinicRequestSlips).toHaveLength(1);
    expect(ep.clinicRequestSlips[0].englishText).toContain("Ortopedia Andina Consultorio");
    expect(ep.clinicRequestSlips[0].spanishText).toContain("Factura Electrónica");
  });

  it("2. Claims Episode Builder: blocks normal submission with 409 and records ZERO mock submissions while duplicate or itemized invoice is missing", async () => {
    const blocked1 = await reqJson<{ error: string }>("/api/episode/submit", { method: "POST" });
    expect(blocked1.status).toBe(409);
    expect(blocked1.data.error).toBe("SUBMISSION_BLOCKED");
    expect(store.getLedgerCounts().submissionCount).toBe(0);

    // Dismiss duplicate, leave itemized invoice still missing -> still blocked with 0 submissions
    const resDup = await reqJson<ClaimEpisodeSummary>(
      "/api/documents/doc_seed_04/resolve-duplicate",
      {
        method: "POST",
        body: JSON.stringify({ resolution: "DISMISSED_DUPLICATE" })
      }
    );
    expect(resDup.status).toBe(200);
    expect(resDup.data.blockers).toHaveLength(1);
    expect(resDup.data.blockers[0].code).toBe("MISSING_ITEMIZED_INVOICE");

    const blocked2 = await reqJson<{ error: string }>("/api/episode/submit", { method: "POST" });
    expect(blocked2.status).toBe(409);
    expect(store.getLedgerCounts().submissionCount).toBe(0);
  });

  it("3. Claims Episode Builder: member extraction corrections and Save Draft persist cleanly across store reopen", async () => {
    const edited = await reqJson<ClaimEpisodeSummary>("/api/documents/doc_seed_02", {
      method: "PATCH",
      body: JSON.stringify({
        provider: "Farmatodo Chicó — Calle 93, Bogotá",
        amount: 120500,
        diagnosis: "S83.6 - Post-injury anti-inflammatory & hinged knee brace"
      })
    });
    expect(edited.status).toBe(200);
    const updatedDoc = edited.data.documents.find((d) => d.documentId === "doc_seed_02")!;
    expect(updatedDoc.editedByMember).toBe(true);
    expect(updatedDoc.provider).toBe("Farmatodo Chicó — Calle 93, Bogotá");
    expect(updatedDoc.amount).toBe(120500);
    // Original extracted fields preserved
    expect(updatedDoc.extractedAmount).toBe(118500);

    const saved = await reqJson<ClaimEpisodeSummary>("/api/episode/draft", {
      method: "POST",
      body: JSON.stringify({ memberNote: "Waiting on Ortopedia Andina to email Factura Electrónica." })
    });
    expect(saved.status).toBe(200);
    expect(saved.data.memberNote).toBe("Waiting on Ortopedia Andina to email Factura Electrónica.");

    // Open a separate read handle on the same SQLite WAL database to prove persistence
    const reopened = new GenkiWorkbenchStore(dbPath, FIXTURES_DIR);
    try {
      const resumed = reopened.getEpisodeSummary();
      expect(resumed.memberNote).toBe("Waiting on Ortopedia Andina to email Factura Electrónica.");
      expect(resumed.documents.find((d) => d.documentId === "doc_seed_02")?.amount).toBe(120500);
    } finally {
      reopened.close();
    }
  });

  it("4. Claims Episode Builder: supports separate manual review path for unavailable paperwork without bypassing normal submit validation", async () => {
    await reqJson("/api/documents/doc_seed_04/resolve-duplicate", {
      method: "POST",
      body: JSON.stringify({ resolution: "DISMISSED_DUPLICATE" })
    });

    // Too-short explanation rejected
    const badReview = await reqJson<{ error: string }>("/api/episode/submit-manual-review", {
      method: "POST",
      body: JSON.stringify({ reason: "no bill" })
    });
    expect(badReview.status).toBe(400);
    expect(store.getLedgerCounts().submissionCount).toBe(0);

    // Valid explanation creates MANUAL_REVIEW_PATH packet
    const okReview = await reqJson<{ packet: { submissionType: string }; episode: ClaimEpisodeSummary }>(
      "/api/episode/submit-manual-review",
      {
        method: "POST",
        body: JSON.stringify({
          reason: "Clinic billing office closed permanently; card slip and clinical summary attached."
        })
      }
    );
    expect(okReview.status).toBe(200);
    expect(okReview.data.packet.submissionType).toBe("MANUAL_REVIEW_PATH");
    expect(okReview.data.episode.status).toBe("MANUAL_REVIEW_SUBMITTED");
    expect(store.getLedgerCounts().submissionCount).toBe(1);
  });

  it("5. Claims Episode Builder: idempotent immutable submission + versioned lab supplement leaves original packet byte-for-byte unchanged", async () => {
    // Resolve duplicate + attach itemized invoice PDF
    await reqJson("/api/documents/doc_seed_04/resolve-duplicate", {
      method: "POST",
      body: JSON.stringify({ resolution: "DISMISSED_DUPLICATE" })
    });
    const attached = await reqJson<{
      episode: ClaimEpisodeSummary;
      uploadOutcome: string;
      documentId: string;
    }>("/api/episode/attach-document", {
      method: "POST",
      body: JSON.stringify({ fixtureFilename: "07_ortopedia_andina_itemized_2026-10-24.pdf" })
    });
    expect(attached.status).toBe(200);
    expect(attached.data.uploadOutcome).toBe("ADDED");
    expect(attached.data.episode.blockers).toHaveLength(0);
    expect(attached.data.episode.canSubmitNormal).toBe(true);

    // Verify Oct 24 expense is supported by BOTH the card slip and the itemized invoice PDF
    const oct24Exp = attached.data.episode.expenses.find((e) => e.visitDate === "2026-10-24")!;
    expect(oct24Exp.status).toBe("COMPLETE");
    expect(oct24Exp.supportingDocumentIds).toHaveLength(2);

    // Submit once
    const sub1 = await reqJson<{
      episode: ClaimEpisodeSummary;
      packet: { packetId: string; packetHash: string; snapshotJson: string };
      idempotentReplay: boolean;
    }>("/api/episode/submit", { method: "POST" });
    expect(sub1.status).toBe(200);
    expect(sub1.data.idempotentReplay).toBe(false);
    expect(store.getLedgerCounts().submissionCount).toBe(1);
    const originalHash = sub1.data.packet.packetHash;
    const originalSnapshot = sub1.data.packet.snapshotJson;

    // Repeated clicks MUST NOT create a second packet
    const sub2 = await reqJson<{ packet: { packetHash: string }; idempotentReplay: boolean }>(
      "/api/episode/submit",
      { method: "POST" }
    );
    expect(sub2.status).toBe(200);
    expect(sub2.data.idempotentReplay).toBe(true);
    expect(sub2.data.packet.packetHash).toBe(originalHash);
    expect(store.getLedgerCounts().submissionCount).toBe(1);

    // Editing an original submitted document is rejected
    const mutateOriginal = await reqJson<{ error: string }>("/api/documents/doc_seed_01", {
      method: "PATCH",
      body: JSON.stringify({ amount: 999999 })
    });
    expect(mutateOriginal.status).toBe(409);
    expect(mutateOriginal.data.error).toBe("ORIGINAL_PACKET_IMMUTABLE");

    // Mock insurer requests lab results
    const labReq = await reqJson<ClaimEpisodeSummary>("/api/partner/mock-insurer/request-labs", {
      method: "POST"
    });
    expect(labReq.status).toBe(200);
    expect(labReq.data.status).toBe("INFO_REQUESTED");
    expect(labReq.data.infoRequests[0].status).toBe("OPEN");

    // Attach ONLY the lab results PDF as a versioned supplement
    const suppRes = await reqJson<{
      episode: ClaimEpisodeSummary;
      supplementOutcome: string;
    }>("/api/episode/supplements", {
      method: "POST",
      body: JSON.stringify({ fixtureFilename: "08_colcan_lab_results_2026-10-25.pdf" })
    });
    expect(suppRes.status).toBe(200);
    expect(suppRes.data.supplementOutcome).toBe("FULFILLED_ADDED");
    expect(suppRes.data.episode.status).toBe("SUPPLEMENT_ATTACHED");
    expect(suppRes.data.episode.supplements).toHaveLength(1);
    expect(suppRes.data.episode.supplements[0].addedFilename).toBe(
      "08_colcan_lab_results_2026-10-25.pdf"
    );
    expect(suppRes.data.episode.supplements[0].originalPacketHashUnchanged).toBe(originalHash);
    expect(suppRes.data.episode.infoRequests[0].status).toBe("FULFILLED");

    // Original packet remained byte-for-byte unchanged
    expect(suppRes.data.episode.originalPacket?.packetHash).toBe(originalHash);
    expect(suppRes.data.episode.originalPacket?.snapshotJson).toBe(originalSnapshot);
    expect(store.getLedgerCounts().submissionCount).toBe(1);
    expect(store.getLedgerCounts().supplementCount).toBe(1);
  });

  it("6. Claims Episode Builder: parses uploaded base64 synthetic PDF bytes dynamically", async () => {
    const customPdf = buildSyntheticPdfBuffer({
      filename: "custom_clinic_2026-10-29.pdf",
      clinicHeader: "Clinica Santa Fe Bogota",
      clinicSubheader: "Synthetic Custom Upload",
      documentBanner: "ITEMIZED MEDICAL INVOICE",
      metadataLines: [
        "Provider: Clinica Santa Fe, Bogota",
        "Patient: Sofia Morales",
        "Visit Date: 2026-10-29",
        "Invoice #: CSF-2026-771",
        "Diagnosis: S83.2 - Follow-up bandage change"
      ],
      itemRows: [{ description: "Orthopedic Dressing Change", amountFormatted: "COP 95,000" }],
      totalLine: "TOTAL PAID: COP 95,000",
      footerNotes: ["Local synthetic upload test."]
    });

    const uploaded = await reqJson<{
      episode: ClaimEpisodeSummary;
      uploadOutcome: string;
    }>("/api/episode/attach-document", {
      method: "POST",
      body: JSON.stringify({
        uploadedFilename: "custom_clinic_2026-10-29.pdf",
        base64Pdf: customPdf.toString("base64")
      })
    });
    expect(uploaded.status).toBe(200);
    expect(uploaded.data.uploadOutcome).toBe("ADDED");
    const added = uploaded.data.episode.documents.find(
      (d) => d.filename === "custom_clinic_2026-10-29.pdf"
    );
    expect(added).toBeDefined();
    expect(added?.provider).toBe("Clinica Santa Fe, Bogota");
    expect(added?.visitDate).toBe("2026-10-29");
    expect(added?.amount).toBe(95000);
    expect(added?.lineItems).toHaveLength(1);
  });

  it("7. Policy Transition Timeline: models Sept 1, 2026 Native terms (launched late Sept 2026) with staggered effective dates (Nov 1, 2026 vs Aug 15, 2027) and pre-transition late upload binding", async () => {
    const { status, data: tl } = await reqJson<PolicyTimelinePayload>("/api/policy/timeline");
    expect(status).toBe(200);
    expect(tl.comparison.termsLaunchDate).toBe("2026-09-24");

    const sofia = tl.members.find((m) => m.memberId === "mem_sofia")!;
    const lukas = tl.members.find((m) => m.memberId === "mem_lukas")!;
    expect(sofia.nativeTerms2026EffectiveDate).toBe("2026-11-01");
    expect(lukas.nativeTerms2026EffectiveDate).toBe("2027-08-15");

    // Pre-transition visit (Oct 28) uploaded after Nov 1 -> native-2025-09
    const preVisit = sofia.visits.find((v) => v.visitDate === "2026-10-28")!;
    expect(preVisit.resolution.policyVersionId).toBe("native-2025-09");
    expect(preVisit.resolution.disclaimer.toLowerCase()).toContain("claim eligibility");

    // Post-transition visit (Nov 12) -> native-2026-09 for Sofia, native-2025-09 for Lukas
    const sofiaNov12 = sofia.visits.find((v) => v.visitDate === "2026-11-12")!;
    const lukasNov12 = lukas.visits.find((v) => v.visitDate === "2026-11-12")!;
    expect(sofiaNov12.resolution.policyVersionId).toBe("native-2026-09");
    expect(lukasNov12.resolution.policyVersionId).toBe("native-2025-09");

    // Uploading another pre-transition visit (Oct 24) on Nov 18 still resolves to native-2025-09
    const lateAdd = await reqJson<{ visit: { resolution: { policyVersionId: string | null } } }>(
      "/api/policy/visits",
      {
        method: "POST",
        body: JSON.stringify({
          memberId: "mem_sofia",
          title: "Oct 24 Orthopedic Invoice Uploaded Late",
          provider: "Ortopedia Andina",
          visitDate: "2026-10-24",
          uploadedAt: "2026-11-18"
        })
      }
    );
    expect(lateAdd.status).toBe(200);
    expect(lateAdd.data.visit.resolution.policyVersionId).toBe("native-2025-09");
  });

  it("never maps a calendar overflow onto a real policy period", async () => {
    const result = await reqJson<{visit:{resolution:{status:string;policyVersionId:string|null}}}>(
      "/api/policy/visits", {
        method: "POST",
        body: JSON.stringify({ memberId:"mem_sofia",title:"Date check",provider:"Sample clinic",visitDate:"2026-11-31",uploadedAt:"2026-12-01" })
      });
    expect(result.data.visit.resolution.status).toBe("NEEDS_REVIEW");
    expect(result.data.visit.resolution.policyVersionId).toBeNull();
  });

  it("rejects attaching Sofia’s claim document to another member", async () => {
    const res = await reqJson<{code:string}>("/api/policy/visits", {
      method: "POST", body: JSON.stringify({memberId:"mem_elena",linkedDocumentId:"doc_seed_01"})
    });
    expect(res.status).toBe(409);
  });

  it("8. Policy Transition Timeline: missing, ambiguous, and conflicting visit dates resolve to Needs review", async () => {
    const missing = await reqJson<{ visit: { resolution: { status: string; policyVersionId: string | null } } }>(
      "/api/policy/visits",
      {
        method: "POST",
        body: JSON.stringify({
          memberId: "mem_sofia",
          title: "Undated slip",
          provider: "Farmatodo",
          visitDate: null,
          uploadedAt: "2026-11-19"
        })
      }
    );
    expect(missing.data.visit.resolution.status).toBe("NEEDS_REVIEW");
    expect(missing.data.visit.resolution.policyVersionId).toBeNull();

    const ambiguous = await reqJson<{ visit: { resolution: { status: string } } }>(
      "/api/policy/visits",
      {
        method: "POST",
        body: JSON.stringify({
          memberId: "mem_sofia",
          title: "Ambiguous receipt",
          provider: "Clinic",
          visitDate: null,
          ambiguousDateText: "Late October / Early November 2026",
          uploadedAt: "2026-11-19"
        })
      }
    );
    expect(ambiguous.data.visit.resolution.status).toBe("NEEDS_REVIEW");

    const conflicting = await reqJson<{ visit: { resolution: { status: string } } }>(
      "/api/policy/visits",
      {
        method: "POST",
        body: JSON.stringify({
          memberId: "mem_sofia",
          title: "Conflicting invoice vs discharge summary",
          provider: "Clínica del Country",
          visitDate: "2026-10-31",
          conflictingDate: "2026-11-02",
          uploadedAt: "2026-11-19"
        })
      }
    );
    expect(conflicting.data.visit.resolution.status).toBe("NEEDS_REVIEW");
  });

  it("9. Policy Transition Timeline: Traveler-to-Native flags gap, keeps proposed contract Pending confirmation (inactive) until mock insurer confirms", async () => {
    const before = await reqJson<PolicyTimelinePayload>("/api/policy/timeline");
    const elenaBefore = before.data.members.find((m) => m.memberId === "mem_elena")!;
    expect(elenaBefore.detectedGaps).toHaveLength(1);
    expect(elenaBefore.detectedGaps[0].days).toBe(4);
    expect(elenaBefore.detectedGaps[0].startDate).toBe("2026-12-16");
    expect(elenaBefore.detectedGaps[0].endDate).toBe("2026-12-19");

    const gapVisit = elenaBefore.visits.find((v) => v.visitDate === "2026-12-17")!;
    expect(gapVisit.resolution.status).toBe("COVERAGE_GAP");

    const pendingVisit = elenaBefore.visits.find((v) => v.visitDate === "2026-12-22")!;
    expect(pendingVisit.resolution.status).toBe("PENDING_CONFIRMATION");
    expect(pendingVisit.resolution.policyVersionId).toBeNull();

    // Mock insurer confirms Elena's Native effective start
    const after = await reqJson<PolicyTimelinePayload>(
      "/api/partner/mock-insurer/confirm-contract",
      {
        method: "POST",
        body: JSON.stringify({ memberId: "mem_elena", confirmedStartDate: "2026-12-20" })
      }
    );
    const elenaAfter = after.data.members.find((m) => m.memberId === "mem_elena")!;
    const activeVisit = elenaAfter.visits.find((v) => v.visitDate === "2026-12-22")!;
    expect(activeVisit.resolution.status).toBe("RESOLVED_POLICY_VERSION");
    expect(activeVisit.resolution.policyVersionId).toBe("native-2026-09");
    // Gap remains transparently documented
    expect(elenaAfter.detectedGaps).toHaveLength(1);
  });

  it("10. Policy Transition Timeline: labeled evaluation suite passes 10 / 10", async () => {
    const { status, data: evals } = await reqJson<PolicyEvalSuiteResult>("/api/policy/evals");
    expect(status).toBe(200);
    expect(evals.total).toBe(10);
    expect(evals.passed).toBe(10);
    expect(evals.failed).toBe(0);
  });

  it("11. Hospital Payment Handoff Tracker: append-only event log handles unconfirmed receipt, duplicate & stale non-regression, explicit direct billing acceptance, and authoritative reopen", async () => {
    const initial = await reqJson<HandoffProjectedState>("/api/handoff");
    expect(initial.data.events).toHaveLength(2);
    expect(initial.data.combinedStatusLabel).toBe("Under review by assistance");

    // Step 1: MCI Assist marks GOP issued
    const step1 = await reqJson<{ state: HandoffProjectedState }>("/api/partner/handoff/simulate", {
      method: "POST",
      body: JSON.stringify({ preset: "mci_issue_gop" })
    });
    expect(step1.data.state.combinedStatusLabel).toBe(
      "Issued by assistance · Awaiting hospital receipt"
    );

    // Step 2: Hospital reports not received -> Issued by assistance · Receipt unconfirmed + both timestamps + follow-up route
    const step2 = await reqJson<{ state: HandoffProjectedState }>("/api/partner/handoff/simulate", {
      method: "POST",
      body: JSON.stringify({ preset: "hospital_not_received" })
    });
    expect(step2.data.state.combinedStatusLabel).toBe("Issued by assistance · Receipt unconfirmed");
    expect(step2.data.state.followUpRoute.visible).toBe(true);
    const mciParty = step2.data.state.parties.find((p) => p.party === "MCI_ASSIST")!;
    const hospParty = step2.data.state.parties.find((p) => p.party === "HOSPITAL_BILLING")!;
    expect(mciParty.lastEventTime).toBe("2026-12-09T09:15:00Z");
    expect(hospParty.lastEventTime).toBe("2026-12-09T11:40:00Z");

    // Step 3: Replay duplicate GOP event -> IGNORED_DUPLICATE, no regression
    const step3 = await reqJson<{ state: HandoffProjectedState; appendedEvent: { outcome: string } }>(
      "/api/partner/handoff/simulate",
      {
        method: "POST",
        body: JSON.stringify({ preset: "replay_duplicate_gop" })
      }
    );
    expect(step3.data.appendedEvent.outcome).toBe("IGNORED_DUPLICATE");
    expect(step3.data.state.combinedStatusLabel).toBe("Issued by assistance · Receipt unconfirmed");

    // Step 4: Deliver older "Under review" event -> IGNORED_STALE_EVENT, no regression
    const step4 = await reqJson<{ state: HandoffProjectedState; appendedEvent: { outcome: string } }>(
      "/api/partner/handoff/simulate",
      {
        method: "POST",
        body: JSON.stringify({ preset: "deliver_older_under_review" })
      }
    );
    expect(step4.data.appendedEvent.outcome).toBe("IGNORED_STALE_EVENT");
    expect(step4.data.state.combinedStatusLabel).toBe("Issued by assistance · Receipt unconfirmed");

    // Step 5: Hospital confirms receipt -> Receipt confirmed by hospital (NOT Direct billing accepted yet!)
    const step5 = await reqJson<{ state: HandoffProjectedState }>("/api/partner/handoff/simulate", {
      method: "POST",
      body: JSON.stringify({ preset: "hospital_confirm_receipt" })
    });
    expect(step5.data.state.combinedStatusLabel).toBe("Receipt confirmed by hospital");

    // Step 6: Separate explicit Hospital Billing acceptance -> Direct billing accepted
    const step6 = await reqJson<{ state: HandoffProjectedState }>("/api/partner/handoff/simulate", {
      method: "POST",
      body: JSON.stringify({ preset: "hospital_accept_direct_billing" })
    });
    expect(step6.data.state.combinedStatusLabel).toBe("Direct billing accepted");

    // Step 7: Newer authoritative correction reopens handoff cleanly
    const step7 = await reqJson<{ state: HandoffProjectedState; appendedEvent: { outcome: string } }>(
      "/api/partner/handoff/simulate",
      {
        method: "POST",
        body: JSON.stringify({ preset: "authoritative_reopen" })
      }
    );
    expect(step7.data.appendedEvent.outcome).toBe("APPLIED");
    expect(step7.data.state.combinedStatusLabel).toBe("Handoff reopened · Authoritative correction");
    expect(step7.data.state.events).toHaveLength(9);
    expect(step7.data.state.ignoredCount).toBe(2);
    expect(store.getLedgerCounts().handoffEventCount).toBe(9);
  });

  it("12. Deterministic Reset Demo restores all three workflows cleanly", async () => {
    await reqJson("/api/partner/handoff/simulate", {
      method: "POST",
      body: JSON.stringify({ preset: "mci_issue_gop" })
    });
    await reqJson("/api/partner/mock-insurer/confirm-contract", {
      method: "POST",
      body: JSON.stringify({ memberId: "mem_elena" })
    });

    const reset = await reqJson<{
      ok: boolean;
      episode: ClaimEpisodeSummary;
      policyTimeline: PolicyTimelinePayload;
      handoff: HandoffProjectedState;
    }>("/api/reset", { method: "POST" });

    expect(reset.status).toBe(200);
    expect(reset.data.episode.documents).toHaveLength(6);
    expect(reset.data.episode.originalPacket).toBeNull();
    expect(
      reset.data.policyTimeline.members
        .find((m) => m.memberId === "mem_elena")
        ?.periods.some((p) => p.status === "PENDING_CONFIRMATION")
    ).toBe(true);
    expect(reset.data.handoff.events).toHaveLength(2);
    expect(store.getLedgerCounts()).toEqual({
      submissionCount: 0,
      supplementCount: 0,
      handoffEventCount: 2,
      episodeDocumentCount: 6
    });
  });

  it("13. Regression (Bug 1A): content-hash upload identity preserves two different PDFs named invoice.pdf and deduplicates identical bytes even when renamed", async () => {
    const pdfA = buildSyntheticPdfBuffer({
      filename: "invoice.pdf",
      clinicHeader: "Clinica Norte Bogota",
      clinicSubheader: "Synthetic Test A",
      documentBanner: "ITEMIZED MEDICAL INVOICE",
      metadataLines: [
        "Provider: Clinica Norte, Bogota",
        "Patient: Sofia Morales",
        "Visit Date: 2026-10-22",
        "Invoice #: CN-2026-101",
        "Diagnosis: S83.2 - Follow-up check"
      ],
      itemRows: [{ description: "Orthopedic Follow-up Check", amountFormatted: "COP 160,000" }],
      totalLine: "TOTAL PAID: COP 160,000",
      footerNotes: ["First distinct invoice named invoice.pdf"]
    });

    const pdfB = buildSyntheticPdfBuffer({
      filename: "invoice.pdf",
      clinicHeader: "Farmacia Virrey Bogota",
      clinicSubheader: "Synthetic Test B",
      documentBanner: "ITEMIZED PHARMACY INVOICE",
      metadataLines: [
        "Provider: Farmacia Virrey, Bogota",
        "Patient: Sofia Morales",
        "Visit Date: 2026-10-23",
        "Invoice #: FV-2026-202",
        "Diagnosis: S83.2 - Topical anti-inflammatory gel"
      ],
      itemRows: [{ description: "Diclofenac Topical Gel", amountFormatted: "COP 48,000" }],
      totalLine: "TOTAL PAID: COP 48,000",
      footerNotes: ["Second distinct invoice also named invoice.pdf"]
    });

    const upA = await reqJson<{
      episode: ClaimEpisodeSummary;
      uploadOutcome: string;
      documentId: string;
    }>("/api/episode/attach-document", {
      method: "POST",
      body: JSON.stringify({
        uploadedFilename: "invoice.pdf",
        base64Pdf: pdfA.toString("base64")
      })
    });
    expect(upA.status).toBe(200);
    expect(upA.data.uploadOutcome).toBe("ADDED");

    const upB = await reqJson<{
      episode: ClaimEpisodeSummary;
      uploadOutcome: string;
      documentId: string;
    }>("/api/episode/attach-document", {
      method: "POST",
      body: JSON.stringify({
        uploadedFilename: "invoice.pdf",
        base64Pdf: pdfB.toString("base64")
      })
    });
    expect(upB.status).toBe(200);
    expect(upB.data.uploadOutcome).toBe("ADDED");
    expect(upB.data.documentId).not.toBe(upA.data.documentId);

    const invoiceNamedDocs = upB.data.episode.documents.filter((d) => d.filename === "invoice.pdf");
    expect(invoiceNamedDocs).toHaveLength(2);
    expect(store.getLedgerCounts().episodeDocumentCount).toBe(8);

    // Retrying exact same bytes of pdfA under a DIFFERENT filename leaves strictly 1 copy
    const retryRenamed = await reqJson<{
      episode: ClaimEpisodeSummary;
      uploadOutcome: string;
      documentId: string;
    }>("/api/episode/attach-document", {
      method: "POST",
      body: JSON.stringify({
        uploadedFilename: "invoice_renamed_retry.pdf",
        base64Pdf: pdfA.toString("base64")
      })
    });
    expect(retryRenamed.status).toBe(200);
    expect(retryRenamed.data.uploadOutcome).toBe("DEDUPED_IDENTICAL_BYTES");
    expect(retryRenamed.data.documentId).toBe(upA.data.documentId);
    expect(store.getLedgerCounts().episodeDocumentCount).toBe(8);
  });

  it("14. Regression (Bug 1B): supplement validation rejects card slip (0 supplements, request stays OPEN), flags uncertain PDF as NEEDS_REVIEW, and fulfills once on valid lab PDF", async () => {
    // Prepare and submit valid Packet v1 + trigger lab request
    await reqJson("/api/documents/doc_seed_04/resolve-duplicate", {
      method: "POST",
      body: JSON.stringify({ resolution: "DISMISSED_DUPLICATE" })
    });
    await reqJson("/api/episode/attach-document", {
      method: "POST",
      body: JSON.stringify({ fixtureFilename: "07_ortopedia_andina_itemized_2026-10-24.pdf" })
    });
    const submitted = await reqJson<{ packet: { packetHash: string; snapshotJson: string } }>(
      "/api/episode/submit",
      { method: "POST" }
    );
    const originalHash = submitted.data.packet.packetHash;
    const originalSnapshot = submitted.data.packet.snapshotJson;

    await reqJson("/api/partner/mock-insurer/request-labs", { method: "POST" });

    // 1. Attach a card payment slip -> MUST be rejected (422), 0 supplements, REQ-LAB-01 stays OPEN
    const slipBytes = fs.readFileSync(
      path.join(FIXTURES_DIR, "05_ortopedia_andina_card_slip_2026-10-24.pdf")
    );
    const wrongSlip = await reqJson<{ error: string; message: string }>("/api/episode/supplements", {
      method: "POST",
      body: JSON.stringify({
        uploadedFilename: "payment_slip.pdf",
        base64Pdf: slipBytes.toString("base64")
      })
    });
    expect(wrongSlip.status).toBe(422);
    expect(wrongSlip.data.error).toBe("SUPPLEMENT_TYPE_MISMATCH");
    expect(store.getLedgerCounts().supplementCount).toBe(0);
    const epAfterSlip = (await reqJson<ClaimEpisodeSummary>("/api/episode")).data;
    expect(epAfterSlip.infoRequests[0].status).toBe("OPEN");

    // 2. Attach an uncertain / unclassifiable PDF -> NEEDS_REVIEW state, 0 supplements
    const ambiguousPdf = buildSyntheticPdfBuffer({
      filename: "scan_misc_note.pdf",
      clinicHeader: "Bogota Front Desk Memo",
      clinicSubheader: "General Administrative Attachment",
      documentBanner: "PATIENT HANDOUT SUMMARY",
      metadataLines: [
        "Provider: Front Desk",
        "Patient: Sofia Morales",
        "Visit Date: 2026-10-25"
      ],
      totalLine: "TOTAL PAID: COP 0",
      footerNotes: ["Follow up next week for appointment confirmation."]
    });
    const uncertainRes = await reqJson<{
      episode: ClaimEpisodeSummary;
      supplementOutcome: string;
    }>("/api/episode/supplements", {
      method: "POST",
      body: JSON.stringify({
        uploadedFilename: "scan_misc_note.pdf",
        base64Pdf: ambiguousPdf.toString("base64")
      })
    });
    expect(uncertainRes.status).toBe(200);
    expect(uncertainRes.data.supplementOutcome).toBe("NEEDS_REVIEW");
    expect(uncertainRes.data.episode.infoRequests[0].status).toBe("NEEDS_REVIEW");
    expect(store.getLedgerCounts().supplementCount).toBe(0);

    // 3. Attach the valid lab results PDF -> fulfills REQ-LAB-01 once, original packet unchanged
    const labBytes = fs.readFileSync(
      path.join(FIXTURES_DIR, "08_colcan_lab_results_2026-10-25.pdf")
    );
    const validLab = await reqJson<{
      episode: ClaimEpisodeSummary;
      supplementOutcome: string;
    }>("/api/episode/supplements", {
      method: "POST",
      body: JSON.stringify({
        uploadedFilename: "lab_results.pdf",
        base64Pdf: labBytes.toString("base64")
      })
    });
    expect(validLab.status).toBe(200);
    expect(validLab.data.supplementOutcome).toBe("FULFILLED_ADDED");
    expect(validLab.data.episode.infoRequests[0].status).toBe("FULFILLED");
    expect(store.getLedgerCounts().supplementCount).toBe(1);
    expect(validLab.data.episode.originalPacket?.packetHash).toBe(originalHash);
    expect(validLab.data.episode.originalPacket?.snapshotJson).toBe(originalSnapshot);

    // 4. Retrying the same lab PDF bytes with a different filename deduplicates cleanly
    const retryLab = await reqJson<{
      supplementOutcome: string;
    }>("/api/episode/supplements", {
      method: "POST",
      body: JSON.stringify({
        uploadedFilename: "lab_results_reupload.pdf",
        base64Pdf: labBytes.toString("base64")
      })
    });
    expect(retryLab.status).toBe(200);
    expect(retryLab.data.supplementOutcome).toBe("DEDUPED_IDENTICAL_BYTES");
    expect(store.getLedgerCounts().supplementCount).toBe(1);
  });

  it("15. Regression (Bug 2): Policy Transition Timeline links actual pre-transition Claims PDF after Sofia's Nov 1 renewal, opens original PDF, and flags contradicted dates as Needs review", async () => {
    const tl = (await reqJson<PolicyTimelinePayload>("/api/policy/timeline")).data;
    expect(tl.claimDocuments.length).toBeGreaterThanOrEqual(6);

    // Link Sofia's actual pre-transition ER invoice PDF (2026-10-18) uploaded after Nov 1 (2026-11-18)
    const linked = await reqJson<{
      visit: {
        linkedDocumentId: string | null;
        linkedDocumentUrl: string | null;
        visitDate: string | null;
        uploadedAt: string;
        resolution: { status: string; policyVersionId: string | null };
      };
    }>("/api/policy/visits", {
      method: "POST",
      body: JSON.stringify({
        memberId: "mem_sofia",
        linkedDocumentId: "doc_seed_01",
        uploadedAt: "2026-11-18"
      })
    });
    expect(linked.status).toBe(200);
    expect(linked.data.visit.linkedDocumentId).toBe("doc_seed_01");
    expect(linked.data.visit.linkedDocumentUrl).toBe("/api/documents/doc_seed_01/pdf");
    expect(linked.data.visit.visitDate).toBe("2026-10-18");
    expect(linked.data.visit.uploadedAt).toBe("2026-11-18");
    expect(linked.data.visit.resolution.status).toBe("RESOLVED_POLICY_VERSION");
    expect(linked.data.visit.resolution.policyVersionId).toBe("native-2025-09");

    // Verify linked URL serves the actual original PDF
    const pdfRes = await fetch(`${baseUrl}${linked.data.visit.linkedDocumentUrl}`);
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers.get("content-type")).toContain("application/pdf");

    // Contradicting evidence on a linked Claims PDF -> Needs review
    const contradicted = await reqJson<{
      visit: { resolution: { status: string; policyVersionId: string | null } };
    }>("/api/policy/visits", {
      method: "POST",
      body: JSON.stringify({
        memberId: "mem_sofia",
        linkedDocumentId: "doc_seed_01",
        uploadedAt: "2026-11-18",
        conflictingDate: "2026-11-04"
      })
    });
    expect(contradicted.data.visit.resolution.status).toBe("NEEDS_REVIEW");
    expect(contradicted.data.visit.resolution.policyVersionId).toBeNull();
  });

  it("16. Regression (Bug 3): premature Hospital Direct Billing acceptance stays unverified until GOP issued & hospital receipt confirmed, and old acceptance cannot close a reopened handoff", async () => {
    // 1. Fresh reset -> trigger Accept Direct Billing FIRST (no GOP issued, no hospital receipt)
    const premature1 = await reqJson<{
      state: HandoffProjectedState;
      appendedEvent: { outcome: string };
    }>("/api/partner/handoff/simulate", {
      method: "POST",
      body: JSON.stringify({ preset: "hospital_accept_direct_billing" })
    });
    expect(premature1.status).toBe(200);
    expect(premature1.data.appendedEvent.outcome).toBe("UNVERIFIED_PREMATURE");
    expect(premature1.data.state.combinedStatusLabel).not.toBe("Direct billing accepted");
    expect(premature1.data.state.nextActionOwner).not.toContain("Ready for scheduled admission");
    expect(premature1.data.state.milestones.every((m) => m.verified === false)).toBe(true);
    expect(premature1.data.state.unverifiedPrematureCount).toBe(1);

    // 2. Issue GOP (Milestone 1) -> try Accept Direct Billing again WITHOUT receipt confirmation -> STILL unverified
    await reqJson("/api/partner/handoff/simulate", {
      method: "POST",
      body: JSON.stringify({ preset: "mci_issue_gop" })
    });
    const premature2 = await reqJson<{
      state: HandoffProjectedState;
      appendedEvent: { outcome: string };
    }>("/api/partner/handoff/simulate", {
      method: "POST",
      body: JSON.stringify({ preset: "hospital_accept_direct_billing" })
    });
    expect(premature2.data.appendedEvent.outcome).toBe("UNVERIFIED_PREMATURE");
    expect(premature2.data.state.combinedStatusLabel).not.toBe("Direct billing accepted");

    // 3. Hospital confirms receipt -> Receipt confirmed by hospital (Milestone 2 verified, Milestone 3 still false)
    const receipt = await reqJson<{ state: HandoffProjectedState }>("/api/partner/handoff/simulate", {
      method: "POST",
      body: JSON.stringify({ preset: "hospital_confirm_receipt" })
    });
    expect(receipt.data.state.combinedStatusLabel).toBe("Receipt confirmed by hospital");
    expect(
      receipt.data.state.milestones.find((m) => m.key === "DIRECT_BILLING_ACCEPTED")?.verified
    ).toBe(false);

    // 4. Separate explicit Direct Billing Accepted -> NOW verified as Direct billing accepted!
    const accepted = await reqJson<{
      state: HandoffProjectedState;
      appendedEvent: { outcome: string };
    }>("/api/partner/handoff/simulate", {
      method: "POST",
      body: JSON.stringify({ preset: "hospital_accept_direct_billing" })
    });
    expect(accepted.data.appendedEvent.outcome).toBe("APPLIED");
    expect(accepted.data.state.combinedStatusLabel).toBe("Direct billing accepted");
    expect(accepted.data.state.milestones.every((m) => m.verified === true)).toBe(true);

    // 5. Newer authoritative correction reopens handoff -> old acceptance MUST NOT close the case
    const reopened = await reqJson<{ state: HandoffProjectedState }>("/api/partner/handoff/simulate", {
      method: "POST",
      body: JSON.stringify({ preset: "authoritative_reopen" })
    });
    expect(reopened.data.state.combinedStatusLabel).toBe(
      "Handoff reopened · Authoritative correction"
    );
    expect(reopened.data.state.milestones.every((m) => m.verified === false)).toBe(true);

    // Deliver both an exact replay AND a distinct older acceptance prior to reopen -> neither closes the case
    const exactOldReplay = await reqJson<{
      state: HandoffProjectedState;
      appendedEvent: { outcome: string };
    }>("/api/partner/handoff/simulate", {
      method: "POST",
      body: JSON.stringify({ preset: "hospital_accept_direct_billing" })
    });
    expect(exactOldReplay.data.appendedEvent.outcome).toBe("IGNORED_DUPLICATE");
    expect(exactOldReplay.data.state.combinedStatusLabel).toBe(
      "Handoff reopened · Authoritative correction"
    );

    const oldAcceptAfterReopen = await reqJson<{
      state: HandoffProjectedState;
      appendedEvent: { outcome: string };
    }>("/api/partner/handoff/simulate", {
      method: "POST",
      body: JSON.stringify({
        eventId: "ev_hosp_old_accept_pre_reopen_1420",
        sourceParty: "HOSPITAL_BILLING",
        eventType: "HOSPITAL_DIRECT_BILLING_ACCEPTED",
        statusLabel: "Direct billing accepted (stale pre-reopen)",
        detail: "Delayed acceptance timestamped prior to authoritative reopen.",
        eventTime: "2026-12-09T14:20:00Z",
        sourceRevision: 3
      })
    });
    expect(oldAcceptAfterReopen.data.appendedEvent.outcome).toBe("IGNORED_STALE_EVENT");
    expect(oldAcceptAfterReopen.data.state.combinedStatusLabel).toBe(
      "Handoff reopened · Authoritative correction"
    );
  });

  it("17. Regression (Claims readiness): unclassified appointment reminder stays Needs review (0 amount, 0 standard packets), and removing it lets valid packet submit once + lab supplement keeps Packet v1 unchanged", async () => {
    // 1. Resolve seeded duplicate + attach missing itemized invoice -> episode ready
    await reqJson("/api/documents/doc_seed_04/resolve-duplicate", {
      method: "POST",
      body: JSON.stringify({ resolution: "DISMISSED_DUPLICATE" })
    });
    const ready = await reqJson<{ episode: ClaimEpisodeSummary }>("/api/episode/attach-document", {
      method: "POST",
      body: JSON.stringify({ fixtureFilename: "07_ortopedia_andina_itemized_2026-10-24.pdf" })
    });
    expect(ready.data.episode.canSubmitNormal).toBe(true);
    const baselineCop = ready.data.episode.totalActiveCop;
    expect(baselineCop).toBe(2888500);

    // 2. Upload synthetic appointment reminder with no visit date, invoice #, total, or line items
    const reminderPdf = buildSyntheticPdfBuffer({
      filename: "appointment_reminder.pdf",
      clinicHeader: "Ortopedia Andina Consultorio",
      clinicSubheader: "Patient Portal Notification",
      documentBanner: "APPOINTMENT REMINDER",
      metadataLines: [
        "Patient: Sofia Morales",
        "Reminder: Please arrive 15 minutes before your orthopedic follow-up."
      ],
      totalLine: "No payment due on reminder notice",
      footerNotes: ["Appointment confirmation only — not an invoice."]
    });
    const uploaded = await reqJson<{
      episode: ClaimEpisodeSummary;
      documentId: string;
    }>("/api/episode/attach-document", {
      method: "POST",
      body: JSON.stringify({
        uploadedFilename: "appointment_reminder.pdf",
        base64Pdf: reminderPdf.toString("base64")
      })
    });
    expect(uploaded.status).toBe(200);
    const reminderDoc = uploaded.data.episode.documents.find(
      (d) => d.documentId === uploaded.data.documentId
    )!;
    expect(reminderDoc.role).toBe("UNCERTAIN");

    // Must show Needs review, contribute 0 amount, and block normal submission with 0 packets!
    const reminderExpense = uploaded.data.episode.expenses.find((e) =>
      e.supportingDocumentIds.includes(reminderDoc.documentId)
    )!;
    expect(reminderExpense.status).toBe("NEEDS_REVIEW");
    expect(reminderExpense.amount).toBe(0);
    expect(reminderExpense.missingFields.length).toBeGreaterThanOrEqual(4);
    expect(uploaded.data.episode.totalActiveCop).toBe(baselineCop);
    expect(uploaded.data.episode.canSubmitNormal).toBe(false);

    const blockedSubmit = await reqJson<{ error: string }>("/api/episode/submit", {
      method: "POST"
    });
    expect(blockedSubmit.status).toBe(409);
    expect(blockedSubmit.data.error).toBe("SUBMISSION_BLOCKED");
    expect(store.getLedgerCounts().submissionCount).toBe(0);

    // 3. Explicitly remove reminder from claimed expenses (original file retained for inspection)
    const removed = await reqJson<ClaimEpisodeSummary>(
      `/api/documents/${reminderDoc.documentId}/disposition`,
      {
        method: "POST",
        body: JSON.stringify({ disposition: "EXCLUDED_NON_EXPENSE" })
      }
    );
    expect(removed.status).toBe(200);
    expect(removed.data.canSubmitNormal).toBe(true);
    expect(removed.data.excludedDocuments.some((d) => d.documentId === reminderDoc.documentId)).toBe(
      true
    );
    expect(
      removed.data.expenses.some((e) => e.supportingDocumentIds.includes(reminderDoc.documentId))
    ).toBe(false);

    // Original upload still downloadable for inspection
    const pdfRes = await fetch(`${baseUrl}/api/documents/${reminderDoc.documentId}/pdf`);
    expect(pdfRes.status).toBe(200);

    // 4. Valid packet submits once WITHOUT the reminder as a claimed expense
    const submitted = await reqJson<{
      episode: ClaimEpisodeSummary;
      packet: { packetHash: string; snapshotJson: string; expenseCount: number };
    }>("/api/episode/submit", { method: "POST" });
    expect(submitted.status).toBe(200);
    expect(submitted.data.packet.expenseCount).toBe(5);
    expect(submitted.data.packet.snapshotJson).not.toContain("appointment_reminder.pdf");
    expect(store.getLedgerCounts().submissionCount).toBe(1);

    // 5. Lab supplement still leaves original packet unchanged
    await reqJson("/api/partner/mock-insurer/request-labs", { method: "POST" });
    const supp = await reqJson<{ episode: ClaimEpisodeSummary }>("/api/episode/supplements", {
      method: "POST",
      body: JSON.stringify({ fixtureFilename: "08_colcan_lab_results_2026-10-25.pdf" })
    });
    expect(supp.status).toBe(200);
    expect(supp.data.episode.originalPacket?.packetHash).toBe(submitted.data.packet.packetHash);
    expect(supp.data.episode.originalPacket?.snapshotJson).toBe(submitted.data.packet.snapshotJson);
  });

  it("18. Regression (Claims readiness): incomplete invoice fields stay Needs review, and linking a supporting doc to a valid expense does not create a separate expense or alter claim total", async () => {
    await reqJson("/api/documents/doc_seed_04/resolve-duplicate", {
      method: "POST",
      body: JSON.stringify({ resolution: "DISMISSED_DUPLICATE" })
    });
    const ready = await reqJson<{ episode: ClaimEpisodeSummary }>("/api/episode/attach-document", {
      method: "POST",
      body: JSON.stringify({ fixtureFilename: "07_ortopedia_andina_itemized_2026-10-24.pdf" })
    });
    const baselineCop = ready.data.episode.totalActiveCop;

    // Clear required visit date on an itemized invoice -> must move to Needs review and block normal submit
    const broken = await reqJson<ClaimEpisodeSummary>("/api/documents/doc_seed_02", {
      method: "PATCH",
      body: JSON.stringify({ visitDate: null })
    });
    expect(broken.data.canSubmitNormal).toBe(false);
    const brokenExp = broken.data.expenses.find((e) => e.supportingDocumentIds.includes("doc_seed_02"))!;
    expect(brokenExp.status).toBe("NEEDS_REVIEW");
    expect(brokenExp.missingFields).toContain("Missing visit date");
    const blocked = await reqJson("/api/episode/submit", { method: "POST" });
    expect(blocked.status).toBe(409);
    expect(store.getLedgerCounts().submissionCount).toBe(0);

    // Restore valid visit date -> returns to Complete
    await reqJson("/api/documents/doc_seed_02", {
      method: "PATCH",
      body: JSON.stringify({ visitDate: "2026-10-19" })
    });

    // Upload appointment reminder and link it as a supporting doc to valid ER expense (exp_doc_seed_01)
    const reminderPdf = buildSyntheticPdfBuffer({
      filename: "appointment_confirmation.pdf",
      clinicHeader: "Clinica del Country",
      clinicSubheader: "Appointment Desk",
      documentBanner: "APPOINTMENT CONFIRMATION",
      metadataLines: ["Patient: Sofia Morales", "Confirmed slot for emergency follow-up."],
      totalLine: "No payment due",
      footerNotes: ["Supporting confirmation only."]
    });
    const up = await reqJson<{ documentId: string }>("/api/episode/attach-document", {
      method: "POST",
      body: JSON.stringify({
        uploadedFilename: "appointment_confirmation.pdf",
        base64Pdf: reminderPdf.toString("base64")
      })
    });
    const linked = await reqJson<ClaimEpisodeSummary>(
      `/api/documents/${up.data.documentId}/disposition`,
      {
        method: "POST",
        body: JSON.stringify({
          disposition: "LINKED_SUPPORTING_DOC",
          targetExpenseId: "exp_doc_seed_01"
        })
      }
    );
    expect(linked.status).toBe(200);
    expect(linked.data.canSubmitNormal).toBe(true);
    expect(linked.data.totalActiveCop).toBe(baselineCop);
    const completeExps = linked.data.expenses.filter((e) => e.status === "COMPLETE");
    expect(completeExps).toHaveLength(5);
    const erExp = completeExps.find((e) => e.expenseId === "exp_doc_seed_01")!;
    expect(erExp.supportingDocumentIds).toContain(up.data.documentId);
    expect(erExp.amount).toBe(640000);
  });

  it("19. Regression (Claims readiness): manual insurer review path remains available and distinct when Needs review paperwork exists", async () => {
    await reqJson("/api/documents/doc_seed_04/resolve-duplicate", {
      method: "POST",
      body: JSON.stringify({ resolution: "DISMISSED_DUPLICATE" })
    });
    await reqJson("/api/episode/attach-document", {
      method: "POST",
      body: JSON.stringify({ fixtureFilename: "07_ortopedia_andina_itemized_2026-10-24.pdf" })
    });

    const reminderPdf = buildSyntheticPdfBuffer({
      filename: "handwritten_note.pdf",
      clinicHeader: "Rural Clinic Note",
      clinicSubheader: "Unstructured Paperwork",
      documentBanner: "CLINIC VISIT CONFIRMATION",
      metadataLines: ["Patient: Sofia Morales"],
      totalLine: "No structured billing total",
      footerNotes: ["No formal electronic invoice available from rural clinic."]
    });
    await reqJson("/api/episode/attach-document", {
      method: "POST",
      body: JSON.stringify({
        uploadedFilename: "handwritten_note.pdf",
        base64Pdf: reminderPdf.toString("base64")
      })
    });

    // Normal submit blocked
    const blocked = await reqJson("/api/episode/submit", { method: "POST" });
    expect(blocked.status).toBe(409);
    expect(store.getLedgerCounts().submissionCount).toBe(0);

    // Distinct manual review path succeeds with MANUAL_REVIEW_PATH status
    const manual = await reqJson<{
      episode: ClaimEpisodeSummary;
      packet: { submissionType: string };
    }>("/api/episode/submit-manual-review", {
      method: "POST",
      body: JSON.stringify({
        reason: "Rural clinic issued only an unstructured confirmation note; requesting manual review."
      })
    });
    expect(manual.status).toBe(200);
    expect(manual.data.packet.submissionType).toBe("MANUAL_REVIEW_PATH");
    expect(manual.data.episode.status).toBe("MANUAL_REVIEW_SUBMITTED");
  });

  it("20. Regression (Handoff simulated receipt clock): deterministic receipts never precede eventTime and strictly preserve delivery order", async () => {
    const presets = [
      "mci_issue_gop",
      "hospital_not_received",
      "replay_duplicate_gop",
      "deliver_older_under_review",
      "hospital_confirm_receipt",
      "hospital_accept_direct_billing",
      "authoritative_reopen"
    ];

    let latestState: HandoffProjectedState | null = null;
    for (const preset of presets) {
      const res = await reqJson<{ state: HandoffProjectedState }>("/api/partner/handoff/simulate", {
        method: "POST",
        body: JSON.stringify({ preset })
      });
      expect(res.status).toBe(200);
      latestState = res.data.state;
    }

    expect(latestState).not.toBeNull();
    const events = latestState!.events;
    expect(events).toHaveLength(9);

    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      const evMs = Date.parse(ev.eventTime);
      const rcMs = Date.parse(ev.receiptTime);
      expect(Number.isFinite(evMs)).toBe(true);
      expect(Number.isFinite(rcMs)).toBe(true);
      // Receipt must never precede the event's own timestamp
      expect(rcMs).toBeGreaterThanOrEqual(evMs);
      // Delivery order must remain strictly monotonic in the append-only log
      if (i > 0) {
        expect(rcMs).toBeGreaterThan(Date.parse(events[i - 1].receiptTime));
      }
    }

    // Exact deterministic simulated receipt times (independent of machine clock)
    expect(events[2].receiptTime).toBe("2026-12-09T09:15:12Z"); // mci_issue_gop (09:15:00Z)
    expect(events[3].receiptTime).toBe("2026-12-09T11:40:12Z"); // hospital_not_received (11:40:00Z)
    expect(events[4].receiptTime).toBe("2026-12-09T11:40:27Z"); // replay_duplicate_gop (09:15:00Z delivered after 11:40:12Z)
    expect(events[5].receiptTime).toBe("2026-12-09T11:40:42Z"); // deliver_older_under_review (08:10:00Z delivered after 11:40:27Z)
    expect(events[6].receiptTime).toBe("2026-12-09T13:20:12Z"); // hospital_confirm_receipt (13:20:00Z)
    expect(events[7].receiptTime).toBe("2026-12-09T14:05:12Z"); // hospital_accept_direct_billing (14:05:00Z)
    expect(events[8].receiptTime).toBe("2026-12-09T15:10:12Z"); // authoritative_reopen (15:10:00Z)
  });
});
