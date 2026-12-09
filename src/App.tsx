/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, type User as FirebaseUser } from 'firebase/auth';
import {
  apiFetch,
  getApiBaseUrl,
  isStaticModeActive,
  setAuthToken,
  setUnauthorizedHandler,
} from './lib/api.ts';
import { subscribeStaticMutations } from './lib/staticBackend.ts';
import { auth } from './lib/firebase.ts';
import {
  DEFAULT_FIRM_WORKSPACE_ID,
  ensureCloudWorkspaceSetup,
  pullCloudBundle,
  pushLocalBundleToCloud,
  sanitizeId,
  signInCloudWithGoogle,
  signOutCloud,
  subscribeWorkspaceCloudSync,
} from './lib/cloudSync.ts';
import { canAccessModule } from './shared/rules.ts';
import type {
  AuthSession,
  ChatMessage,
  LocalSyncExportBundle,
  NavModuleId,
  NotificationRecord,
  SummonsRecord,
  UserRecord,
} from './shared/types.ts';
import { AuthScreens } from './components/auth/AuthScreens.tsx';
import { AppShell } from './components/layout/AppShell.tsx';
import { CloudSyncModal, CloudSyncPanel } from './components/modules/CloudSyncModal.tsx';
import { OverviewDashboard } from './components/modules/OverviewDashboard.tsx';
import { CommunicationsModule } from './components/modules/CommunicationsModule.tsx';
import { EmployeesModule } from './components/modules/EmployeesModule.tsx';
import { LeaveModule } from './components/modules/LeaveModule.tsx';
import { ExpensesModule } from './components/modules/ExpensesModule.tsx';
import { PaymentsModule } from './components/modules/PaymentsModule.tsx';
import { MeetingsModule, SummonsModule } from './components/modules/SummonsMeetingsModule.tsx';
import { TechMaintenanceModule } from './components/modules/TechMaintenanceModule.tsx';
import { AuditTrailModule, ReportsModule } from './components/modules/ReportsAuditModule.tsx';
import { SettingsProfileModule, TechAdminModule } from './components/modules/TechAdminModule.tsx';

const IDLE_TIMEOUT_MS = 60 * 60 * 1000;

export default function App() {
  const [authStatusLoading, setAuthStatusLoading] = useState(true);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [backendUnavailable, setBackendUnavailable] = useState(false);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);
  const [firmName, setFirmName] = useState('Tibebe Mengistu Authorized Auditors');
  const [session, setSession] = useState<AuthSession | null>(null);
  const [activeModule, setActiveModule] = useState<NavModuleId>('overview');
  const [defaultCreateRole, setDefaultCreateRole] = useState<'employee' | 'receptionist' | null>(null);

  // Real-time WebSocket state
  const [onlineUserIds, setOnlineUserIds] = useState<string[]>([]);
  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [unreadMessagesCount, setUnreadMessagesCount] = useState(0);
  const [pendingSummonsCount, setPendingSummonsCount] = useState(0);
  const [incomingMessage, setIncomingMessage] = useState<ChatMessage | null>(null);
  const [incomingReadReceipt, setIncomingReadReceipt] = useState<{
    conversationId: string;
    readerId: string;
    readAt: string;
  } | null>(null);
  const [refreshSignal, setRefreshSignal] = useState(0);
  const [localMutationSignal, setLocalMutationSignal] = useState(0);
  const wsRef = useRef<WebSocket | null>(null);

  // Firebase Cloud Sync state
  const [firebaseAuthReady, setFirebaseAuthReady] = useState(false);
  const [cloudUser, setCloudUser] = useState<FirebaseUser | null>(null);
  const [workspaceOverride, setWorkspaceOverride] = useState<string>(() => {
    try {
      return localStorage.getItem('tm_cloud_workspace_id') || '';
    } catch {
      return '';
    }
  });
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string>(DEFAULT_FIRM_WORKSPACE_ID);
  const [autoSyncEnabled, setAutoSyncEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem('tm_cloud_auto_sync') !== 'false';
    } catch {
      return true;
    }
  });
  const [isCloudSyncing, setIsCloudSyncing] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [lastSyncSummary, setLastSyncSummary] = useState<string | null>(null);
  const [cloudError, setCloudError] = useState<string | null>(null);
  const [cloudModalOpen, setCloudModalOpen] = useState(false);
  const syncBusyRef = useRef(false);
  const lastInitializedKeyRef = useRef<string | null>(null);

  const checkSetupStatus = useCallback(async () => {
    setAuthStatusLoading(true);
    try {
      const res = await apiFetch<{
        needsSetup: boolean;
        firmName: string;
      }>('/api/auth/status');
      setNeedsSetup(res.needsSetup);
      setFirmName(res.firmName);
      setBackendUnavailable(false);
    } catch {
      setNeedsSetup(false);
      setBackendUnavailable(true);
    } finally {
      setAuthStatusLoading(false);
    }
  }, []);

  useEffect(() => {
    void checkSetupStatus();
  }, [checkSetupStatus]);

  const loadNotificationsAndBadges = useCallback(async () => {
    if (!session) return;
    try {
      const [ntfRes, ovRes, sumRes] = await Promise.all([
        apiFetch<{ notifications: NotificationRecord[] }>('/api/notifications'),
        apiFetch<{ stats: { unreadMessages: number; activeSummons: number } }>(
          '/api/dashboard/overview'
        ),
        apiFetch<{ summons: SummonsRecord[] }>('/api/summons'),
      ]);
      setNotifications(ntfRes.notifications);
      setUnreadMessagesCount(ovRes.stats.unreadMessages);
      setPendingSummonsCount(
        sumRes.summons.filter((s) => s.status === 'pending' && s.recipientId === session.user.id)
          .length
      );
    } catch {
      // Ignore transient errors
    }
  }, [session]);

  useEffect(() => {
    if (!session) return;
    void loadNotificationsAndBadges();
  }, [session, refreshSignal, loadNotificationsAndBadges]);

  // Connect authenticated WebSocket for live messaging, summons, notifications & presence
  useEffect(() => {
    if (!session) {
      wsRef.current?.close();
      wsRef.current = null;
      return;
    }

    if (isStaticModeActive()) {
      setOnlineUserIds([session.user.id]);
      const unsubStatic = subscribeStaticMutations((moduleName) => {
        setRefreshSignal((s) => s + 1);
        if (moduleName !== 'cloud_sync') {
          setLocalMutationSignal((s) => s + 1);
        }
      });
      return () => {
        unsubStatic();
      };
    }

    const apiBase = getApiBaseUrl();
    const wsUrl = apiBase
      ? `${apiBase.replace(/^http/i, 'ws')}/ws`
      : `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host}/ws`;
    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;

    ws.onopen = () => {
      ws.send(JSON.stringify({ type: 'auth', token: session.token }));
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(String(event.data)) as {
          type: string;
          module?: string;
          onlineUserIds?: string[];
          notification?: NotificationRecord;
          message?: ChatMessage;
          conversationId?: string;
          readerId?: string;
          readAt?: string;
        };
        if (msg.type === 'auth:ok' && msg.onlineUserIds) {
          setOnlineUserIds(msg.onlineUserIds);
        } else if (msg.type === 'presence:update' && msg.onlineUserIds) {
          setOnlineUserIds(msg.onlineUserIds);
        } else if (msg.type === 'notification:new' && msg.notification) {
          setNotifications((prev) => [msg.notification!, ...prev]);
          setRefreshSignal((s) => s + 1);
        } else if (msg.type === 'message:new' && msg.message) {
          setIncomingMessage(msg.message);
          setRefreshSignal((s) => s + 1);
        } else if (msg.type === 'message:read' && msg.conversationId && msg.readerId && msg.readAt) {
          setIncomingReadReceipt({
            conversationId: msg.conversationId,
            readerId: msg.readerId,
            readAt: msg.readAt,
          });
        } else if (
          msg.type === 'summons:new' ||
          msg.type === 'summons:response' ||
          msg.type === 'data:refresh'
        ) {
          setRefreshSignal((s) => s + 1);
          if (msg.module !== 'cloud_sync') {
            setLocalMutationSignal((s) => s + 1);
          }
        }
      } catch {
        // Ignore malformed messages
      }
    };

    return () => {
      ws.close();
    };
  }, [session]);

  // Listen to Firebase Auth state before any Firestore reads/listeners
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (fbUser) => {
      setCloudUser(fbUser);
      setFirebaseAuthReady(true);
      if (!fbUser) {
        lastInitializedKeyRef.current = null;
      }
    });
    return () => unsub();
  }, []);

  const syncPullFromCloud = useCallback(
    async (wsId: string, silent = false): Promise<number> => {
      if (!session || !cloudUser || syncBusyRef.current) return 0;
      syncBusyRef.current = true;
      setIsCloudSyncing(true);
      if (!silent) setCloudError(null);
      try {
        const remote = await pullCloudBundle(wsId);
        const res = await apiFetch<{ appliedCount: number }>('/api/sync/import', {
          method: 'POST',
          body: JSON.stringify(remote),
        });
        const nowIso = new Date().toISOString();
        setLastSyncedAt(nowIso);
        if (res.appliedCount > 0) {
          setRefreshSignal((s) => s + 1);
          setLastSyncSummary(`Pulled ${res.appliedCount} cloud update(s) into this device.`);
        } else if (!silent) {
          setLastSyncSummary('Device is already up to date with Cloud Firestore.');
        }
        return res.appliedCount;
      } catch (err) {
        setCloudError(err instanceof Error ? err.message : 'Unable to pull from Cloud Firestore.');
        return 0;
      } finally {
        syncBusyRef.current = false;
        setIsCloudSyncing(false);
      }
    },
    [session, cloudUser]
  );

  const syncPushToCloud = useCallback(
    async (wsId: string, silent = false): Promise<number> => {
      if (!session || !cloudUser || syncBusyRef.current) return 0;
      syncBusyRef.current = true;
      setIsCloudSyncing(true);
      if (!silent) setCloudError(null);
      try {
        const localBundle = await apiFetch<LocalSyncExportBundle>('/api/sync/export');
        const { pushedCount } = await pushLocalBundleToCloud(wsId, cloudUser, localBundle);
        const nowIso = new Date().toISOString();
        setLastSyncedAt(nowIso);
        if (pushedCount > 0) {
          setLastSyncSummary(`Synced ${pushedCount} record change(s) to Cloud Firestore.`);
        } else if (!silent) {
          setLastSyncSummary('All local records already match Cloud Firestore.');
        }
        return pushedCount;
      } catch (err) {
        setCloudError(err instanceof Error ? err.message : 'Unable to push to Cloud Firestore.');
        return 0;
      } finally {
        syncBusyRef.current = false;
        setIsCloudSyncing(false);
      }
    },
    [session, cloudUser]
  );

  // Initialize workspace & run initial bi-directional sync when signed into both IMC and Google Cloud
  useEffect(() => {
    if (!firebaseAuthReady || !cloudUser || !session) return;
    const initKey = `${cloudUser.uid}:${session.user.id}:${workspaceOverride}`;
    if (lastInitializedKeyRef.current === initKey) return;
    lastInitializedKeyRef.current = initKey;

    let cancelled = false;
    (async () => {
      setIsCloudSyncing(true);
      setCloudError(null);
      try {
        const wsId = await ensureCloudWorkspaceSetup(
          cloudUser,
          session.user,
          workspaceOverride || null
        );
        if (cancelled) return;
        setActiveWorkspaceId(wsId);

        // Pull first so cloud changes on other devices merge before pushing local changes
        const remote = await pullCloudBundle(wsId);
        if (cancelled) return;
        const imported = await apiFetch<{ appliedCount: number }>('/api/sync/import', {
          method: 'POST',
          body: JSON.stringify(remote),
        });
        if (imported.appliedCount > 0) {
          setRefreshSignal((s) => s + 1);
        }

        const localBundle = await apiFetch<LocalSyncExportBundle>('/api/sync/export');
        if (cancelled) return;
        const { pushedCount } = await pushLocalBundleToCloud(wsId, cloudUser, localBundle);
        setLastSyncedAt(new Date().toISOString());
        setLastSyncSummary(
          `Connected to workspace "${wsId}" (${imported.appliedCount} pulled, ${pushedCount} pushed).`
        );
      } catch (err) {
        if (!cancelled) {
          setCloudError(
            err instanceof Error ? err.message : 'Unable to initialize Cloud Firestore workspace.'
          );
        }
      } finally {
        if (!cancelled) setIsCloudSyncing(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [firebaseAuthReady, cloudUser, session, workspaceOverride]);

  // Real-time cross-device onSnapshot listener (strictly read-only inside listener)
  useEffect(() => {
    if (!firebaseAuthReady || !cloudUser || !session || !activeWorkspaceId || !autoSyncEnabled) {
      return;
    }

    const unsubscribe = subscribeWorkspaceCloudSync(activeWorkspaceId, () => {
      void syncPullFromCloud(activeWorkspaceId, true);
    });

    return () => {
      unsubscribe();
    };
  }, [firebaseAuthReady, cloudUser, session, activeWorkspaceId, autoSyncEnabled, syncPullFromCloud]);

  // Debounced auto-push after local UI/API mutations
  useEffect(() => {
    if (
      localMutationSignal === 0 ||
      !firebaseAuthReady ||
      !cloudUser ||
      !session ||
      !activeWorkspaceId ||
      !autoSyncEnabled
    ) {
      return;
    }
    const timer = window.setTimeout(() => {
      void syncPushToCloud(activeWorkspaceId, true);
    }, 1600);
    return () => window.clearTimeout(timer);
  }, [
    localMutationSignal,
    firebaseAuthReady,
    cloudUser,
    session,
    activeWorkspaceId,
    autoSyncEnabled,
    syncPushToCloud,
  ]);

  async function handleConnectGoogleCloud() {
    setCloudError(null);
    try {
      await signInCloudWithGoogle();
    } catch (err) {
      setCloudError(
        err instanceof Error ? err.message : 'Google sign-in popup was closed or blocked.'
      );
    }
  }

  async function handleDisconnectGoogleCloud() {
    setCloudError(null);
    try {
      await signOutCloud();
      setLastSyncSummary(null);
      setLastSyncedAt(null);
    } catch (err) {
      setCloudError(err instanceof Error ? err.message : 'Unable to sign out of Google Sync.');
    }
  }

  function handleChangeWorkspaceId(nextId: string) {
    const clean = sanitizeId(nextId, 'ws');
    setWorkspaceOverride(clean);
    setActiveWorkspaceId(clean);
    lastInitializedKeyRef.current = null;
    try {
      localStorage.setItem('tm_cloud_workspace_id', clean);
    } catch {
      // Ignore storage errors
    }
  }

  function handleToggleAutoSync(enabled: boolean) {
    setAutoSyncEnabled(enabled);
    try {
      localStorage.setItem('tm_cloud_auto_sync', enabled ? 'true' : 'false');
    } catch {
      // Ignore storage errors
    }
  }

  function handleSelectModule(moduleId: NavModuleId) {
    if (!session) return;
    if (canAccessModule(session.user.role, moduleId, session.user.customPermissions)) {
      setActiveModule(moduleId);
    }
  }

  function handleQuickAction(action: string) {
    if (action === 'add_employee') {
      setDefaultCreateRole('employee');
      setActiveModule('employees');
    } else if (action === 'add_receptionist') {
      setDefaultCreateRole('receptionist');
      setActiveModule('employees');
    }
  }

  async function handleMarkNotificationRead(id: string) {
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, isRead: true } : n)));
    await apiFetch(`/api/notifications/${id}/read`, { method: 'PATCH' }).catch(() => {});
  }

  async function handleMarkAllRead() {
    setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
    await apiFetch('/api/notifications/read-all', { method: 'POST' }).catch(() => {});
  }

  const handleLogout = useCallback((notice?: string) => {
    setAuthToken(null);
    wsRef.current?.close();
    wsRef.current = null;
    setSession(null);
    setActiveModule('overview');
    if (notice) {
      setSessionNotice(notice);
    }
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      handleLogout('Your authentication session has expired. Please sign in again.');
    });
    return () => setUnauthorizedHandler(null);
  }, [handleLogout]);

  // Mandatory 60-minute inactivity session timeout
  useEffect(() => {
    if (!session) return;
    let timeoutId = window.setTimeout(() => {
      handleLogout('Session expired after 60 minutes of inactivity. Please sign in again.');
    }, IDLE_TIMEOUT_MS);

    const resetIdleTimer = () => {
      window.clearTimeout(timeoutId);
      timeoutId = window.setTimeout(() => {
        handleLogout('Session expired after 60 minutes of inactivity. Please sign in again.');
      }, IDLE_TIMEOUT_MS);
    };

    const events = ['pointerdown', 'keydown', 'mousemove', 'scroll', 'touchstart'] as const;
    events.forEach((evt) => window.addEventListener(evt, resetIdleTimer, { passive: true }));

    return () => {
      window.clearTimeout(timeoutId);
      events.forEach((evt) => window.removeEventListener(evt, resetIdleTimer));
    };
  }, [session, handleLogout]);

  if (authStatusLoading) {
    return (
      <div className="min-h-screen bg-[#050907] flex items-center justify-center text-sm text-emerald-200/85">
        Initializing Tibebe Mengistu IMC Workspace...
      </div>
    );
  }

  if (!session) {
    return (
      <AuthScreens
        needsSetup={needsSetup}
        firmName={firmName}
        backendUnavailable={backendUnavailable}
        sessionNotice={sessionNotice}
        onClearSessionNotice={() => setSessionNotice(null)}
        onSetupComplete={() => {
          setNeedsSetup(false);
        }}
        onAuthenticated={(newSession) => {
          setSessionNotice(null);
          setSession(newSession);
          setActiveModule('overview');
        }}
      />
    );
  }

  const user: UserRecord = session.user;

  function renderActiveModule() {
    switch (activeModule) {
      case 'overview':
        return (
          <OverviewDashboard
            user={user}
            refreshSignal={refreshSignal}
            onNavigate={handleSelectModule}
            onQuickAction={handleQuickAction}
          />
        );
      case 'communications':
        return (
          <CommunicationsModule
            currentUser={user}
            onlineUserIds={onlineUserIds}
            incomingMessage={incomingMessage}
            incomingReadReceipt={incomingReadReceipt}
          />
        );
      case 'employees':
        return (
          <EmployeesModule
            currentUser={user}
            defaultCreateRole={defaultCreateRole}
            onClearDefaultCreate={() => setDefaultCreateRole(null)}
          />
        );
      case 'leave_management':
        return <LeaveModule currentUser={user} refreshSignal={refreshSignal} />;
      case 'expense_management':
      case 'expense_history':
        return <ExpensesModule currentUser={user} refreshSignal={refreshSignal} />;
      case 'payment_processing':
        return <PaymentsModule currentUser={user} mode="processing" refreshSignal={refreshSignal} />;
      case 'payment_verification':
        return <PaymentsModule currentUser={user} mode="verification" refreshSignal={refreshSignal} />;
      case 'summons':
        return <SummonsModule currentUser={user} refreshSignal={refreshSignal} />;
      case 'meeting_requests':
        return <MeetingsModule currentUser={user} refreshSignal={refreshSignal} />;
      case 'technical_maintenance':
        return <TechMaintenanceModule currentUser={user} refreshSignal={refreshSignal} />;
      case 'reports_analytics':
        return <ReportsModule />;
      case 'audit_trail':
        return <AuditTrailModule currentUser={user} />;
      case 'my_activity':
        return <AuditTrailModule currentUser={user} personalOnly />;
      case 'system_admin':
      case 'database_admin':
      case 'integrations':
      case 'backups':
        return (
          <TechAdminModule
            currentUser={user}
            view={activeModule}
            cloudSyncSlot={
              activeModule === 'integrations' ? (
                <CloudSyncPanel
                  firebaseAuthReady={firebaseAuthReady}
                  cloudUser={cloudUser}
                  workspaceId={activeWorkspaceId}
                  autoSyncEnabled={autoSyncEnabled}
                  isSyncing={isCloudSyncing}
                  lastSyncedAt={lastSyncedAt}
                  lastSyncSummary={lastSyncSummary}
                  cloudError={cloudError}
                  onSignInGoogle={handleConnectGoogleCloud}
                  onSignOutGoogle={handleDisconnectGoogleCloud}
                  onChangeWorkspaceId={handleChangeWorkspaceId}
                  onToggleAutoSync={handleToggleAutoSync}
                  onPushNow={async () => {
                    await syncPushToCloud(activeWorkspaceId, false);
                  }}
                  onPullNow={async () => {
                    await syncPullFromCloud(activeWorkspaceId, false);
                  }}
                />
              ) : undefined
            }
          />
        );
      case 'my_profile':
        return (
          <SettingsProfileModule
            currentUser={user}
            mode="profile"
            onUserUpdated={(updated) => setSession((s) => (s ? { ...s, user: updated } : s))}
            cloudSyncSlot={
              <CloudSyncPanel
                firebaseAuthReady={firebaseAuthReady}
                cloudUser={cloudUser}
                workspaceId={activeWorkspaceId}
                autoSyncEnabled={autoSyncEnabled}
                isSyncing={isCloudSyncing}
                lastSyncedAt={lastSyncedAt}
                lastSyncSummary={lastSyncSummary}
                cloudError={cloudError}
                onSignInGoogle={handleConnectGoogleCloud}
                onSignOutGoogle={handleDisconnectGoogleCloud}
                onChangeWorkspaceId={handleChangeWorkspaceId}
                onToggleAutoSync={handleToggleAutoSync}
                onPushNow={async () => {
                  await syncPushToCloud(activeWorkspaceId, false);
                }}
                onPullNow={async () => {
                  await syncPullFromCloud(activeWorkspaceId, false);
                }}
              />
            }
          />
        );
      case 'settings':
        return (
          <SettingsProfileModule
            currentUser={user}
            mode="settings"
            onUserUpdated={(updated) => setSession((s) => (s ? { ...s, user: updated } : s))}
            cloudSyncSlot={
              <CloudSyncPanel
                firebaseAuthReady={firebaseAuthReady}
                cloudUser={cloudUser}
                workspaceId={activeWorkspaceId}
                autoSyncEnabled={autoSyncEnabled}
                isSyncing={isCloudSyncing}
                lastSyncedAt={lastSyncedAt}
                lastSyncSummary={lastSyncSummary}
                cloudError={cloudError}
                onSignInGoogle={handleConnectGoogleCloud}
                onSignOutGoogle={handleDisconnectGoogleCloud}
                onChangeWorkspaceId={handleChangeWorkspaceId}
                onToggleAutoSync={handleToggleAutoSync}
                onPushNow={async () => {
                  await syncPushToCloud(activeWorkspaceId, false);
                }}
                onPullNow={async () => {
                  await syncPullFromCloud(activeWorkspaceId, false);
                }}
              />
            }
          />
        );
      default:
        return (
          <OverviewDashboard
            user={user}
            refreshSignal={refreshSignal}
            onNavigate={handleSelectModule}
            onQuickAction={handleQuickAction}
          />
        );
    }
  }

  return (
    <>
      <AppShell
        user={user}
        firmName={firmName}
        activeModule={activeModule}
        onSelectModule={handleSelectModule}
        notifications={notifications}
        unreadMessagesCount={unreadMessagesCount}
        pendingSummonsCount={pendingSummonsCount}
        onMarkNotificationRead={handleMarkNotificationRead}
        onMarkAllNotificationsRead={handleMarkAllRead}
        onLogout={() => handleLogout()}
        cloudConnected={Boolean(cloudUser)}
        cloudSyncing={isCloudSyncing}
        onOpenCloudSync={() => setCloudModalOpen(true)}
      >
        {renderActiveModule()}
      </AppShell>

      <CloudSyncModal
        open={cloudModalOpen}
        onClose={() => setCloudModalOpen(false)}
        firebaseAuthReady={firebaseAuthReady}
        cloudUser={cloudUser}
        workspaceId={activeWorkspaceId}
        autoSyncEnabled={autoSyncEnabled}
        isSyncing={isCloudSyncing}
        lastSyncedAt={lastSyncedAt}
        lastSyncSummary={lastSyncSummary}
        cloudError={cloudError}
        onSignInGoogle={handleConnectGoogleCloud}
        onSignOutGoogle={handleDisconnectGoogleCloud}
        onChangeWorkspaceId={handleChangeWorkspaceId}
        onToggleAutoSync={handleToggleAutoSync}
        onPushNow={async () => {
          await syncPushToCloud(activeWorkspaceId, false);
        }}
        onPullNow={async () => {
          await syncPullFromCloud(activeWorkspaceId, false);
        }}
      />
    </>
  );
}
