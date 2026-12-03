import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  History,
  LogOut,
  Settings,
  UserCheck,
  Waves,
} from 'lucide-react';
import type { TripRecord } from '../shared/domain';
import { ActiveTripDashboard } from './components/ActiveTripDashboard';
import { AuthView } from './components/AuthView';
import { LaunchTripPanel } from './components/LaunchTripPanel';
import { QuickActionPage } from './components/QuickActionPage';
import { SafetySettingsModal } from './components/SafetySettingsModal';
import { SafetyWatchPortal } from './components/SafetyWatchPortal';
import {
  api,
  initAuthStorage,
  setAuthToken,
  type MeResponse,
} from './lib/api';

export const App: React.FC = () => {
  const pathname = window.location.pathname;

  // Public Route 1: Safety Contact Watch Portal (/watch/:shareToken)
  if (pathname.startsWith('/watch/')) {
    const shareToken = pathname.replace('/watch/', '').split('/')[0];
    return <SafetyWatchPortal shareToken={shareToken} />;
  }

  // Public Route 2: Paddler 1-Tap Quick Action (/quick/:actionToken)
  if (pathname.startsWith('/quick/')) {
    const actionToken = pathname.replace('/quick/', '').split('/')[0];
    return <QuickActionPage actionToken={actionToken} />;
  }

  return <PaddlerMainApp />;
};

const PaddlerMainApp: React.FC = () => {
  const [booting, setBooting] = useState(true);
  const [inviteRequired, setInviteRequired] = useState(false);
  const [me, setMe] = useState<MeResponse | null>(null);
  const [recentTrips, setRecentTrips] = useState<TripRecord[]>([]);
  const [showHistory, setShowHistory] = useState(false);
  const [settingsTab, setSettingsTab] = useState<
    'contacts' | 'crafts' | 'account' | null
  >(null);
  const [completedBanner, setCompletedBanner] = useState<TripRecord | null>(null);
  const [installPromptEvent, setInstallPromptEvent] = useState<any>(null);

  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault();
      setInstallPromptEvent(e);
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  const loadSession = useCallback(async () => {
    try {
      const cfg = await api.getConfig().catch(() => null);
      if (cfg) setInviteRequired(cfg.inviteRequired);

      const tok = await initAuthStorage();
      if (!tok) {
        setMe(null);
        return;
      }
      const profile = await api.getMe();
      setMe(profile);
      const hist = await api.listTrips().catch(() => ({ trips: [] }));
      setRecentTrips(hist.trips);
    } catch {
      await setAuthToken(null);
      setMe(null);
    } finally {
      setBooting(false);
    }
  }, []);

  useEffect(() => {
    loadSession();
  }, [loadSession]);

  const handleLogout = async () => {
    await api.logout().catch(() => {});
    await setAuthToken(null);
    setMe(null);
  };

  if (booting) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-200 flex items-center justify-center">
        <Waves className="w-9 h-9 text-sky-400 animate-pulse" />
      </div>
    );
  }

  if (!me) {
    return (
      <AuthView
        inviteRequired={inviteRequired}
        onAuthenticated={() => {
          setBooting(true);
          loadSession();
        }}
      />
    );
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 pb-16">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 bg-slate-900/90 backdrop-blur border-b border-slate-800">
        <div className="max-w-2xl mx-auto px-4 py-3 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-sky-600 flex items-center justify-center shadow">
              <Waves className="w-5 h-5 text-white" />
            </div>
            <div>
              <div className="font-bold text-sm text-white leading-tight">
                Mull PaddleSafe
              </div>
              <div className="text-[11px] text-slate-400">{me.user.name}</div>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            {installPromptEvent && (
              <button
                type="button"
                onClick={async () => {
                  installPromptEvent.prompt();
                  await installPromptEvent.userChoice.catch(() => {});
                  setInstallPromptEvent(null);
                }}
                className="px-2.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-xs font-bold text-slate-950 flex items-center gap-1"
              >
                <Download className="w-3.5 h-3.5" /> Install App
              </button>
            )}
            <button
              type="button"
              onClick={() => setSettingsTab('contacts')}
              className="px-2.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-sky-300 flex items-center gap-1.5"
            >
              <UserCheck className="w-4 h-4" />
              <span className="hidden sm:inline">Contacts</span> ({me.contacts.length})
            </button>
            <button
              type="button"
              onClick={() => setShowHistory((s) => !s)}
              className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300"
              title="Recent Trips"
            >
              <History className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setSettingsTab('crafts')}
              className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300"
              title="Kayak & Settings"
            >
              <Settings className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="p-2 rounded-xl bg-slate-800 hover:bg-red-950 text-slate-400 hover:text-red-300"
              title="Sign Out"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-2xl mx-auto px-4 pt-5 space-y-5">
        {completedBanner && !me.activeTrip && (
          <div className="p-4 rounded-2xl bg-emerald-950/80 border border-emerald-600 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-sm text-emerald-100">
              <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
              <span>
                Checked in back safely from{' '}
                <strong>{completedBanner.destinationSummary}</strong>! Safety timers
                disarmed.
              </span>
            </div>
            <button
              type="button"
              onClick={() => setCompletedBanner(null)}
              className="text-xs text-emerald-300 underline"
            >
              Dismiss
            </button>
          </div>
        )}

        {showHistory && (
          <section className="bg-slate-900 border border-slate-800 rounded-3xl p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                Recent Paddle Logbook ({recentTrips.length})
              </h2>
              <button
                type="button"
                onClick={() => setShowHistory(false)}
                className="text-xs text-sky-400"
              >
                Close
              </button>
            </div>
            {recentTrips.length === 0 ? (
              <p className="text-xs text-slate-500">No trips logged yet.</p>
            ) : (
              <div className="space-y-2 max-h-60 overflow-y-auto">
                {recentTrips.map((t) => (
                  <div
                    key={t.id}
                    className="p-3 rounded-2xl bg-slate-950 border border-slate-800 flex items-center justify-between gap-2 text-xs"
                  >
                    <div>
                      <div className="font-bold text-white">
                        {t.startLocationName} → {t.destinationSummary}
                      </div>
                      <div className="text-slate-400">
                        {new Date(t.startedAt).toLocaleDateString('en-GB', {
                          day: 'numeric',
                          month: 'short',
                        })}{' '}
                        • Status: {t.status}
                      </div>
                    </div>
                    <a
                      href={`/watch/${t.shareToken}`}
                      target="_blank"
                      rel="noreferrer"
                      className="px-2.5 py-1.5 rounded-xl bg-slate-800 text-sky-300 font-semibold"
                    >
                      View Track
                    </a>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {me.activeTrip ? (
          <ActiveTripDashboard
            initialTrip={me.activeTrip}
            initialPoints={me.activePoints}
            initialLogs={me.activeLogs}
            onTripFinished={(completed) => {
              setCompletedBanner(completed);
              loadSession();
            }}
          />
        ) : (
          <LaunchTripPanel
            me={me}
            onOpenSettings={(tab) => setSettingsTab(tab)}
            onTripStarted={(trip, points, logs) => {
              setCompletedBanner(null);
              setMe((prev) =>
                prev
                  ? {
                      ...prev,
                      activeTrip: trip,
                      activePoints: points,
                      activeLogs: logs,
                    }
                  : prev
              );
            }}
          />
        )}
      </main>

      {settingsTab && (
        <SafetySettingsModal
          me={me}
          initialTab={settingsTab}
          onClose={() => setSettingsTab(null)}
          onRefresh={loadSession}
        />
      )}
    </div>
  );
};

export default App;
