import { useCallback, useEffect, useState, useRef } from "react";
import type { ClaimEpisodeSummary, HandoffProjectedState, PolicyTimelinePayload } from "../shared/types";
import { api } from "./api";
import { ClaimsEpisodeView } from "./components/ClaimsEpisodeView";
import { HospitalHandoffView } from "./components/HospitalHandoffView";
import { PolicyTimelineView } from "./components/PolicyTimelineView";

type ActiveTab = "claims" | "policy" | "handoff";

export function App() {
  const sequence = useRef(0);
  const [generation, setGeneration] = useState(0);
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
      const [ep, pol, ho] = await Promise.all([api.getEpisode(), api.getPolicyTimeline(), api.getHandoff()]);
      setEpisode(ep);
      setTimeline(pol);
      setHandoff(ho);
    } catch {
      setGlobalBanner("Could not load the sample. Check the local server.");
    } finally {
      setLoading(false);
    }
  }, []);

  const refreshTimeline = useCallback(async () => {
    const id = ++sequence.current;
    try {
      const pol = await api.getPolicyTimeline();
      if (sequence.current === id) setTimeline(pol);
    } catch {
      setGlobalBanner("The timeline could not refresh. Reload to see the latest documents.");
    }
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
      ++sequence.current;
      setGeneration((n) => n + 1);
      setActiveTab("claims");
      window.scrollTo(0, 0);
    } catch {
      setGlobalBanner("Could not reset the demo. Please retry.");
    } finally {
      setResetting(false);
    }
  }

  return (
    <div className="app-shell">
      <header className="gen-head no-print">
        <div>
          <h1>
            genki<span>✳</span> <small>Member demo</small>
          </h1>
          <nav aria-label="Member workspace">
            {(["claims", "policy", "handoff"] as const).map((key, i) => (
              <button
                key={key}
                data-testid={"tab-" + key}
                aria-current={activeTab === key ? "page" : undefined}
                onClick={() => {
                  setActiveTab(key);
                  window.scrollTo(0, 0);
                }}
              >
                {["Claims", "Policy timeline", "Hospital handoff"][i]}
              </button>
            ))}
          </nav>
          <button
            type="button"
            className="btn btn-sm"
            data-testid="reset"
            disabled={loading || resetting}
            onClick={() => void handleResetDemo()}
          >
            Reset demo
          </button>
        </div>
      </header>
      <main className="main-content" key={generation}>
        {globalBanner && (
          <div className="callout callout-lime row-between" role="status">
            <span>{globalBanner}</span>
            <button type="button" className="btn btn-sm" onClick={() => setGlobalBanner(null)}>
              Dismiss
            </button>
          </div>
        )}

        {loading || !episode || !timeline || !handoff ? (
          <div className="card">Loading local workspace...</div>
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
                onTimelineUpdated={(next) => {
                  ++sequence.current;
                  setTimeline(next);
                }}
              />
            )}
            {activeTab === "handoff" && (
              <HospitalHandoffView handoff={handoff} onHandoffUpdated={setHandoff} />
            )}
          </>
        )}
        <small className="meta-muted no-print">
          Independent prototype · Synthetic documents and partner events · No coverage or payment decisions
        </small>
      </main>
    </div>
  );
}
