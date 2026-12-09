import { useCallback, useEffect, useState } from "react";
import type {
  ClaimEpisodeSummary,
  HandoffProjectedState,
  PolicyTimelinePayload
} from "../shared/types";
import { api } from "./api";
import { ClaimsEpisodeView } from "./components/ClaimsEpisodeView";
import { HospitalHandoffView } from "./components/HospitalHandoffView";
import { PolicyTimelineView } from "./components/PolicyTimelineView";

type ActiveTab = "claims" | "policy" | "handoff";

export function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>("claims");
  const [episode, setEpisode] = useState<ClaimEpisodeSummary | null>(null);
  const [timeline, setTimeline] = useState<PolicyTimelinePayload | null>(null);
  const [handoff, setHandoff] = useState<HandoffProjectedState | null>(null);
  const [loading, setLoading] = useState(true);
  const [resetting, setResetting] = useState(false);
  const [globalBanner, setGlobalBanner] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [ep, pol, ho] = await Promise.all([
        api.getEpisode(),
        api.getPolicyTimeline(),
        api.getHandoff()
      ]);
      setEpisode(ep);
      setTimeline(pol);
      setHandoff(ho);
    } finally {
      setLoading(false);
    }
  }, []);

  const refreshTimeline = useCallback(async () => {
    const pol = await api.getPolicyTimeline();
    setTimeline(pol);
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function handleResetDemo() {
    setResetting(true);
    setGlobalBanner(null);
    try {
      const res = await api.resetDemo();
      setEpisode(res.episode);
      setTimeline(res.policyTimeline);
      setHandoff(res.handoff);
      setGlobalBanner("Demo reset cleanly to initial synthetic state in SQLite WAL.");
    } finally {
      setResetting(false);
    }
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-inner">
          <div className="topbar-row">
            <div className="brand">
              <div className="brand-mark" aria-hidden="true">
                gm
              </div>
              <div>
                <h1 className="brand-title">Genki Member Workbench</h1>
                <p className="brand-sub">
                  Independent Genki-inspired local prototype · Shared Member Journey: Sofia Morales
                  (Bogotá) · SQLite WAL
                </p>
              </div>
            </div>

            <div className="topbar-actions">
              <span className="badge badge-teal">Strictly Local · Synthetic Fixtures Only</span>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => void handleResetDemo()}
                disabled={resetting}
              >
                {resetting ? "Resetting..." : "Reset Demo"}
              </button>
            </div>
          </div>

          <div className="prototype-banner">
            <span>
              <strong>Scope boundary:</strong> This independent prototype organizes member evidence
              and displays recorded partner updates. Coverage, reimbursement, and payment decisions
              belong to the relevant insurer or assistance partner.
            </span>
            <span className="mono">Zero live APIs · Zero real patient data</span>
          </div>

          <nav className="tabs-row" aria-label="Workbench screens">
            <button
              type="button"
              className={`tab-btn ${activeTab === "claims" ? "active" : ""}`}
              onClick={() => setActiveTab("claims")}
            >
              <span className="tab-index">1</span>
              Claims Episode Builder
              {episode && episode.blockers.length > 0 && !episode.originalPacket && (
                <span className="badge badge-amber">{episode.blockers.length} to resolve</span>
              )}
              {episode?.originalPacket && <span className="badge badge-green">Submitted</span>}
            </button>

            <button
              type="button"
              className={`tab-btn ${activeTab === "policy" ? "active" : ""}`}
              onClick={() => setActiveTab("policy")}
            >
              <span className="tab-index">2</span>
              Policy Transition Timeline
              <span className="badge badge-neutral">3 members</span>
            </button>

            <button
              type="button"
              className={`tab-btn ${activeTab === "handoff" ? "active" : ""}`}
              onClick={() => setActiveTab("handoff")}
            >
              <span className="tab-index">3</span>
              Hospital Payment Handoff Tracker
              {handoff && (
                <span
                  className={`badge ${
                    handoff.combinedTone === "success"
                      ? "badge-green"
                      : handoff.combinedTone === "warning"
                        ? "badge-amber"
                        : handoff.combinedTone === "danger"
                          ? "badge-red"
                          : "badge-blue"
                  }`}
                >
                  {handoff.combinedStatusLabel}
                </span>
              )}
            </button>
          </nav>
        </div>
      </header>

      <main className="main-content">
        {globalBanner && (
          <div className="callout callout-teal row-between" role="status">
            <span>{globalBanner}</span>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setGlobalBanner(null)}
            >
              Dismiss
            </button>
          </div>
        )}

        {loading || !episode || !timeline || !handoff ? (
          <div className="card">Loading local SQLite workspace...</div>
        ) : (
          <>
            {activeTab === "claims" && (
              <ClaimsEpisodeView
                episode={episode}
                onEpisodeUpdated={(nextEp) => {
                  setEpisode(nextEp);
                  void refreshTimeline();
                }}
              />
            )}
            {activeTab === "policy" && (
              <PolicyTimelineView
                timeline={timeline}
                onTimelineUpdated={setTimeline}
              />
            )}
            {activeTab === "handoff" && (
              <HospitalHandoffView
                handoff={handoff}
                onHandoffUpdated={setHandoff}
              />
            )}
          </>
        )}
      </main>
    </div>
  );
}
