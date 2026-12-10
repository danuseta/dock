import { lazy, Suspense, useState, useEffect } from 'react';
import { useApolloClient, useQuery, useMutation } from '@apollo/client';
import { Loader2 } from 'lucide-react';
import { GET_AUTH_STATUS } from './graphql/queries';
import { SET_MASTER_PIN, VERIFY_MASTER_PIN } from './graphql/mutations';
import { AppLayout } from './components/AppLayout';
import DashboardPage from './pages/DashboardPage';
import TicketDetailPage from './pages/TicketDetailPage';
import BlackboardPage from './pages/BlackboardPage';
import GuidePage from './pages/GuidePage';
import DecisionsPage from './pages/DecisionsPage';
import DiscordPage from './pages/DiscordPage';
import SettingsPage from './pages/SettingsPage';
import HomePage from './pages/HomePage';
import CalendarPage from './pages/CalendarPage';
import MonitoringPage from './pages/MonitoringPage';
import DockerServicesPage from './pages/DockerServicesPage';
import DemoVideosPage from './pages/DemoVideosPage';
import SessionsPage from './pages/SessionsPage';
import WorkspacePage from './pages/WorkspacePage';
import LogsPage from './pages/LogsPage';
import QaQueuePage from './pages/QaQueuePage';
import PrReviewPage from './pages/PrReviewPage';
import DuetPage from './pages/DuetPage';
import { PageBoundary } from './components/PageBoundary';
import { PinLockModal } from './components/PinLockModal';
import { SetPinScreen } from './components/SetPinScreen';
import { needsSetPin } from './lib/setPin';
import { LoadingSkeleton } from './components/LoadingSkeleton';
import { Button, Page } from './components/ui';
import { DockModeContext, hasPage, type DockMode } from './lib/dockMode';
import { AgentLooksLoader } from './agents/library/AgentLooksLoader';
import { DuetHeartbeat } from './duet/DuetHeartbeat';
import { planningRedirect } from './agents/plan';
import { changesRedirect } from './changes/href';
import { movedPageRedirect } from './lib/movedPages';
import { isPullEntry } from './lib/blackboard';

const AgentsPage = lazy(() => import('./pages/AgentsPage'));
const ChangesPage = lazy(() => import('./pages/ChangesPage'));
const PlanningPage = lazy(() => import('./pages/PlanningPage'));

function App() {
  const client = useApolloClient();
  const { data: live, error, refetch } = useQuery(GET_AUTH_STATUS, { fetchPolicy: 'network-only' });
  // The server cannot be reached: carry on with what this device saw last instead of stopping at a retry screen.
  const unreachable = Boolean(error?.networkError);
  const data = live ?? (unreachable ? client.readQuery({ query: GET_AUTH_STATUS }) : undefined);

  // Back in the foreground or back on a network: ask again without waiting for a tap.
  useEffect(() => {
    if (!unreachable) return undefined;
    const retry = () => { if (document.visibilityState === 'visible') void refetch(); };
    document.addEventListener('visibilitychange', retry);
    window.addEventListener('online', retry);
    return () => {
      document.removeEventListener('visibilitychange', retry);
      window.removeEventListener('online', retry);
    };
  }, [unreachable, refetch]);
  const [verifyMasterPin] = useMutation(VERIFY_MASTER_PIN);
  const [setMasterPin] = useMutation(SET_MASTER_PIN);

  const getInitialRoute = () => {
    // An old Agents link to Planning, a bookmark or a notification, opens the matching /planning tab.
    const moved = movedPageRedirect(planningRedirect(`${window.location.pathname}${window.location.search}`));
    if (moved !== `${window.location.pathname}${window.location.search}`) window.history.replaceState(window.history.state, '', moved);
    // An old /changes link opens Perubahan kode in the ticket's Blackboard.
    if (window.location.pathname === '/changes') window.history.replaceState(window.history.state, '', changesRedirect(window.location.search));
    const path = window.location.pathname;
    if (path.startsWith('/detail/') || path.startsWith('/ticket/')) {
      const key = decodeURIComponent(path.split('/').pop() || '');
      return { path: '/ticket', key: key || null };
    }
    if (path === '/dashboard' || path === '/agents' || path === '/blackboard' || path === '/guide' || path === '/sessions' || path === '/calendar' || path === '/monitoring' || path === '/docker' || path === '/demo-videos' || path === '/decisions' || path === '/discord' || path === '/workspace' || path === '/settings' || path === '/planning' || path === '/qa-queue' || path === '/pr-review' || path === '/duet' || path === '/logs') {
      return { path, key: null };
    }
    return { path: '/', key: null };
  };

  const initialRoute = getInitialRoute();
  const [currentPath, setCurrentPath] = useState(initialRoute.path);
  const [selectedTicketKey, setSelectedTicketKey] = useState<string | null>(initialRoute.key);

  useEffect(() => {
    const handlePopState = () => {
      const route = getInitialRoute();
      setCurrentPath(route.path);
      setSelectedTicketKey(route.key);
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const handleUnlock = async (pin: string): Promise<boolean> => {
    try {
      const res = await verifyMasterPin({ variables: { pin } });
      if (res.data?.verifyMasterPin) {
        await refetch();
        return true;
      }
      return false;
    } catch {
      return false;
    }
  };

  const handleSetPin = async (pin: string): Promise<boolean> => {
    try {
      const res = await setMasterPin({ variables: { pin } });
      if (!res.data?.setMasterPin) return false;
      await refetch();
      return true;
    } catch {
      return false;
    }
  };

  const handleNavigate = (to: string) => {
    const path = to.startsWith('/changes') ? changesRedirect(to.includes('?') ? to.slice(to.indexOf('?')) : '') : movedPageRedirect(planningRedirect(to));
    window.history.pushState({}, '', path);
    // A link like /agents?run=KEY keeps its query in the URL for the page to read.
    setCurrentPath(path.split('?')[0]);
    if (path !== '/ticket') {
      setSelectedTicketKey(null);
    }
  };

  const navigateToTicket = (key: string) => {
    window.history.pushState({}, '', `/detail/${encodeURIComponent(key)}`);
    setSelectedTicketKey(key);
    setCurrentPath('/ticket');
  };

  const mode: DockMode = data?.dockMode === 'workspace' ? 'workspace' : 'laptop';
  // A page this DOCK leaves out, such as an old bookmark, opens Home. The laptop has no Blackboard, so a pull request link opens Changes on its own.
  const path = hasPage(mode, currentPath) ? currentPath : currentPath === '/blackboard' && isPullEntry(new URLSearchParams(window.location.search).get('file')) ? '/changes' : '/';

  const renderPage = () => {
    switch (path) {
      case '/': return <HomePage onTicketClick={navigateToTicket} onNavigate={handleNavigate} />;
      case '/dashboard': return <DashboardPage onTicketClick={navigateToTicket} />;
      case '/agents': return <Suspense fallback={<Page width="full"><LoadingSkeleton /></Page>}><AgentsPage onTicketClick={navigateToTicket} onNavigate={handleNavigate} /></Suspense>;
      case '/blackboard': return <BlackboardPage onNavigate={handleNavigate} onTicketClick={navigateToTicket} />;
      case '/guide': return <GuidePage onNavigate={handleNavigate} />;
      case '/sessions': return <SessionsPage onTicketClick={navigateToTicket} onNavigate={handleNavigate} />;
      case '/calendar': return <CalendarPage onNavigate={handleNavigate} />;
      case '/monitoring': return <MonitoringPage onNavigate={handleNavigate} />;
      case '/docker': return <DockerServicesPage />;
      case '/demo-videos': return <DemoVideosPage onTicketClick={navigateToTicket} />;
      case '/decisions': return <DecisionsPage />;
      case '/discord': return <DiscordPage onTicketClick={navigateToTicket} onNavigate={handleNavigate} />;
      case '/changes': return <Suspense fallback={<Page width="full"><LoadingSkeleton /></Page>}><ChangesPage onNavigate={handleNavigate} onTicketClick={navigateToTicket} /></Suspense>;
      case '/workspace': return <WorkspacePage />;
      case '/logs': return <LogsPage />;
      case '/duet': return <DuetPage onNavigate={handleNavigate} />;
      case '/qa-queue': return <QaQueuePage onTicketClick={navigateToTicket} />;
      case '/pr-review': return <PrReviewPage onTicketClick={navigateToTicket} />;
      case '/settings': return <SettingsPage />;
      case '/planning': return <Suspense fallback={<Page width="full"><LoadingSkeleton /></Page>}><PlanningPage onNavigate={handleNavigate} /></Suspense>;
      case '/ticket': return selectedTicketKey ? <TicketDetailPage ticketKey={selectedTicketKey} onBack={() => handleNavigate('/dashboard')} onNavigate={handleNavigate} /> : <DashboardPage onTicketClick={navigateToTicket} />;
      default: return <HomePage onTicketClick={navigateToTicket} onNavigate={handleNavigate} />;
    }
  };

  if (!data?.authStatus) {
    return (
      <main className="grid min-h-screen place-items-center bg-background p-6 text-foreground">
        <div className="flex flex-col items-center gap-4 text-center" role="status" aria-live="polite">
          <img src="/dock-logo.svg" alt="DOCK" className="size-14" />
          {error ? (
            <>
              <p className="text-sm text-secondary-foreground">Unable to restore your DOCK session.</p>
              <Button onClick={() => void refetch()}>
                Retry
              </Button>
            </>
          ) : (
            <>
              <Loader2 className="size-5 animate-spin text-accent" aria-hidden="true" />
              <p className="text-sm text-secondary-foreground">Restoring your session...</p>
            </>
          )}
        </div>
      </main>
    );
  }

  if (needsSetPin(mode, data.authStatus.hasMasterPin)) {
    return <SetPinScreen onSave={handleSetPin} />;
  }

  const isLocked = data.authStatus.hasMasterPin && !data.authStatus.authenticated;

  return (
    <DockModeContext.Provider value={mode}>
      <AppLayout currentPath={path === '/ticket' ? '/dashboard' : path} onNavigate={handleNavigate} unreachable={unreachable} onRetry={() => void refetch()} locked={isLocked}>
        {!isLocked && <AgentLooksLoader />}
        {!isLocked && mode === 'workspace' && <DuetHeartbeat />}
        {!isLocked && <PageBoundary key={path}>{renderPage()}</PageBoundary>}
        <PinLockModal
          isOpen={isLocked}
          onUnlock={handleUnlock}
        />
      </AppLayout>
    </DockModeContext.Provider>
  );
}

export default App;
