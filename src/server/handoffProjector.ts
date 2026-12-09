import type {
  EventIngestionOutcome,
  HandoffEventRecord,
  HandoffEventType,
  HandoffMilestone,
  HandoffParty,
  HandoffProjectedState,
  PartyVerifiedStatus
} from "../shared/types.js";

export interface RawHandoffEventRow {
  seq: number;
  eventId: string;
  caseRef: string;
  guaranteeRef: string;
  sourceParty: HandoffParty;
  eventType: HandoffEventType;
  statusLabel: string;
  detail: string;
  eventTime: string;
  receiptTime: string;
  sourceRevision: number;
  isSimulatedPartner: boolean;
}

export interface HandoffCaseMetadata {
  caseRef: string;
  guaranteeRef: string;
  memberName: string;
  hospitalName: string;
  procedureTitle: string;
  scheduledAdmissionDate: string;
}

const PARTY_LABELS: Record<HandoffParty, string> = {
  MEMBER: "Member (Sofia Morales)",
  MCI_ASSIST: "MCI Assist (24/7 Assistance Partner)",
  HOSPITAL_BILLING: "Hospital Billing (Clínica del Country)"
};

interface VerifiedMilestoneRecord {
  eventId: string;
  eventTime: string;
  sourceRevision: number;
  detail: string;
}

export function projectHandoffState(
  meta: HandoffCaseMetadata,
  rawEvents: RawHandoffEventRow[]
): HandoffProjectedState {
  const seenAppliedEventIds = new Set<string>();
  const seenAppliedExactSigs = new Set<string>();

  // Track latest verified state per source party (only APPLIED events advance verified party state)
  const partyState = new Map<
    HandoffParty,
    {
      eventId: string;
      eventType: HandoffEventType;
      statusLabel: string;
      detail: string;
      eventTime: string;
      receiptTime: string;
      sourceRevision: number;
      seq: number;
    }
  >();

  // Separate milestones for the current guarantee cycle (reset whenever a newer authoritative reopen applies)
  let gopIssuedMilestone: VerifiedMilestoneRecord | null = null;
  let hospitalReceiptMilestone: VerifiedMilestoneRecord | null = null;
  let directBillingMilestone: VerifiedMilestoneRecord | null = null;

  let latestReopenEvent: {
    seq: number;
    eventTime: string;
    party: HandoffParty;
    detail: string;
    sourceRevision: number;
  } | null = null;

  let latestUnverifiedPremature: {
    seq: number;
    eventId: string;
    eventType: HandoffEventType;
    eventTime: string;
    sourceRevision: number;
    reason: string;
  } | null = null;

  const projectedEvents: HandoffEventRecord[] = [];

  for (const ev of rawEvents) {
    const exactSig = `${ev.guaranteeRef}|${ev.sourceParty}|${ev.sourceRevision}|${ev.eventType}|${ev.eventTime}`;
    let outcome: EventIngestionOutcome = "APPLIED";
    let outcomeReason = "Accepted as latest verified event for source party.";

    // 1. Check exact duplicate of an already-applied event
    if (seenAppliedEventIds.has(ev.eventId) || seenAppliedExactSigs.has(exactSig)) {
      outcome = "IGNORED_DUPLICATE";
      outcomeReason = `Duplicate replay (${ev.eventId} / rev ${ev.sourceRevision}) ignored — latest verified status left intact.`;
    } else if (ev.guaranteeRef !== meta.guaranteeRef) {
      outcome = "UNVERIFIED_PREMATURE";
      outcomeReason = `Event guarantee reference (${ev.guaranteeRef}) does not match active guarantee ${meta.guaranteeRef} — left unverified.`;
    } else {
      // 2. Check stale / out-of-order against verified party state OR against an active reopen boundary
      const current = partyState.get(ev.sourceParty);
      const isOlderThanReopen =
        latestReopenEvent !== null && ev.eventTime <= latestReopenEvent.eventTime;

      let isStaleForParty = false;
      if (current) {
        const isOlderRevision = ev.sourceRevision < current.sourceRevision;
        const isSameRevOlderTime =
          ev.sourceRevision === current.sourceRevision && ev.eventTime <= current.eventTime;
        const isOlderTimeAndNotHigherRev =
          ev.eventTime < current.eventTime && ev.sourceRevision <= current.sourceRevision;
        isStaleForParty = isOlderRevision || isSameRevOlderTime || isOlderTimeAndNotHigherRev;
      }

      if (isOlderThanReopen) {
        outcome = "IGNORED_STALE_EVENT";
        outcomeReason = `Older event (${ev.eventTime}) predates authoritative reopen (${latestReopenEvent!.eventTime}) and cannot close or alter the reopened handoff.`;
      } else if (isStaleForParty && current) {
        outcome = "IGNORED_STALE_EVENT";
        outcomeReason = `Out-of-order stale event (rev ${ev.sourceRevision}, eventTime ${ev.eventTime}) is older than verified rev ${current.sourceRevision} (${current.eventTime}) — current state protected.`;
      } else if (ev.eventType === "HOSPITAL_RECEIPT_CONFIRMED") {
        // Milestone 2 requires Milestone 1 (GOP_ISSUED) for the same guarantee reference in the current cycle
        if (!gopIssuedMilestone) {
          outcome = "UNVERIFIED_PREMATURE";
          outcomeReason = `Hospital receipt confirmation for ${ev.guaranteeRef} arrived before MCI Assist recorded GOP issuance — kept visible in log as unverified until GOP_ISSUED is recorded.`;
        }
      } else if (ev.eventType === "HOSPITAL_DIRECT_BILLING_ACCEPTED") {
        // Milestone 3 requires BOTH Milestone 1 (GOP_ISSUED) AND Milestone 2 (HOSPITAL_RECEIPT_CONFIRMED)
        const missing: string[] = [];
        if (!gopIssuedMilestone) missing.push("recorded MCI Assist guarantee issuance (GOP_ISSUED)");
        if (!hospitalReceiptMilestone) {
          missing.push("separate hospital receipt confirmation (HOSPITAL_RECEIPT_CONFIRMED)");
        }
        if (missing.length > 0) {
          outcome = "UNVERIFIED_PREMATURE";
          outcomeReason = `Premature direct billing acceptance for ${ev.guaranteeRef} cannot be verified yet: missing ${missing.join(" and ")}. Visible in audit log but unverified.`;
        } else if (
          ev.eventTime < hospitalReceiptMilestone!.eventTime ||
          ev.eventTime < gopIssuedMilestone!.eventTime
        ) {
          outcome = "UNVERIFIED_PREMATURE";
          outcomeReason = `Out-of-order acceptance (${ev.eventTime}) predates recorded receipt (${hospitalReceiptMilestone!.eventTime}) or issuance (${gopIssuedMilestone!.eventTime}) — kept unverified.`;
        }
      }
    }

    if (outcome === "APPLIED") {
      seenAppliedEventIds.add(ev.eventId);
      seenAppliedExactSigs.add(exactSig);
      partyState.set(ev.sourceParty, {
        eventId: ev.eventId,
        eventType: ev.eventType,
        statusLabel: ev.statusLabel,
        detail: ev.detail,
        eventTime: ev.eventTime,
        receiptTime: ev.receiptTime,
        sourceRevision: ev.sourceRevision,
        seq: ev.seq
      });

      if (ev.eventType === "GOP_ISSUED") {
        gopIssuedMilestone = {
          eventId: ev.eventId,
          eventTime: ev.eventTime,
          sourceRevision: ev.sourceRevision,
          detail: ev.detail
        };
      } else if (ev.eventType === "HOSPITAL_RECEIPT_NOT_RECEIVED") {
        hospitalReceiptMilestone = null;
        directBillingMilestone = null;
      } else if (ev.eventType === "HOSPITAL_RECEIPT_CONFIRMED") {
        hospitalReceiptMilestone = {
          eventId: ev.eventId,
          eventTime: ev.eventTime,
          sourceRevision: ev.sourceRevision,
          detail: ev.detail
        };
      } else if (ev.eventType === "HOSPITAL_DIRECT_BILLING_ACCEPTED") {
        directBillingMilestone = {
          eventId: ev.eventId,
          eventTime: ev.eventTime,
          sourceRevision: ev.sourceRevision,
          detail: ev.detail
        };
        latestUnverifiedPremature = null;
      } else if (ev.eventType === "AUTHORITATIVE_CORRECTION_REOPENED") {
        latestReopenEvent = {
          seq: ev.seq,
          eventTime: ev.eventTime,
          party: ev.sourceParty,
          detail: ev.detail,
          sourceRevision: ev.sourceRevision
        };
        // Authoritative reopen invalidates prior cycle's milestones; fresh confirmations are required
        gopIssuedMilestone = null;
        hospitalReceiptMilestone = null;
        directBillingMilestone = null;
      }
    } else if (outcome === "UNVERIFIED_PREMATURE") {
      latestUnverifiedPremature = {
        seq: ev.seq,
        eventId: ev.eventId,
        eventType: ev.eventType,
        eventTime: ev.eventTime,
        sourceRevision: ev.sourceRevision,
        reason: outcomeReason
      };
    }

    projectedEvents.push({
      ...ev,
      outcome,
      outcomeReason
    });
  }

  const mci = partyState.get("MCI_ASSIST") ?? null;
  const hospital = partyState.get("HOSPITAL_BILLING") ?? null;

  // Build explicit 3-milestone checklist for the current cycle
  const milestones: HandoffMilestone[] = [
    {
      key: "GOP_ISSUED",
      label: "1. Guarantee Issued (MCI Assist)",
      party: "MCI_ASSIST",
      verified: gopIssuedMilestone !== null,
      verifiedAt: gopIssuedMilestone?.eventTime ?? null,
      sourceRevision: gopIssuedMilestone?.sourceRevision ?? null,
      note: gopIssuedMilestone
        ? `Issued for ${meta.guaranteeRef} (rev ${gopIssuedMilestone.sourceRevision}).`
        : "Waiting for MCI Assist to issue a valid Guarantee of Payment."
    },
    {
      key: "HOSPITAL_RECEIPT_CONFIRMED",
      label: "2. Receipt Confirmed (Hospital Billing)",
      party: "HOSPITAL_BILLING",
      verified: hospitalReceiptMilestone !== null,
      verifiedAt: hospitalReceiptMilestone?.eventTime ?? null,
      sourceRevision: hospitalReceiptMilestone?.sourceRevision ?? null,
      note: hospitalReceiptMilestone
        ? `Hospital confirmed receipt of ${meta.guaranteeRef} PDF (rev ${hospitalReceiptMilestone.sourceRevision}).`
        : "Waiting for Hospital Billing to confirm receipt of the GOP."
    },
    {
      key: "DIRECT_BILLING_ACCEPTED",
      label: "3. Direct Billing Accepted (Hospital Billing)",
      party: "HOSPITAL_BILLING",
      verified: directBillingMilestone !== null,
      verifiedAt: directBillingMilestone?.eventTime ?? null,
      sourceRevision: directBillingMilestone?.sourceRevision ?? null,
      note: directBillingMilestone
        ? `Explicitly accepted for direct billing (rev ${directBillingMilestone.sourceRevision}).`
        : latestUnverifiedPremature &&
            latestUnverifiedPremature.eventType === "HOSPITAL_DIRECT_BILLING_ACCEPTED"
          ? "Premature acceptance logged but UNVERIFIED — requires recorded GOP issuance and hospital receipt first."
          : "Requires separate explicit hospital acceptance after receipt is confirmed."
    }
  ];

  // Determine combined state strictly from verified milestones + reopen status
  let combinedStatusLabel = "Pre-admission submitted · Awaiting guarantee";
  let combinedTone: HandoffProjectedState["combinedTone"] = "info";
  let nextActionOwner = "MCI Assist";
  let nextActionSummary =
    "MCI Assist is reviewing the planned inpatient admission dossier and cost estimate before issuing a Guarantee of Payment (GOP).";
  let followUpVisible = false;
  let followUpTitle = "Hospital-to-MCI Assist Follow-Up Route";
  let followUpSteps: string[] = [];

  const isReopenedAndActive = latestReopenEvent !== null && directBillingMilestone === null;

  if (isReopenedAndActive && latestReopenEvent) {
    combinedStatusLabel = "Handoff reopened · Authoritative correction";
    combinedTone = "danger";
    nextActionOwner = "MCI Assist & Hospital billing";
    nextActionSummary = `A newer authoritative correction (rev ${latestReopenEvent.sourceRevision}) reopened this handoff: ${latestReopenEvent.detail}`;
    followUpVisible = true;
    followUpTitle = "Reopened Handoff — Amended Guarantee Required";
    followUpSteps = [
      `Share Case Ref ${meta.caseRef} and Guarantee Ref ${meta.guaranteeRef} with ${meta.hospitalName} International Admissions.`,
      "Have Hospital Billing confirm updated room/procedure codes directly with MCI Assist so an amended Guarantee of Payment can be issued.",
      "Prior acceptances cannot close a reopened handoff; wait for fresh GOP issuance, receipt confirmation, and direct billing acceptance."
    ];
  } else if (directBillingMilestone && hospitalReceiptMilestone && gopIssuedMilestone) {
    combinedStatusLabel = "Direct billing accepted";
    combinedTone = "success";
    nextActionOwner = "None — Ready for scheduled admission";
    nextActionSummary = `All three milestones verified for ${meta.guaranteeRef}: issued by MCI Assist (${gopIssuedMilestone.eventTime}), receipt confirmed (${hospitalReceiptMilestone.eventTime}), and direct billing explicitly accepted (${directBillingMilestone.eventTime}).`;
  } else if (hospitalReceiptMilestone && gopIssuedMilestone) {
    combinedStatusLabel = "Receipt confirmed by hospital";
    combinedTone = "info";
    nextActionOwner = "Hospital billing";
    nextActionSummary =
      "Hospital billing confirmed receiving the Guarantee of Payment PDF, but has not yet recorded a separate explicit Direct Billing Accepted confirmation.";
    followUpVisible = true;
    followUpTitle = "Confirm Direct Billing Acceptance Before Admission";
    followUpSteps = [
      `Hospital billing confirmed receipt of ${meta.guaranteeRef} at ${hospitalReceiptMilestone.eventTime}.`,
      "Ask the International Billing desk to complete their internal verification and confirm direct billing acceptance (without requiring an upfront deposit).",
      "If billing requires revised wording or coverage confirmation, ask them to call MCI Assist directly referencing the Guarantee ID."
    ];
  } else if (
    gopIssuedMilestone &&
    hospital?.eventType === "HOSPITAL_RECEIPT_NOT_RECEIVED"
  ) {
    combinedStatusLabel = "Issued by assistance · Receipt unconfirmed";
    combinedTone = "warning";
    nextActionOwner = "Hospital billing / Member follow-up";
    nextActionSummary = `MCI Assist marked ${meta.guaranteeRef} issued at ${gopIssuedMilestone.eventTime}, but Hospital Billing reported not receiving it at ${hospital.eventTime}. Because Genki is the insurance agent and cannot issue guarantees directly, route the hospital straight to MCI Assist to resend the GOP.`;
    followUpVisible = true;
    followUpTitle = "Simulated Follow-Up Route (When Hospital Says GOP Was Not Received)";
    followUpSteps = [
      `Show Hospital Admissions both timestamps: MCI Assist issued ${meta.guaranteeRef} (${gopIssuedMilestone.eventTime}), while Hospital Billing logged "Not received" (${hospital.eventTime}).`,
      `Ask Hospital Billing to contact MCI Assist directly (Simulated 24/7 GOP Desk: +49-000-555-0199 / gop-desk@mci-assist.example) quoting Case Ref ${meta.caseRef} and Guarantee Ref ${meta.guaranteeRef}.`,
      "Confirm the exact hospital email/fax inbox where MCI Assist should re-transmit the GOP PDF, then ask Hospital Billing to confirm receipt."
    ];
  } else if (gopIssuedMilestone) {
    combinedStatusLabel = latestUnverifiedPremature
      ? "Issued by assistance · Receipt unconfirmed (premature acceptance unverified)"
      : "Issued by assistance · Awaiting hospital receipt";
    combinedTone = latestUnverifiedPremature ? "warning" : "info";
    nextActionOwner = "Hospital billing";
    nextActionSummary = latestUnverifiedPremature
      ? `MCI Assist issued ${meta.guaranteeRef} (${gopIssuedMilestone.eventTime}), and a premature acceptance was logged, but Hospital Billing has not recorded explicit receipt confirmation yet.`
      : `MCI Assist issued ${meta.guaranteeRef} (${gopIssuedMilestone.eventTime}). Waiting for Hospital Billing to confirm receipt.`;
    followUpVisible = true;
    followUpTitle = "Awaiting Hospital Receipt Confirmation";
    followUpSteps = [
      `Verify with ${meta.hospitalName} International Billing that Guarantee Ref ${meta.guaranteeRef} arrived in their inbox.`,
      `If not found within 2 hours, ask the hospital billing desk to call MCI Assist directly referencing Case Ref ${meta.caseRef}.`
    ];
  } else if (mci?.eventType === "GOP_UNDER_REVIEW") {
    combinedStatusLabel = latestUnverifiedPremature
      ? "Under review by assistance · Unverified premature acceptance"
      : "Under review by assistance";
    combinedTone = latestUnverifiedPremature ? "warning" : "info";
    nextActionOwner = latestUnverifiedPremature ? "MCI Assist & Hospital billing" : "MCI Assist";
    nextActionSummary = latestUnverifiedPremature
      ? `A premature hospital acceptance was received (seq #${latestUnverifiedPremature.seq}) before MCI Assist issued ${meta.guaranteeRef} or hospital receipt was confirmed. Admission is NOT ready for direct billing until all three milestones are verified.`
      : `MCI Assist is reviewing the planned surgical estimate for ${meta.caseRef} (rev ${mci.sourceRevision}).`;
    if (latestUnverifiedPremature) {
      followUpVisible = true;
      followUpTitle = "Unverified Premature Acceptance — Required Evidence Missing";
      followUpSteps = [
        "Do not assume direct billing is active yet: MCI Assist has not recorded GOP issuance and Hospital Billing has not confirmed GOP receipt.",
        `Confirm with MCI Assist when ${meta.guaranteeRef} is issued, then confirm Hospital Billing receives the PDF and records explicit direct billing acceptance.`
      ];
    }
  }

  const copyableScript = [
    `Hospital Follow-Up Reference (Synthetic Prototype)`,
    `Patient: ${meta.memberName} · Scheduled Admission: ${meta.scheduledAdmissionDate}`,
    `Hospital: ${meta.hospitalName}`,
    `Case Ref: ${meta.caseRef} · Guarantee Ref: ${meta.guaranteeRef}`,
    `Current Recorded State: ${combinedStatusLabel}`,
    `MCI Assist Last Verified: ${mci ? `${mci.statusLabel} (rev ${mci.sourceRevision}, ${mci.eventTime})` : "Pending"}`,
    `Hospital Billing Last Verified: ${hospital ? `${hospital.statusLabel} (rev ${hospital.sourceRevision}, ${hospital.eventTime})` : "No verified confirmation yet"}`,
    `Requested Action: Please contact MCI Assist directly (+49-000-555-0199 / gop-desk@mci-assist.example) quoting ${meta.guaranteeRef} to confirm or re-transmit the Guarantee of Payment for direct billing.`
  ].join("\n");

  const partyOrder: HandoffParty[] = ["MCI_ASSIST", "HOSPITAL_BILLING", "MEMBER"];
  const parties: PartyVerifiedStatus[] = partyOrder.map((party) => {
    const st = partyState.get(party);
    if (!st) {
      return {
        party,
        partyLabel: PARTY_LABELS[party],
        lastEventId: null,
        lastStatusLabel: "No verified event yet",
        lastEventType: null,
        lastEventTime: null,
        lastReceiptTime: null,
        lastSourceRevision: 0,
        detail: "Waiting for verified party confirmation."
      };
    }
    return {
      party,
      partyLabel: PARTY_LABELS[party],
      lastEventId: st.eventId,
      lastStatusLabel: st.statusLabel,
      lastEventType: st.eventType,
      lastEventTime: st.eventTime,
      lastReceiptTime: st.receiptTime,
      lastSourceRevision: st.sourceRevision,
      detail: st.detail
    };
  });

  return {
    ...meta,
    combinedStatusLabel,
    combinedTone,
    nextActionOwner,
    nextActionSummary,
    followUpRoute: {
      visible: followUpVisible,
      title: followUpTitle,
      steps: followUpSteps,
      copyableScript
    },
    parties,
    milestones,
    unverifiedPrematureCount: projectedEvents.filter((e) => e.outcome === "UNVERIFIED_PREMATURE").length,
    events: projectedEvents,
    appliedCount: projectedEvents.filter((e) => e.outcome === "APPLIED").length,
    ignoredCount: projectedEvents.filter(
      (e) => e.outcome === "IGNORED_DUPLICATE" || e.outcome === "IGNORED_STALE_EVENT"
    ).length
  };
}
