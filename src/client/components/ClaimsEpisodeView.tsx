import { useEffect, useRef, useState } from "react";
import type {
  ClaimDocumentRecord,
  ClaimEpisodeSummary,
  CurrencyCode,
  ExtractedLineItem
} from "../../shared/types";
import { ApiError, api } from "../api";

interface Props {
  episode: ClaimEpisodeSummary;
  onEpisodeUpdated: (ep: ClaimEpisodeSummary) => void;
}

function formatMoney(amount: number, currency: CurrencyCode): string {
  return `${currency} ${amount.toLocaleString("en-US", {
    maximumFractionDigits: currency === "COP" ? 0 : 2
  })}`;
}

async function fileToBase64(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function ClaimsEpisodeView({ episode, onEpisodeUpdated }: Props) {
  const [selectedDocId, setSelectedDocId] = useState<string>(
    episode.documents[0]?.documentId ?? ""
  );
  const [viewerMode, setViewerMode] = useState<"pdf" | "text">("pdf");
  const [memberNote, setMemberNote] = useState(episode.memberNote);
  const [feedback, setFeedback] = useState<{
    tone: "teal" | "green" | "amber" | "red";
    text: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [copiedSlip, setCopiedSlip] = useState(false);
  const [showReviewPath, setShowReviewPath] = useState(false);
  const [reviewReason, setReviewReason] = useState("");
  const [showSlipPanel, setShowSlipPanel] = useState(false);

  // Editable extraction state for currently selected document
  const selectedDoc: ClaimDocumentRecord | null =
    episode.documents.find((d) => d.documentId === selectedDocId) ??
    episode.documents[0] ??
    null;

  const [editProvider, setEditProvider] = useState("");
  const [editVisitDate, setEditVisitDate] = useState("");
  const [editInvoiceNumber, setEditInvoiceNumber] = useState("");
  const [editCurrency, setEditCurrency] = useState<CurrencyCode>("COP");
  const [editAmount, setEditAmount] = useState("0");
  const [editDiagnosis, setEditDiagnosis] = useState("");
  const [editLines, setEditLines] = useState<ExtractedLineItem[]>([]);

  const draftFileInputRef = useRef<HTMLInputElement | null>(null);
  const suppFileInputRef = useRef<HTMLInputElement | null>(null);
  const replaceFileInputRef = useRef<HTMLInputElement | null>(null);
  const [linkTargetExpenseId, setLinkTargetExpenseId] = useState<string>("");

  useEffect(() => {
    setMemberNote(episode.memberNote);
  }, [episode.memberNote]);

  useEffect(() => {
    if (!episode.documents.some((d) => d.documentId === selectedDocId) && episode.documents[0]) {
      setSelectedDocId(episode.documents[0].documentId);
    }
  }, [episode.documents, selectedDocId]);

  useEffect(() => {
    if (!selectedDoc) return;
    setEditProvider(selectedDoc.provider);
    setEditVisitDate(selectedDoc.visitDate ?? "");
    setEditInvoiceNumber(selectedDoc.invoiceNumber ?? "");
    setEditCurrency(selectedDoc.currency);
    setEditAmount(String(selectedDoc.amount));
    setEditDiagnosis(selectedDoc.diagnosis ?? "");
    setEditLines(selectedDoc.lineItems.map((li) => ({ ...li })));
  }, [selectedDoc?.documentId, selectedDoc?.editedAt, selectedDoc?.amount, selectedDoc?.provider]);

  const isOriginalLocked = episode.originalPacket !== null;
  const activeLabRequest =
    episode.infoRequests.find((r) => r.status === "OPEN" || r.status === "NEEDS_REVIEW") ?? null;
  const completeExpenses = episode.expenses.filter((e) => e.status === "COMPLETE");
  const effectiveLinkTarget =
    completeExpenses.find((e) => e.expenseId === linkTargetExpenseId)?.expenseId ??
    completeExpenses[0]?.expenseId ??
    "";

  const selectedDocBlocker = selectedDoc
    ? episode.blockers.find(
        (b) =>
          b.documentId === selectedDoc.documentId &&
          (b.code === "NEEDS_REVIEW_DOCUMENT" || b.code === "INCOMPLETE_EXPENSE_FIELDS")
      ) ?? null
    : null;

  async function handleSaveCorrections(verifyAsInvoice = false) {
    if (!selectedDoc) return;
    setBusy(true);
    setFeedback(null);
    try {
      const updated = await api.correctDocument(selectedDoc.documentId, {
        provider: editProvider,
        visitDate: editVisitDate.trim() || null,
        invoiceNumber: editInvoiceNumber.trim() || null,
        currency: editCurrency,
        amount: Number(editAmount),
        diagnosis: editDiagnosis.trim() || null,
        lineItems: editLines,
        role: verifyAsInvoice ? "ITEMIZED_INVOICE" : undefined
      });
      onEpisodeUpdated(updated);
      setFeedback({
        tone: "green",
        text: verifyAsInvoice
          ? `Saved verified invoice fields for ${selectedDoc.filename} and marked as itemized invoice.`
          : `Saved extraction corrections for ${selectedDoc.filename}. Original extracted values remain preserved in the audit record.`
      });
    } catch (err) {
      setFeedback({
        tone: "red",
        text: err instanceof ApiError ? `[${err.status} ${err.code}] ${err.message}` : String(err)
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleRemoveFromClaimed(doc: ClaimDocumentRecord) {
    setBusy(true);
    setFeedback(null);
    try {
      const updated = await api.updateDocumentDisposition(doc.documentId, {
        disposition: "EXCLUDED_NON_EXPENSE",
        note: "Removed from claimed expenses by member; original upload kept for inspection."
      });
      onEpisodeUpdated(updated);
      setFeedback({
        tone: "teal",
        text: `Removed ${doc.filename} from claimed expenses. The original PDF stays inspectable in this case and will not appear as a claimed expense in the submitted packet.`
      });
    } catch (err) {
      setFeedback({
        tone: "red",
        text: err instanceof ApiError ? `[${err.status} ${err.code}] ${err.message}` : String(err)
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleRestoreToClaimed(doc: ClaimDocumentRecord) {
    setBusy(true);
    setFeedback(null);
    try {
      const updated = await api.updateDocumentDisposition(doc.documentId, {
        disposition: "CLAIMED_EXPENSE"
      });
      onEpisodeUpdated(updated);
      setFeedback({
        tone: "teal",
        text: `Restored ${doc.filename} to proposed claimed expenses for review.`
      });
    } catch (err) {
      setFeedback({
        tone: "red",
        text: err instanceof ApiError ? `[${err.status} ${err.code}] ${err.message}` : String(err)
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleLinkAsSupporting(doc: ClaimDocumentRecord) {
    if (!effectiveLinkTarget) return;
    setBusy(true);
    setFeedback(null);
    try {
      const updated = await api.updateDocumentDisposition(doc.documentId, {
        disposition: "LINKED_SUPPORTING_DOC",
        targetExpenseId: effectiveLinkTarget
      });
      onEpisodeUpdated(updated);
      setFeedback({
        tone: "green",
        text: `Linked ${doc.filename} as a supporting document on the selected valid expense without creating a separate expense or changing the claimed total.`
      });
    } catch (err) {
      setFeedback({
        tone: "red",
        text: err instanceof ApiError ? `[${err.status} ${err.code}] ${err.message}` : String(err)
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleReplaceDocumentUpload(doc: ClaimDocumentRecord, file: File | undefined) {
    if (!file) return;
    setBusy(true);
    setFeedback(null);
    try {
      const base64Pdf = await fileToBase64(file);
      const res = await api.attachDocument({
        uploadedFilename: file.name,
        base64Pdf,
        replaceDocumentId: doc.documentId
      });
      onEpisodeUpdated(res.episode);
      setSelectedDocId(res.documentId);
      setFeedback({
        tone: "green",
        text: `Replaced ${doc.filename} with ${file.name}. Original upload was kept in the excluded archive for reference.`
      });
    } catch (err) {
      setFeedback({
        tone: "red",
        text: err instanceof ApiError ? `[${err.status} ${err.code}] ${err.message}` : String(err)
      });
    } finally {
      if (replaceFileInputRef.current) replaceFileInputRef.current.value = "";
      setBusy(false);
    }
  }

  async function handleResolveDuplicate(
    doc: ClaimDocumentRecord,
    resolution: "DISMISSED_DUPLICATE" | "KEPT_SEPARATE"
  ) {
    setBusy(true);
    setFeedback(null);
    try {
      const note =
        resolution === "DISMISSED_DUPLICATE"
          ? "Confirmed mobile re-scan duplicate of existing MRI invoice."
          : "Member confirmed separate billable visit.";
      const updated = await api.resolveDuplicate(doc.documentId, resolution, note);
      onEpisodeUpdated(updated);
      setFeedback({
        tone: "green",
        text:
          resolution === "DISMISSED_DUPLICATE"
            ? `Dismissed ${doc.filename} as a re-scan duplicate and removed it from active claim totals.`
            : `Marked ${doc.filename} as a separate expense.`
      });
    } catch (err) {
      setFeedback({
        tone: "red",
        text: err instanceof ApiError ? `[${err.status} ${err.code}] ${err.message}` : String(err)
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveDraft() {
    setBusy(true);
    setFeedback(null);
    try {
      const updated = await api.saveDraft(memberNote);
      onEpisodeUpdated(updated);
      setFeedback({
        tone: "teal",
        text: `Draft saved to SQLite WAL (${updated.draftSavedAt}). You can reload and resume right where you left off.`
      });
    } catch (err) {
      setFeedback({
        tone: "red",
        text: err instanceof ApiError ? `[${err.status} ${err.code}] ${err.message}` : String(err)
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleAttachItemizedFixture() {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await api.attachDocument({
        fixtureFilename: "07_ortopedia_andina_itemized_2026-10-24.pdf"
      });
      onEpisodeUpdated(res.episode);
      setSelectedDocId(res.documentId);
      setShowSlipPanel(false);
      setFeedback({
        tone: res.uploadOutcome === "ADDED" ? "green" : "teal",
        text: res.message
      });
    } catch (err) {
      setFeedback({
        tone: "red",
        text: err instanceof ApiError ? `[${err.status} ${err.code}] ${err.message}` : String(err)
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleCustomDraftPdfUpload(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    setFeedback(null);
    try {
      const base64Pdf = await fileToBase64(file);
      const res = await api.attachDocument({
        uploadedFilename: file.name,
        base64Pdf
      });
      onEpisodeUpdated(res.episode);
      setSelectedDocId(res.documentId);
      setFeedback({
        tone: res.uploadOutcome === "ADDED" ? "green" : "teal",
        text: res.message
      });
    } catch (err) {
      setFeedback({
        tone: "red",
        text: err instanceof ApiError ? `[${err.status} ${err.code}] ${err.message}` : String(err)
      });
    } finally {
      if (draftFileInputRef.current) draftFileInputRef.current.value = "";
      setBusy(false);
    }
  }

  async function handleSubmitNormal() {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await api.submitEpisodeNormal();
      onEpisodeUpdated(res.episode);
      if (res.idempotentReplay) {
        setFeedback({
          tone: "teal",
          text: `Idempotent check: Packet ${res.packet.packetId} (hash ${res.packet.packetHash}) was already submitted. Zero duplicate packets created.`
        });
      } else {
        setFeedback({
          tone: "green",
          text: `Submitted immutable Packet v1 (${res.packet.packetId}, SHA-256 ${res.packet.packetHash}) to the mock insurer. Repeated clicks will not create a second packet.`
        });
      }
    } catch (err) {
      if (err instanceof ApiError) {
        setFeedback({
          tone: "red",
          text: `[${err.status} ${err.code}] ${err.message}`
        });
      } else {
        setFeedback({ tone: "red", text: String(err) });
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleSubmitManualReview() {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await api.submitManualReviewPath(reviewReason);
      onEpisodeUpdated(res.episode);
      setShowReviewPath(false);
      setFeedback({
        tone: "amber",
        text: `Submitted via Unavailable/Ambiguous Paperwork Review Path (${res.packet.packetId}). Acceptance remains subject to simulated insurer manual review.`
      });
    } catch (err) {
      setFeedback({
        tone: "red",
        text: err instanceof ApiError ? `[${err.status} ${err.code}] ${err.message}` : String(err)
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleSimulateInsurerLabRequest() {
    setBusy(true);
    setFeedback(null);
    try {
      const updated = await api.simulateInsurerLabRequest();
      onEpisodeUpdated(updated);
      setFeedback({
        tone: "amber",
        text: "Simulated partner event: Mock insurer opened REQ-LAB-01 requesting pre-op lab results. Attach only that file as a versioned supplement."
      });
    } catch (err) {
      setFeedback({
        tone: "red",
        text: err instanceof ApiError ? `[${err.status} ${err.code}] ${err.message}` : String(err)
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleAttachLabSupplementFixture() {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await api.attachSupplement({
        fixtureFilename: "08_colcan_lab_results_2026-10-25.pdf",
        requestId: activeLabRequest?.requestId ?? null
      });
      onEpisodeUpdated(res.episode);
      if (res.documentId) setSelectedDocId(res.documentId);
      setFeedback({
        tone:
          res.supplementOutcome === "FULFILLED_ADDED"
            ? "green"
            : res.supplementOutcome === "NEEDS_REVIEW"
              ? "amber"
              : "teal",
        text: res.message
      });
    } catch (err) {
      setFeedback({
        tone: "red",
        text: err instanceof ApiError ? `[${err.status} ${err.code}] ${err.message}` : String(err)
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleCustomSupplementUpload(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    setFeedback(null);
    try {
      const base64Pdf = await fileToBase64(file);
      const res = await api.attachSupplement({
        uploadedFilename: file.name,
        base64Pdf,
        requestId: activeLabRequest?.requestId ?? null
      });
      onEpisodeUpdated(res.episode);
      if (res.documentId) setSelectedDocId(res.documentId);
      setFeedback({
        tone:
          res.supplementOutcome === "FULFILLED_ADDED"
            ? "green"
            : res.supplementOutcome === "NEEDS_REVIEW"
              ? "amber"
              : "teal",
        text: res.message
      });
    } catch (err) {
      setFeedback({
        tone: "red",
        text: err instanceof ApiError ? `[${err.status} ${err.code}] ${err.message}` : String(err)
      });
    } finally {
      if (suppFileInputRef.current) suppFileInputRef.current.value = "";
      setBusy(false);
    }
  }

  async function handleCopyClinicSlip(text: string) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // Fallback for non-secure contexts
    }
    setCopiedSlip(true);
    setTimeout(() => setCopiedSlip(false), 2000);
  }

  const firstSlip = episode.clinicRequestSlips[0] ?? null;

  return (
    <div className="stack-md">
      {/* Header & KPI strip */}
      <section className="card">
        <div className="row-between">
          <div>
            <div className="eyebrow">Compensation · Treatment Episode Workspace</div>
            <h2 className="section-title" style={{ marginTop: 4 }}>
              {episode.title}
            </h2>
            <p className="section-sub">
              Member: <strong>{episode.memberName}</strong> · Location: {episode.city},{" "}
              {episode.country} · Preserves every individual visit date and maps each supporting PDF
              before mock submission.
            </p>
          </div>
          <div className="row">
            <span
              className={`badge ${
                episode.status === "DRAFT"
                  ? "badge-amber"
                  : episode.status === "INFO_REQUESTED"
                    ? "badge-amber"
                    : "badge-green"
              }`}
            >
              Status: {episode.status.replace(/_/g, " ")}
            </span>
          </div>
        </div>

        <div className="kpi-strip" style={{ marginTop: 14 }}>
          <div className="kpi-box">
            <div className="eyebrow">Uploads in Case</div>
            <div className="kpi-value tabular">{episode.documents.length} PDFs</div>
            <div className="kpi-sub">
              {episode.documents.filter((d) => !d.isSupplement).length} primary ·{" "}
              {episode.supplements.length} supplement(s)
            </div>
          </div>
          <div className="kpi-box">
            <div className="eyebrow">Preserved Visit Dates</div>
            <div className="kpi-value tabular">{episode.distinctVisitDates.length} dates</div>
            <div className="kpi-sub mono" style={{ fontSize: 11 }}>
              {episode.distinctVisitDates[0]} →{" "}
              {episode.distinctVisitDates[episode.distinctVisitDates.length - 1]}
            </div>
          </div>
          <div className="kpi-box">
            <div className="eyebrow">Active Claimed Total</div>
            <div className="kpi-value tabular">
              {formatMoney(episode.totalActiveCop, "COP")}
            </div>
            <div className="kpi-sub tabular">
              ≈ €{episode.totalActiveEurEstimate.toFixed(2)} (illustrative FX)
            </div>
          </div>
          <div className="kpi-box">
            <div className="eyebrow">Submission Readiness</div>
            <div className="kpi-value">
              {episode.originalPacket
                ? "1 Immutable Packet"
                : episode.blockers.length === 0
                  ? "Ready to Submit"
                  : `${episode.blockers.length} Blocker(s)`}
            </div>
            <div className="kpi-sub">
              {episode.originalPacket
                ? `Hash ${episode.originalPacket.packetHash.slice(0, 12)}`
                : "0 mock packets sent"}
            </div>
          </div>
        </div>
      </section>

      {feedback && (
        <div
          className={`callout callout-${feedback.tone} row-between`}
          role="status"
          data-testid="claims-feedback"
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setFeedback(null)}
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Pre-Submission Blockers & Primary Submission Actions */}
      <section className="card">
        <div className="row-between">
          <div>
            <h3 className="card-title">Pre-Submission Readiness & Mock Insurer Submission</h3>
            <p className="section-sub">
              Normal submission requires resolving suspected duplicates and attaching missing itemized
              invoices. Coverage and reimbursement decisions belong to the insurer.
            </p>
          </div>
          <div className="row">
            {!episode.originalPacket ? (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void handleSubmitNormal()}
                disabled={busy}
                data-testid="submit-episode-btn"
              >
                Submit Episode Packet to Mock Insurer
              </button>
            ) : (
              <button
                type="button"
                className="btn"
                onClick={() => void handleSubmitNormal()}
                disabled={busy}
                data-testid="repeat-submit-btn"
              >
                Test Repeat Submit Click (Must Not Duplicate)
              </button>
            )}
          </div>
        </div>

        {episode.blockers.length > 0 && !episode.originalPacket && (
          <div className="stack-sm" style={{ marginTop: 12 }}>
            {episode.blockers.map((b) => {
              const docObj = episode.documents.find((d) => d.documentId === b.documentId) ?? null;
              return (
                <div
                  key={`${b.code}_${b.documentId}`}
                  className={`callout ${
                    b.code === "MISSING_ITEMIZED_INVOICE" ? "callout-red" : "callout-amber"
                  } row-between`}
                >
                  <div>
                    <strong>
                      {b.code === "MISSING_ITEMIZED_INVOICE"
                        ? "Missing Itemized Invoice (Blocks Normal Submit):"
                        : b.code === "UNRESOLVED_DUPLICATE"
                          ? "Suspected Duplicate Needs Confirmation:"
                          : "Needs Review (Blocks Normal Submit):"}
                    </strong>{" "}
                    {b.message}
                  </div>
                  <div className="row">
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => setSelectedDocId(b.documentId)}
                    >
                      Inspect Document
                    </button>
                    {(b.code === "NEEDS_REVIEW_DOCUMENT" ||
                      b.code === "INCOMPLETE_EXPENSE_FIELDS") &&
                      docObj && (
                        <button
                          type="button"
                          className="btn btn-sm btn-danger-outline"
                          onClick={() => void handleRemoveFromClaimed(docObj)}
                          disabled={busy}
                          data-testid={`blocker-remove-${b.documentId}`}
                        >
                          Remove from Claimed Expenses
                        </button>
                      )}
                    {b.code === "MISSING_ITEMIZED_INVOICE" && (
                      <>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => setShowSlipPanel((v) => !v)}
                        >
                          {showSlipPanel
                            ? "Hide Clinic Request Slip"
                            : "Clinic Request Slip (EN/ES)"}
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          onClick={() => void handleAttachItemizedFixture()}
                          disabled={busy}
                        >
                          Attach Itemized Invoice PDF
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Bilingual EN/ES Clinic Request Slip */}
        {showSlipPanel && firstSlip && (
          <div className="card-subtle stack-sm" style={{ marginTop: 12 }} data-testid="clinic-request-slip">
            <div className="row-between">
              <div>
                <div className="eyebrow">Ready to Copy or Print Locally</div>
                <h4 className="card-title" style={{ marginTop: 2 }}>
                  Bilingual Clinic Request Slip — {firstSlip.provider} ({firstSlip.visitDate})
                </h4>
              </div>
              <div className="row no-print">
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() =>
                    void handleCopyClinicSlip(
                      `${firstSlip.englishText}\n\n---\n\n${firstSlip.spanishText}`
                    )
                  }
                >
                  {copiedSlip ? "Copied EN + ES Slip" : "Copy EN + ES Slip"}
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => window.print()}
                >
                  Print Slip
                </button>
              </div>
            </div>
            <div className="grid-2">
              <div>
                <div className="eyebrow" style={{ marginBottom: 4 }}>
                  English
                </div>
                <div className="slip-box">{firstSlip.englishText}</div>
              </div>
              <div>
                <div className="eyebrow" style={{ marginBottom: 4 }}>
                  Español (Para facturación en Bogotá)
                </div>
                <div className="slip-box">{firstSlip.spanishText}</div>
              </div>
            </div>
          </div>
        )}

        {/* Unavailable / Ambiguous Paperwork Review Path */}
        {episode.hasUnavailablePaperworkReviewPath && (
          <div className="card-subtle" style={{ marginTop: 12 }}>
            <div className="row-between">
              <div>
                <strong style={{ fontSize: 13 }}>
                  Itemized invoice unavailable or paperwork ambiguous?
                </strong>
                <div className="section-sub" style={{ marginTop: 2 }}>
                  Normal submission stays blocked until an itemized invoice is attached. Where
                  supported by the simulated insurer, you may open a manual review path with an
                  explanation.
                </div>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setShowReviewPath((v) => !v)}
              >
                {showReviewPath ? "Hide Review Path" : "Unavailable Paperwork Review Path"}
              </button>
            </div>

            {showReviewPath && (
              <div className="stack-sm" style={{ marginTop: 10 }}>
                <div className="field">
                  <label htmlFor="manual-review-reason">
                    Explain why the itemized invoice cannot be obtained (min 12 chars)
                  </label>
                  <textarea
                    id="manual-review-reason"
                    rows={2}
                    value={reviewReason}
                    onChange={(e) => setReviewReason(e.target.value)}
                    placeholder="Example: Clinic closed permanently after visit; only card terminal slip and doctor note available."
                  />
                </div>
                <div className="row">
                  <button
                    type="button"
                    className="btn btn-sm btn-danger-outline"
                    onClick={() => void handleSubmitManualReview()}
                    disabled={busy}
                  >
                    Submit via Simulated Insurer Manual Review Path
                  </button>
                  <span style={{ fontSize: 12, color: "var(--ink-muted)" }}>
                    Does not guarantee acceptance; insurer reviewer decides.
                  </span>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Immutable Packet & Versioned Supplements */}
        {episode.originalPacket && (
          <div className="stack-sm" style={{ marginTop: 14 }}>
            <div className="callout callout-green" data-testid="immutable-packet-card">
              <div className="row-between">
                <div>
                  <strong>
                    Original Packet v{episode.originalPacket.version} (Immutable ·{" "}
                    {episode.originalPacket.submissionType === "STANDARD_IMMUTABLE"
                      ? "Standard Submission"
                      : "Manual Review Path"}
                    )
                  </strong>
                  <div style={{ fontSize: 12.5, marginTop: 3 }}>
                    Packet ID: <code className="mono">{episode.originalPacket.packetId}</code> ·
                    SHA-256: <code className="mono">{episode.originalPacket.packetHash}</code> ·{" "}
                    {episode.originalPacket.expenseCount} expenses ·{" "}
                    {episode.originalPacket.documentCount} documents ·{" "}
                    {formatMoney(episode.originalPacket.totalCop, "COP")}
                  </div>
                </div>
                <span className="badge badge-green">Locked · Unchanged</span>
              </div>
            </div>

            {/* Open or Needs-Review Insurer Follow-up Request */}
            {activeLabRequest && (
              <div className="callout callout-amber stack-sm" data-testid="open-lab-request">
                <div className="row-between">
                  <div>
                    <strong>
                      Mock Insurer Follow-Up Request ({activeLabRequest.requestId}):{" "}
                      {activeLabRequest.requestedItem}
                    </strong>
                    <div style={{ fontSize: 12.5, marginTop: 3 }}>{activeLabRequest.reason}</div>
                  </div>
                  <span
                    className={`badge ${
                      activeLabRequest.status === "NEEDS_REVIEW" ? "badge-red" : "badge-amber"
                    }`}
                  >
                    {activeLabRequest.status === "NEEDS_REVIEW"
                      ? "Needs Review"
                      : "Open · Action Needed"}
                  </span>
                </div>

                {activeLabRequest.pendingReviewNote && (
                  <div className="callout callout-red" data-testid="supplement-review-state">
                    <strong>Classification Uncertain — Needs Review:</strong>{" "}
                    {activeLabRequest.pendingReviewNote}
                  </div>
                )}

                <div className="row">
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => void handleAttachLabSupplementFixture()}
                    disabled={busy}
                    data-testid="attach-lab-supplement-btn"
                  >
                    Attach Lab Results PDF Only (Versioned Supplement)
                  </button>
                  <input
                    ref={suppFileInputRef}
                    type="file"
                    accept="application/pdf,.pdf"
                    data-testid="custom-supp-pdf-input"
                    style={{ display: "none" }}
                    onChange={(e) => void handleCustomSupplementUpload(e.target.files?.[0])}
                  />
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => suppFileInputRef.current?.click()}
                    disabled={busy}
                  >
                    Upload Custom Supplement PDF...
                  </button>
                </div>
              </div>
            )}

            {/* Versioned Supplements Diff */}
            {episode.supplements.map((s) => (
              <div
                key={s.supplementId}
                className="callout callout-teal"
                data-testid="supplement-diff-card"
              >
                <div className="row-between">
                  <strong>
                    Versioned Supplement #{s.supplementSeq} Attached ({s.addedFilename})
                  </strong>
                  <span className="badge badge-teal">Original Packet v1 Intact</span>
                </div>
                <div style={{ fontSize: 12.5, marginTop: 4 }}>{s.diffSummary}</div>
                <div className="mono" style={{ fontSize: 11.5, marginTop: 4 }}>
                  Supplement Hash: {s.supplementHash} · Verified Original Packet Hash Unchanged:{" "}
                  {s.originalPacketHashUnchanged}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Expense-to-Supporting-Document Overview */}
      <section className="card">
        <div className="row-between" style={{ marginBottom: 10 }}>
          <div>
            <h3 className="card-title">
              Expenses by Visit Date & Supporting Documents ({episode.expenses.length})
            </h3>
            <p className="section-sub">
              Each visit date stays intact—no combining six invoices into one PDF or guessing a
              single date.
            </p>
          </div>
          {!isOriginalLocked && (
            <div className="row">
              <input
                ref={draftFileInputRef}
                type="file"
                accept="application/pdf,.pdf"
                data-testid="custom-draft-pdf-input"
                style={{ display: "none" }}
                onChange={(e) => void handleCustomDraftPdfUpload(e.target.files?.[0])}
              />
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => draftFileInputRef.current?.click()}
                disabled={busy}
              >
                + Upload Local PDF
              </button>
            </div>
          )}
        </div>

        <div className="table-scroll" role="region" aria-label="Expenses by visit date" tabIndex={0}>
          <table className="data-table">
          <thead>
            <tr>
              <th>Visit Date</th>
              <th>Provider</th>
              <th>Supporting Documents</th>
              <th>Amount</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {episode.expenses.map((exp) => {
              const supDocs = exp.supportingDocumentIds
                .map((id) => episode.documents.find((d) => d.documentId === id))
                .filter((d): d is ClaimDocumentRecord => Boolean(d));
              return (
                <tr key={exp.expenseId}>
                  <td className="mono">{exp.visitDate}</td>
                  <td>
                    <div style={{ fontWeight: 500 }}>{exp.provider}</div>
                    {exp.lineItems.length > 0 && (
                      <div style={{ fontSize: 12, color: "var(--ink-muted)", marginTop: 2 }}>
                        {exp.lineItems.map((li) => li.description).join(" · ")}
                      </div>
                    )}
                    {exp.status === "NEEDS_REVIEW" && exp.missingFields.length > 0 && (
                      <div style={{ fontSize: 12, color: "var(--amber)", marginTop: 3 }}>
                        Issues: {exp.missingFields.join(" · ")}
                      </div>
                    )}
                  </td>
                  <td>
                    <div className="row">
                      {supDocs.map((d) => (
                        <button
                          key={d.documentId}
                          type="button"
                          className="btn btn-sm"
                          onClick={() => setSelectedDocId(d.documentId)}
                        >
                          {d.claimDisposition === "LINKED_SUPPORTING_DOC"
                            ? "Supporting PDF"
                            : d.role === "PAYMENT_SLIP_ONLY"
                              ? "Card Slip"
                              : d.role === "UNCERTAIN"
                                ? "Unclassified PDF"
                                : "Invoice PDF"}
                          :{" "}
                          <span className="mono">{d.filename.slice(0, 22)}…</span>
                        </button>
                      ))}
                    </div>
                  </td>
                  <td className="mono tabular">
                    {exp.status === "NEEDS_REVIEW" ? (
                      <>
                        COP 0
                        <div style={{ fontSize: 11.5, color: "var(--amber)" }}>
                          Contributes no amount
                        </div>
                      </>
                    ) : (
                      <>
                        {formatMoney(exp.amount, exp.currency)}
                        <div style={{ fontSize: 11.5, color: "var(--ink-soft)" }}>
                          ≈ €{exp.eurEstimate.toFixed(2)}
                        </div>
                      </>
                    )}
                  </td>
                  <td>
                    {exp.status === "COMPLETE" && (
                      <span className="badge badge-green">Complete</span>
                    )}
                    {exp.status === "NEEDS_REVIEW" && (
                      <span className="badge badge-amber">Needs review</span>
                    )}
                    {exp.status === "MISSING_ITEMIZED_INVOICE" && (
                      <span className="badge badge-red">Missing itemized invoice</span>
                    )}
                    {exp.status === "DISMISSED_DUPLICATE" && (
                      <span className="badge badge-neutral">Dismissed duplicate</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        </div>
      </section>

      {/* Main Split: Document List + Side-by-Side PDF Viewer & Extraction Editor */}
      <section className="split-episode">
        {/* Left Sidebar: Uploaded Documents */}
        <div className="card stack-sm">
          <div className="row-between">
            <h3 className="card-title">Uploaded PDFs ({episode.documents.length})</h3>
            <span className="eyebrow">Select to inspect</span>
          </div>

          {episode.documents.map((doc) => {
            const isSelected = doc.documentId === selectedDoc?.documentId;
            const isDismissed =
              (Boolean(doc.suspectedDuplicateOfId) &&
                doc.duplicateResolution === "DISMISSED_DUPLICATE") ||
              doc.claimDisposition === "EXCLUDED_NON_EXPENSE";
            const hasNeedsReview = episode.blockers.some(
              (b) =>
                b.documentId === doc.documentId &&
                (b.code === "NEEDS_REVIEW_DOCUMENT" || b.code === "INCOMPLETE_EXPENSE_FIELDS")
            );
            return (
              <button
                key={doc.documentId}
                type="button"
                className={`doc-item ${isSelected ? "selected" : ""} ${
                  isDismissed ? "dismissed" : ""
                }`}
                onClick={() => setSelectedDocId(doc.documentId)}
                data-testid={`doc-btn-${doc.documentId}`}
              >
                <div className="row-between" style={{ width: "100%" }}>
                  <span className="mono" style={{ fontSize: 11.5, color: "var(--ink-muted)" }}>
                    {doc.visitDate ?? "No date"}
                  </span>
                  {doc.isSupplement ? (
                    <span className="badge badge-teal">Supplement #{doc.supplementSeq}</span>
                  ) : doc.claimDisposition === "EXCLUDED_NON_EXPENSE" ? (
                    <span className="badge badge-neutral">Excluded (kept)</span>
                  ) : doc.claimDisposition === "LINKED_SUPPORTING_DOC" ? (
                    <span className="badge badge-blue">Supporting doc</span>
                  ) : hasNeedsReview ? (
                    <span className="badge badge-amber">Needs review</span>
                  ) : doc.role === "PAYMENT_SLIP_ONLY" ? (
                    <span className="badge badge-red">Slip only</span>
                  ) : doc.suspectedDuplicateOfId && doc.duplicateResolution === "PENDING" ? (
                    <span className="badge badge-amber">Suspected duplicate</span>
                  ) : isDismissed ? (
                    <span className="badge badge-neutral">Dismissed</span>
                  ) : (
                    <span className="badge badge-green">Itemized PDF</span>
                  )}
                </div>
                <div style={{ fontWeight: 600, fontSize: 13 }}>{doc.provider}</div>
                <div className="row-between" style={{ width: "100%", fontSize: 12 }}>
                  <span className="mono" style={{ color: "var(--ink-soft)" }}>
                    {doc.filename.length > 26 ? `${doc.filename.slice(0, 26)}…` : doc.filename}
                  </span>
                  <span className="mono tabular" style={{ fontWeight: 500 }}>
                    {formatMoney(doc.amount, doc.currency)}
                  </span>
                </div>
              </button>
            );
          })}
        </div>

        {/* Right Side: Source PDF beside Editable Extracted Fields */}
        {selectedDoc && (
          <div className="card stack-md">
            <div className="row-between">
              <div>
                <div className="eyebrow">Source Document & Extracted Evidence</div>
                <h3 className="card-title" style={{ marginTop: 2 }}>
                  {selectedDoc.filename}
                </h3>
              </div>
              <div className="row">
                {selectedDoc.editedByMember && (
                  <span className="badge badge-blue">Edited by member</span>
                )}
                <a
                  href={`/api/documents/${encodeURIComponent(selectedDoc.documentId)}/pdf`}
                  target="_blank"
                  rel="noreferrer"
                  className="btn btn-sm"
                >
                  Open PDF
                </a>
              </div>
            </div>

            {/* Excluded or Linked Supporting Document status banners */}
            {selectedDoc.claimDisposition === "EXCLUDED_NON_EXPENSE" && (
              <div className="callout callout-teal row-between" data-testid="excluded-doc-banner">
                <div>
                  <strong>Removed from Claimed Expenses (Original Upload Retained):</strong>{" "}
                  {selectedDoc.dispositionNote ??
                    "Kept for inspection only; excluded from claimed totals and submitted packet."}
                </div>
                {!isOriginalLocked && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => void handleRestoreToClaimed(selectedDoc)}
                    disabled={busy}
                  >
                    Restore to Claimed Expenses
                  </button>
                )}
              </div>
            )}

            {selectedDoc.claimDisposition === "LINKED_SUPPORTING_DOC" && (
              <div className="callout callout-blue row-between" data-testid="linked-supporting-banner">
                <div>
                  <strong>Linked as Supporting Document:</strong>{" "}
                  {selectedDoc.dispositionNote ??
                    "Attached to an existing valid expense without changing the claimed total."}
                </div>
                {!isOriginalLocked && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => void handleRestoreToClaimed(selectedDoc)}
                    disabled={busy}
                  >
                    Unlink Supporting Document
                  </button>
                )}
              </div>
            )}

            {/* Needs Review resolution banner (unclassified PDF or missing required invoice fields) */}
            {selectedDocBlocker && !isOriginalLocked && (
              <div className="callout callout-amber stack-sm" data-testid="needs-review-panel">
                <div>
                  <strong>Needs Review — Cannot Count as a Completed Expense</strong>
                  <div style={{ fontSize: 12.5, marginTop: 4 }}>
                    This upload contributes <strong>COP 0</strong> and blocks normal submission
                    until resolved. Specific issues:
                  </div>
                  {selectedDocBlocker.missingFields && selectedDocBlocker.missingFields.length > 0 && (
                    <ul style={{ margin: "6px 0 0 18px", padding: 0, fontSize: 12.5 }}>
                      {selectedDocBlocker.missingFields.map((mf, i) => (
                        <li key={i}>{mf}</li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="row">
                  <button
                    type="button"
                    className="btn btn-danger-outline btn-sm"
                    onClick={() => void handleRemoveFromClaimed(selectedDoc)}
                    disabled={busy}
                    data-testid="remove-from-claimed-btn"
                  >
                    Remove from Claimed Expenses (Keep File)
                  </button>

                  <input
                    ref={replaceFileInputRef}
                    type="file"
                    accept="application/pdf,.pdf"
                    data-testid="replace-doc-pdf-input"
                    style={{ display: "none" }}
                    onChange={(e) =>
                      void handleReplaceDocumentUpload(selectedDoc, e.target.files?.[0])
                    }
                  />
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => replaceFileInputRef.current?.click()}
                    disabled={busy}
                  >
                    Replace with Invoice PDF...
                  </button>
                </div>

                {completeExpenses.length > 0 && (
                  <div className="row" style={{ marginTop: 2 }}>
                    <select
                      aria-label="Select valid expense to link supporting document"
                      value={effectiveLinkTarget}
                      onChange={(e) => setLinkTargetExpenseId(e.target.value)}
                      style={{
                        padding: "6px 8px",
                        borderRadius: 6,
                        border: "1px solid var(--border-strong)",
                        background: "#ffffff",
                        maxWidth: "100%"
                      }}
                    >
                      {completeExpenses.map((ce) => (
                        <option key={ce.expenseId} value={ce.expenseId}>
                          {ce.visitDate} · {ce.provider} ({formatMoney(ce.amount, ce.currency)})
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => void handleLinkAsSupporting(selectedDoc)}
                      disabled={busy || !effectiveLinkTarget}
                      data-testid="link-supporting-doc-btn"
                    >
                      Link as Supporting Doc (No Amount Change)
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Duplicate resolution banner right on suspected re-scan */}
            {selectedDoc.suspectedDuplicateOfId && (
              <div
                className={`callout ${
                  selectedDoc.duplicateResolution === "PENDING" ? "callout-amber" : "callout-teal"
                } stack-sm`}
                data-testid="duplicate-resolution-panel"
              >
                <div>
                  <strong>
                    {selectedDoc.duplicateResolution === "PENDING"
                      ? "Suspected Re-Scan Duplicate Detected"
                      : selectedDoc.duplicateResolution === "DISMISSED_DUPLICATE"
                        ? "Resolved: Dismissed as Re-Scan Duplicate"
                        : "Resolved: Kept as Separate Expense"}
                  </strong>
                  <div style={{ fontSize: 12.5, marginTop: 3 }}>{selectedDoc.duplicateReason}</div>
                </div>
                {!isOriginalLocked && (
                  <div className="row">
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() =>
                        void handleResolveDuplicate(selectedDoc, "DISMISSED_DUPLICATE")
                      }
                      disabled={busy || selectedDoc.duplicateResolution === "DISMISSED_DUPLICATE"}
                      data-testid="dismiss-duplicate-btn"
                    >
                      Dismiss as Duplicate
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => void handleResolveDuplicate(selectedDoc, "KEPT_SEPARATE")}
                      disabled={busy || selectedDoc.duplicateResolution === "KEPT_SEPARATE"}
                    >
                      Keep as Separate Expense
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Payment slip missing itemized invoice prompt */}
            {selectedDoc.role === "PAYMENT_SLIP_ONLY" &&
              episode.blockers.some((b) => b.documentId === selectedDoc.documentId) && (
                <div className="callout callout-red row-between">
                  <div>
                    <strong>Missing Itemized Invoice:</strong> This card slip proves payment but
                    lacks itemized services and diagnosis.
                  </div>
                  <div className="row">
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => setShowSlipPanel(true)}
                    >
                      Open EN/ES Clinic Slip
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => void handleAttachItemizedFixture()}
                      disabled={busy}
                      data-testid="attach-itemized-btn"
                    >
                      Attach Itemized Invoice PDF
                    </button>
                  </div>
                </div>
              )}

            <div className="split-inspector">
              {/* Source PDF pane */}
              <div className="pdf-container">
                <div className="pdf-toolbar">
                  <span className="mono" style={{ fontSize: 11.5 }}>
                    SHA-256: {selectedDoc.sha256.slice(0, 14)}
                  </span>
                  <div className="row">
                    <button
                      type="button"
                      className={`btn btn-sm ${viewerMode === "pdf" ? "btn-primary" : ""}`}
                      onClick={() => setViewerMode("pdf")}
                    >
                      Embedded PDF
                    </button>
                    <button
                      type="button"
                      className={`btn btn-sm ${viewerMode === "text" ? "btn-primary" : ""}`}
                      onClick={() => setViewerMode("text")}
                    >
                      Extracted Text
                    </button>
                  </div>
                </div>

                {viewerMode === "pdf" ? (
                  <iframe
                    title={`PDF preview for ${selectedDoc.filename}`}
                    className="pdf-frame"
                    src={`/api/documents/${encodeURIComponent(selectedDoc.documentId)}/pdf#toolbar=0&navpanes=0`}
                  />
                ) : (
                  <div className="pdf-sheet">
                    <pre>{selectedDoc.rawText}</pre>
                  </div>
                )}
              </div>

              {/* Editable Extracted Fields pane */}
              <div className="stack-sm">
                <div className="eyebrow">Extracted Fields (Member Editable Before Submit)</div>

                <div className="field">
                  <label htmlFor="doc-provider">Provider</label>
                  <input
                    id="doc-provider"
                    type="text"
                    value={editProvider}
                    disabled={isOriginalLocked && !selectedDoc.isSupplement}
                    onChange={(e) => setEditProvider(e.target.value)}
                  />
                </div>

                <div className="field-grid">
                  <div className="field">
                    <label htmlFor="doc-visit-date">Visit Date</label>
                    <input
                      id="doc-visit-date"
                      type="date"
                      value={editVisitDate}
                      disabled={isOriginalLocked && !selectedDoc.isSupplement}
                      onChange={(e) => setEditVisitDate(e.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="doc-invoice-num">Invoice / Slip #</label>
                    <input
                      id="doc-invoice-num"
                      type="text"
                      value={editInvoiceNumber}
                      disabled={isOriginalLocked && !selectedDoc.isSupplement}
                      onChange={(e) => setEditInvoiceNumber(e.target.value)}
                    />
                  </div>
                </div>

                <div className="field-grid">
                  <div className="field">
                    <label htmlFor="doc-amount">Amount</label>
                    <input
                      id="doc-amount"
                      type="number"
                      value={editAmount}
                      disabled={isOriginalLocked && !selectedDoc.isSupplement}
                      onChange={(e) => setEditAmount(e.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="doc-currency">Currency</label>
                    <select
                      id="doc-currency"
                      value={editCurrency}
                      disabled={isOriginalLocked && !selectedDoc.isSupplement}
                      onChange={(e) => setEditCurrency(e.target.value as CurrencyCode)}
                    >
                      <option value="COP">COP</option>
                      <option value="EUR">EUR</option>
                      <option value="USD">USD</option>
                    </select>
                  </div>
                </div>

                <div className="field">
                  <label htmlFor="doc-diagnosis">Diagnosis / Clinical Note</label>
                  <input
                    id="doc-diagnosis"
                    type="text"
                    value={editDiagnosis}
                    disabled={isOriginalLocked && !selectedDoc.isSupplement}
                    onChange={(e) => setEditDiagnosis(e.target.value)}
                    placeholder="No diagnosis extracted"
                  />
                </div>

                <div className="stack-sm">
                  <div className="row-between">
                    <div className="eyebrow">Extracted Line Items ({editLines.length})</div>
                    {!(isOriginalLocked && !selectedDoc.isSupplement) && (
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() =>
                          setEditLines([
                            ...editLines,
                            { id: `li_${editLines.length + 1}`, description: "", amount: 0 }
                          ])
                        }
                      >
                        + Add Line Item
                      </button>
                    )}
                  </div>
                  {editLines.length === 0 ? (
                    <div style={{ fontSize: 12.5, color: "var(--red)" }}>
                      No itemized service lines detected in this PDF.
                    </div>
                  ) : (
                    editLines.map((li, idx) => (
                      <div key={li.id} className="line-item-row">
                        <input
                          type="text"
                          value={li.description}
                          placeholder="Service description"
                          disabled={isOriginalLocked && !selectedDoc.isSupplement}
                          onChange={(e) => {
                            const copy = [...editLines];
                            copy[idx] = { ...copy[idx], description: e.target.value };
                            setEditLines(copy);
                          }}
                        />
                        <input
                          type="number"
                          value={li.amount}
                          disabled={isOriginalLocked && !selectedDoc.isSupplement}
                          onChange={(e) => {
                            const copy = [...editLines];
                            copy[idx] = { ...copy[idx], amount: Number(e.target.value) };
                            setEditLines(copy);
                          }}
                        />
                      </div>
                    ))
                  )}
                </div>

                {!(isOriginalLocked && !selectedDoc.isSupplement) && (
                  <div className="row" style={{ marginTop: 4 }}>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => void handleSaveCorrections(false)}
                      disabled={busy}
                      data-testid="save-extraction-btn"
                    >
                      Save Extraction Corrections
                    </button>
                    {selectedDoc.role !== "ITEMIZED_INVOICE" && (
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => void handleSaveCorrections(true)}
                        disabled={busy}
                        data-testid="verify-as-invoice-btn"
                      >
                        Verify & Save as Itemized Invoice
                      </button>
                    )}
                    <span style={{ fontSize: 12, color: "var(--ink-soft)" }}>
                      Extracted original: {selectedDoc.extractedProvider} ·{" "}
                      {formatMoney(selectedDoc.extractedAmount, selectedDoc.extractedCurrency)}
                    </span>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Draft Save & Resume Card (Member Action) */}
      <section className="card">
        <div className="row-between">
          <div>
            <h3 className="card-title">Member Draft Notes · Save & Resume</h3>
            <p className="section-sub">
              Last saved to SQLite WAL:{" "}
              <span className="mono">{episode.draftSavedAt ?? "Not saved yet"}</span>
            </p>
          </div>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => void handleSaveDraft()}
            disabled={busy}
            data-testid="save-draft-btn"
          >
            Save Draft
          </button>
        </div>
        <div className="field" style={{ marginTop: 10 }}>
          <label htmlFor="episode-member-note">Context note for your episode draft</label>
          <textarea
            id="episode-member-note"
            rows={2}
            value={memberNote}
            onChange={(e) => setMemberNote(e.target.value)}
          />
        </div>
      </section>

      {/* Clearly Separated Simulated Partner Console */}
      <section className="partner-console" data-testid="claims-partner-console">
        <div className="partner-console-header">
          <div className="row">
            <span className="partner-tag">Simulated Partner Console · Demo Only</span>
            <strong style={{ fontSize: 13.5 }}>Mock Insurer Follow-Up Simulator</strong>
          </div>
          <span style={{ fontSize: 12, color: "var(--ink-muted)" }}>
            Separate from member actions · Triggers a simulated insurer document request
          </span>
        </div>
        <div className="row">
          <button
            type="button"
            className="btn btn-partner btn-sm"
            onClick={() => void handleSimulateInsurerLabRequest()}
            disabled={busy || !episode.originalPacket || episode.infoRequests.length > 0}
            data-testid="simulate-lab-request-btn"
          >
            Mock Insurer: Request Pre-Op Lab Results (REQ-LAB-01)
          </button>
          <span style={{ fontSize: 12, color: "var(--ink-muted)" }}>
            {!episode.originalPacket
              ? "Available after Packet v1 is submitted."
              : episode.infoRequests.length > 0
                ? "REQ-LAB-01 already sent by mock insurer."
                : "Requests 1 supporting lab report without asking the member to resubmit Packet v1."}
          </span>
        </div>
      </section>
    </div>
  );
}
