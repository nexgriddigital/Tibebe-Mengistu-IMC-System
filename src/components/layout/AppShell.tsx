import React, { useState } from 'react';
import {
  Activity,
  BarChart3,
  Bell,
  CalendarDays,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  Cloud,
  CloudOff,
  CreditCard,
  Database,
  FileCheck2,
  FileText,
  HardDriveDownload,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquare,
  PlugZap,
  Receipt,
  Scale,
  ServerCog,
  Settings,
  ShieldAlert,
  UserCircle2,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import { ROLE_LABELS, ROLE_NAVIGATION } from '../../shared/rules.ts';
import type { NavModuleId, NotificationRecord, UserRecord } from '../../shared/types.ts';
import { Avatar } from '../ui/Primitives.tsx';

const MODULE_ICONS: Record<NavModuleId, React.ReactNode> = {
  overview: <LayoutDashboard className="w-4 h-4 shrink-0" />,
  communications: <MessageSquare className="w-4 h-4 shrink-0" />,
  employees: <Users className="w-4 h-4 shrink-0" />,
  leave_management: <CalendarDays className="w-4 h-4 shrink-0" />,
  expense_management: <Receipt className="w-4 h-4 shrink-0" />,
  payment_verification: <FileCheck2 className="w-4 h-4 shrink-0" />,
  payment_processing: <CreditCard className="w-4 h-4 shrink-0" />,
  expense_history: <FileText className="w-4 h-4 shrink-0" />,
  summons: <ShieldAlert className="w-4 h-4 shrink-0" />,
  meeting_requests: <Scale className="w-4 h-4 shrink-0" />,
  technical_maintenance: <Wrench className="w-4 h-4 shrink-0" />,
  reports_analytics: <BarChart3 className="w-4 h-4 shrink-0" />,
  audit_trail: <Activity className="w-4 h-4 shrink-0" />,
  system_admin: <ServerCog className="w-4 h-4 shrink-0" />,
  database_admin: <Database className="w-4 h-4 shrink-0" />,
  integrations: <PlugZap className="w-4 h-4 shrink-0" />,
  backups: <HardDriveDownload className="w-4 h-4 shrink-0" />,
  my_activity: <Activity className="w-4 h-4 shrink-0" />,
  my_profile: <UserCircle2 className="w-4 h-4 shrink-0" />,
  settings: <Settings className="w-4 h-4 shrink-0" />,
};

interface AppShellProps {
  user: UserRecord;
  firmName: string;
  activeModule: NavModuleId;
  onSelectModule: (id: NavModuleId) => void;
  notifications: NotificationRecord[];
  unreadMessagesCount: number;
  pendingSummonsCount: number;
  onMarkNotificationRead: (id: string) => void;
  onMarkAllNotificationsRead: () => void;
  onLogout: () => void;
  cloudConnected?: boolean;
  cloudSyncing?: boolean;
  onOpenCloudSync?: () => void;
  children: React.ReactNode;
}

export function AppShell({
  user,
  firmName,
  activeModule,
  onSelectModule,
  notifications,
  unreadMessagesCount,
  pendingSummonsCount,
  onMarkNotificationRead,
  onMarkAllNotificationsRead,
  onLogout,
  cloudConnected = false,
  cloudSyncing = false,
  onOpenCloudSync,
  children,
}: AppShellProps) {
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);

  const navItems = ROLE_NAVIGATION[user.role] ?? [];
  const activeItem = navItems.find((i) => i.id === activeModule) ?? navItems[0];
  const unreadNotifs = notifications.filter((n) => !n.isRead).length;

  function renderNavBadge(id: NavModuleId) {
    if (id === 'communications' && unreadMessagesCount > 0) {
      return (
        <span className="ml-auto px-1.5 py-0.5 text-[11px] font-mono font-semibold bg-emerald-100 text-emerald-900 rounded">
          {unreadMessagesCount}
        </span>
      );
    }
    if (id === 'summons' && pendingSummonsCount > 0) {
      return (
        <span className="ml-auto px-1.5 py-0.5 text-[11px] font-mono font-semibold bg-amber-100 text-amber-900 rounded">
          {pendingSummonsCount}
        </span>
      );
    }
    return null;
  }

  return (
    <div className="min-h-screen bg-slate-50 flex text-slate-900">
      {/* Desktop Sidebar */}
      <aside
        className={`hidden lg:flex flex-col bg-white border-r border-slate-200 transition-all duration-200 shrink-0 ${
          sidebarCollapsed ? 'w-[72px]' : 'w-64'
        }`}
      >
        <div className="h-16 px-4 flex items-center justify-between border-b border-slate-200">
          {!sidebarCollapsed && (
            <div className="min-w-0">
              <div className="text-sm font-semibold text-emerald-950 truncate">
                Tibebe Mengistu
              </div>
              <div className="text-[11px] text-slate-500 truncate">Authorized Auditors · IMC</div>
            </div>
          )}
          <button
            type="button"
            onClick={() => setSidebarCollapsed((c) => !c)}
            aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors"
          >
            {sidebarCollapsed ? (
              <ChevronRight className="w-4 h-4" />
            ) : (
              <ChevronLeft className="w-4 h-4" />
            )}
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto p-3 space-y-1" aria-label="Primary navigation">
          {navItems.map((item) => {
            const active = item.id === activeModule;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectModule(item.id)}
                title={sidebarCollapsed ? item.label : undefined}
                className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-emerald-900 text-white'
                    : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                {MODULE_ICONS[item.id]}
                {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                {!sidebarCollapsed && renderNavBadge(item.id)}
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-slate-200">
          <button
            type="button"
            onClick={onLogout}
            className="w-full flex items-center gap-3 px-3 py-2 text-sm font-medium text-slate-600 hover:text-rose-700 hover:bg-rose-50 rounded-lg transition-colors whitespace-nowrap"
          >
            <LogOut className="w-4 h-4 shrink-0" />
            {!sidebarCollapsed && <span>Sign Out</span>}
          </button>
        </div>
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/50"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative w-72 max-w-[85vw] bg-white h-full flex flex-col border-r border-slate-200 z-10">
            <div className="h-16 px-4 flex items-center justify-between border-b border-slate-200">
              <div>
                <div className="text-sm font-semibold text-emerald-950">Tibebe Mengistu</div>
                <div className="text-[11px] text-slate-500">Authorized Auditors · IMC</div>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close navigation menu"
                className="p-2 text-slate-500 hover:text-slate-900 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 overflow-y-auto p-3 space-y-1">
              {navItems.map((item) => {
                const active = item.id === activeModule;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      onSelectModule(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-emerald-900 text-white'
                        : 'text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {MODULE_ICONS[item.id]}
                    <span className="truncate">{item.label}</span>
                    {renderNavBadge(item.id)}
                  </button>
                );
              })}
            </nav>
            <div className="p-3 border-t border-slate-200">
              <button
                type="button"
                onClick={onLogout}
                className="w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium text-rose-700 hover:bg-rose-50 rounded-lg"
              >
                <LogOut className="w-4 h-4" />
                <span>Sign Out</span>
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Viewport */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar */}
        <header className="h-16 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-4 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs text-slate-500">
                <span className="hidden sm:inline truncate">{firmName}</span>
                <span className="hidden sm:inline" aria-hidden="true">
                  /
                </span>
                <span className="font-medium text-emerald-800 whitespace-nowrap">
                  {ROLE_LABELS[user.role]}
                </span>
              </div>
              <h1 className="text-base sm:text-lg font-semibold text-slate-900 truncate">
                {activeItem?.label ?? 'Overview'}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0 relative">
            {/* Cloud Sync Button */}
            {onOpenCloudSync && (
              <button
                type="button"
                onClick={() => {
                  setNotifOpen(false);
                  setProfileOpen(false);
                  onOpenCloudSync();
                }}
                aria-label={cloudConnected ? 'Cloud Sync Connected' : 'Connect Cloud Sync'}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                  cloudConnected
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900 hover:bg-emerald-100'
                    : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                {cloudConnected ? (
                  <Cloud className={`w-4 h-4 text-emerald-700 ${cloudSyncing ? 'animate-pulse' : ''}`} />
                ) : (
                  <CloudOff className="w-4 h-4 text-slate-500" />
                )}
                <span className="hidden md:inline">
                  {cloudSyncing ? 'Syncing...' : cloudConnected ? 'Cloud Synced' : 'Cloud Sync'}
                </span>
              </button>
            )}

            {/* Notification Center Button */}
            <button
              type="button"
              onClick={() => {
                setNotifOpen((o) => !o);
                setProfileOpen(false);
              }}
              aria-label={`Notifications (${unreadNotifs} unread)`}
              className="relative p-2 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors"
            >
              <Bell className="w-5 h-5" />
              {unreadNotifs > 0 && (
                <span className="absolute top-1 right-1 min-w-[16px] h-4 px-1 text-[10px] font-mono font-semibold bg-emerald-800 text-white rounded-full flex items-center justify-center">
                  {unreadNotifs > 9 ? '9+' : unreadNotifs}
                </span>
              )}
            </button>

            {/* Profile Dropdown Trigger */}
            <button
              type="button"
              onClick={() => {
                setProfileOpen((o) => !o);
                setNotifOpen(false);
              }}
              aria-label="Account profile menu"
              className="flex items-center gap-2.5 pl-2 pr-2.5 py-1.5 rounded-lg hover:bg-slate-100 transition-colors"
            >
              <Avatar name={user.fullName} src={user.avatarUrl} size="sm" isOnline />
              <div className="hidden sm:block text-left">
                <div className="text-xs font-semibold text-slate-900 whitespace-nowrap">
                  {user.fullName}
                </div>
                <div className="text-[11px] text-slate-500 whitespace-nowrap">
                  {ROLE_LABELS[user.role]}
                </div>
              </div>
            </button>

            {/* Notification Popover */}
            {notifOpen && (
              <div className="absolute right-0 top-14 w-80 sm:w-96 bg-white border border-slate-200 rounded-xl shadow-lg z-40 overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-900">
                    Notification Center ({unreadNotifs} unread)
                  </span>
                  {unreadNotifs > 0 && (
                    <button
                      type="button"
                      onClick={onMarkAllNotificationsRead}
                      className="inline-flex items-center gap-1 text-xs font-medium text-emerald-800 hover:text-emerald-950"
                    >
                      <CheckCheck className="w-3.5 h-3.5" />
                      <span>Mark all read</span>
                    </button>
                  )}
                </div>
                <div className="max-h-96 overflow-y-auto divide-y divide-slate-100">
                  {notifications.length === 0 ? (
                    <div className="p-6 text-center text-xs text-slate-500">
                      No notifications yet.
                    </div>
                  ) : (
                    notifications.slice(0, 20).map((n) => (
                      <button
                        key={n.id}
                        type="button"
                        onClick={() => {
                          onMarkNotificationRead(n.id);
                          onSelectModule(n.relatedModule);
                          setNotifOpen(false);
                        }}
                        className={`w-full text-left px-4 py-3 hover:bg-slate-50 transition-colors ${
                          n.isRead ? 'bg-white' : 'bg-emerald-50/45'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                          <span className="font-medium text-emerald-800 capitalize">
                            {n.category}
                          </span>
                          <span className="font-mono tabular-nums">
                            {new Date(n.createdAt).toLocaleDateString()}
                          </span>
                        </div>
                        <div className="mt-0.5 text-xs font-semibold text-slate-900">{n.title}</div>
                        <div className="mt-0.5 text-xs text-slate-600 line-clamp-2">{n.message}</div>
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}

            {/* Profile Popover */}
            {profileOpen && (
              <div className="absolute right-0 top-14 w-64 bg-white border border-slate-200 rounded-xl shadow-lg z-40 p-2">
                <div className="px-3 py-2 border-b border-slate-100">
                  <div className="text-xs font-semibold text-slate-900">{user.fullName}</div>
                  <div className="text-[11px] text-slate-500 truncate">{user.email}</div>
                  <div className="text-[11px] text-emerald-800 mt-0.5">{user.jobTitle}</div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onSelectModule('settings');
                    setProfileOpen(false);
                  }}
                  className="w-full text-left px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-lg mt-1"
                >
                  Account & Password Settings
                </button>
                <button
                  type="button"
                  onClick={onLogout}
                  className="w-full text-left px-3 py-2 text-xs font-medium text-rose-700 hover:bg-rose-50 rounded-lg"
                >
                  Sign Out
                </button>
              </div>
            )}
          </div>
        </header>

        {/* Main Workspace */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
