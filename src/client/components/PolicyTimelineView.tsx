import { useState } from "react";
import type { PolicyDocumentVersion, PolicyEvalSuiteResult, PolicyTimelinePayload } from "../../shared/types";
import { api } from "../api";
import "./policy.css";

interface Props {
  timeline: PolicyTimelinePayload;
  onTimelineUpdated: (next: PolicyTimelinePayload) => void;
}

const dateLabel = (day: string | null) =>
  day
    ? new Date(day.slice(0, 10) + "T00:00:00Z").toLocaleDateString("en-US", {
        timeZone: "UTC",
        month: "short",
        day: "numeric",
        year: "numeric"
      })
    : "Missing";
const periodLabels = {
  CONFIRMED: "Confirmed",
  SCHEDULED: "Scheduled",
  PENDING_CONFIRMATION: "Pending confirmation"
};
const resultLabels = {
  RESOLVED_POLICY_VERSION: "Recorded version",
  PENDING_CONFIRMATION: "Waiting for confirmation",
  COVERAGE_GAP: "Gap in records",
  NEEDS_REVIEW: "Needs review"
};

export function PolicyTimelineView({ timeline, onTimelineUpdated }: Props) {
  const [memberId, setMemberId] = useState("mem_sofia");
  const [visitId, setVisitId] = useState("");
  const [source, setSource] = useState<PolicyDocumentVersion | null>(null);
  const [checks, setChecks] = useState<PolicyEvalSuiteResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [docId, setDocId] = useState("");
  const [upload, setUpload] = useState("2026-11-18");
  const [conflict, setConflict] = useState("");
  const member = timeline.members.find((m) => m.memberId === memberId) ?? timeline.members[0];
  const selected =
    member.visits.find((v) => v.visitId === visitId) ??
    member.visits.find(
      (v) => v.visitId === "pv_sofia_pre_late_upload" || v.visitId === "pv_elena_pending_check"
    ) ??
    member.visits[0];
  const doc = timeline.claimDocuments.find((d) => d.documentId === docId) ?? timeline.claimDocuments[0];
  const gap = member.detectedGaps[0];
  const current = selected?.resolution;
  const pending = member.periods.find((p) => p.status === "PENDING_CONFIRMATION");
  const sameMember = member.memberId === "mem_sofia";
  const version = timeline.versions.find((v) => v.versionId === current?.policyVersionId);

  async function run(task: () => Promise<void>) {
    setError("");
    setBusy(true);
    try {
      await task();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not refresh the timeline.");
    } finally {
      setBusy(false);
    }
  }

  function record(values: Omit<Parameters<typeof api.addPolicyVisit>[0], "memberId">) {
    return run(async () => {
      const result = await api.addPolicyVisit({ memberId: member.memberId, ...values });
      onTimelineUpdated(result.timeline);
      setVisitId(result.visit.visitId);
      setSource(null);
    });
  }

  return (
    <section className="gp">
      <div className="gp-head">
        <div>
          <h2>Policy timeline</h2>
          <p>Find the document for a visit. Only the insurer can confirm a claim.</p>
        </div>
        <div className="gp-tabs" role="group" aria-label="Sample members">
          {timeline.members.map((m) => (
            <button
              key={m.memberId}
              data-testid={"select-member-" + m.memberId}
              disabled={busy}
              aria-pressed={m.memberId === member.memberId}
              onClick={() => {
                setMemberId(m.memberId);
                setVisitId("");
                setSource(null);
                setError("");
              }}
            >
              {m.name}
            </button>
          ))}
        </div>
      </div>
      {error && (
        <div role="alert" className="callout callout-error">
          {error}
        </div>
      )}
      <div className="gp-body" key={member.memberId}>
        <div className="gp-track">
          {member.periods.map((period, i) => {
            const v = timeline.versions.find((v) => v.versionId === period.policyVersionId);
            const before = member.detectedGaps.find(
              (g) => g.endDate < period.startDate && g.startDate > (member.periods[i - 1]?.endDate ?? "")
            );
            return (
              <div className="gp-step" key={period.periodId}>
                {before && (
                  <div className="gp-gap" data-testid="coverage-gap-banner">
                    <strong>{before.days}-day gap</strong>
                    <span>
                      {dateLabel(before.startDate)} to {dateLabel(before.endDate)}
                    </span>
                    <span>No period recorded</span>
                  </div>
                )}
                <div
                  className={"gp-period " + (i ? "gp-sky" : "gp-lime")}
                  data-testid={"period-" + period.periodId}
                >
                  <div className="gp-row">
                    <strong>{period.product}</strong>
                    <span className="gp-tag">{periodLabels[period.status]}</span>
                  </div>
                  <h3>
                    {dateLabel(period.startDate)} <span>→</span>{" "}
                    {period.endDate ? dateLabel(period.endDate) : "Ongoing"}
                  </h3>
                  <div className="gp-row">
                    <span>{v?.versionLabel}</span>
                    {v && (
                      <button className="gp-link" onClick={() => setSource(source === v ? null : v)}>
                        View source
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
        {source && (
          <aside className="card" data-testid="policy-source-drawer">
            <div className="gp-row">
              <strong>{source.title}</strong>
              <button className="btn btn-sm" onClick={() => setSource(null)}>
                Close source
              </button>
            </div>
            <pre>{source.excerptMarkdown}</pre>
          </aside>
        )}
        <div className="gp-grid">
          <section className="card gp-result">
            <div className="gp-row">
              <h3>Visit lookup</h3>
              <span className="meta-muted">Sample records</span>
            </div>
            {selected && current && (
              <div
                key={selected.visitId + current.status}
                className="gp-lookup"
                data-testid="policy-banner"
                role="status"
              >
                <div className="gp-dates">
                  <div>
                    Visit date<strong>{dateLabel(selected.visitDate)}</strong>
                  </div>
                  <div>
                    Uploaded<strong>{dateLabel(selected.uploadedAt)}</strong>
                  </div>
                  <div>
                    {resultLabels[current.status]}
                    <strong>{current.policyVersionId ?? "Unresolved"}</strong>
                  </div>
                </div>
                <div className={"gp-note " + (version ? "" : "gp-warning")}>
                  {selected.conflictingDate
                    ? "Two records disagree. Check " +
                      dateLabel(selected.visitDate) +
                      " against " +
                      dateLabel(selected.conflictingDate) +
                      " before choosing a version."
                    : selected.visitDate &&
                        member.nativeTerms2026EffectiveDate &&
                        version &&
                        selected.visitDate < member.nativeTerms2026EffectiveDate &&
                        selected.uploadedAt >= member.nativeTerms2026EffectiveDate
                      ? "The visit took place before the " +
                        dateLabel(member.nativeTerms2026EffectiveDate) +
                        " renewal. The later upload keeps the earlier terms."
                      : current.status === "PENDING_CONFIRMATION"
                        ? "The proposed contract is still pending. The visit has no confirmed document yet."
                        : version
                          ? "The visit falls within the recorded period for " + version.versionLabel + "."
                          : current.explanation}
                </div>
              </div>
            )}
            <div className="gp-actions">
              {sameMember && (
                <button
                  className="btn btn-primary"
                  disabled={busy}
                  data-testid="quick-late-upload-btn"
                  onClick={() =>
                    void record({
                      title: "Oct 24 invoice",
                      provider: "Ortopedia Andina Consultorio, Bogotá",
                      visitDate: "2026-10-24",
                      uploadedAt: "2026-11-18"
                    })
                  }
                >
                  Try late upload
                </button>
              )}
              {gap && (
                <button className="btn" disabled={busy} onClick={() => setVisitId("pv_elena_gap_check")}>
                  Check Dec 17
                </button>
              )}
              {gap && (
                <button className="btn" disabled={busy} onClick={() => setVisitId("pv_elena_pending_check")}>
                  Check Dec 22
                </button>
              )}
              <button
                className="btn"
                disabled={busy}
                data-testid="quick-missing-date-btn"
                onClick={() =>
                  void record({
                    title: "Undated pharmacy receipt",
                    provider: "Sample pharmacy",
                    visitDate: null,
                    uploadedAt: "2026-11-19"
                  })
                }
              >
                Missing date
              </button>
              <button
                className="btn"
                disabled={busy}
                data-testid="quick-conflicting-date-btn"
                onClick={() =>
                  void record({
                    title: "Invoice and record disagree",
                    provider: "Sample clinic",
                    visitDate: "2026-10-31",
                    conflictingDate: "2026-11-02",
                    uploadedAt: "2026-11-19"
                  })
                }
              >
                Conflicting dates
              </button>
            </div>
          </section>
          {gap ? (
            <section className="card gp-partner" data-testid="policy-partner-console">
              <span className="eyebrow">Simulated insurer</span>
              <h3>{pending ? "Proposed start · Dec 20" : "Confirmed start · Dec 20"}</h3>
              <p>
                Traveler ends Dec 15 without automatic renewal. The four days before Native starts remain a
                gap in the sample records.
              </p>
              <button
                className="btn btn-dark"
                data-testid="confirm-elena-native-btn"
                disabled={busy || !pending}
                onClick={() =>
                  void run(async () => {
                    const updated = await api.confirmPendingContract(member.memberId, "2026-12-20");
                    onTimelineUpdated(updated);
                    setVisitId("pv_elena_pending_check");
                    setSource(null);
                  })
                }
              >
                {pending ? "Simulate confirmation" : "Confirmation recorded"}
              </button>
            </section>
          ) : (
            <section className="card gp-compare">
              <h3>Same notice, different renewals</h3>
              <p>
                Terms announced {dateLabel(timeline.comparison.termsLaunchDate)}. Compare records on Nov 10,
                2026.
              </p>
              {timeline.comparison.members.map((m) => (
                <div key={m.memberId} className="gp-row">
                  <div>
                    <strong>{m.name}</strong>
                    <p>Renews {dateLabel(m.effectiveDate)}</p>
                  </div>
                  <span className="gp-tag">{m.activeOnNov10_2026}</span>
                </div>
              ))}
            </section>
          )}
        </div>
      </div>
      <div className="gp-row">
        <div className="gp-actions">
          <span className="meta-muted">
            {member.nationality} · {member.renewalAnniversaryLabel}
          </span>
        </div>
        <button
          className="btn"
          disabled={busy}
          data-testid="run-policy-evals-btn"
          onClick={() => void run(async () => setChecks(await api.runPolicyEvals()))}
        >
          {checks ? checks.passed + " / " + checks.total + " checks passed" : "Run policy checks"}
        </button>
      </div>
      {checks && (
        <details className="card" open data-testid="policy-eval-results">
          <summary>
            Policy checks · {checks.passed} / {checks.total} passed
          </summary>
          {checks.cases.map((c) => (
            <div className="gp-check" key={c.caseId}>
              <strong>{c.passed ? "Pass" : "Fail"}</strong>
              <span>
                {c.caseId} · {c.category}
                <br />
                {c.description}
              </span>
              <span>
                Expected {c.expectedVersionId ?? c.expectedStatus}
                <br />
                Got {c.actualVersionId ?? c.actualStatus}
              </span>
            </div>
          ))}
        </details>
      )}
      <details className="card">
        <summary>Visit history · {member.visits.length} records</summary>
        {member.visits.map((v) => (
          <div className="gp-visit" key={v.visitId} data-testid={"visit-row-" + v.visitId}>
            <div className="gp-row">
              <strong>{v.title}</strong>
              <button
                className="btn btn-sm"
                onClick={() => {
                  setVisitId(v.visitId);
                  document.querySelector(".gp-result")?.scrollIntoView({ block: "center" });
                }}
              >
                Inspect visit
              </button>
            </div>
            <p>
              {v.provider} · Visit {dateLabel(v.visitDate)} · Uploaded {dateLabel(v.uploadedAt)} ·{" "}
              {v.resolution.policyVersionId ?? resultLabels[v.resolution.status]}
            </p>
            <p>{v.resolution.explanation}</p>
            {v.linkedDocumentUrl ? (
              <a
                href={v.linkedDocumentUrl}
                target="_blank"
                rel="noreferrer"
                data-testid={"open-linked-pdf-" + v.visitId}
              >
                {v.documentRef}
              </a>
            ) : (
              v.documentRef
            )}
          </div>
        ))}
      </details>
      {sameMember && (
        <details className="card" data-testid="linked-claims-pdf-lookup">
          <summary>Look up a claims PDF</summary>
          {doc && (
            <>
              <div className="grid-3">
                <div className="field">
                  <label htmlFor="linked-claim-doc-select">Claims PDF</label>
                  <select
                    id="linked-claim-doc-select"
                    data-testid="linked-claim-doc-select"
                    value={doc.documentId}
                    onChange={(e) => setDocId(e.target.value)}
                  >
                    {timeline.claimDocuments.map((d) => (
                      <option key={d.documentId} value={d.documentId}>
                        {d.filename} · {d.provider}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="linked-upload-date">Upload date</label>
                  <input
                    id="linked-upload-date"
                    type="date"
                    value={upload}
                    onChange={(e) => setUpload(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label htmlFor="linked-contradiction-date">Conflicting date, if any</label>
                  <input
                    id="linked-contradiction-date"
                    type="date"
                    value={conflict}
                    onChange={(e) => setConflict(e.target.value)}
                  />
                </div>
              </div>
              <div className="gp-row">
                <a
                  target="_blank"
                  rel="noreferrer"
                  href={doc.pdfUrl}
                  data-testid="preview-selected-claim-pdf-link"
                >
                  Open PDF · {dateLabel(doc.visitDate)}
                </a>
                <button
                  className="btn btn-primary"
                  data-testid="link-claims-pdf-btn"
                  disabled={busy}
                  onClick={() =>
                    void record({
                      linkedDocumentId: doc.documentId,
                      uploadedAt: upload || doc.uploadedAt,
                      conflictingDate: conflict || null
                    }).then(() => document.querySelector(".gp-result")?.scrollIntoView({ block: "center" }))
                  }
                >
                  Check document
                </button>
              </div>
            </>
          )}
        </details>
      )}
      <details className="card">
        <summary>Add a visit manually</summary>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const form = new FormData(e.currentTarget);
            const value = (key: string) => String(form.get(key) ?? "").trim();
            void record({
              title: value("title"),
              provider: value("provider"),
              visitDate: value("visitDate") || null,
              uploadedAt: value("uploadedAt"),
              conflictingDate: value("conflict") || null,
              ambiguousDateText: value("ambiguous") || null
            }).then(() => document.querySelector(".gp-result")?.scrollIntoView({ block: "center" }));
          }}
        >
          <div className="grid-3">
            {[
              ["title", "Record", "Manual visit", "text"],
              ["provider", "Provider", "Sample clinic", "text"],
              ["visitDate", "Visit date", "2026-10-24", "date"],
              ["uploadedAt", "Upload date", "2026-11-18", "date"],
              ["conflict", "Conflicting date", "", "date"],
              ["ambiguous", "Uncertain date text", "", "text"]
            ].map(([key, label, value, type]) => (
              <div className="field" key={key}>
                <label htmlFor={"pv-" + key}>{label}</label>
                <input
                  type={type}
                  name={key}
                  id={"pv-" + key}
                  defaultValue={value}
                  required={key === "uploadedAt"}
                />
              </div>
            ))}
          </div>
          <button className="btn btn-dark" disabled={busy}>
            Record visit
          </button>
        </form>
      </details>
      <details className="card">
        <summary>Period details and sources</summary>
        {member.periods.map((p) => (
          <div className="gp-visit" key={p.periodId}>
            <strong>
              {p.product} · {p.tier} · {p.policyVersionId}
            </strong>
            <p>{p.notes}</p>
            <p>{p.transitionSourceLabel}</p>
          </div>
        ))}
        {member.detectedGaps.map((g) => (
          <p key={g.startDate}>{g.reason}</p>
        ))}
      </details>
    </section>
  );
}
