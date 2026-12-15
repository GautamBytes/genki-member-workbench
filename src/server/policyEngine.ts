import type {
  MemberContractPeriod,
  PolicyDocumentVersion,
  PolicyEvalCaseResult,
  PolicyEvalSuiteResult,
  PolicyLookupResult
} from "../shared/types.js";

export const POLICY_LOOKUP_DISCLAIMER =
  "Document version lookup only — identifies which recorded policy terms apply to a date. Claim eligibility and reimbursement decisions belong to the insurer.";

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function parseIsoDay(iso: string): number | null {
  if (!ISO_DATE_RE.test(iso)) return null;
  const ms = Date.parse(`${iso}T00:00:00Z`);
  if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== iso) return null;
  return Math.floor(ms / 86_400_000);
}

function addDaysIso(iso: string, deltaDays: number): string {
  const ms = Date.parse(`${iso}T00:00:00Z`) + deltaDays * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

export function detectContractGaps(
  periods: MemberContractPeriod[]
): { startDate: string; endDate: string; days: number; reason: string }[] {
  const sorted = [...periods].sort((a, b) => a.startDate.localeCompare(b.startDate));
  const gaps: { startDate: string; endDate: string; days: number; reason: string }[] = [];

  for (let i = 0; i < sorted.length - 1; i++) {
    const prev = sorted[i];
    const next = sorted[i + 1];
    if (!prev.endDate) continue;
    const prevEndDay = parseIsoDay(prev.endDate);
    const nextStartDay = parseIsoDay(next.startDate);
    if (prevEndDay === null || nextStartDay === null) continue;
    const gapDays = nextStartDay - prevEndDay - 1;
    if (gapDays > 0) {
      const gapStart = addDaysIso(prev.endDate, 1);
      const gapEnd = addDaysIso(next.startDate, -1);
      const pendingNote =
        next.status === "PENDING_CONFIRMATION"
          ? ` (and proposed ${next.product} start on ${next.startDate} is still pending insurer confirmation)`
          : "";
      gaps.push({
        startDate: gapStart,
        endDate: gapEnd,
        days: gapDays,
        reason: `${prev.product} ends on ${prev.endDate}${prev.autoRenews ? "" : " without automatic renewal"} before ${next.product} starts on ${next.startDate}${pendingNote}.`
      });
    }
  }
  return gaps;
}

export interface PolicyLookupInput {
  visitDate: string | null;
  uploadedAt?: string | null;
  conflictingDate?: string | null;
  ambiguousDateText?: string | null;
}

export function resolvePolicyVersionForVisit(
  periods: MemberContractPeriod[],
  versionsById: Map<string, PolicyDocumentVersion>,
  input: PolicyLookupInput
): PolicyLookupResult {
  const rawDate = input.visitDate?.trim() ?? "";

  if (input.ambiguousDateText && input.ambiguousDateText.trim().length > 0) {
    return {
      status: "NEEDS_REVIEW",
      policyVersionId: null,
      policyVersionLabel: null,
      periodId: null,
      periodStatus: null,
      explanation: `Needs review: visit date is ambiguous ("${input.ambiguousDateText.trim()}"). Confirm the exact treatment date on the clinic record before mapping a policy version.`,
      disclaimer: POLICY_LOOKUP_DISCLAIMER
    };
  }

  if (!rawDate) {
    return {
      status: "NEEDS_REVIEW",
      policyVersionId: null,
      policyVersionLabel: null,
      periodId: null,
      periodStatus: null,
      explanation:
        "Needs review: visit date is missing. Upload or confirm the exact treatment date before identifying the applicable policy document.",
      disclaimer: POLICY_LOOKUP_DISCLAIMER
    };
  }

  const visitDay = parseIsoDay(rawDate);
  if (visitDay === null) {
    return {
      status: "NEEDS_REVIEW",
      policyVersionId: null,
      policyVersionLabel: null,
      periodId: null,
      periodStatus: null,
      explanation: `Needs review: "${rawDate}" is not an exact ISO date (YYYY-MM-DD). Confirm the exact visit date.`,
      disclaimer: POLICY_LOOKUP_DISCLAIMER
    };
  }

  // Conflicting date across supporting records (e.g., invoice vs clinical note)
  const conflict = input.conflictingDate?.trim() ?? "";
  if (conflict && conflict !== rawDate) {
    return {
      status: "NEEDS_REVIEW",
      policyVersionId: null,
      policyVersionLabel: null,
      periodId: null,
      periodStatus: null,
      explanation: `Needs review: supporting records show conflicting visit dates (${rawDate} vs ${conflict}). Resolve the date discrepancy so the right contract version is referenced.`,
      disclaimer: POLICY_LOOKUP_DISCLAIMER
    };
  }

  const matchingPeriods = periods.filter((p) => {
    const startDay = parseIsoDay(p.startDate);
    const endDay = p.endDate ? parseIsoDay(p.endDate) : null;
    if (startDay === null) return false;
    if (visitDay < startDay) return false;
    if (endDay !== null && visitDay > endDay) return false;
    return true;
  });

  // Conflicting overlapping active contract records
  const activeMatches = matchingPeriods.filter((p) => p.status !== "PENDING_CONFIRMATION");
  if (activeMatches.length > 1) {
    return {
      status: "NEEDS_REVIEW",
      policyVersionId: null,
      policyVersionLabel: null,
      periodId: null,
      periodStatus: null,
      explanation: `Needs review: multiple recorded contract periods overlap on ${rawDate} (${activeMatches.map((p) => p.periodId).join(", ")}).`,
      disclaimer: POLICY_LOOKUP_DISCLAIMER
    };
  }

  if (activeMatches.length === 1) {
    const match = activeMatches[0];
    const ver = versionsById.get(match.policyVersionId);
    const lateUploadNote =
      input.uploadedAt && input.uploadedAt.slice(0, 10) > (match.endDate ?? "9999-12-31")
        ? ` Even though this invoice was uploaded afterward on ${input.uploadedAt.slice(0, 10)}, the recorded visit date (${rawDate}) falls before the transition and still references ${ver?.versionLabel ?? match.policyVersionId}.`
        : "";
    return {
      status: "RESOLVED_POLICY_VERSION",
      policyVersionId: match.policyVersionId,
      policyVersionLabel: ver ? `${ver.product} · ${ver.versionLabel}` : match.policyVersionId,
      periodId: match.periodId,
      periodStatus: match.status,
      explanation: `Visit date ${rawDate} falls within ${match.status === "SCHEDULED" ? "scheduled" : "confirmed"} period ${match.startDate} to ${match.endDate ?? "ongoing"} (${ver?.title ?? match.policyVersionId}).${lateUploadNote}`,
      disclaimer: POLICY_LOOKUP_DISCLAIMER
    };
  }

  // Check if it falls inside a PENDING_CONFIRMATION proposed contract (must stay INACTIVE!)
  const pendingMatch = matchingPeriods.find((p) => p.status === "PENDING_CONFIRMATION");
  if (pendingMatch) {
    const ver = versionsById.get(pendingMatch.policyVersionId);
    return {
      status: "PENDING_CONFIRMATION",
      policyVersionId: null,
      policyVersionLabel: null,
      periodId: pendingMatch.periodId,
      periodStatus: "PENDING_CONFIRMATION",
      explanation: `Pending confirmation: ${rawDate} falls inside proposed ${pendingMatch.product} start (${pendingMatch.startDate}, ${ver?.versionLabel ?? pendingMatch.policyVersionId}), which remains inactive until the insurer confirms the effective start date.`,
      disclaimer: POLICY_LOOKUP_DISCLAIMER
    };
  }

  // Check explicit contract gaps
  const gaps = detectContractGaps(periods);
  const matchingGap = gaps.find((g) => rawDate >= g.startDate && rawDate <= g.endDate);
  if (matchingGap) {
    return {
      status: "COVERAGE_GAP",
      policyVersionId: null,
      policyVersionLabel: null,
      periodId: null,
      periodStatus: null,
      gapDays: {
        startDate: matchingGap.startDate,
        endDate: matchingGap.endDate,
        days: matchingGap.days
      },
      explanation: `Coverage gap flagged (${matchingGap.days} days: ${matchingGap.startDate} to ${matchingGap.endDate}): ${rawDate} has no confirmed or scheduled contract period. ${matchingGap.reason}`,
      disclaimer: POLICY_LOOKUP_DISCLAIMER
    };
  }

  return {
    status: "COVERAGE_GAP",
    policyVersionId: null,
    policyVersionLabel: null,
    periodId: null,
    periodStatus: null,
    explanation: `No recorded contract period covers ${rawDate}. Check confirmed start/end dates or awaiting insurer confirmation.`,
    disclaimer: POLICY_LOOKUP_DISCLAIMER
  };
}

export function runPolicyEvalSuite(
  versions: PolicyDocumentVersion[],
  membersPeriods: Record<string, MemberContractPeriod[]>
): PolicyEvalSuiteResult {
  const versionMap = new Map(versions.map((v) => [v.versionId, v]));

  const evalFixtures: {
    caseId: string;
    category: string;
    description: string;
    memberKey: "sofia" | "lukas" | "elena";
    input: PolicyLookupInput;
    expectedStatus: PolicyLookupResult["status"];
    expectedVersionId: string | null;
  }[] = [
    {
      caseId: "EV-01",
      category: "Staggered Anniversaries",
      description: "Sofia (effective Nov 1, 2026) visits on Nov 10, 2026 -> resolves to Sept 1, 2026 Native terms",
      memberKey: "sofia",
      input: { visitDate: "2026-11-10", uploadedAt: "2026-11-12" },
      expectedStatus: "RESOLVED_POLICY_VERSION",
      expectedVersionId: "native-2026-09"
    },
    {
      caseId: "EV-02",
      category: "Staggered Anniversaries",
      description: "Lukas (effective Aug 15, 2027) visits on same Nov 10, 2026 -> stays on 2025 Native terms",
      memberKey: "lukas",
      input: { visitDate: "2026-11-10", uploadedAt: "2026-11-12" },
      expectedStatus: "RESOLVED_POLICY_VERSION",
      expectedVersionId: "native-2025-09"
    },
    {
      caseId: "EV-03",
      category: "Staggered Anniversaries",
      description: "Lukas visits on Aug 15, 2027 (his renewal anniversary) -> transitions to Sept 1, 2026 Native terms",
      memberKey: "lukas",
      input: { visitDate: "2027-08-15", uploadedAt: "2027-08-16" },
      expectedStatus: "RESOLVED_POLICY_VERSION",
      expectedVersionId: "native-2026-09"
    },
    {
      caseId: "EV-04",
      category: "Late Uploads",
      description: "Sofia uploads an Oct 28, 2026 invoice on Nov 18, 2026 (after renewal) -> still resolves to 2025 Native terms",
      memberKey: "sofia",
      input: { visitDate: "2026-10-28", uploadedAt: "2026-11-18" },
      expectedStatus: "RESOLVED_POLICY_VERSION",
      expectedVersionId: "native-2025-09"
    },
    {
      caseId: "EV-05",
      category: "Boundary Dates",
      description: "Sofia visit on Oct 31, 2026 (final day before transition) -> 2025 Native terms",
      memberKey: "sofia",
      input: { visitDate: "2026-10-31", uploadedAt: "2026-11-03" },
      expectedStatus: "RESOLVED_POLICY_VERSION",
      expectedVersionId: "native-2025-09"
    },
    {
      caseId: "EV-06",
      category: "Boundary Dates",
      description: "Sofia visit on Nov 1, 2026 (exact transition effective day) -> Sept 1, 2026 Native terms",
      memberKey: "sofia",
      input: { visitDate: "2026-11-01", uploadedAt: "2026-11-02" },
      expectedStatus: "RESOLVED_POLICY_VERSION",
      expectedVersionId: "native-2026-09"
    },
    {
      caseId: "EV-07",
      category: "Missing Dates",
      description: "Invoice uploaded without a visit date -> Needs review",
      memberKey: "sofia",
      input: { visitDate: null, uploadedAt: "2026-11-08" },
      expectedStatus: "NEEDS_REVIEW",
      expectedVersionId: null
    },
    {
      caseId: "EV-08",
      category: "Ambiguous / Conflicting Dates",
      description: "Invoice date (Oct 31) conflicts with clinical note (Nov 2) across boundary -> Needs review",
      memberKey: "sofia",
      input: { visitDate: "2026-10-31", conflictingDate: "2026-11-02", uploadedAt: "2026-11-05" },
      expectedStatus: "NEEDS_REVIEW",
      expectedVersionId: null
    },
    {
      caseId: "EV-09",
      category: "Traveler-to-Native Gap",
      description: "Elena visit on Dec 17, 2026 (between Traveler end Dec 15 and proposed Native Dec 20) -> Coverage gap",
      memberKey: "elena",
      input: { visitDate: "2026-12-17", uploadedAt: "2026-12-18" },
      expectedStatus: "COVERAGE_GAP",
      expectedVersionId: null
    },
    {
      caseId: "EV-10",
      category: "Pending Transitions",
      description: "Elena visit on Dec 22, 2026 while proposed Native start is Pending confirmation -> stays inactive",
      memberKey: "elena",
      input: { visitDate: "2026-12-22", uploadedAt: "2026-12-23" },
      expectedStatus: "PENDING_CONFIRMATION",
      expectedVersionId: null
    }
  ];

  const cases: PolicyEvalCaseResult[] = evalFixtures.map((f) => {
    const periods = membersPeriods[f.memberKey] ?? [];
    const res = resolvePolicyVersionForVisit(periods, versionMap, f.input);
    const passed =
      res.status === f.expectedStatus && res.policyVersionId === f.expectedVersionId;
    return {
      caseId: f.caseId,
      category: f.category,
      description: f.description,
      expectedStatus: f.expectedStatus,
      expectedVersionId: f.expectedVersionId,
      actualStatus: res.status,
      actualVersionId: res.policyVersionId,
      passed,
      explanation: res.explanation
    };
  });

  const passed = cases.filter((c) => c.passed).length;
  return {
    total: cases.length,
    passed,
    failed: cases.length - passed,
    cases
  };
}
