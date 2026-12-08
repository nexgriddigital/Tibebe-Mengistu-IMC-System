import React, { useState } from 'react';
import { Eye, EyeOff, Lock, ShieldCheck, Terminal } from 'lucide-react';
import { apiFetch, setAuthToken } from '../../lib/api.ts';
import type { AuthSession } from '../../shared/types.ts';

interface AuthScreensProps {
  needsSetup: boolean;
  firmName: string;
  onAuthenticated: (session: AuthSession) => void;
  onSetupComplete: () => void;
}

export function AuthScreens({
  needsSetup,
  firmName,
  onAuthenticated,
  onSetupComplete,
}: AuthScreensProps) {
  const [portal, setPortal] = useState<'standard' | 'tech_advisor'>('standard');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // First-run setup fields
  const [principalPassword, setPrincipalPassword] = useState('');
  const [techAdvisorPassword, setTechAdvisorPassword] = useState('');
  const [staffPassword, setStaffPassword] = useState('');

  async function handleBootstrap(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await apiFetch('/api/auth/bootstrap', {
        method: 'POST',
        body: JSON.stringify({
          principalPassword,
          techAdvisorPassword,
          staffPassword,
        }),
      });
      onSetupComplete();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to complete initial setup.');
    } finally {
      setLoading(false);
    }
  }

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const session = await apiFetch<AuthSession>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ identifier, password, portal }),
      });
      setAuthToken(session.token);
      onAuthenticated(session);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 grid lg:grid-cols-12">
      {/* Architectural Brand Panel */}
      <div className="hidden lg:flex lg:col-span-5 relative overflow-hidden bg-emerald-950 text-white flex-col justify-between p-10">
        <img
          src="/src/assets/images/audit_firm_architecture_1796663035105.jpg"
          alt="Tibebe Mengistu Authorized Auditors Headquarters"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover opacity-35"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-emerald-950 via-emerald-950/75 to-emerald-950/55" />

        <div className="relative z-10">
          <div className="text-xs font-medium tracking-wide text-emerald-200">
            Internal Management & Communication System
          </div>
          <h1 className="mt-3 text-3xl font-semibold tracking-tight leading-tight text-white">
            {firmName}
          </h1>
          <p className="mt-4 text-sm text-emerald-100/85 max-w-md leading-relaxed">
            Unified governance for statutory audit teams, treasury payment verification, executive
            summons, leave administration, and immutable audit accountability.
          </p>
        </div>

        <div className="relative z-10 border-t border-emerald-800/70 pt-6 grid grid-cols-2 gap-6 text-xs text-emerald-100/85">
          <div>
            <div className="font-semibold text-white">Financial Controls</div>
            <div className="mt-1">Two-stage ETB authorization and receipt verification</div>
          </div>
          <div>
            <div className="font-semibold text-white">Audit Accountability</div>
            <div className="mt-1">Append-only operational ledger across all firm roles</div>
          </div>
        </div>
      </div>

      {/* Authentication / Initial Claim Panel */}
      <div className="lg:col-span-7 flex items-center justify-center p-6 sm:p-10">
        <div className="w-full max-w-md">
          <div className="lg:hidden mb-6">
            <div className="text-xs font-medium text-emerald-800">IMC Platform</div>
            <h1 className="text-xl font-semibold text-slate-900">{firmName}</h1>
          </div>

          {needsSetup ? (
            <div className="bg-white border border-slate-200 rounded-xl p-7 shadow-sm">
              <div className="flex items-center gap-2.5 text-emerald-900">
                <ShieldCheck className="w-5 h-5" />
                <h2 className="text-lg font-semibold text-slate-900">
                  Initial Organization Provisioning
                </h2>
              </div>
              <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                Set secure initial passwords for the Principal, Tech Advisor Super Administrator,
                and seeded staff accounts. Passwords are hashed server-side and this setup locks
                permanently upon completion.
              </p>

              {error && (
                <div
                  role="alert"
                  className="mt-4 p-3 text-xs font-medium text-rose-800 bg-rose-50 border border-rose-200 rounded-lg"
                >
                  {error}
                </div>
              )}

              <form onSubmit={handleBootstrap} className="mt-5 space-y-4">
                <div>
                  <label
                    htmlFor="setup-principal-pw"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    Principal Password (principal@tmauditors.et)
                  </label>
                  <input
                    id="setup-principal-pw"
                    type="password"
                    required
                    minLength={8}
                    value={principalPassword}
                    onChange={(e) => setPrincipalPassword(e.target.value)}
                    placeholder="Minimum 8 characters"
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700"
                  />
                </div>

                <div>
                  <label
                    htmlFor="setup-tech-pw"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    Tech Advisor Super Admin Password (techadvisor@tmauditors.et)
                  </label>
                  <input
                    id="setup-tech-pw"
                    type="password"
                    required
                    minLength={8}
                    value={techAdvisorPassword}
                    onChange={(e) => setTechAdvisorPassword(e.target.value)}
                    placeholder="Distinct password, minimum 8 characters"
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700"
                  />
                </div>

                <div>
                  <label
                    htmlFor="setup-staff-pw"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    Initial Receptionist & Employee Password
                  </label>
                  <input
                    id="setup-staff-pw"
                    type="password"
                    required
                    minLength={8}
                    value={staffPassword}
                    onChange={(e) => setStaffPassword(e.target.value)}
                    placeholder="Applies to initial seeded staff accounts"
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700"
                  />
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-2.5 px-4 text-sm font-medium text-white bg-emerald-900 hover:bg-emerald-800 disabled:opacity-60 rounded-lg transition-colors"
                >
                  {loading ? 'Provisioning Accounts...' : 'Complete Initial Setup'}
                </button>
              </form>
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-xl p-7 shadow-sm">
              {/* Portal Selector: Standard Organizational Login vs Dedicated Tech Advisor Super Admin Login */}
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg mb-6">
                <button
                  type="button"
                  onClick={() => {
                    setPortal('standard');
                    setError(null);
                  }}
                  className={`flex-1 py-2 px-3 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    portal === 'standard'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Firm Staff Sign In
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPortal('tech_advisor');
                    setError(null);
                  }}
                  className={`flex-1 py-2 px-3 text-xs font-medium rounded-md transition-colors whitespace-nowrap inline-flex items-center justify-center gap-1.5 ${
                    portal === 'tech_advisor'
                      ? 'bg-emerald-900 text-white shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Terminal className="w-3.5 h-3.5" />
                  <span>Tech Advisor Portal</span>
                </button>
              </div>

              <div className="flex items-center gap-2 text-slate-900">
                <Lock className="w-4 h-4 text-emerald-800" />
                <h2 className="text-lg font-semibold">
                  {portal === 'tech_advisor'
                    ? 'Tech Advisor Super Admin Sign In'
                    : 'Sign in to your account'}
                </h2>
              </div>
              <p className="mt-1 text-xs text-slate-500">
                {portal === 'tech_advisor'
                  ? 'Dedicated restricted portal for unrestricted system and organizational administration.'
                  : 'Authorized access for Principal, Receptionist, and Audit Staff.'}
              </p>

              {error && (
                <div
                  role="alert"
                  className="mt-4 p-3 text-xs font-medium text-rose-800 bg-rose-50 border border-rose-200 rounded-lg"
                >
                  {error}
                </div>
              )}

              <form onSubmit={handleLogin} className="mt-5 space-y-4">
                <div>
                  <label htmlFor="login-identifier" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Username or Work Email
                  </label>
                  <input
                    id="login-identifier"
                    type="text"
                    required
                    autoComplete="username"
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    placeholder={
                      portal === 'tech_advisor'
                        ? 'Amanueal_G or Amanuealhailu@gmail.com'
                        : 'Tibebe_M or principal@tmauditors.et'
                    }
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700"
                  />
                </div>

                <div>
                  <label htmlFor="login-password" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Password
                  </label>
                  <div className="relative">
                    <input
                      id="login-password"
                      type={showPass ? 'text' : 'password'}
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter your password"
                      className="w-full px-3.5 py-2.5 pr-10 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPass((v) => !v)}
                      aria-label={showPass ? 'Hide password' : 'Show password'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 p-1"
                    >
                      {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-2.5 px-4 text-sm font-medium text-white bg-emerald-900 hover:bg-emerald-800 disabled:opacity-60 rounded-lg transition-colors"
                >
                  {loading ? 'Verifying Credentials...' : 'Sign In'}
                </button>
              </form>

              {portal === 'standard' ? (
                <div className="mt-6 pt-5 border-t border-slate-200">
                  <div className="text-xs font-medium text-slate-500 mb-2">
                    Quick-fill directory username (requires your configured password)
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    {[
                      { label: 'Principal', uname: 'Tibebe_M' },
                      { label: 'Receptionist', uname: 'Selamawit_B' },
                      { label: 'Auditor', uname: 'Dawit_H' },
                    ].map((acct) => (
                      <button
                        key={acct.uname}
                        type="button"
                        onClick={() => setIdentifier(acct.uname)}
                        className="text-left px-2.5 py-2 border border-slate-200 rounded-lg hover:border-emerald-300 hover:bg-emerald-50/40 transition-colors"
                      >
                        <div className="text-xs font-semibold text-slate-800">{acct.label}</div>
                        <div className="text-[11px] font-mono text-slate-500 truncate">{acct.uname}</div>
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="mt-6 pt-5 border-t border-slate-200">
                  <button
                    type="button"
                    onClick={() => setIdentifier('Amanueal_G')}
                    className="w-full text-left px-3 py-2 border border-slate-200 rounded-lg hover:border-emerald-300 hover:bg-emerald-50/40 transition-colors"
                  >
                    <div className="text-xs font-semibold text-slate-800">
                      Fill Tech Advisor Super Admin Username
                    </div>
                    <div className="text-[11px] font-mono text-slate-500">
                      Amanueal_G · Amanuealhailu@gmail.com
                    </div>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
