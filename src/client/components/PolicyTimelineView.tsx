import { useState } from "react";
import type {
  PolicyDocumentVersion,
  PolicyEvalSuiteResult,
  PolicyTimelinePayload
} from "../../shared/types";
import { api } from "../api";

interface Props {
  timeline: PolicyTimelinePayload;
  onTimelineUpdated: (next: PolicyTimelinePayload) => void;
}

export function PolicyTimelineView({ timeline, onTimelineUpdated }: Props) {
  const [selectedMemberId, setSelectedMemberId] = useState<string>(
    timeline.members[0]?.memberId ?? "mem_sofia"
  );
  const [inspectVersion, setInspectVersion] = useState<PolicyDocumentVersion | null>(null);
  const [evalResult, setEvalResult] = useState<PolicyEvalSuiteResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState<string | null>(null);

  const [selectedClaimDocId, setSelectedClaimDocId] = useState<string>(
    timeline.claimDocuments[0]?.documentId ?? ""
  );
  const [linkedUploadDateOverride, setLinkedUploadDateOverride] = useState("2026-11-18");
  const [linkedContradictionDate, setLinkedContradictionDate] = useState("");

  const [visitTitle, setVisitTitle] = useState("Manual Visit Policy Check");
  const [visitProvider, setVisitProvider] = useState("Ortopedia Andina Consultorio, Bogotá");
  const [visitDate, setVisitDate] = useState("2026-10-24");
  const [uploadedAt, setUploadedAt] = useState("2026-11-18");
  const [conflictingDate, setConflictingDate] = useState("");
  const [ambiguousDateText, setAmbiguousDateText] = useState("");

  const member =
    timeline.members.find((m) => m.memberId === selectedMemberId) ?? timeline.members[0];
  const versionMap = new Map(timeline.versions.map((v) => [v.versionId, v]));
  const selectedClaimDoc =
    timeline.claimDocuments.find((d) => d.documentId === selectedClaimDocId) ??
    timeline.claimDocuments[0] ??
    null;

  async function handleLinkClaimsPdf() {
    if (!selectedClaimDoc) return;
    setBusy(true);
    setBanner(null);
    try {
      const res = await api.addPolicyVisit({
        memberId: member.memberId,
        linkedDocumentId: selectedClaimDoc.documentId,
        uploadedAt: linkedUploadDateOverride.trim() || selectedClaimDoc.uploadedAt,
        conflictingDate: linkedContradictionDate.trim() || null
      });
      onTimelineUpdated(res.timeline);
      setBanner(
        `Linked Claims PDF "${selectedClaimDoc.filename}" (visit ${res.visit.visitDate ?? "missing"}, uploaded ${res.visit.uploadedAt}) → ${res.visit.resolution.policyVersionId ?? res.visit.resolution.status.replace(/_/g, " ")}.`
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleAddVisit(override?: {
    title: string;
    provider: string;
    visitDate: string | null;
    uploadedAt: string;
    conflictingDate?: string | null;
    ambiguousDateText?: string | null;
  }) {
    setBusy(true);
    setBanner(null);
    try {
      const payload = override ?? {
        title: visitTitle,
        provider: visitProvider,
        visitDate: visitDate.trim() || null,
        uploadedAt: uploadedAt.trim() || "2026-11-18",
        conflictingDate: conflictingDate.trim() || null,
        ambiguousDateText: ambiguousDateText.trim() || null
      };
      const res = await api.addPolicyVisit({
        memberId: member.memberId,
        ...payload
      });
      onTimelineUpdated(res.timeline);
      setBanner(
        `Recorded visit "${res.visit.title}" → ${res.visit.resolution.status.replace(/_/g, " ")}${
          res.visit.resolution.policyVersionId
            ? ` (${res.visit.resolution.policyVersionId})`
            : ""
        }.`
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmPendingNative() {
    setBusy(true);
    setBanner(null);
    try {
      const updated = await api.confirmPendingContract("mem_elena", "2026-12-20");
      onTimelineUpdated(updated);
      setBanner(
        "Simulated insurer confirmation received: Elena Rossi's Genki Native contract is now CONFIRMED starting 2026-12-20 (Dec 16–19 gap remains visible)."
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleRunEvals() {
    setBusy(true);
    try {
      const res = await api.runPolicyEvals();
      setEvalResult(res);
    } finally {
      setBusy(false);
    }
  }

  const elenaHasPending = timeline.members
    .find((m) => m.memberId === "mem_elena")
    ?.periods.some((p) => p.status === "PENDING_CONFIRMATION");

  return (
    <div className="stack-md">
      {/* 1. Header + Soft Pale-Lime / Pale-Sky Staggered Member Comparison */}
      <section className="card stack-md">
        <div className="row-between">
          <div>
            <div className="eyebrow">Member Center · Contract & Document Version Timeline</div>
            <h2 className="section-title" style={{ marginTop: 4 }}>
              Policy Transition Timeline
            </h2>
            <p className="section-sub">
              Genki’s <strong>September 1, 2026 Native terms</strong> (launched{" "}
              <span className="mono">{timeline.comparison.termsLaunchDate}</span>) activate on each
              member’s own renewal date. Document lookup is separate from claim eligibility.
            </p>
          </div>
          <div className="row">
            <span className="badge badge-neutral">Version Lookup ≠ Claim Eligibility</span>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => void handleRunEvals()}
              disabled={busy}
              data-testid="run-policy-evals-btn"
            >
              Run Policy Eval Suite (10 cases)
            </button>
          </div>
        </div>

        <div className="grid-2">
          {timeline.comparison.members.map((cm, idx) => (
            <div key={cm.memberId} className={idx === 0 ? "card-lime" : "card-sky"}>
              <div className="row-between">
                <strong style={{ fontSize: 16 }}>{cm.name}</strong>
                <span className="badge badge-dark tabular">Effective {cm.effectiveDate}</span>
              </div>
              <div style={{ fontSize: 13.5, marginTop: 8 }}>
                Active terms on <span className="mono">2026-11-10</span>:{" "}
                <strong className="mono">{cm.activeOnNov10_2026}</strong>
              </div>
              <div className="meta-muted" style={{ marginTop: 4 }}>
                Same late-Sept 2026 launch notice (<span className="mono">2026-09-24</span>),
                applied on each member’s renewal anniversary.
              </div>
            </div>
          ))}
        </div>
      </section>

      {banner && (
        <div className="callout callout-lime row-between" role="status" data-testid="policy-banner">
          <span>{banner}</span>
          <button type="button" className="btn btn-sm" onClick={() => setBanner(null)}>
            Dismiss
          </button>
        </div>
      )}

      {/* 2. Member Switcher, Prominent Gaps / Pending Transitions & Contract Periods */}
      <section className="card stack-md">
        <div className="row-between">
          <div className="row">
            {timeline.members.map((m) => (
              <button
                key={m.memberId}
                type="button"
                className={`btn btn-sm ${m.memberId === member.memberId ? "btn-dark" : ""}`}
                onClick={() => setSelectedMemberId(m.memberId)}
                data-testid={`select-member-${m.memberId}`}
              >
                {m.name}
                {m.nativeTerms2026EffectiveDate
                  ? ` (${m.nativeTerms2026EffectiveDate})`
                  : " (Traveler → Native)"}
              </button>
            ))}
          </div>
          <span className="meta-muted">
            {member.nationality} · {member.renewalAnniversaryLabel}
          </span>
        </div>

        {member.detectedGaps.map((gap) => (
          <div
            key={`${gap.startDate}_${gap.endDate}`}
            className="callout callout-error"
            data-testid="coverage-gap-banner"
          >
            <strong>
              Coverage Gap Flagged ({gap.days} days: {gap.startDate} to {gap.endDate}):
            </strong>{" "}
            {gap.reason}
          </div>
        ))}

        <div>
          <div className="eyebrow" style={{ marginBottom: 10 }}>
            Recorded Contract Periods ({member.periods.length})
          </div>
          <div className="grid-2">
            {member.periods.map((p) => {
              const ver = versionMap.get(p.policyVersionId);
              return (
                <div
                  key={p.periodId}
                  className={
                    p.status === "PENDING_CONFIRMATION"
                      ? "callout callout-amber stack-sm"
                      : "card-subtle stack-sm"
                  }
                  data-testid={`period-${p.periodId}`}
                >
                  <div className="row-between">
                    <div>
                      <strong style={{ fontSize: 15 }}>
                        {p.product} · {p.tier}
                      </strong>
                      <div className="mono" style={{ fontSize: 13, marginTop: 2 }}>
                        {p.startDate} → {p.endDate ?? "Ongoing"}
                      </div>
                    </div>
                    {p.status === "CONFIRMED" && (
                      <span className="badge badge-green">Confirmed</span>
                    )}
                    {p.status === "SCHEDULED" && (
                      <span className="badge badge-sky">Scheduled Renewal</span>
                    )}
                    {p.status === "PENDING_CONFIRMATION" && (
                      <span className="badge badge-amber">Pending confirmation · Inactive</span>
                    )}
                  </div>

                  <div style={{ fontSize: 13.5 }}>
                    <strong>Policy Version:</strong>{" "}
                    <span className="badge badge-lime mono">{p.policyVersionId}</span>{" "}
                    <span className="meta-muted">({ver?.versionLabel})</span>
                  </div>

                  <div style={{ fontSize: 13, color: "var(--ink-muted)" }}>{p.notes}</div>

                  {!p.autoRenews && (
                    <div style={{ fontSize: 12.5, color: "var(--amber)", fontWeight: 600 }}>
                      Ends on {p.endDate} without automatic renewal.
                    </div>
                  )}

                  <div className="row-between" style={{ marginTop: 4 }}>
                    <span className="meta-muted">{p.transitionSourceLabel}</span>
                    {ver && (
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => setInspectVersion(ver)}
                      >
                        View Policy Source
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {inspectVersion && (
        <section className="card" data-testid="policy-source-drawer">
          <div className="row-between">
            <div>
              <div className="eyebrow">Recorded Policy Source Excerpt</div>
              <h3 className="card-title" style={{ marginTop: 2 }}>
                {inspectVersion.title} ({inspectVersion.versionId})
              </h3>
            </div>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setInspectVersion(null)}
            >
              Close Source
            </button>
          </div>
          <div className="pdf-sheet" style={{ marginTop: 12, minHeight: "auto" }}>
            <pre>{inspectVersion.excerptMarkdown}</pre>
          </div>
        </section>
      )}

      {/* 3. Linked Claims PDF Lookup + Visits Table + Manual Lookup */}
      <section className="card stack-md">
        <div className="row-between">
          <div>
            <h3 className="card-title">
              Visits & Policy-Version Lookup — {member.name}
            </h3>
            <p className="section-sub">
              Uses the recorded visit date—not the upload date—to identify the applicable policy
              version.
            </p>
          </div>
        </div>

        {/* Option A: Evidence-Backed Lookup Connected to Claims PDF */}
        <div className="card-sky stack-sm" data-testid="linked-claims-pdf-lookup">
          <div className="row-between">
            <div>
              <div className="eyebrow">Evidence-Backed Lookup · Connected to Claims Episode</div>
              <strong style={{ fontSize: 15 }}>
                Select an Existing Claims PDF for Policy-Version Lookup ({member.name})
              </strong>
            </div>
            {selectedClaimDoc && (
              <a
                href={selectedClaimDoc.pdfUrl}
                target="_blank"
                rel="noreferrer"
                className="btn btn-sm"
                data-testid="preview-selected-claim-pdf-link"
              >
                Open Original PDF ({selectedClaimDoc.filename})
              </a>
            )}
          </div>

          <div className="grid-3">
            <div className="field">
              <label htmlFor="linked-claim-doc-select">Existing Claims PDF</label>
              <select
                id="linked-claim-doc-select"
                value={selectedClaimDoc?.documentId ?? ""}
                onChange={(e) => setSelectedClaimDocId(e.target.value)}
                data-testid="linked-claim-doc-select"
              >
                {timeline.claimDocuments.map((d) => (
                  <option key={d.documentId} value={d.documentId}>
                    {d.filename} ({d.visitDate ?? "missing date"} · {d.provider})
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="linked-upload-date">Upload Date (e.g. after Nov 1 renewal)</label>
              <input
                id="linked-upload-date"
                type="date"
                value={linkedUploadDateOverride}
                onChange={(e) => setLinkedUploadDateOverride(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="linked-contradiction-date">
                Optional Contradicting Date (Needs review)
              </label>
              <input
                id="linked-contradiction-date"
                type="date"
                value={linkedContradictionDate}
                onChange={(e) => setLinkedContradictionDate(e.target.value)}
              />
            </div>
          </div>

          {selectedClaimDoc && (
            <div className="row-between" style={{ fontSize: 13 }}>
              <span>
                Visit date:{" "}
                <strong className="mono">{selectedClaimDoc.visitDate ?? "Missing"}</strong> ·
                Uploaded:{" "}
                <strong className="mono">
                  {linkedUploadDateOverride || selectedClaimDoc.uploadedAt}
                </strong>
              </span>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={busy}
                onClick={() => void handleLinkClaimsPdf()}
                data-testid="link-claims-pdf-btn"
              >
                Use Selected Claims PDF for Policy Lookup
              </button>
            </div>
          )}
        </div>

        <div
          className="table-scroll"
          role="region"
          aria-label="Recorded visits and policy version lookup"
          tabIndex={0}
        >
          <table className="data-table">
            <thead>
              <tr>
                <th>Visit / Linked Document</th>
                <th>Visit Date</th>
                <th>Uploaded</th>
                <th>Recorded Policy Version</th>
                <th>Explanation</th>
              </tr>
            </thead>
            <tbody>
              {member.visits.map((v) => (
                <tr key={v.visitId} data-testid={`visit-row-${v.visitId}`}>
                  <td>
                    <div style={{ fontWeight: 600 }}>{v.title}</div>
                    <div className="row" style={{ marginTop: 4 }}>
                      <span className="meta-muted">{v.provider}</span>
                      {v.linkedDocumentUrl ? (
                        <a
                          href={v.linkedDocumentUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="btn btn-sm"
                          data-testid={`open-linked-pdf-${v.visitId}`}
                        >
                          Open Linked PDF: {v.documentRef}
                        </a>
                      ) : (
                        <span className="meta-muted mono">{v.documentRef}</span>
                      )}
                    </div>
                  </td>
                  <td className="mono">
                    {v.visitDate ?? <span style={{ color: "var(--amber)" }}>Missing</span>}
                    {v.conflictingDate && (
                      <div style={{ fontSize: 11.5, color: "var(--error)" }}>
                        Conflicts with {v.conflictingDate}
                      </div>
                    )}
                    {v.ambiguousDateText && (
                      <div style={{ fontSize: 11.5, color: "var(--amber)" }}>
                        "{v.ambiguousDateText}"
                      </div>
                    )}
                  </td>
                  <td className="mono">{v.uploadedAt}</td>
                  <td>
                    {v.resolution.status === "RESOLVED_POLICY_VERSION" && (
                      <span className="badge badge-lime mono">{v.resolution.policyVersionId}</span>
                    )}
                    {v.resolution.status === "PENDING_CONFIRMATION" && (
                      <span className="badge badge-amber">Pending confirmation</span>
                    )}
                    {v.resolution.status === "COVERAGE_GAP" && (
                      <span className="badge badge-error">Coverage gap</span>
                    )}
                    {v.resolution.status === "NEEDS_REVIEW" && (
                      <span className="badge badge-amber">Needs review</span>
                    )}
                  </td>
                  <td style={{ fontSize: 13, color: "var(--ink-muted)" }}>
                    {v.resolution.explanation}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Option B: Separate Manual Date Lookup */}
        <div className="card-subtle stack-sm">
          <div className="row-between">
            <div>
              <div className="eyebrow">Separate Option · Manual Lookup</div>
              <strong style={{ fontSize: 14 }}>
                Manual Policy-Version Lookup (Without Linking a Claims PDF)
              </strong>
            </div>
            <div className="row">
              <button
                type="button"
                className="btn btn-sm"
                disabled={busy}
                onClick={() =>
                  void handleAddVisit({
                    title: "Oct 24 Orthopedic Invoice (Uploaded After Nov 1 Renewal)",
                    provider: "Ortopedia Andina Consultorio, Bogotá",
                    visitDate: "2026-10-24",
                    uploadedAt: "2026-11-18"
                  })
                }
                data-testid="quick-late-upload-btn"
              >
                + Late Upload (Oct 24 → Nov 18)
              </button>
              <button
                type="button"
                className="btn btn-sm"
                disabled={busy}
                onClick={() =>
                  void handleAddVisit({
                    title: "Undated Pharmacy Receipt",
                    provider: "Farmatodo Chicó",
                    visitDate: null,
                    uploadedAt: "2026-11-19"
                  })
                }
                data-testid="quick-missing-date-btn"
              >
                + Missing Date (Needs review)
              </button>
              <button
                type="button"
                className="btn btn-sm"
                disabled={busy}
                onClick={() =>
                  void handleAddVisit({
                    title: "Conflicting Discharge Summary vs Invoice",
                    provider: "Clínica del Country",
                    visitDate: "2026-10-31",
                    conflictingDate: "2026-11-02",
                    uploadedAt: "2026-11-19"
                  })
                }
                data-testid="quick-conflicting-date-btn"
              >
                + Conflicting Dates (Oct 31 vs Nov 2)
              </button>
            </div>
          </div>

          <div className="grid-3">
            <div className="field">
              <label htmlFor="pv-title">Invoice / Visit Title</label>
              <input
                id="pv-title"
                type="text"
                value={visitTitle}
                onChange={(e) => setVisitTitle(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="pv-visit-date">Visit Date (blank for Missing)</label>
              <input
                id="pv-visit-date"
                type="date"
                value={visitDate}
                onChange={(e) => setVisitDate(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="pv-upload-date">Upload Date</label>
              <input
                id="pv-upload-date"
                type="date"
                value={uploadedAt}
                onChange={(e) => setUploadedAt(e.target.value)}
              />
            </div>
          </div>

          <div className="grid-3">
            <div className="field">
              <label htmlFor="pv-provider">Provider</label>
              <input
                id="pv-provider"
                type="text"
                value={visitProvider}
                onChange={(e) => setVisitProvider(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="pv-conflict">Optional Conflicting Record Date</label>
              <input
                id="pv-conflict"
                type="date"
                value={conflictingDate}
                onChange={(e) => setConflictingDate(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="pv-ambiguous">Optional Ambiguous Date Text</label>
              <input
                id="pv-ambiguous"
                type="text"
                placeholder='e.g. "Late Oct / Early Nov"'
                value={ambiguousDateText}
                onChange={(e) => setAmbiguousDateText(e.target.value)}
              />
            </div>
          </div>

          <div className="row">
            <button
              type="button"
              className="btn btn-dark btn-sm"
              disabled={busy}
              onClick={() => void handleAddVisit()}
            >
              Record Visit & Resolve Policy Version
            </button>
          </div>
        </div>
      </section>

      {/* Labeled Evaluation Suite */}
      {evalResult && (
        <section className="card" data-testid="policy-eval-results">
          <div className="row-between" style={{ marginBottom: 12 }}>
            <div>
              <div className="eyebrow">Deterministic Policy-Version Verification</div>
              <h3 className="card-title" style={{ marginTop: 2 }}>
                Labeled Policy Transition Eval Suite — {evalResult.passed} / {evalResult.total}{" "}
                passed
              </h3>
            </div>
            <span
              className={`badge ${evalResult.failed === 0 ? "badge-green" : "badge-error"}`}
            >
              {evalResult.passed} / {evalResult.total} passed
            </span>
          </div>

          <div
            className="table-scroll"
            role="region"
            aria-label="Policy transition evaluation results"
            tabIndex={0}
          >
            <table className="data-table">
              <thead>
                <tr>
                  <th>Case</th>
                  <th>Category</th>
                  <th>Scenario</th>
                  <th>Expected</th>
                  <th>Actual</th>
                  <th>Result</th>
                </tr>
              </thead>
              <tbody>
                {evalResult.cases.map((c) => (
                  <tr key={c.caseId}>
                    <td className="mono">{c.caseId}</td>
                    <td>{c.category}</td>
                    <td>{c.description}</td>
                    <td className="mono" style={{ fontSize: 12 }}>
                      {c.expectedVersionId ?? c.expectedStatus}
                    </td>
                    <td className="mono" style={{ fontSize: 12 }}>
                      {c.actualVersionId ?? c.actualStatus}
                    </td>
                    <td>
                      <span className={`badge ${c.passed ? "badge-green" : "badge-error"}`}>
                        {c.passed ? "PASS" : "FAIL"}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Clearly Separated Simulated Partner Zone */}
      <div className="partner-zone">
        <section className="partner-console" data-testid="policy-partner-console">
          <div className="partner-console-header">
            <div className="row">
              <span className="partner-tag">Simulated Partner Console · Demo Only</span>
              <strong style={{ fontSize: 14 }}>Mock Insurer Contract Confirmation</strong>
            </div>
            <span className="meta-muted">
              Proposed contracts stay Pending confirmation until confirmed by the insurer
            </span>
          </div>
          <div className="row">
            <button
              type="button"
              className="btn btn-partner btn-sm"
              disabled={busy || !elenaHasPending}
              onClick={() => void handleConfirmPendingNative()}
              data-testid="confirm-elena-native-btn"
            >
              Mock Insurer: Confirm Elena’s Genki Native Start (2026-12-20)
            </button>
            <span className="meta-muted">
              {elenaHasPending
                ? "Currently Pending confirmation (inactive)."
                : "Elena's Native start date is now confirmed."}
            </span>
          </div>
        </section>
      </div>
    </div>
  );
}
