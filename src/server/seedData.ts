import type {
  MemberContractPeriod,
  PolicyDocumentVersion
} from "../shared/types.js";
import type { HandoffCaseMetadata, RawHandoffEventRow } from "./handoffProjector.js";

export const EPISODE_ID = "ep_sofia_bogota_2026_knee";

export const INITIAL_EPISODE_PDFS = [
  "01_clinica_del_country_er_2026-10-18.pdf",
  "02_farmatodo_pharmacy_2026-10-19.pdf",
  "03_imagensalud_mri_2026-10-21.pdf",
  "04_imagensalud_mri_2026-10-21_mobile_rescan.pdf",
  "05_ortopedia_andina_card_slip_2026-10-24.pdf",
  "06_fisiomove_rehab_2026-10-28.pdf"
] as const;

export const MISSING_ITEMIZED_FIXTURE_PDF = "07_ortopedia_andina_itemized_2026-10-24.pdf";
export const LAB_RESULTS_SUPPLEMENT_PDF = "08_colcan_lab_results_2026-10-25.pdf";

export const SEED_POLICY_VERSIONS: PolicyDocumentVersion[] = [
  {
    versionId: "native-2025-09",
    product: "Genki Native",
    title: "Genki Native Insurance Conditions (2025 Edition)",
    versionLabel: "Native Terms · 2025 Edition",
    launchedAt: "2025-09-01",
    summary:
      "Baseline Genki Native terms governing existing members until their individual annual renewal anniversary after the late-September 2026 terms launch.",
    keyChanges: [
      "Standard annual renewal cadence governed by original contract start date",
      "Baseline home-country stay rules and benefit waiting periods",
      "Applies to all treatment dates occurring prior to each member's post-launch renewal anniversary"
    ],
    sourceTitle: "Genki Native Conditions — 2025 Edition (Synthetic Local Excerpt)",
    sourceUrlLabel: "Synthetic mirror · Genki Native Conditions (2025)",
    excerptMarkdown: `### Genki Native Conditions (2025 Edition — Synthetic Excerpt)
- **Version ID:** \`native-2025-09\`
- **Applicability:** Applies to existing Genki Native members through the final day prior to their next annual contract anniversary following the September 1, 2026 terms launch.
- **Visit-Date Binding Rule:** Document version lookup uses the **recorded treatment/visit date**, not the date an invoice is later uploaded to Compensation.
- **Boundary Notice:** Document version lookup does not determine claim eligibility or payout.`
  },
  {
    versionId: "native-2026-09",
    product: "Genki Native",
    title: "Genki Native Insurance Conditions (September 1, 2026 Edition)",
    versionLabel: "Native Terms · September 1, 2026 Edition",
    launchedAt: "2026-09-24",
    summary:
      "Updated Genki Native policy version dated September 1, 2026 and launched in late September 2026 (2026-09-24). Takes effect for each existing member on their own next renewal anniversary.",
    keyChanges: [
      "Version dated September 1, 2026; launched late September 2026 (2026-09-24)",
      "Staggered activation: applies on each existing member's individual annual renewal anniversary (not globally on launch day)",
      "Clarified country-of-nationality stay limits, US/Canada coverage clauses, and modular benefit waiting periods",
      "Pre-anniversary treatment dates uploaded afterward remain mapped to the prior recorded version"
    ],
    sourceTitle: "What's Changing in Genki Native — Sept 1, 2026 Terms Notice (Synthetic Excerpt)",
    sourceUrlLabel: "Synthetic mirror · Genki Native Sept 1, 2026 Update",
    excerptMarkdown: `### Genki Native Conditions (September 1, 2026 Edition — Synthetic Excerpt)
- **Version ID:** \`native-2026-09\`
- **Launch Date:** Late September 2026 (\`2026-09-24\`)
- **Staggered Effective Date Rule:** Existing Genki Native members transition onto \`native-2026-09\` on their next annual policy renewal date (e.g., **Nov 1, 2026** for Sofia Morales; **Aug 15, 2027** for Lukas Weber).
- **Retroactive Upload Rule:** An invoice uploaded after renewal for a pre-transition treatment date still references \`native-2025-09\`.
- **Boundary Notice:** This workbench displays recorded policy versions only; coverage and reimbursement decisions belong to the insurer.`
  },
  {
    versionId: "traveler-2026-01",
    product: "Genki Traveler",
    title: "Genki Traveler Insurance Conditions (2026 Edition)",
    versionLabel: "Traveler Terms · 2026 Edition",
    launchedAt: "2026-01-15",
    summary:
      "Temporary international travel health coverage with a fixed end date and no automatic renewal into Genki Native.",
    keyChanges: [
      "Ends on the confirmed end date without automatic renewal",
      "Transitioning to Genki Native requires insurer underwriting & explicit start-date confirmation",
      "Any unconfirmed start date stays Pending confirmation and remains inactive"
    ],
    sourceTitle: "Genki Traveler Expiration & Continuation Guide (Synthetic Excerpt)",
    sourceUrlLabel: "Synthetic mirror · Traveler Contract Transitions",
    excerptMarkdown: `### Genki Traveler Conditions (2026 Edition — Synthetic Excerpt)
- **Version ID:** \`traveler-2026-01\`
- **No Automatic Renewal:** Coverage terminates on the confirmed Traveler end date.
- **Switching to Genki Native:** A proposed Genki Native contract remains \`Pending confirmation\` (inactive) until the insurer confirms the effective start date. Any calendar days between the confirmed Traveler end date and the proposed Native start date are flagged as an uninsured gap.`
  }
];

export const SEED_POLICY_MEMBERS = [
  {
    memberId: "mem_sofia",
    name: "Sofia Morales",
    nationality: "Germany",
    roleDescription: "Existing Genki Native Premium member (Shared Journey)",
    renewalAnniversaryLabel: "November 1 (Annual Renewal)",
    nativeTerms2026EffectiveDate: "2026-11-01"
  },
  {
    memberId: "mem_lukas",
    name: "Lukas Weber",
    nationality: "Austria",
    roleDescription: "Existing Genki Native Basic member (Staggered Anniversary)",
    renewalAnniversaryLabel: "August 15 (Annual Renewal)",
    nativeTerms2026EffectiveDate: "2027-08-15"
  },
  {
    memberId: "mem_elena",
    name: "Elena Rossi",
    nationality: "Italy",
    roleDescription: "Traveler-to-Native Transition (Pending Insurer Confirmation)",
    renewalAnniversaryLabel: "Traveler ends Dec 15, 2026 (No auto-renewal)",
    nativeTerms2026EffectiveDate: null
  }
] as const;

export const SEED_CONTRACT_PERIODS: MemberContractPeriod[] = [
  // Sofia Morales: Nov 1, 2026 transition
  {
    periodId: "per_sofia_2025",
    memberId: "mem_sofia",
    product: "Genki Native",
    tier: "Premium · Worldwide excl. USA",
    policyVersionId: "native-2025-09",
    status: "CONFIRMED",
    startDate: "2025-11-01",
    endDate: "2026-10-31",
    autoRenews: true,
    transitionNoticeDate: "2026-09-24",
    transitionSourceLabel: "Member Certificate #GNK-NAT-44102 (2025-11-01)",
    confirmedAt: "2025-10-20T09:00:00Z",
    notes: "Active prior contract year before Sofia's Nov 1, 2026 renewal anniversary."
  },
  {
    periodId: "per_sofia_2026",
    memberId: "mem_sofia",
    product: "Genki Native",
    tier: "Premium · Worldwide excl. USA",
    policyVersionId: "native-2026-09",
    status: "CONFIRMED",
    startDate: "2026-11-01",
    endDate: "2027-10-31",
    autoRenews: true,
    transitionNoticeDate: "2026-09-24",
    transitionSourceLabel: "Sept 1, 2026 Native Terms Notice (launched 2026-09-24 · effective Nov 1, 2026)",
    confirmedAt: "2026-10-15T10:30:00Z",
    notes: "September 1, 2026 Native terms took effect on Sofia's November 1, 2026 renewal date."
  },
  // Lukas Weber: Aug 15, 2027 transition
  {
    periodId: "per_lukas_2026",
    memberId: "mem_lukas",
    product: "Genki Native",
    tier: "Basic · Worldwide excl. USA",
    policyVersionId: "native-2025-09",
    status: "CONFIRMED",
    startDate: "2026-08-15",
    endDate: "2027-08-14",
    autoRenews: true,
    transitionNoticeDate: "2026-09-24",
    transitionSourceLabel: "Member Certificate #GNK-NAT-51908 (2026-08-15)",
    confirmedAt: "2026-08-01T11:00:00Z",
    notes: "Lukas renewed on Aug 15, 2026 — prior to the late-Sept 2026 terms launch — so 2025 terms stay in effect through Aug 14, 2027."
  },
  {
    periodId: "per_lukas_2027",
    memberId: "mem_lukas",
    product: "Genki Native",
    tier: "Basic · Worldwide excl. USA",
    policyVersionId: "native-2026-09",
    status: "SCHEDULED",
    startDate: "2027-08-15",
    endDate: "2028-08-14",
    autoRenews: true,
    transitionNoticeDate: "2026-09-24",
    transitionSourceLabel: "Sept 1, 2026 Native Terms Notice (launched 2026-09-24 · effective Aug 15, 2027)",
    confirmedAt: null,
    notes: "Same late-Sept 2026 launch notice applies to Lukas 9+ months later on August 15, 2027."
  },
  // Elena Rossi: Traveler -> Native Pending Confirmation with 4-day gap
  {
    periodId: "per_elena_traveler_2026",
    memberId: "mem_elena",
    product: "Genki Traveler",
    tier: "Worldwide excl. USA",
    policyVersionId: "traveler-2026-01",
    status: "CONFIRMED",
    startDate: "2026-06-15",
    endDate: "2026-12-15",
    autoRenews: false,
    transitionNoticeDate: "2026-11-20",
    transitionSourceLabel: "Genki Traveler Certificate #GNK-TRV-88304 (Ends Dec 15, 2026)",
    confirmedAt: "2026-06-14T08:00:00Z",
    notes: "Confirmed Traveler contract ending December 15, 2026 without automatic renewal."
  },
  {
    periodId: "per_elena_native_proposed",
    memberId: "mem_elena",
    product: "Genki Native",
    tier: "Basic · Worldwide excl. USA",
    policyVersionId: "native-2026-09",
    status: "PENDING_CONFIRMATION",
    startDate: "2026-12-20",
    endDate: "2027-12-19",
    autoRenews: true,
    transitionNoticeDate: "2026-12-01",
    transitionSourceLabel: "Proposed Native Application #APP-NAT-9041 (Awaiting insurer start confirmation)",
    confirmedAt: null,
    notes: "Proposed Native start on Dec 20, 2026 stays inactive until the insurer confirms effective start; 4-day gap Dec 16–19 flagged."
  }
];

export interface SeedPolicyVisitRow {
  visitId: string;
  memberId: string;
  title: string;
  provider: string;
  visitDate: string | null;
  uploadedAt: string;
  conflictingDate: string | null;
  ambiguousDateText: string | null;
  documentRef: string;
  linkedDocumentId: string | null;
}

export const SEED_POLICY_VISITS: SeedPolicyVisitRow[] = [
  {
    visitId: "pv_sofia_pre_late_upload",
    memberId: "mem_sofia",
    title: "Bogotá Physiotherapy Session (Pre-transition visit, uploaded after Nov 1)",
    provider: "FisioMove Rehabilitación, Bogotá",
    visitDate: "2026-10-28",
    uploadedAt: "2026-11-05",
    conflictingDate: null,
    ambiguousDateText: null,
    documentRef: "06_fisiomove_rehab_2026-10-28.pdf",
    linkedDocumentId: "doc_seed_06"
  },
  {
    visitId: "pv_sofia_post_transition",
    memberId: "mem_sofia",
    title: "Post-Transition Orthopedic Follow-Up",
    provider: "Clínica del Country, Bogotá",
    visitDate: "2026-11-12",
    uploadedAt: "2026-11-13",
    conflictingDate: null,
    ambiguousDateText: null,
    documentRef: "post_transition_ortho_2026-11-12.pdf",
    linkedDocumentId: null
  },
  {
    visitId: "pv_lukas_nov12",
    memberId: "mem_lukas",
    title: "Lisbon Outpatient GP Visit (Same date Sofia is already on 2026 terms)",
    provider: "Hospital da Luz, Lisbon",
    visitDate: "2026-11-12",
    uploadedAt: "2026-11-14",
    conflictingDate: null,
    ambiguousDateText: null,
    documentRef: "lisbon_gp_2026-11-12.pdf",
    linkedDocumentId: null
  },
  {
    visitId: "pv_elena_traveler_active",
    memberId: "mem_elena",
    title: "Urgent Clinic Visit (Before Traveler End Date)",
    provider: "Hospital Angeles, Mexico City",
    visitDate: "2026-12-05",
    uploadedAt: "2026-12-06",
    conflictingDate: null,
    ambiguousDateText: null,
    documentRef: "cdmx_clinic_2026-12-05.pdf",
    linkedDocumentId: null
  },
  {
    visitId: "pv_elena_gap_check",
    memberId: "mem_elena",
    title: "Planned Dental Check Inquiry (Inside Dec 16–19 Uninsured Gap)",
    provider: "Clínica Dental Roma, Mexico City",
    visitDate: "2026-12-17",
    uploadedAt: "2026-12-07",
    conflictingDate: null,
    ambiguousDateText: null,
    documentRef: "gap_inquiry_2026-12-17.pdf",
    linkedDocumentId: null
  },
  {
    visitId: "pv_elena_pending_check",
    memberId: "mem_elena",
    title: "Proposed Specialist Follow-Up (On Unconfirmed Native Start)",
    provider: "Hospital Angeles, Mexico City",
    visitDate: "2026-12-22",
    uploadedAt: "2026-12-07",
    conflictingDate: null,
    ambiguousDateText: null,
    documentRef: "pending_native_2026-12-22.pdf",
    linkedDocumentId: null
  }
];

export const SEED_HANDOFF_META: HandoffCaseMetadata = {
  caseRef: "CASE-GEN-2026-0842",
  guaranteeRef: "GOP-MCI-99214",
  memberName: "Sofia Morales",
  hospitalName: "Clínica del Country — International Admissions, Bogotá",
  procedureTitle: "Planned Arthroscopic Left Medial Meniscus Repair (1-Night Inpatient)",
  scheduledAdmissionDate: "2026-12-18"
};

export const SEED_HANDOFF_EVENTS: Omit<RawHandoffEventRow, "seq">[] = [
  {
    eventId: "ev_member_preadm_01",
    caseRef: SEED_HANDOFF_META.caseRef,
    guaranteeRef: SEED_HANDOFF_META.guaranteeRef,
    sourceParty: "MEMBER",
    eventType: "PRE_ADMISSION_SUBMITTED",
    statusLabel: "Planned admission dossier submitted",
    detail:
      "Uploaded Dr. Mateo Salazar's surgical estimate (COP 14,800,000), MRI report (S83.2), and Dec 18 admission booking.",
    eventTime: "2026-12-08T14:00:00Z",
    receiptTime: "2026-12-08T14:00:05Z",
    sourceRevision: 1,
    isSimulatedPartner: false
  },
  {
    eventId: "ev_mci_review_r1",
    caseRef: SEED_HANDOFF_META.caseRef,
    guaranteeRef: SEED_HANDOFF_META.guaranteeRef,
    sourceParty: "MCI_ASSIST",
    eventType: "GOP_UNDER_REVIEW",
    statusLabel: "Under review by assistance",
    detail:
      "MCI Assist medical desk acknowledged surgical cost estimate and opened Guarantee of Payment file GOP-MCI-99214.",
    eventTime: "2026-12-08T16:30:00Z",
    receiptTime: "2026-12-08T16:30:12Z",
    sourceRevision: 1,
    isSimulatedPartner: true
  }
];
