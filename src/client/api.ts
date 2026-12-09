import type {
  ClaimDisposition,
  ClaimEpisodeSummary,
  CurrencyCode,
  DocumentRole,
  DuplicateResolution,
  ExtractedLineItem,
  HandoffEventRecord,
  HandoffProjectedState,
  MemberPolicyVisit,
  MockInsurerPacket,
  PolicyEvalSuiteResult,
  PolicyTimelinePayload,
  SupplementOutcome,
  UploadOutcome
} from "../shared/types";

export class ApiError extends Error {
  status: number;
  code: string;
  details: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {})
    }
  });
  const data = (await res.json()) as Record<string, unknown>;
  if (!res.ok) {
    throw new ApiError(
      res.status,
      String(data.error ?? "REQUEST_FAILED"),
      String(data.message ?? `HTTP ${res.status}`),
      data.details
    );
  }
  return data as T;
}

export const api = {
  resetDemo(): Promise<{
    ok: boolean;
    episode: ClaimEpisodeSummary;
    policyTimeline: PolicyTimelinePayload;
    handoff: HandoffProjectedState;
  }> {
    return requestJson("/api/reset", { method: "POST" });
  },

  // Feature 1: Claims Episode Builder
  getEpisode(): Promise<ClaimEpisodeSummary> {
    return requestJson("/api/episode");
  },

  correctDocument(
    documentId: string,
    patch: {
      provider?: string;
      visitDate?: string | null;
      invoiceNumber?: string | null;
      currency?: CurrencyCode;
      amount?: number;
      lineItems?: ExtractedLineItem[];
      diagnosis?: string | null;
      role?: DocumentRole;
    }
  ): Promise<ClaimEpisodeSummary> {
    return requestJson(`/api/documents/${encodeURIComponent(documentId)}`, {
      method: "PATCH",
      body: JSON.stringify(patch)
    });
  },

  updateDocumentDisposition(
    documentId: string,
    payload: {
      disposition: ClaimDisposition;
      targetExpenseId?: string | null;
      note?: string;
    }
  ): Promise<ClaimEpisodeSummary> {
    return requestJson(`/api/documents/${encodeURIComponent(documentId)}/disposition`, {
      method: "POST",
      body: JSON.stringify(payload)
    });
  },

  resolveDuplicate(
    documentId: string,
    resolution: DuplicateResolution,
    note?: string
  ): Promise<ClaimEpisodeSummary> {
    return requestJson(`/api/documents/${encodeURIComponent(documentId)}/resolve-duplicate`, {
      method: "POST",
      body: JSON.stringify({ resolution, note })
    });
  },

  saveDraft(memberNote: string): Promise<ClaimEpisodeSummary> {
    return requestJson("/api/episode/draft", {
      method: "POST",
      body: JSON.stringify({ memberNote })
    });
  },

  attachDocument(payload: {
    fixtureFilename?: string;
    uploadedFilename?: string;
    base64Pdf?: string;
    linkToExpenseId?: string | null;
    replaceDocumentId?: string | null;
  }): Promise<{
    episode: ClaimEpisodeSummary;
    uploadOutcome: UploadOutcome;
    documentId: string;
    message: string;
  }> {
    return requestJson("/api/episode/attach-document", {
      method: "POST",
      body: JSON.stringify(payload)
    });
  },

  submitEpisodeNormal(): Promise<{
    episode: ClaimEpisodeSummary;
    packet: MockInsurerPacket;
    idempotentReplay: boolean;
  }> {
    return requestJson("/api/episode/submit", { method: "POST" });
  },

  submitManualReviewPath(reason: string): Promise<{
    episode: ClaimEpisodeSummary;
    packet: MockInsurerPacket;
    idempotentReplay: boolean;
  }> {
    return requestJson("/api/episode/submit-manual-review", {
      method: "POST",
      body: JSON.stringify({ reason })
    });
  },

  simulateInsurerLabRequest(): Promise<ClaimEpisodeSummary> {
    return requestJson("/api/partner/mock-insurer/request-labs", { method: "POST" });
  },

  attachSupplement(payload: {
    fixtureFilename?: string;
    uploadedFilename?: string;
    base64Pdf?: string;
    requestId?: string | null;
  }): Promise<{
    episode: ClaimEpisodeSummary;
    supplementOutcome: SupplementOutcome;
    documentId: string | null;
    message: string;
  }> {
    return requestJson("/api/episode/supplements", {
      method: "POST",
      body: JSON.stringify(payload)
    });
  },

  // Feature 2: Policy Transition Timeline
  getPolicyTimeline(): Promise<PolicyTimelinePayload> {
    return requestJson("/api/policy/timeline");
  },

  addPolicyVisit(payload: {
    memberId: string;
    title?: string;
    provider?: string;
    visitDate?: string | null;
    uploadedAt?: string;
    conflictingDate?: string | null;
    ambiguousDateText?: string | null;
    documentRef?: string;
    linkedDocumentId?: string | null;
  }): Promise<{ timeline: PolicyTimelinePayload; visit: MemberPolicyVisit }> {
    return requestJson("/api/policy/visits", {
      method: "POST",
      body: JSON.stringify(payload)
    });
  },

  confirmPendingContract(memberId: string, confirmedStartDate?: string): Promise<PolicyTimelinePayload> {
    return requestJson("/api/partner/mock-insurer/confirm-contract", {
      method: "POST",
      body: JSON.stringify({ memberId, confirmedStartDate })
    });
  },

  runPolicyEvals(): Promise<PolicyEvalSuiteResult> {
    return requestJson("/api/policy/evals");
  },

  // Feature 3: Hospital Payment Handoff Tracker
  getHandoff(): Promise<HandoffProjectedState> {
    return requestJson("/api/handoff");
  },

  simulateHandoffEvent(preset: string): Promise<{
    state: HandoffProjectedState;
    appendedEvent: HandoffEventRecord | null;
  }> {
    return requestJson("/api/partner/handoff/simulate", {
      method: "POST",
      body: JSON.stringify({ preset })
    });
  }
};
