import { useState } from "react";
import type { HandoffProjectedState } from "../../shared/types";
import { api } from "../api";

interface Props {
  handoff: HandoffProjectedState;
  onHandoffUpdated: (next: HandoffProjectedState) => void;
}

export function HospitalHandoffView({ handoff, onHandoffUpdated }: Props) {
  const [busy, setBusy] = useState(false);
  const [lastFeedback, setLastFeedback] = useState<{
    tone: "teal" | "amber" | "green" | "red";
    text: string;
  } | null>(null);
  const [copiedScript, setCopiedScript] = useState(false);

  async function triggerSimulatedPartnerEvent(preset: string) {
    setBusy(true);
    setLastFeedback(null);
    try {
      const res = await api.simulateHandoffEvent(preset);
      onHandoffUpdated(res.state);
      const ev = res.appendedEvent;
      if (ev) {
        const tone =
          ev.outcome === "UNVERIFIED_PREMATURE"
            ? "amber"
            : ev.outcome === "APPLIED"
              ? res.state.combinedTone === "danger"
                ? "red"
                : res.state.combinedTone === "warning"
                  ? "amber"
                  : "green"
              : "teal";
        setLastFeedback({
          tone,
          text: `[Appended seq #${ev.seq} · ${ev.outcome}] ${ev.outcomeReason} Current state: "${res.state.combinedStatusLabel}".`
        });
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleCopyScript() {
    try {
      await navigator.clipboard.writeText(handoff.followUpRoute.copyableScript);
    } catch {
      // Fallback for non-secure contexts
    }
    setCopiedScript(true);
    setTimeout(() => setCopiedScript(false), 2000);
  }

  const badgeToneClass =
    handoff.combinedTone === "success"
      ? "badge-green"
      : handoff.combinedTone === "warning"
        ? "badge-amber"
        : handoff.combinedTone === "danger"
          ? "badge-red"
          : "badge-blue";

  const calloutToneClass =
    handoff.combinedTone === "success"
      ? "callout-green"
      : handoff.combinedTone === "warning"
        ? "callout-amber"
        : handoff.combinedTone === "danger"
          ? "callout-red"
          : "callout-blue";

  return (
    <div className="stack-md">
      {/* Member-Facing Planned Stay Status Card */}
      <section className="card stack-md">
        <div className="row-between">
          <div>
            <div className="eyebrow">Planned Inpatient Stay · Payment Guarantee Handoff</div>
            <h2 className="section-title" style={{ marginTop: 4 }}>
              {handoff.procedureTitle}
            </h2>
            <p className="section-sub">
              Member: <strong>{handoff.memberName}</strong> · Hospital: {handoff.hospitalName} ·
              Scheduled Admission: <code className="mono">{handoff.scheduledAdmissionDate}</code>
            </p>
          </div>
          <div className="row">
            <span className="badge badge-neutral mono">Case {handoff.caseRef}</span>
            <span className="badge badge-teal mono">Ref {handoff.guaranteeRef}</span>
          </div>
        </div>

        {/* Combined Current Verified Status */}
        <div className={`callout ${calloutToneClass}`} data-testid="handoff-combined-status">
          <div className="row-between">
            <div>
              <div className="eyebrow" style={{ color: "inherit", opacity: 0.8 }}>
                Current Combined Handoff Status
              </div>
              <div style={{ fontSize: 18, fontWeight: 600, marginTop: 2 }}>
                {handoff.combinedStatusLabel}
              </div>
            </div>
            <div style={{ textAlign: "right" }}>
              <div className="eyebrow" style={{ color: "inherit", opacity: 0.8 }}>
                Next Action Owner
              </div>
              <div style={{ fontSize: 14, fontWeight: 600, marginTop: 2 }}>
                {handoff.nextActionOwner}
              </div>
            </div>
          </div>
          <div style={{ marginTop: 8, fontSize: 13 }}>{handoff.nextActionSummary}</div>
        </div>

        {/* Separate Milestones Checklist for Guarantee Ref */}
        <div>
          <div className="eyebrow" style={{ marginBottom: 8 }}>
            Required Milestones for {handoff.guaranteeRef} (All 3 Must Be Verified in Order)
          </div>
          <div className="milestone-grid" data-testid="handoff-milestones">
            {handoff.milestones.map((m) => (
              <div
                key={m.key}
                className={`milestone-card ${m.verified ? "verified" : ""}`}
                data-testid={`milestone-${m.key}`}
              >
                <div className="row-between">
                  <strong style={{ fontSize: 12.5 }}>{m.label}</strong>
                  <span className={`badge ${m.verified ? "badge-green" : "badge-neutral"}`}>
                    {m.verified ? "Verified" : "Pending"}
                  </span>
                </div>
                <div style={{ fontSize: 12, color: "var(--ink-muted)", marginTop: 4 }}>{m.note}</div>
                {m.verifiedAt && (
                  <div className="mono" style={{ fontSize: 11, color: "var(--ink-soft)", marginTop: 3 }}>
                    Verified {m.verifiedAt} (rev {m.sourceRevision})
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* Last Verified Status per Party */}
        <div>
          <div className="eyebrow" style={{ marginBottom: 8 }}>
            Last Verified Status by Party
          </div>
          <div className="grid-3">
            {handoff.parties.map((p) => (
              <div key={p.party} className="card-subtle stack-sm" data-testid={`party-${p.party}`}>
                <div className="row-between">
                  <strong style={{ fontSize: 13 }}>{p.partyLabel}</strong>
                  <span className="badge badge-neutral mono">rev {p.lastSourceRevision}</span>
                </div>
                <div style={{ fontWeight: 600, fontSize: 13.5, color: "var(--ink)" }}>
                  {p.lastStatusLabel}
                </div>
                <div style={{ fontSize: 12, color: "var(--ink-muted)" }}>{p.detail}</div>
                <div className="mono" style={{ fontSize: 11, color: "var(--ink-soft)" }}>
                  Event time: {p.lastEventTime ?? "—"}
                  <br />
                  Receipt time: {p.lastReceiptTime ?? "—"}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Member Follow-Up Route (shown when unconfirmed or reopened) */}
        {handoff.followUpRoute.visible && (
          <div className="card-subtle stack-sm" data-testid="handoff-followup-route">
            <div className="row-between">
              <div>
                <div className="eyebrow">Member Action · Recommended Follow-Up Route</div>
                <h3 className="card-title" style={{ marginTop: 2 }}>
                  {handoff.followUpRoute.title}
                </h3>
              </div>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => void handleCopyScript()}
              >
                {copiedScript
                  ? "Copied Follow-Up Reference"
                  : "Copy Hospital-to-MCI Follow-Up Script"}
              </button>
            </div>
            <ol style={{ margin: "4px 0 0 18px", padding: 0, fontSize: 13 }}>
              {handoff.followUpRoute.steps.map((step, i) => (
                <li key={i} style={{ marginBottom: 4 }}>
                  {step}
                </li>
              ))}
            </ol>
          </div>
        )}
      </section>

      {lastFeedback && (
        <div
          className={`callout callout-${lastFeedback.tone} row-between`}
          role="status"
          data-testid="handoff-feedback"
        >
          <span>{lastFeedback.text}</span>
          <button type="button" className="btn btn-sm" onClick={() => setLastFeedback(null)}>
            Dismiss
          </button>
        </div>
      )}

      {/* Clearly Separated Simulated Partner Event Feed (Demo Controls Only) */}
      <section className="partner-console stack-sm" data-testid="handoff-partner-console">
        <div className="partner-console-header">
          <div className="row">
            <span className="partner-tag">Simulated Partner Feed · Demo Controls Only</span>
            <strong style={{ fontSize: 13.5 }}>
              Deliver Mock MCI Assist & Hospital Billing Events
            </strong>
          </div>
          <span style={{ fontSize: 12, color: "var(--ink-muted)" }}>
            Clearly separated from member actions · Appends immutable events to SQLite WAL
          </span>
        </div>

        <div className="grid-2">
          <div className="stack-sm">
            <div className="eyebrow">Core Handoff Sequence</div>
            <div className="row">
              <button
                type="button"
                className="btn btn-partner btn-sm"
                disabled={busy}
                onClick={() => void triggerSimulatedPartnerEvent("mci_issue_gop")}
                data-testid="sim-mci-issue-gop"
              >
                1. MCI Assist: Issue GOP (rev 2)
              </button>
              <button
                type="button"
                className="btn btn-partner btn-sm"
                disabled={busy}
                onClick={() => void triggerSimulatedPartnerEvent("hospital_not_received")}
                data-testid="sim-hospital-not-received"
              >
                2. Hospital: Report Not Received (rev 1)
              </button>
              <button
                type="button"
                className="btn btn-partner btn-sm"
                disabled={busy}
                onClick={() => void triggerSimulatedPartnerEvent("hospital_confirm_receipt")}
                data-testid="sim-hospital-confirm-receipt"
              >
                5. Hospital: Confirm Receipt (rev 2)
              </button>
              <button
                type="button"
                className="btn btn-partner btn-sm"
                disabled={busy}
                onClick={() => void triggerSimulatedPartnerEvent("hospital_accept_direct_billing")}
                data-testid="sim-hospital-accept-direct"
              >
                6. Hospital: Accept Direct Billing (rev 3)
              </button>
            </div>
          </div>

          <div className="stack-sm">
            <div className="eyebrow">Idempotency, Out-of-Order & Authoritative Reopen Tests</div>
            <div className="row">
              <button
                type="button"
                className="btn btn-partner btn-sm"
                disabled={busy}
                onClick={() => void triggerSimulatedPartnerEvent("replay_duplicate_gop")}
                data-testid="sim-replay-duplicate"
              >
                3. Replay Duplicate GOP Event (rev 2)
              </button>
              <button
                type="button"
                className="btn btn-partner btn-sm"
                disabled={busy}
                onClick={() => void triggerSimulatedPartnerEvent("deliver_older_under_review")}
                data-testid="sim-older-under-review"
              >
                4. Deliver Older “Under Review” (rev 1)
              </button>
              <button
                type="button"
                className="btn btn-danger-outline btn-sm"
                disabled={busy}
                onClick={() => void triggerSimulatedPartnerEvent("authoritative_reopen")}
                data-testid="sim-authoritative-reopen"
              >
                7. Authoritative Correction: Reopen Handoff (rev 4)
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Append-Only SQLite Event Audit Log */}
      <section className="card">
        <div className="row-between" style={{ marginBottom: 10 }}>
          <div>
            <h3 className="card-title">
              Append-Only SQLite Event Log ({handoff.events.length} events)
            </h3>
            <p className="section-sub">
              {handoff.appliedCount} applied · {handoff.ignoredCount} duplicate/stale ignored ·{" "}
              {handoff.unverifiedPrematureCount} premature unverified
            </p>
          </div>
          <span className={`badge ${badgeToneClass}`}>{handoff.combinedStatusLabel}</span>
        </div>

        <div
          className="table-scroll"
          role="region"
          aria-label="Append-only handoff event log"
          tabIndex={0}
        >
          <table className="data-table">
          <thead>
            <tr>
              <th>Seq</th>
              <th>Source Party</th>
              <th>Ref & Rev</th>
              <th>Status & Detail</th>
              <th>Event Time / Receipt Time</th>
              <th>Projection</th>
            </tr>
          </thead>
          <tbody>
            {handoff.events.map((ev) => (
              <tr key={ev.seq} data-testid={`handoff-event-seq-${ev.seq}`}>
                <td className="mono">#{ev.seq}</td>
                <td>
                  <div style={{ fontWeight: 500 }}>{ev.sourceParty}</div>
                  <div style={{ fontSize: 11.5, color: "var(--ink-soft)" }}>
                    {ev.isSimulatedPartner ? "Simulated partner" : "Member action"}
                  </div>
                </td>
                <td className="mono" style={{ fontSize: 12 }}>
                  <div>{ev.eventId}</div>
                  <div style={{ color: "var(--ink-soft)" }}>rev {ev.sourceRevision}</div>
                </td>
                <td>
                  <div style={{ fontWeight: 500 }}>{ev.statusLabel}</div>
                  <div style={{ fontSize: 12, color: "var(--ink-muted)" }}>{ev.detail}</div>
                  {ev.outcome !== "APPLIED" && (
                    <div style={{ fontSize: 11.5, color: "var(--amber)", marginTop: 2 }}>
                      {ev.outcomeReason}
                    </div>
                  )}
                </td>
                <td className="mono" style={{ fontSize: 11.5 }}>
                  <div>E: {ev.eventTime}</div>
                  <div style={{ color: "var(--ink-soft)" }}>R: {ev.receiptTime}</div>
                </td>
                <td>
                  {ev.outcome === "APPLIED" && (
                    <span className="badge badge-green">APPLIED</span>
                  )}
                  {ev.outcome === "IGNORED_DUPLICATE" && (
                    <span className="badge badge-neutral">IGNORED_DUPLICATE</span>
                  )}
                  {ev.outcome === "IGNORED_STALE_EVENT" && (
                    <span className="badge badge-amber">IGNORED_STALE_EVENT</span>
                  )}
                  {ev.outcome === "UNVERIFIED_PREMATURE" && (
                    <span className="badge badge-red">UNVERIFIED_PREMATURE</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      </section>
    </div>
  );
}
