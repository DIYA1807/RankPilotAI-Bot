import { useEffect, useState } from "react";
import { getAuditById } from "./api/claude";
import { useHashRoute, NAV } from "./hooks/useHashRoute";
import { useAudit } from "./hooks/useAudit";
import Shell from "./components/Shell";
import OverviewPage from "./pages/OverviewPage";
import AuditPage from "./pages/AuditPage";
import AssistantPage from "./pages/AssistantPage";
import AnalyticsPage from "./pages/AnalyticsPage";
import HistoryPage from "./pages/HistoryPage";
import ReportsPage from "./pages/ReportsPage";
import SettingsPage from "./pages/SettingsPage";

export default function App() {
  const { page, params, navigate } = useHashRoute();
  const audit = useAudit();
  const [notice, setNotice] = useState(null);

  useEffect(() => {
    document.title = `${NAV.find((n) => n.id === page)?.label} · RankPilot AI`;
    setNotice(null);
  }, [page]);

  // Open a saved audit in the Website Audit page (used by Overview, History and Reports)
  const openAudit = async (id) => {
    try {
      audit.open(await getAuditById(id));
      navigate("audit");
    } catch (err) {
      setNotice(`Could not open that report: ${err.message}`);
    }
  };

  return (
    <Shell page={page}>
      {notice && (
        <div className="notice error" role="alert" style={{ marginBottom: 16 }}>
          <div className="row spread"><span>✗ {notice}</span><button className="btn sm ghost" onClick={() => setNotice(null)}>Dismiss</button></div>
        </div>
      )}
      {page === "overview" && <OverviewPage onOpen={openAudit} />}
      {page === "audit" && <AuditPage audit={audit} navigate={navigate} />}
      {page === "assistant" && <AssistantPage currentAuditId={audit.result?.auditId} params={params} navigate={navigate} />}
      {page === "analytics" && <AnalyticsPage />}
      {page === "history" && <HistoryPage onOpen={openAudit} onDeleted={audit.forget} />}
      {page === "reports" && <ReportsPage params={params} navigate={navigate} onOpen={openAudit} />}
      {page === "settings" && <SettingsPage onCleared={audit.forget} />}
    </Shell>
  );
}
