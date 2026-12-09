import React, { useEffect, useMemo, useState } from 'react';
import { KeyRound, Search, ShieldCheck, Trash2, UserCheck, UserPlus, UserX } from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';
import {
  ROLE_LABELS,
  canDeleteOrDeactivateUser,
  canModifyUserAccount,
  isAdminRole,
} from '../../shared/rules.ts';
import type { UserRecord, UserRole } from '../../shared/types.ts';
import { Avatar, LoadingSkeleton, Modal, StatusTag } from '../ui/Primitives.tsx';

export function EmployeesModule({
  currentUser,
  defaultCreateRole,
  onClearDefaultCreate,
}: {
  currentUser: UserRecord;
  defaultCreateRole?: 'employee' | 'receptionist' | null;
  onClearDefaultCreate?: () => void;
}) {
  const [users, setUsers] = useState<Array<UserRecord & { isOnline?: boolean }>>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<string>('all');
  const [error, setError] = useState<string | null>(null);

  // Create Modal
  const [createOpen, setCreateOpen] = useState(false);
  const [newUsername, setNewUsername] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newName, setNewName] = useState('');
  const [newRole, setNewRole] = useState<UserRole>('employee');
  const [newDept, setNewDept] = useState('Statutory Audit');
  const [newTitle, setNewTitle] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newPassword, setNewPassword] = useState('');

  // Reset Password Modal
  const [resetTarget, setResetTarget] = useState<UserRecord | null>(null);
  const [resetPasswordVal, setResetPasswordVal] = useState('');

  // Remove User Modal
  const [deleteTarget, setDeleteTarget] = useState<UserRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  const isAdmin = isAdminRole(currentUser.role);

  async function loadUsers() {
    setLoading(true);
    try {
      const res = await apiFetch<{ users: Array<UserRecord & { isOnline?: boolean }> }>('/api/users');
      setUsers(res.users);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load directory.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadUsers();
  }, []);

  useEffect(() => {
    if (defaultCreateRole && isAdmin) {
      setNewRole(defaultCreateRole);
      setCreateOpen(true);
      onClearDefaultCreate?.();
    }
  }, [defaultCreateRole, isAdmin]);

  async function handleCreateUser(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await apiFetch('/api/users', {
        method: 'POST',
        body: JSON.stringify({
          username: newUsername,
          email: newEmail,
          fullName: newName,
          role: newRole,
          department: newDept,
          jobTitle: newTitle,
          phone: newPhone,
          password: newPassword,
        }),
      });
      setCreateOpen(false);
      setNewUsername('');
      setNewEmail('');
      setNewName('');
      setNewTitle('');
      setNewPhone('');
      setNewPassword('');
      await loadUsers();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create account.');
    }
  }

  async function handleToggleActive(target: UserRecord) {
    setError(null);
    try {
      await apiFetch(`/api/users/${target.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !target.isActive }),
      });
      await loadUsers();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update account status.');
    }
  }

  async function handleResetPassword(e: React.FormEvent) {
    e.preventDefault();
    if (!resetTarget) return;
    setError(null);
    try {
      await apiFetch(`/api/users/${resetTarget.id}/reset-password`, {
        method: 'POST',
        body: JSON.stringify({ newPassword: resetPasswordVal }),
      });
      setResetTarget(null);
      setResetPasswordVal('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reset password.');
    }
  }

  async function handleRemoveUser() {
    if (!deleteTarget) return;
    setError(null);
    setDeleting(true);
    try {
      await apiFetch(`/api/users/${deleteTarget.id}`, {
        method: 'DELETE',
      });
      setDeleteTarget(null);
      await loadUsers();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to remove user account.');
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  }

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter((u) => {
      if (roleFilter !== 'all' && u.role !== roleFilter) return false;
      if (!q) return true;
      return (
        u.fullName.toLowerCase().includes(q) ||
        u.username.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.department.toLowerCase().includes(q) ||
        u.jobTitle.toLowerCase().includes(q)
      );
    });
  }, [users, search, roleFilter]);

  if (loading && users.length === 0) return <LoadingSkeleton rows={5} />;

  return (
    <div className="space-y-5">
      {error && (
        <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-lg text-xs">
          {error}
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3 flex-1">
          <div className="relative flex-1 min-w-[220px] max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, email, or audit practice..."
              className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {[
              { id: 'all', label: 'All Staff' },
              { id: 'employee', label: 'Auditors & Staff' },
              { id: 'receptionist', label: 'Receptionist' },
              { id: 'principal', label: 'Principal' },
              { id: 'tech_advisor', label: 'Tech Advisor' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setRoleFilter(tab.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  roleFilter === tab.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {isAdmin && (
          <button
            type="button"
            onClick={() => {
              setNewRole('employee');
              setCreateOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-emerald-900 hover:bg-emerald-800 rounded-lg whitespace-nowrap"
          >
            <UserPlus className="w-4 h-4" />
            <span>Add Account</span>
          </button>
        )}
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-500">
                <th className="py-3 px-4">Staff Member</th>
                <th className="py-3 px-4">Role & Practice</th>
                <th className="py-3 px-4">Contact</th>
                <th className="py-3 px-4">Status</th>
                {isAdmin && <th className="py-3 px-4 text-right">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {filtered.map((u) => (
                <tr key={u.id} className="hover:bg-slate-50/70">
                  <td className="py-3.5 px-4">
                    <div className="flex items-center gap-3">
                      <Avatar name={u.fullName} src={u.avatarUrl} size="sm" isOnline={u.isOnline} />
                      <div>
                        <div className="font-semibold text-slate-900">{u.fullName}</div>
                        <div className="text-xs text-slate-500">
                          <span className="font-mono text-slate-600">{u.username}</span> · {u.email}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td className="py-3.5 px-4">
                    <div className="font-medium text-slate-800">{ROLE_LABELS[u.role]}</div>
                    <div className="text-xs text-slate-500">
                      {u.department} · {u.jobTitle}
                    </div>
                  </td>
                  <td className="py-3.5 px-4 text-xs font-mono text-slate-600 tabular-nums">
                    {u.phone || '—'}
                  </td>
                  <td className="py-3.5 px-4">
                    <StatusTag
                      label={u.isActive ? 'Active' : 'Deactivated'}
                      tone={u.isActive ? 'green' : 'red'}
                    />
                  </td>
                  {isAdmin && (
                    <td className="py-3.5 px-4 text-right">
                      {(() => {
                        const canModify = canModifyUserAccount(currentUser.role, currentUser.id, u).allowed;
                        const canRemoveOrDeactivate = canDeleteOrDeactivateUser(
                          currentUser.role,
                          currentUser.id,
                          u
                        ).allowed;
                        return (
                          <div className="inline-flex items-center justify-end gap-2">
                            {u.role === 'tech_advisor' && (
                              <span
                                title="Tech Advisor Super Administrator cannot be deactivated, downgraded, or deleted"
                                className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-800 whitespace-nowrap"
                              >
                                <ShieldCheck className="w-3.5 h-3.5" />
                                <span>Protected Super Admin</span>
                              </span>
                            )}
                            {canModify && (
                              <button
                                type="button"
                                onClick={() => setResetTarget(u)}
                                title={`Reset password for ${u.fullName}`}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-100 whitespace-nowrap"
                              >
                                <KeyRound className="w-3.5 h-3.5" />
                                <span>Reset PW</span>
                              </button>
                            )}
                            {canRemoveOrDeactivate && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleToggleActive(u)}
                                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border rounded-lg whitespace-nowrap ${
                                    u.isActive
                                      ? 'text-amber-700 border-amber-200 hover:bg-amber-50'
                                      : 'text-emerald-800 border-emerald-200 hover:bg-emerald-50'
                                  }`}
                                >
                                  {u.isActive ? (
                                    <>
                                      <UserX className="w-3.5 h-3.5" />
                                      <span>Deactivate</span>
                                    </>
                                  ) : (
                                    <>
                                      <UserCheck className="w-3.5 h-3.5" />
                                      <span>Activate</span>
                                    </>
                                  )}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setDeleteTarget(u)}
                                  aria-label={`Remove ${u.fullName}`}
                                  title={`Permanently remove ${u.fullName}`}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-rose-700 border border-rose-200 rounded-lg hover:bg-rose-50 whitespace-nowrap"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  <span>Remove</span>
                                </button>
                              </>
                            )}
                          </div>
                        );
                      })()}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add User Modal */}
      <Modal
        open={createOpen}
        title="Provision Organizational Account"
        subtitle="Create a new employee or receptionist account with server-hashed credentials"
        onClose={() => setCreateOpen(false)}
      >
        <form onSubmit={handleCreateUser} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="emp-name" className="block text-xs font-medium text-slate-700 mb-1">
                Full Name
              </label>
              <input
                id="emp-name"
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="e.g., Bereket Tesfaye"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="emp-username" className="block text-xs font-medium text-slate-700 mb-1">
                Username (Optional)
              </label>
              <input
                id="emp-username"
                value={newUsername}
                onChange={(e) => setNewUsername(e.target.value)}
                placeholder="Auto-generated if blank (e.g. Bereket_T)"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="emp-email" className="block text-xs font-medium text-slate-700 mb-1">
                Work Email
              </label>
              <input
                id="emp-email"
                type="email"
                required
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                placeholder="name@tmauditors.et"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="emp-phone" className="block text-xs font-medium text-slate-700 mb-1">
                Phone Number
              </label>
              <input
                id="emp-phone"
                value={newPhone}
                onChange={(e) => setNewPhone(e.target.value)}
                placeholder="+251 91 ..."
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="emp-role" className="block text-xs font-medium text-slate-700 mb-1">
                Organizational Role
              </label>
              <select
                id="emp-role"
                value={newRole}
                onChange={(e) => setNewRole(e.target.value as UserRole)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="employee">Employee (Auditor / Staff)</option>
                <option value="receptionist">Receptionist</option>
                {currentUser.role === 'tech_advisor' && (
                  <option value="principal">Principal</option>
                )}
              </select>
            </div>
            <div>
              <label htmlFor="emp-dept" className="block text-xs font-medium text-slate-700 mb-1">
                Department / Practice
              </label>
              <input
                id="emp-dept"
                required
                value={newDept}
                onChange={(e) => setNewDept(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="emp-title" className="block text-xs font-medium text-slate-700 mb-1">
                Job Title
              </label>
              <input
                id="emp-title"
                required
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="e.g., Audit Associate"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="emp-pw" className="block text-xs font-medium text-slate-700 mb-1">
                Initial Password (min 8 characters)
              </label>
              <input
                id="emp-pw"
                type="password"
                required
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-sm font-medium text-white bg-emerald-900 hover:bg-emerald-800 rounded-lg"
            >
              Create Account
            </button>
          </div>
        </form>
      </Modal>

      {/* Reset Password Modal */}
      <Modal
        open={Boolean(resetTarget)}
        title={`Reset Password · ${resetTarget?.fullName ?? ''}`}
        subtitle="Set a new temporary password for this account"
        onClose={() => setResetTarget(null)}
      >
        <form onSubmit={handleResetPassword} className="space-y-4">
          <div>
            <label htmlFor="reset-pw" className="block text-xs font-medium text-slate-700 mb-1">
              New Password (minimum 8 characters)
            </label>
            <input
              id="reset-pw"
              type="password"
              required
              minLength={8}
              value={resetPasswordVal}
              onChange={(e) => setResetPasswordVal(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setResetTarget(null)}
              className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-200 rounded-lg"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-sm font-medium text-white bg-emerald-900 hover:bg-emerald-800 rounded-lg"
            >
              Reset Password
            </button>
          </div>
        </form>
      </Modal>

      {/* Remove Account Confirmation Modal */}
      <Modal
        open={Boolean(deleteTarget)}
        title={`Remove Staff Account · ${deleteTarget?.fullName ?? ''}`}
        subtitle="Permanently delete this directory account and its personal requests while preserving immutable audit history"
        onClose={() => {
          if (!deleting) setDeleteTarget(null);
        }}
      >
        <div className="space-y-4">
          <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-900 space-y-1">
            <p className="font-semibold">
              Permanent removal of {deleteTarget?.fullName} ({deleteTarget?.username})
            </p>
            <p>
              This action removes login credentials, direct conversations, notifications, and pending personal
              submissions. Approved audit log trails remain intact for compliance.
            </p>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              disabled={deleting}
              onClick={() => setDeleteTarget(null)}
              className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={deleting}
              onClick={() => void handleRemoveUser()}
              className="px-4 py-2 text-sm font-medium text-white bg-rose-700 hover:bg-rose-800 rounded-lg disabled:opacity-50"
            >
              {deleting ? 'Removing...' : 'Remove Permanently'}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
