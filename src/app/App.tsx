import { lazy, Suspense, useEffect, useState } from "react";
import { useWalletAuth } from "../lib/useWalletAuth";
import { useAccount } from "wagmi";
import { Header, LandingFooter, LandingHeader } from "../components/Navigation";
import { MarketTape } from "../components/MarketTape";
import { showsMarketTape } from "./routeTree";
import { LandingPage } from "../pages/LandingPage";
import { useRouter } from "./useRouter.js";
import { useSocialStream } from "../social/useNotifications";
import { isAdminAddress } from "../lib/adminAccess";
import { applyTheme, readStoredTheme, type Theme } from "../lib/theme";
import { MarketFundingProvider } from "../bridge/MarketFundingProvider";
import { MarketFundingActivity } from "../components/MarketFundingStatus";
import { activeChainId } from "../lib/web3";
import { pilotDeployment, teamPilotDeployment } from "../strategy/launch/pilotPlan";
import "../components/market-funding.css";
import "../pages/bridge.css";

// Route-level code splitting: the launchpad SDK, wagmi reads, echarts, and the
// social API are heavy; loading them only when their route is visited keeps the
// first meaningful paint (landing + shell) lean for repeated visitors.
const MarketsPage = lazy(() =>
  import("../pages/MarketsPage").then((module) => ({
    default: module.MarketsPage,
  })),
);
const MarketTapeMarkets = lazy(() =>
  import("../components/MarketTapeMarkets").then((module) => ({
    default: module.MarketTapeMarkets,
  })),
);
const MarketTapeCurve = lazy(() =>
  import("../components/MarketTapeCurve").then((module) => ({
    default: module.MarketTapeCurve,
  })),
);
const LaunchPage = lazy(() =>
  import("../pages/LaunchPage").then((module) => ({
    default: module.LaunchPage,
  })),
);
const StrategyMonitoringPage = lazy(() => import("../strategy/monitoring/StrategyMonitoringPage"));
const StrategyPilotPage = lazy(() => import("../strategy/launch/StrategyPilotPage"));
const PilotManagementPage = lazy(() => import("../strategy/management/PilotManagementPage"));
const MarketPage = lazy(() =>
  import("../pages/MarketPage").then((module) => ({
    default: module.MarketPage,
  })),
);
const ProfilePage = lazy(() =>
  import("../pages/ProfilePage").then((module) => ({
    default: module.ProfilePage,
  })),
);
const StatsPage = lazy(() =>
  import("../pages/StatsPage").then((module) => ({
    default: module.StatsPage,
  })),
);
const AdminPage = lazy(() =>
  import("../pages/AdminPage").then((module) => ({
    default: module.AdminPage,
  })),
);
const NotFoundPage = lazy(() =>
  import("../pages/NotFoundPage").then((module) => ({
    default: module.NotFoundPage,
  })),
);
const SocialPage = lazy(() =>
  import("../pages/SocialPage").then((module) => ({
    default: module.SocialPage,
  })),
);
const TraderProfilePage = lazy(() =>
  import("../pages/TraderProfilePage").then((module) => ({
    default: module.TraderProfilePage,
  })),
);
const DocsPage = lazy(() =>
  import("../pages/DocsPage").then((module) => ({
    default: module.DocsPage,
  })),
);

function SocialPageFallback() {
  return (
    <main
      className="page-main wrap"
      aria-busy="true"
      aria-label="Loading social trading"
    >
      <div className="trader-profile-skeleton skeleton" />
    </main>
  );
}

function PageFallback() {
  return (
    <main className="page-main wrap" aria-busy="true" aria-label="Loading page">
      <div className="trader-profile-skeleton skeleton" />
    </main>
  );
}

export function App() {
  return <MarketFundingProvider><AppContent /></MarketFundingProvider>;
}

function AppContent() {
  const { navigate, route } = useRouter();
  const [theme, setTheme] = useState<Theme>(readStoredTheme);
  const { address } = useAccount();
  const { authenticated, ready: walletReady } = useWalletAuth();
  const isAdmin = isAdminAddress(address);
  const adminAccessReady = walletReady && (!authenticated || Boolean(address));
  useSocialStream();

  useEffect(() => applyTheme(theme), [theme]);
  useEffect(() => {
    if (route.id === "bridge") navigate("markets");
  }, [navigate, route.id]);
  useEffect(() => {
    if (route.id === "admin" && adminAccessReady && !isAdmin)
      navigate("markets");
  }, [adminAccessReady, isAdmin, navigate, route.id]);

  let page;
  switch (route.id) {
    case "landing":
      page = <LandingPage navigate={navigate} />;
      break;
    case "markets":
      page = (
        <Suspense fallback={<PageFallback />}>
          <MarketsPage navigate={navigate} />
        </Suspense>
      );
      break;
    case "bridge":
      page = <PageFallback />;
      break;
    case "stats":
      page = (
        <Suspense fallback={<PageFallback />}>
          <StatsPage navigate={navigate} />
        </Suspense>
      );
      break;
    case "docs":
    case "docsPage":
      page = (
        <Suspense fallback={<PageFallback />}>
          <DocsPage
            navigate={navigate}
            slug={route.id === "docsPage" ? route.params.slug : undefined}
          />
        </Suspense>
      );
      break;
    case "social":
      page = (
        <Suspense fallback={<SocialPageFallback />}>
          <SocialPage navigate={navigate} />
        </Suspense>
      );
      break;
    case "market":
      page = (
        <Suspense fallback={<PageFallback />}>
          <MarketPage
            navigate={navigate}
            tokenAddress={(route.params as { address: string }).address}
          />
        </Suspense>
      );
      break;
    case "launch":
      page = (
        <Suspense fallback={<PageFallback />}>
          <LaunchPage navigate={navigate} />
        </Suspense>
      );
      break;
    case "pilotTeamPreview":
      page = (
        <Suspense fallback={<PageFallback />}>
          {pilotDeployment && activeChainId === pilotDeployment.chainId ? <StrategyPilotPage deployment={pilotDeployment} teamDeployment={teamPilotDeployment} /> : <NotFoundPage navigate={navigate} />}
        </Suspense>
      );
      break;
    case "dashboard":
      page = (
        <Suspense fallback={<PageFallback />}>
          <ProfilePage key={route.id} navigate={navigate} />
        </Suspense>
      );
      break;
    case "trader":
      page = (
        <Suspense fallback={<SocialPageFallback />}>
          <TraderProfilePage
            navigate={navigate}
            address={(route.params as { address: string }).address}
          />
        </Suspense>
      );
      break;
    case "strategyMonitoring":
      page = <Suspense fallback={<PageFallback />}><StrategyMonitoringPage /></Suspense>;
      break;
    case "pilotManagement":
      page = pilotDeployment && activeChainId === pilotDeployment.chainId
        ? <Suspense fallback={<PageFallback />}><PilotManagementPage deployment={pilotDeployment} /></Suspense>
        : <main className="page-main wrap"><h1>Backed by Perp controls</h1><p>The pilot deployment is awaiting configuration.</p></main>;
      break;
    case "admin":
      page = isAdmin ? (
        <Suspense fallback={<PageFallback />}>
          <AdminPage />
        </Suspense>
      ) : (
        <main className="page-main wrap" aria-busy="true" aria-label="Loading">
          <div className="trader-profile-skeleton skeleton" />
        </main>
      );
      break;
    default:
      page = (
        <Suspense fallback={<PageFallback />}>
          <NotFoundPage navigate={navigate} />
        </Suspense>
      );
  }

  const toggleTheme = () =>
    setTheme((current) => (current === "light" ? "dark" : "light"));
  const isLanding = route.id === "landing";
  const isDocs = route.id === "docs" || route.id === "docsPage";

  return (
    <div className="site-shell curveball-theme">
      {isLanding ? (
        <LandingHeader
          address={address}
          isAdmin={isAdmin}
          navigate={navigate}
          theme={theme}
          onThemeToggle={toggleTheme}
        />
      ) : (
        <Header
          address={address}
          isAdmin={isAdmin}
          navigate={navigate}
          routeId={route.id}
          theme={theme}
          onThemeToggle={toggleTheme}
        />
      )}
      {!showsMarketTape(route.id) ? null : isLanding ? (
        <Suspense fallback={<MarketTape />}>
          <MarketTapeCurve />
        </Suspense>
      ) : (
        <Suspense fallback={<MarketTape />}>
          <MarketTapeMarkets navigate={navigate} />
        </Suspense>
      )}
      <MarketFundingActivity navigate={navigate} marketAddress={route.id === "market" ? route.params.address : undefined} />
      {page}
      {(isLanding || isDocs) && (
        <LandingFooter navigate={navigate} theme={theme} />
      )}
    </div>
  );
}
