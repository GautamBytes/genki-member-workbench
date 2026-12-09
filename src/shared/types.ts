// Shared domain types for Genki Member Workbench (independent local prototype)

export type CurrencyCode = "COP" | "EUR" | "USD";

export type DocumentRole =
  | "ITEMIZED_INVOICE"
  | "PAYMENT_SLIP_ONLY"
  | "LAB_RESULTS"
  | "CLINICAL_NOTE"
  | "UNCERTAIN";

export type ClassificationConfidence = "HIGH" | "UNCERTAIN";

export type UploadOutcome = "ADDED" | "DEDUPED_IDENTICAL_BYTES";

export type SupplementOutcome =
  | "FULFILLED_ADDED"
  | "DEDUPED_IDENTICAL_BYTES"
  | "NEEDS_REVIEW";

export type DuplicateResolution = "PENDING" | "DISMISSED_DUPLICATE" | "KEPT_SEPARATE";

export type ClaimDisposition =
  | "CLAIMED_EXPENSE"
  | "EXCLUDED_NON_EXPENSE"
  | "LINKED_SUPPORTING_DOC";

export interface ExtractedLineItem {
  id: string;
  description: string;
  amount: number;
}

export interface ClaimDocumentRecord {
  documentId: string;
  episodeId: string;
  expenseId: string | null;
  filename: string;
  pdfPath: string;
  sha256: string;
  uploadedAt: string;
  isSupplement: boolean;
  supplementSeq: number | null;
  role: DocumentRole;
  classificationConfidence: ClassificationConfidence;
  classificationReason: string;
  claimDisposition: ClaimDisposition;
  dispositionNote: string | null;
  // Original raw extracted fields (preserved for audit)
  extractedProvider: string;
  extractedVisitDate: string | null;
  extractedInvoiceNumber: string | null;
  extractedCurrency: CurrencyCode;
  extractedAmount: number;
  extractedLineItems: ExtractedLineItem[];
  extractedDiagnosis: string | null;
  rawText: string;
  // Member-corrected fields (active values)
  provider: string;
  visitDate: string | null;
  invoiceNumber: string | null;
  currency: CurrencyCode;
  amount: number;
  lineItems: ExtractedLineItem[];
  diagnosis: string | null;
  editedByMember: boolean;
  editedAt: string | null;
  // Duplicate tracking
  suspectedDuplicateOfId: string | null;
  duplicateReason: string | null;
  duplicateResolution: DuplicateResolution;
  duplicateResolutionNote: string | null;
}

export interface ClaimExpenseItem {
  expenseId: string;
  episodeId: string;
  visitDate: string;
  provider: string;
  currency: CurrencyCode;
  amount: number;
  eurEstimate: number;
  status:
    | "COMPLETE"
    | "NEEDS_REVIEW"
    | "MISSING_ITEMIZED_INVOICE"
    | "DISMISSED_DUPLICATE";
  supportingDocumentIds: string[];
  lineItems: ExtractedLineItem[];
  missingReason: string | null;
  missingFields: string[];
}

export interface ClinicRequestSlip {
  expenseId: string;
  memberName: string;
  provider: string;
  visitDate: string;
  amountFormatted: string;
  englishText: string;
  spanishText: string;
}

export interface InsurerInfoRequest {
  requestId: string;
  episodeId: string;
  expectedRole: DocumentRole;
  requestedItem: string;
  reason: string;
  requestedAt: string;
  status: "OPEN" | "NEEDS_REVIEW" | "FULFILLED";
  pendingReviewFilename: string | null;
  pendingReviewNote: string | null;
  fulfilledByDocumentId: string | null;
  fulfilledAt: string | null;
}

export interface MockInsurerPacket {
  packetId: string;
  episodeId: string;
  submissionType: "STANDARD_IMMUTABLE" | "MANUAL_REVIEW_PATH";
  version: number;
  packetHash: string;
  submittedAt: string;
  documentCount: number;
  expenseCount: number;
  totalCop: number;
  totalEurEstimate: number;
  reviewPathReason: string | null;
  snapshotJson: string;
}

export interface PacketSupplement {
  supplementId: string;
  packetId: string;
  episodeId: string;
  supplementSeq: number;
  requestId: string | null;
  addedDocumentId: string;
  addedFilename: string;
  supplementHash: string;
  originalPacketHashUnchanged: string;
  diffSummary: string;
  submittedAt: string;
}

export interface ClaimEpisodeSummary {
  episodeId: string;
  memberId: string;
  memberName: string;
  title: string;
  city: string;
  country: string;
  status: "DRAFT" | "SUBMITTED" | "INFO_REQUESTED" | "SUPPLEMENT_ATTACHED" | "MANUAL_REVIEW_SUBMITTED";
  draftSavedAt: string | null;
  memberNote: string;
  documents: ClaimDocumentRecord[];
  excludedDocuments: ClaimDocumentRecord[];
  expenses: ClaimExpenseItem[];
  blockers: {
    code:
      | "UNRESOLVED_DUPLICATE"
      | "MISSING_ITEMIZED_INVOICE"
      | "NEEDS_REVIEW_DOCUMENT"
      | "INCOMPLETE_EXPENSE_FIELDS";
    documentId: string;
    expenseId: string | null;
    missingFields?: string[];
    message: string;
  }[];
  canSubmitNormal: boolean;
  hasUnavailablePaperworkReviewPath: boolean;
  clinicRequestSlips: ClinicRequestSlip[];
  infoRequests: InsurerInfoRequest[];
  originalPacket: MockInsurerPacket | null;
  supplements: PacketSupplement[];
  totalActiveCop: number;
  totalActiveEurEstimate: number;
  distinctVisitDates: string[];
}

// ---------------------------------------------------------------------------
// Feature 2: Policy Transition Timeline
// ---------------------------------------------------------------------------

export interface PolicyDocumentVersion {
  versionId: string;
  product: "Genki Native" | "Genki Traveler";
  title: string;
  versionLabel: string;
  launchedAt: string;
  summary: string;
  keyChanges: string[];
  sourceTitle: string;
  sourceUrlLabel: string;
  excerptMarkdown: string;
}

export interface MemberContractPeriod {
  periodId: string;
  memberId: string;
  product: "Genki Native" | "Genki Traveler";
  tier: string;
  policyVersionId: string;
  status: "CONFIRMED" | "SCHEDULED" | "PENDING_CONFIRMATION";
  startDate: string; // YYYY-MM-DD
  endDate: string | null; // YYYY-MM-DD
  autoRenews: boolean;
  transitionNoticeDate: string | null;
  transitionSourceLabel: string;
  confirmedAt: string | null;
  notes: string;
}

export interface LinkedClaimDocumentSummary {
  documentId: string;
  filename: string;
  provider: string;
  visitDate: string | null;
  extractedVisitDate: string | null;
  uploadedAt: string;
  role: DocumentRole;
  isSupplement: boolean;
  pdfUrl: string;
  expenseId: string | null;
}

export interface MemberPolicyVisit {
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
  linkedDocumentUrl: string | null;
  resolution: PolicyLookupResult;
}

export type PolicyResolutionStatus =
  | "RESOLVED_POLICY_VERSION"
  | "PENDING_CONFIRMATION"
  | "COVERAGE_GAP"
  | "NEEDS_REVIEW";

export interface PolicyLookupResult {
  status: PolicyResolutionStatus;
  policyVersionId: string | null;
  policyVersionLabel: string | null;
  periodId: string | null;
  periodStatus: MemberContractPeriod["status"] | null;
  explanation: string;
  gapDays?: { startDate: string; endDate: string; days: number } | null;
  disclaimer: string;
}

export interface MemberPolicyProfile {
  memberId: string;
  name: string;
  nationality: string;
  roleDescription: string;
  renewalAnniversaryLabel: string;
  nativeTerms2026EffectiveDate: string | null;
  periods: MemberContractPeriod[];
  detectedGaps: { startDate: string; endDate: string; days: number; reason: string }[];
  visits: MemberPolicyVisit[];
}

export interface PolicyTimelinePayload {
  versions: PolicyDocumentVersion[];
  members: MemberPolicyProfile[];
  claimDocuments: LinkedClaimDocumentSummary[];
  comparison: {
    termsLaunchDate: string;
    termsLabel: string;
    members: {
      memberId: string;
      name: string;
      effectiveDate: string;
      activeOnNov10_2026: string;
    }[];
  };
}

export interface PolicyEvalCaseResult {
  caseId: string;
  category: string;
  description: string;
  expectedStatus: PolicyResolutionStatus;
  expectedVersionId: string | null;
  actualStatus: PolicyResolutionStatus;
  actualVersionId: string | null;
  passed: boolean;
  explanation: string;
}

export interface PolicyEvalSuiteResult {
  total: number;
  passed: number;
  failed: number;
  cases: PolicyEvalCaseResult[];
}

// ---------------------------------------------------------------------------
// Feature 3: Hospital Payment Handoff Tracker
// ---------------------------------------------------------------------------

export type HandoffParty = "MEMBER" | "MCI_ASSIST" | "HOSPITAL_BILLING";

export type HandoffEventType =
  | "PRE_ADMISSION_SUBMITTED"
  | "GOP_UNDER_REVIEW"
  | "GOP_ISSUED"
  | "HOSPITAL_RECEIPT_NOT_RECEIVED"
  | "HOSPITAL_RECEIPT_CONFIRMED"
  | "HOSPITAL_DIRECT_BILLING_ACCEPTED"
  | "AUTHORITATIVE_CORRECTION_REOPENED";

export type EventIngestionOutcome =
  | "APPLIED"
  | "IGNORED_DUPLICATE"
  | "IGNORED_STALE_EVENT"
  | "UNVERIFIED_PREMATURE";

export interface HandoffMilestone {
  key: "GOP_ISSUED" | "HOSPITAL_RECEIPT_CONFIRMED" | "DIRECT_BILLING_ACCEPTED";
  label: string;
  party: HandoffParty;
  verified: boolean;
  verifiedAt: string | null;
  sourceRevision: number | null;
  note: string;
}

export interface HandoffEventRecord {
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
  outcome: EventIngestionOutcome;
  outcomeReason: string;
}

export interface PartyVerifiedStatus {
  party: HandoffParty;
  partyLabel: string;
  lastEventId: string | null;
  lastStatusLabel: string;
  lastEventType: HandoffEventType | null;
  lastEventTime: string | null;
  lastReceiptTime: string | null;
  lastSourceRevision: number;
  detail: string;
}

export interface HandoffProjectedState {
  caseRef: string;
  guaranteeRef: string;
  memberName: string;
  hospitalName: string;
  procedureTitle: string;
  scheduledAdmissionDate: string;
  combinedStatusLabel: string;
  combinedTone: "neutral" | "info" | "warning" | "success" | "danger";
  nextActionOwner: string;
  nextActionSummary: string;
  followUpRoute: {
    visible: boolean;
    title: string;
    steps: string[];
    copyableScript: string;
  };
  parties: PartyVerifiedStatus[];
  milestones: HandoffMilestone[];
  unverifiedPrematureCount: number;
  events: HandoffEventRecord[];
  appliedCount: number;
  ignoredCount: number;
}
