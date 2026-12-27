import { useEffect, useRef, useState } from "react";
import { getAuditById } from "./api/claude";
import { useHashRoute, NAV, AUTH_PAGES, PAGE_TITLES } from "./hooks/useHashRoute";
import { useAudit } from "./hooks/useAudit";
import { useAuth } from "./hooks/useAuth";
import Shell from "./components/Shell";
import OverviewPage from "./pages/OverviewPage";
import AuditPage from "./pages/AuditPage";
import AssistantPage from "./pages/AssistantPage";
import AnalyticsPage from "./pages/AnalyticsPage";
import HistoryPage from "./pages/HistoryPage";
import ReportsPage from "./pages/ReportsPage";
import SettingsPage from "./pages/SettingsPage";
import ProfilePage from "./pages/ProfilePage";
import PricingPage from "./pages/PricingPage";
import BillingPage from "./pages/BillingPage";
import HomePage from "./pages/HomePage";
import FeedbackPage from "./pages/FeedbackPage";
import { trackPageview } from "./api/analytics";
import { BillingProvider, useBilling } from "./hooks/useBilling";
import { LoginPage, SignupPage, ForgotPasswordPage, ResetPasswordPage } from "./pages/AuthPages";
import { ErrorState } from "./components/ui";

// Pages that need an account. The Website Audit page stays public.
const PRIVATE_PAGES = [...NAV.map((n) => n.id).filter((id) => id !== "audit" && id !== "pricing" && id !== "feedback"), "profile"];

// The usage numbers change after every audit; this keeps them current without each page asking.
function BillingRefresh({ auditId }) {
  const { reload } = useBilling();
  useEffect(() => { if (auditId) reload(); }, [auditId, reload]);
  return null;
}

export default function App() {
  const auth = useAuth();
  const { user, loading } = auth;
  const { page: routePage, params, navigate } = useHashRoute();
  const page = routePage === "home" && user ? "overview" : routePage; // signed-in users skip the landing page
  const audit = useAudit();
  const [notice, setNotice] = useState(null);
  const lastUserId = useRef(null);
  const justSignedOut = useRef(false); // an explicit sign-out should not remember the page as "next"

  const isAuthPage = AUTH_PAGES.includes(page);
  const needsLogin = !user && !isAuthPage && page !== "audit" && page !== "pricing" && page !== "home" && page !== "feedback";
  const leavingAuthPage = Boolean(user) && isAuthPage && page !== "reset-password";

  useEffect(() => {
    document.title = page === "home" ? "RankPilot AI · Technical SEO audit for one page" : `${PAGE_TITLES[page]} · RankPilot AI`;
    setNotice(null);
  }, [page]);

  // Privacy-friendly page-view counter for public pages (no cookies, nothing personal; skipped for Do Not Track)
  useEffect(() => { if (!loading) trackPageview(page); }, [page, loading]);

  // After signing out or switching account, do not leave the last person's audit on screen
  useEffect(() => {
    if (lastUserId.current && lastUserId.current !== user?.id) audit.reset();
    lastUserId.current = user?.id ?? null;
  }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Signed-out visitors go to the sign-in page; signed-in users never see it
  useEffect(() => {
    if (loading) return;
    if (user) justSignedOut.current = false;
    if (needsLogin) {
      const skipNext = page === "overview" || justSignedOut.current;
      justSignedOut.current = false; // only the redirect right after signing out skips "next"
      navigate("login", skipNext ? undefined : { next: page });
    } else if (leavingAuthPage) navigate(PRIVATE_PAGES.includes(params.next) || params.next === "audit" ? params.next : "overview");
  }, [loading, needsLogin, leavingAuthPage, page, params.next, navigate]);

  const signOut = async () => {
    justSignedOut.current = true;
    await auth.logout();
    navigate("login");
  };

  // Open a saved audit in the Website Audit page (used by Overview, History and Reports)
  const openAudit = async (id) => {
    try {
      audit.open(await getAuditById(id));
      navigate("audit");
    } catch (err) {
      setNotice(`Could not open that report: ${err.message}`);
    }
  };

  if (loading) {
    return <div className="auth-page"><div className="row" role="status"><span className="spinner" /> Loading…</div></div>;
  }
  if (auth.loadError) {
    return <div className="auth-page"><div className="auth-card card"><ErrorState message={auth.loadError} onRetry={auth.refresh} /></div></div>;
  }
  if (needsLogin || leavingAuthPage) return null; // the redirect above is already on its way

  if (isAuthPage) {
    if (page === "login") return <LoginPage auth={auth} params={params} />;
    if (page === "signup") return <SignupPage auth={auth} params={params} />;
    if (page === "forgot-password") return <ForgotPasswordPage />;
    return <ResetPasswordPage params={params} />;
  }

  if (page === "home") return <HomePage audit={audit} navigate={navigate} />;

  return (
    <BillingProvider user={user}>
    <BillingRefresh auditId={audit.result?.auditId} />
    <Shell page={page} user={user} onSignOut={signOut}>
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
      {page === "profile" && <ProfilePage auth={auth} />}
      {page === "pricing" && <PricingPage user={user} navigate={navigate} />}
      {page === "billing" && <BillingPage params={params} />}
      {page === "feedback" && <FeedbackPage user={user} />}
    </Shell>
    </BillingProvider>
  );
}
