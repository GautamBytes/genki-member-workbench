import "./claims.css";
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
  const [selectedDocId, setSelectedDocId] = useState<string>(episode.documents[0]?.documentId ?? "");
  const [viewerMode, setViewerMode] = useState<"pdf" | "text">("pdf");
  const [memberNote, setMemberNote] = useState(episode.memberNote);
  const [feedback, setFeedback] = useState<{
    tone: "lime" | "green" | "amber" | "error";
    text: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [copiedSlip, setCopiedSlip] = useState(false);
  const [showReviewPath, setShowReviewPath] = useState(false);
  const [reviewReason, setReviewReason] = useState("");
  const [slipId, setSlipId] = useState<string | null>(null);
  const [copyFailed, setCopyFailed] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const inspector = useRef<HTMLElement>(null);
  useEffect(() => {
    if (slipId) {
      setCopiedSlip(false);
      setCopyFailed(false);
      dialog.current?.showModal();
    }
  }, [slipId]);

  const inspect = (id: string) => {
    setSelectedDocId(id);
    inspector.current?.scrollIntoView({ block: "start" });
    inspector.current?.focus({ preventScroll: true });
  };

  const selectedDoc: ClaimDocumentRecord | null =
    episode.documents.find((d) => d.documentId === selectedDocId) ?? episode.documents[0] ?? null;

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
    ? (episode.blockers.find(
        (b) =>
          b.documentId === selectedDoc.documentId &&
          (b.code === "NEEDS_REVIEW_DOCUMENT" || b.code === "INCOMPLETE_EXPENSE_FIELDS")
      ) ?? null)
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
          : `Saved extraction corrections for ${selectedDoc.filename}. Original extracted values remain preserved.`
      });
    } catch (err) {
      setFeedback({
        tone: "error",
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
        tone: "lime",
        text: `Removed ${doc.filename} from claimed expenses. The original PDF stays inspectable in this case and will not appear as a claimed expense in the submitted packet.`
      });
    } catch (err) {
      setFeedback({
        tone: "error",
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
        tone: "lime",
        text: `Restored ${doc.filename} to proposed claimed expenses for review.`
      });
    } catch (err) {
      setFeedback({
        tone: "error",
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
        tone: "error",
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
        tone: "error",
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
          ? "Member confirmed a second scan of the same invoice."
          : "Member confirmed separate billable visit.";
      const updated = await api.resolveDuplicate(doc.documentId, resolution, note);
      onEpisodeUpdated(updated);
      setFeedback({
        tone: "green",
        text:
          resolution === "DISMISSED_DUPLICATE"
            ? "Duplicate excluded. Both scans are still on file."
            : `Marked ${doc.filename} as a separate expense.`
      });
    } catch (err) {
      setFeedback({
        tone: "error",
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
        tone: "lime",
        text: `Draft saved (${updated.draftSavedAt}). You can reload and resume where you left off.`
      });
    } catch (err) {
      setFeedback({
        tone: "error",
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
      setSlipId(null);
      setFeedback({
        tone: res.uploadOutcome === "ADDED" ? "green" : "lime",
        text: res.message
      });
    } catch (err) {
      setFeedback({
        tone: "error",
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
        tone: res.uploadOutcome === "ADDED" ? "green" : "lime",
        text: res.message
      });
    } catch (err) {
      setFeedback({
        tone: "error",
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
          tone: "lime",
          text: "Already submitted. The original packet was reused."
        });
      } else {
        setFeedback({
          tone: "green",
          text: "Packet v1 saved with the simulated insurer."
        });
      }
    } catch (err) {
      if (err instanceof ApiError) {
        setFeedback({
          tone: "error",
          text: `[${err.status} ${err.code}] ${err.message}`
        });
      } else {
        setFeedback({ tone: "error", text: String(err) });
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
        tone: "error",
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
        text: "The simulated insurer requested one additional document."
      });
    } catch (err) {
      setFeedback({
        tone: "error",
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
              : "lime",
        text:
          res.supplementOutcome === "FULFILLED_ADDED"
            ? "Results attached. The original packet is unchanged."
            : res.message
      });
    } catch (err) {
      setFeedback({
        tone: "error",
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
              : "lime",
        text: res.message
      });
    } catch (err) {
      setFeedback({
        tone: "error",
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
      setCopyFailed(true);
      return;
    }
    setCopyFailed(false);
    setCopiedSlip(true);
    setTimeout(() => setCopiedSlip(false), 2000);
  }

  const firstSlip = episode.clinicRequestSlips.find((s) => s.expenseId === slipId);
  const remaining = episode.blockers.length;
  const ordered = episode.documents
    .filter((d) => !d.isSupplement)
    .sort((a, b) => (a.visitDate ?? "z").localeCompare(b.visitDate ?? "z"));

  return (
    <div className="gc stack-md">
      <div className="row-between gc-head">
        <div>
          <h2>Claim documents</h2>
          <p>
            {episode.memberName} · {episode.city}, {episode.country} · {episode.distinctVisitDates.length}{" "}
            visit dates
          </p>
        </div>
        <div className="row">
          <span className={"badge " + (isOriginalLocked || !remaining ? "badge-green" : "badge-amber")}>
            {isOriginalLocked
              ? episode.status.replace(/_/g, " ").toLowerCase()
              : remaining
                ? remaining + " to resolve"
                : "Ready to submit"}
          </span>
          <button
            type="button"
            className={isOriginalLocked ? "btn" : "btn btn-primary"}
            disabled={busy}
            onClick={() => void handleSubmitNormal()}
            data-testid={isOriginalLocked ? "repeat-submit-btn" : "submit-episode-btn"}
          >
            {isOriginalLocked ? "Test repeat submission" : "Submit sample claim"}
          </button>
        </div>
      </div>
      {feedback && (
        <div
          className={`callout callout-${feedback.tone} row-between`}
          role="status"
          data-testid="claims-feedback"
        >
          <span>{feedback.text}</span>
          <button type="button" className="btn btn-sm" onClick={() => setFeedback(null)}>
            Dismiss
          </button>
        </div>
      )}

      <div className="gc-grid">
        <section className="gc-list card">
          <div className="row-between">
            <h3>{ordered.length} PDFs · One claim</h3>
            <span className="meta-muted">By visit date</span>
          </div>
          <div className="gc-files">
            {ordered.map((d) => {
              const block = episode.blockers.find((b) => b.documentId === d.documentId);
              const excluded =
                d.duplicateResolution === "DISMISSED_DUPLICATE" ||
                d.claimDisposition === "EXCLUDED_NON_EXPENSE";
              const supporting =
                d.claimDisposition === "LINKED_SUPPORTING_DOC" || (d.role === "PAYMENT_SLIP_ONLY" && !block);
              const status = excluded
                ? "Excluded"
                : supporting
                  ? "Supporting"
                  : block?.code === "UNRESOLVED_DUPLICATE"
                    ? "Duplicate?"
                    : block
                      ? "Review"
                      : "Invoice";
              return (
                <button
                  type="button"
                  key={d.documentId}
                  className="gc-file"
                  onClick={() => inspect(d.documentId)}
                  title={d.filename}
                >
                  <span>
                    {d.visitDate
                      ? new Date(d.visitDate + "T00:00:00Z").toLocaleDateString("en-US", {
                          month: "short",
                          day: "numeric",
                          timeZone: "UTC"
                        })
                      : "No date"}
                  </span>
                  <b>{d.provider.split(",")[0]}</b>
                  <small
                    className={
                      "badge " +
                      (excluded || supporting ? "badge-neutral" : block ? "badge-amber" : "badge-green")
                    }
                  >
                    {status}
                  </small>
                  <span className={excluded ? "gc-cross" : ""}>
                    {supporting ? "—" : formatMoney(d.amount, d.currency)}
                  </span>
                </button>
              );
            })}
          </div>
          <div className="gc-total row-between">
            <div>
              <strong>{isOriginalLocked ? "Submitted total" : "Claimed total"}</strong>
              <small> ≈ €{episode.totalActiveEurEstimate.toFixed(2)} · Illustrative rate</small>
            </div>
            <b key={episode.totalActiveCop}>{formatMoney(episode.totalActiveCop, "COP")}</b>
          </div>
        </section>
        <section className="gc-actions" aria-label="Claim actions">
          {!isOriginalLocked &&
            episode.blockers.map((b) => {
              const doc = episode.documents.find((d) => d.documentId === b.documentId);
              if (!doc) return null;
              const duplicate = b.code === "UNRESOLVED_DUPLICATE";
              const needInvoice = b.code === "MISSING_ITEMIZED_INVOICE";
              const slip = episode.clinicRequestSlips.find((s) => s.expenseId === b.expenseId);
              return (
                <div className={needInvoice ? "card-sky" : "card"} key={b.documentId + b.code}>
                  <h3>
                    {duplicate
                      ? "Is this a second scan?"
                      : needInvoice
                        ? "Ask for an itemized invoice"
                        : "Check this upload"}
                  </h3>
                  <p>
                    {duplicate ? (
                      <>
                        This {formatMoney(doc.amount, doc.currency)} upload may repeat a bill already on file.
                        {doc.invoiceNumber && (
                          <>
                            {" "}
                            Check invoice <b>{doc.invoiceNumber}</b>.
                          </>
                        )}
                      </>
                    ) : needInvoice ? (
                      <>{doc.provider} supplied a card slip. The service breakdown is missing.</>
                    ) : (
                      b.message
                    )}
                  </p>
                  <div className="row">
                    {duplicate && (
                      <>
                        <button
                          type="button"
                          className="btn btn-dark"
                          disabled={busy}
                          data-testid="dismiss-duplicate-btn"
                          onClick={() => void handleResolveDuplicate(doc, "DISMISSED_DUPLICATE")}
                        >
                          Dismiss duplicate
                        </button>
                        <button
                          type="button"
                          className="btn"
                          disabled={busy}
                          onClick={() => void handleResolveDuplicate(doc, "KEPT_SEPARATE")}
                        >
                          Keep both
                        </button>
                      </>
                    )}
                    {slip && (
                      <button
                        type="button"
                        className="btn btn-dark"
                        data-testid="clinic-slip-btn"
                        onClick={() => setSlipId(slip.expenseId)}
                      >
                        Clinic request · EN / ES
                      </button>
                    )}
                    {needInvoice && doc.filename.startsWith("05_ortopedia_andina") && (
                      <button
                        className="btn"
                        disabled={busy}
                        data-testid="attach-itemized-btn"
                        onClick={() => void handleAttachItemizedFixture()}
                      >
                        Attach sample invoice
                      </button>
                    )}
                    {!needInvoice && !duplicate && (
                      <button
                        className="btn btn-danger-outline"
                        disabled={busy}
                        data-testid={"blocker-remove-" + doc.documentId}
                        onClick={() => void handleRemoveFromClaimed(doc)}
                      >
                        Exclude from claim
                      </button>
                    )}
                    <button className="gc-link" onClick={() => inspect(doc.documentId)}>
                      Inspect PDF
                    </button>
                  </div>
                </div>
              );
            })}
          {!isOriginalLocked && !remaining && (
            <div className="card-lime">
              <h3>Ready for review</h3>
              <p>
                {completeExpenses.length} expenses across {episode.distinctVisitDates.length} dates. Only the
                simulated insurer receives this packet.
              </p>
            </div>
          )}
          {/* Bilingual EN/ES Clinic Request Slip (Pale Sky Surface for Calm Readability) */}
          {firstSlip && (
            <dialog
              ref={dialog}
              onClose={() => setSlipId(null)}
              aria-labelledby="slip-title"
              className="gc-slip card-sky"
              data-testid="clinic-request-slip"
            >
              <div className="stack-sm">
                <div className="row-between">
                  <div>
                    <div className="eyebrow">Ready to Copy or Print Locally</div>
                    <h3 className="card-title" style={{ marginTop: 2 }}>
                      <span id="slip-title">Itemized invoice request</span>
                    </h3>
                  </div>
                  <div className="row no-print">
                    <button
                      type="button"
                      className="btn btn-sm btn-dark"
                      onClick={() =>
                        void handleCopyClinicSlip(
                          `${firstSlip.englishText}\n\n---\n\n${firstSlip.spanishText}`
                        )
                      }
                    >
                      {copiedSlip ? "Copied EN + ES Slip" : "Copy EN + ES Slip"}
                    </button>
                    <button type="button" className="btn btn-sm" onClick={() => window.print()}>
                      Print slip
                    </button>
                    <button
                      className="btn btn-sm"
                      data-testid="close-slip-btn"
                      onClick={() => dialog.current?.close()}
                    >
                      Close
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
                      Español
                    </div>
                    <div className="slip-box" lang="es">
                      {firstSlip.spanishText}
                    </div>
                  </div>
                </div>
                {copyFailed && <p role="alert">Clipboard unavailable. Select the text above to copy it.</p>}
              </div>
            </dialog>
          )}

          {/* Immutable Packet & Versioned Supplements Evidence */}
          {episode.originalPacket && (
            <div className="stack-sm">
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
                    <div style={{ fontSize: 13.5, marginTop: 3 }}>
                      <span className="tabular">
                        {episode.originalPacket.expenseCount} expenses ·{" "}
                        {episode.originalPacket.documentCount} documents ·{" "}
                        {formatMoney(episode.originalPacket.totalCop, "COP")}
                      </span>
                    </div>
                    <div className="meta-muted mono" style={{ marginTop: 4 }}>
                      Packet {episode.originalPacket.packetId} · SHA-256 {episode.originalPacket.packetHash}
                    </div>
                  </div>
                  <span className="badge badge-green">Locked · Unchanged</span>
                </div>
              </div>

              {activeLabRequest && (
                <div className="callout callout-amber stack-sm" data-testid="open-lab-request">
                  <div className="row-between">
                    <div>
                      <strong>
                        Mock Insurer Follow-Up Request ({activeLabRequest.requestId}):{" "}
                        {activeLabRequest.requestedItem}
                      </strong>
                      <div style={{ fontSize: 13, marginTop: 3 }}>{activeLabRequest.reason}</div>
                    </div>
                    <span
                      className={`badge ${
                        activeLabRequest.status === "NEEDS_REVIEW" ? "badge-error" : "badge-amber"
                      }`}
                    >
                      {activeLabRequest.status === "NEEDS_REVIEW" ? "Needs Review" : "Open · Action Needed"}
                    </span>
                  </div>

                  {activeLabRequest.pendingReviewNote && (
                    <div className="callout callout-error" data-testid="supplement-review-state">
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
                      Attach sample results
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
                      Upload a PDF
                    </button>
                  </div>
                </div>
              )}

              {episode.supplements.map((s) => (
                <div key={s.supplementId} className="callout callout-lime" data-testid="supplement-diff-card">
                  <div className="row-between">
                    <strong>Supplement #{s.supplementSeq} attached</strong>
                    <span className="badge badge-green">Original v1 intact</span>
                  </div>
                  <div style={{ fontSize: 13, marginTop: 4 }}>{s.diffSummary}</div>
                  <div className="meta-muted mono" style={{ marginTop: 4 }}>
                    <details>
                      <summary>Compare packet hashes</summary>
                      {s.addedFilename}
                      <br />
                      Supplement {s.supplementHash}
                      <br />
                      Original {s.originalPacketHashUnchanged}
                    </details>
                  </div>
                </div>
              ))}
            </div>
          )}

          {isOriginalLocked && (
            <div className="gc-partner" data-testid="claims-partner-console">
              <span className="eyebrow">Simulated insurer</span>
              <button
                type="button"
                className="btn btn-sm"
                data-testid="simulate-lab-request-btn"
                disabled={busy || episode.infoRequests.length > 0}
                onClick={() => void handleSimulateInsurerLabRequest()}
              >
                {episode.infoRequests.length ? "Follow-up requested" : "Request lab results"}
              </button>
            </div>
          )}
        </section>
      </div>
      {/* Unavailable Paperwork Review Path */}
      {episode.hasUnavailablePaperworkReviewPath && (
        <div className="card-subtle">
          <div className="row-between">
            <div>
              <strong style={{ fontSize: 13.5 }}>Itemized invoice unavailable or paperwork ambiguous?</strong>
              <div className="meta-muted" style={{ marginTop: 2 }}>
                Open a separate manual review path where supported by the simulated insurer.
              </div>
            </div>
            <button type="button" className="btn btn-sm" onClick={() => setShowReviewPath((v) => !v)}>
              {showReviewPath ? "Hide Review Path" : "Unavailable Paperwork Review Path"}
            </button>
          </div>

          {showReviewPath && (
            <div className="stack-sm" style={{ marginTop: 12 }}>
              <div className="field">
                <label htmlFor="manual-review-reason">
                  Explain why the itemized invoice cannot be obtained (min 12 chars)
                </label>
                <textarea
                  id="manual-review-reason"
                  rows={2}
                  value={reviewReason}
                  onChange={(e) => setReviewReason(e.target.value)}
                  placeholder="Example: Clinic closed permanently after visit; only card slip and doctor note available."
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
                <span className="meta-muted">Insurer reviewer decides acceptance.</span>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 2. Expenses by Visit Date */}
      <details className="card gc-detail">
        <summary>Expenses &amp; supporting documents · {episode.expenses.length} records</summary>
        <div className="row-between" style={{ marginBottom: 14 }}>
          <div>
            <h3 className="card-title">
              Expenses by Visit Date & Supporting Documents ({episode.expenses.length})
            </h3>
            <p className="section-sub">
              Every visit date stays separate and linked to its exact PDF evidence.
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
                      <div style={{ fontWeight: 600 }}>{exp.provider}</div>
                      {exp.lineItems.length > 0 && (
                        <div className="meta-muted" style={{ marginTop: 2 }}>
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
                            onClick={() => inspect(d.documentId)}
                          >
                            {d.claimDisposition === "LINKED_SUPPORTING_DOC"
                              ? "Supporting PDF"
                              : d.role === "PAYMENT_SLIP_ONLY"
                                ? "Card Slip"
                                : d.role === "UNCERTAIN"
                                  ? "Unclassified PDF"
                                  : "Invoice PDF"}
                            : <span className="mono">{d.filename.slice(0, 20)}…</span>
                          </button>
                        ))}
                      </div>
                    </td>
                    <td className="mono tabular">
                      {exp.status === "NEEDS_REVIEW" ? (
                        <>
                          COP 0
                          <div style={{ fontSize: 11.5, color: "var(--amber)" }}>Contributes no amount</div>
                        </>
                      ) : (
                        <>
                          {formatMoney(exp.amount, exp.currency)}
                          <div className="meta-muted">≈ €{exp.eurEstimate.toFixed(2)}</div>
                        </>
                      )}
                    </td>
                    <td>
                      {exp.status === "COMPLETE" && <span className="badge badge-green">Complete</span>}
                      {exp.status === "NEEDS_REVIEW" && (
                        <span className="badge badge-amber">Needs review</span>
                      )}
                      {exp.status === "MISSING_ITEMIZED_INVOICE" && (
                        <span className="badge badge-error">Missing itemized invoice</span>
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
      </details>

      {/* 3. Side-by-Side Source PDF & Editable Extraction Inspector */}
      <section ref={inspector} tabIndex={-1} className="split-episode">
        <div className="card stack-sm">
          <div className="row-between">
            <h3 className="card-title">Uploaded PDFs ({episode.documents.length})</h3>
            <span className="eyebrow">Inspect</span>
          </div>

          {episode.documents.map((doc) => {
            const isSelected = doc.documentId === selectedDoc?.documentId;
            const isDismissed =
              (Boolean(doc.suspectedDuplicateOfId) && doc.duplicateResolution === "DISMISSED_DUPLICATE") ||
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
                className={`doc-item ${isSelected ? "selected" : ""} ${isDismissed ? "dismissed" : ""}`}
                onClick={() => setSelectedDocId(doc.documentId)}
                data-testid={`doc-btn-${doc.documentId}`}
              >
                <div className="row-between" style={{ width: "100%" }}>
                  <span className="mono meta-muted">{doc.visitDate ?? "No date"}</span>
                  {doc.isSupplement ? (
                    <span className="badge badge-lime">Supplement #{doc.supplementSeq}</span>
                  ) : doc.claimDisposition === "EXCLUDED_NON_EXPENSE" ? (
                    <span className="badge badge-neutral">Excluded (kept)</span>
                  ) : doc.claimDisposition === "LINKED_SUPPORTING_DOC" ? (
                    <span className="badge badge-sky">Supporting doc</span>
                  ) : hasNeedsReview ? (
                    <span className="badge badge-amber">Needs review</span>
                  ) : doc.role === "PAYMENT_SLIP_ONLY" ? (
                    <span className="badge badge-error">Slip only</span>
                  ) : doc.suspectedDuplicateOfId && doc.duplicateResolution === "PENDING" ? (
                    <span className="badge badge-amber">Suspected duplicate</span>
                  ) : isDismissed ? (
                    <span className="badge badge-neutral">Dismissed</span>
                  ) : (
                    <span className="badge badge-green">Itemized PDF</span>
                  )}
                </div>
                <div style={{ fontWeight: 600, fontSize: 13.5 }}>{doc.provider}</div>
                <div className="row-between" style={{ width: "100%", fontSize: 12 }}>
                  <span className="mono meta-muted">
                    {doc.filename.length > 26 ? `${doc.filename.slice(0, 26)}…` : doc.filename}
                  </span>
                  <span className="mono tabular" style={{ fontWeight: 600 }}>
                    {formatMoney(doc.amount, doc.currency)}
                  </span>
                </div>
              </button>
            );
          })}
        </div>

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
                {selectedDoc.editedByMember && <span className="badge badge-sky">Edited by member</span>}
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

            {selectedDoc.claimDisposition === "EXCLUDED_NON_EXPENSE" && (
              <div className="callout callout-lime row-between" data-testid="excluded-doc-banner">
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
              <div className="callout callout-sky row-between" data-testid="linked-supporting-banner">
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

            {selectedDocBlocker && !isOriginalLocked && (
              <div className="callout callout-amber stack-sm" data-testid="needs-review-panel">
                <div>
                  <strong>Needs Review — Cannot Count as a Completed Expense</strong>
                  <div style={{ fontSize: 13, marginTop: 4 }}>
                    This upload contributes <strong>COP 0</strong> and blocks normal submission until
                    resolved:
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
                    onChange={(e) => void handleReplaceDocumentUpload(selectedDoc, e.target.files?.[0])}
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
                        padding: "7px 10px",
                        borderRadius: 10,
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

            {selectedDoc.suspectedDuplicateOfId && (
              <div
                className={`callout ${
                  selectedDoc.duplicateResolution === "PENDING" ? "callout-amber" : "callout-lime"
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
                  <div style={{ fontSize: 13, marginTop: 3 }}>{selectedDoc.duplicateReason}</div>
                </div>
                {!isOriginalLocked && (
                  <div className="row">
                    <button
                      type="button"
                      className="btn btn-dark btn-sm"
                      onClick={() => void handleResolveDuplicate(selectedDoc, "DISMISSED_DUPLICATE")}
                      disabled={busy || selectedDoc.duplicateResolution === "DISMISSED_DUPLICATE"}
                      data-testid="inspector-dismiss-duplicate-btn"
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

            {selectedDoc.role === "PAYMENT_SLIP_ONLY" &&
              episode.blockers.some((b) => b.documentId === selectedDoc.documentId) && (
                <div className="callout callout-error row-between">
                  <div>
                    <strong>Missing Itemized Invoice:</strong> This card slip confirms payment but lacks
                    itemized services and diagnosis.
                  </div>
                  <div className="row">
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => setSlipId(selectedDoc.expenseId)}
                    >
                      Open EN/ES Clinic Slip
                    </button>
                    <button
                      type="button"
                      className="btn btn-dark btn-sm"
                      onClick={() => void handleAttachItemizedFixture()}
                      disabled={busy}
                      data-testid="inspector-attach-itemized-btn"
                    >
                      Attach Itemized Invoice PDF
                    </button>
                  </div>
                </div>
              )}

            <div className="split-inspector">
              <div className="pdf-container">
                <div className="pdf-toolbar">
                  <span className="meta-muted mono">
                    ID {selectedDoc.documentId} · {selectedDoc.sha256.slice(0, 10)}
                  </span>
                  <div className="row">
                    <button
                      type="button"
                      className={`btn btn-sm ${viewerMode === "pdf" ? "btn-dark" : ""}`}
                      onClick={() => setViewerMode("pdf")}
                    >
                      Embedded PDF
                    </button>
                    <button
                      type="button"
                      className={`btn btn-sm ${viewerMode === "text" ? "btn-dark" : ""}`}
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

              <div className="stack-sm">
                <div className="eyebrow">Extracted Fields (Member Editable)</div>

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
                    <div style={{ fontSize: 12.5, color: "var(--error)" }}>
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
                      className="btn btn-dark btn-sm"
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
                    <span className="meta-muted">
                      Original: {selectedDoc.extractedProvider} ·{" "}
                      {formatMoney(selectedDoc.extractedAmount, selectedDoc.extractedCurrency)}
                    </span>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* 4. Draft Save & Resume */}
      <section className="card">
        <div className="row-between">
          <div>
            <h3 className="card-title">Member Draft Notes · Save & Resume</h3>
            <p className="meta-muted" style={{ margin: "3px 0 0 0" }}>
              Last saved: <span className="mono">{episode.draftSavedAt ?? "Not saved yet"}</span>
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
        <div className="field" style={{ marginTop: 12 }}>
          <label htmlFor="episode-member-note">Context note for your episode draft</label>
          <textarea
            id="episode-member-note"
            rows={2}
            value={memberNote}
            onChange={(e) => setMemberNote(e.target.value)}
          />
        </div>
      </section>
    </div>
  );
}
