import { useState } from "react";
import type { HandoffProjectedState } from "../../shared/types";
import { api } from "../api";
import "./handoff.css";

interface Props {
  handoff: HandoffProjectedState;
  onHandoffUpdated: (next: HandoffProjectedState) => void;
}

const actions = [
  ["mci_issue_gop", "sim-mci-issue-gop", "Issue guarantee"],
  ["hospital_not_received", "sim-hospital-not-received", "Report missing copy"],
  ["hospital_confirm_receipt", "sim-hospital-confirm-receipt", "Confirm receipt"],
  ["hospital_accept_direct_billing", "sim-hospital-accept-direct", "Accept direct billing"],
  ["replay_duplicate_gop", "sim-replay-duplicate", "Replay duplicate"],
  ["deliver_older_under_review", "sim-older-under-review", "Deliver older update"],
  ["authoritative_reopen", "sim-authoritative-reopen", "Reopen with correction"]
] as const;

const titles = {
  GOP_ISSUED: "Guarantee issued",
  HOSPITAL_RECEIPT_CONFIRMED: "Hospital received it",
  DIRECT_BILLING_ACCEPTED: "Direct billing accepted"
};

const outcomes = {
  APPLIED: "Applied",
  IGNORED_DUPLICATE: "Duplicate ignored",
  IGNORED_STALE_EVENT: "Older update ignored",
  UNVERIFIED_PREMATURE: "Waiting for evidence"
};

const stamp = (value: string) =>
  new Date(value).toLocaleString("en-GB", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  }) + " UTC";

export function HospitalHandoffView({ handoff, onHandoffUpdated }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copy, setCopy] = useState<"copied" | "manual" | null>(null);
  const [dismissed, setDismissed] = useState<number>();
  const route = handoff.followUpRoute;
  const hospital = handoff.parties.find((p) => p.party === "HOSPITAL_BILLING");
  const missing = hospital?.lastEventType === "HOSPITAL_RECEIPT_NOT_RECEIVED";
  const confirmed = handoff.milestones.filter((m) => m.verified).length;
  const last = handoff.events.at(-1);
  const reopened = handoff.combinedTone === "danger";
  const detail = reopened
    ? "Hospital billing requested an amended guarantee. All three steps need fresh confirmation."
    : confirmed === 3
      ? "The hospital has confirmed direct billing for this guarantee."
      : confirmed === 2
        ? "The hospital has the document. Its billing team still needs to accept direct billing."
        : missing && confirmed === 1
          ? "Hospital billing reported a missing copy. Share the reference so they can request another from MCI Assist."
          : confirmed === 1
            ? "MCI Assist sent the guarantee. Hospital billing still needs to confirm receipt."
            : "MCI Assist is reviewing the request for a payment guarantee.";
  async function simulate(preset: string) {
    setBusy(true);
    setError("");
    setCopy(null);
    try {
      const result = await api.simulateHandoffEvent(preset);
      onHandoffUpdated(result.state);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The update could not be recorded.");
    } finally {
      setBusy(false);
    }
  }

  async function copyReference() {
    try {
      await navigator.clipboard.writeText(route.copyableScript);
      setCopy("copied");
    } catch {
      setCopy("manual");
    }
  }

  return (
    <section className="gh">
      <div className="row-between">
        <div>
          <h2>Hospital payment handoff</h2>
          <p>
            {handoff.memberName} · {handoff.hospitalName}
          </p>
        </div>
        <span className="mono meta-muted">
          {handoff.caseRef} · {handoff.guaranteeRef}
        </span>
      </div>
      <div className="gh-layout">
        <article className="gh-sheet">
          <div
            data-testid="handoff-combined-status"
            className="gh-summary"
            data-tone={handoff.combinedTone}
            aria-live="polite"
          >
            <div className="row-between">
              <strong>Payment guarantee</strong>
              <span>{confirmed} of 3 confirmed</span>
            </div>
            <h3>{handoff.combinedStatusLabel}</h3>
            <p>{detail}</p>
          </div>
          <ol data-testid="handoff-milestones">
            {handoff.milestones.map((m, i) => {
              const absent = missing && i === 1;
              return (
                <li key={m.key} data-testid={"milestone-" + m.key} className={m.verified ? "verified" : ""}>
                  <span className="gh-index" aria-hidden="true">
                    {m.verified ? "✓" : i + 1}
                  </span>
                  <div>
                    <b>{titles[m.key]}</b>
                    <p>{m.party === "MCI_ASSIST" ? "MCI Assist" : "Hospital billing"}</p>
                  </div>
                  <div className="gh-stamp">
                    <strong>
                      {m.verified
                        ? "Verified"
                        : absent
                          ? "Reported missing"
                          : reopened
                            ? "Reopened"
                            : "Pending"}
                    </strong>
                    {m.verifiedAt ? (
                      <p>{stamp(m.verifiedAt)}</p>
                    ) : absent && hospital.lastEventTime ? (
                      <p>{stamp(hospital.lastEventTime)}</p>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ol>
          <div
            className="gh-owner row-between"
            data-testid={route.visible ? "handoff-followup-route" : undefined}
          >
            <div>
              <p>{confirmed === 3 ? "Recorded by" : "Next update from"}</p>
              <b>{confirmed === 3 ? "Hospital billing" : handoff.nextActionOwner}</b>
            </div>
            {route.visible && (
              <button className="btn btn-primary" onClick={copyReference}>
                {copy === "copied" ? "Reference copied" : "Copy follow-up"}
              </button>
            )}
            {copy === "manual" && (
              <textarea
                readOnly
                aria-label="Copy follow-up manually"
                value={route.copyableScript}
                onFocus={(e) => e.target.select()}
              />
            )}
          </div>
        </article>
        <aside data-testid="handoff-partner-console" className="gh-console">
          <h3>Simulated partner updates</h3>
          <p>Replay local events for this sample case.</p>
          {actions.map(([preset, testid, label], i) => (
            <div key={preset}>
              {i === 4 && <div className="gh-divider">Check event handling</div>}
              <button
                type="button"
                className="btn"
                data-testid={testid}
                disabled={busy}
                onClick={() => simulate(preset)}
              >
                {label}
                <span aria-hidden="true">→</span>
              </button>
            </div>
          ))}
          {error && <p role="alert">{error}</p>}
          {last && last.seq > 2 && last.seq !== dismissed && (
            <div className="gh-feedback" role="status" data-testid="handoff-feedback">
              <span>
                Event {last.seq} · {outcomes[last.outcome]}
              </span>
              <button type="button" aria-label="Dismiss" onClick={() => setDismissed(last.seq)}>
                ×
              </button>
            </div>
          )}
        </aside>
      </div>
      {route.visible && (
        <details className="gh-more">
          <summary>Follow-up steps and reference</summary>
          <h4>{route.title}</h4>
          <ol>
            {route.steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
          <pre>{route.copyableScript}</pre>
        </details>
      )}
      <details className="gh-more">
        <summary>Case details and latest updates</summary>
        <h4>
          {handoff.procedureTitle} · {handoff.scheduledAdmissionDate}
        </h4>
        <p>{handoff.nextActionSummary}</p>
        <div className="grid-3">
          {handoff.parties.map((p) => (
            <div className="card-subtle" key={p.party} data-testid={"party-" + p.party}>
              <strong>
                {p.partyLabel} · rev {p.lastSourceRevision}
              </strong>
              <p>{p.lastStatusLabel}</p>
              <p>{p.detail}</p>
              <p>
                Event {p.lastEventTime ?? "—"}
                <br />
                Received {p.lastReceiptTime ?? "—"}
              </p>
            </div>
          ))}
        </div>
        {handoff.milestones.map((m) => (
          <p key={m.key}>{m.note}</p>
        ))}
      </details>
      <details className="gh-more" id="handoff-log">
        <summary>
          Event log · {handoff.appliedCount} applied · {handoff.ignoredCount} ignored ·{" "}
          {handoff.unverifiedPrematureCount} unverified
        </summary>
        <div className="table-scroll" role="region" aria-label="Append-only handoff event log" tabIndex={0}>
          <table className="data-table">
            <thead>
              <tr>
                <th>Event</th>
                <th>Source</th>
                <th>Details</th>
                <th>Event and receipt times</th>
                <th>Outcome</th>
              </tr>
            </thead>
            <tbody>
              {[...handoff.events].reverse().map((ev) => (
                <tr key={ev.seq} data-testid={"handoff-event-seq-" + ev.seq}>
                  <td>
                    #{ev.seq}
                    <div className="mono">{ev.eventId}</div>
                  </td>
                  <td>
                    {ev.sourceParty} · rev {ev.sourceRevision}
                    <p>{ev.isSimulatedPartner ? "Simulated partner" : "Member action"}</p>
                  </td>
                  <td>
                    <b>{ev.statusLabel}</b>
                    <p>{ev.detail}</p>
                  </td>
                  <td>
                    <time>{ev.eventTime}</time>
                    <br />
                    <time>{ev.receiptTime}</time>
                  </td>
                  <td>
                    <strong>{ev.outcome}</strong>
                    <p>{ev.outcomeReason}</p>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}
