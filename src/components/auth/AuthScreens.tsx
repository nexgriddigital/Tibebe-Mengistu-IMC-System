import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Eye,
  EyeOff,
  HelpCircle,
  Loader2,
  Lock,
  ShieldCheck,
  User,
} from 'lucide-react';
import { apiFetch, setAuthToken } from '../../lib/api.ts';
import type { AuthSession } from '../../shared/types.ts';

interface AuthScreensProps {
  needsSetup: boolean;
  firmName: string;
  backendUnavailable?: boolean;
  sessionNotice?: string | null;
  onClearSessionNotice?: () => void;
  onAuthenticated: (session: AuthSession) => void;
  onSetupComplete: () => void;
}

const PARTICLES = [
  { left: '28%', top: '34%', size: 4, dur: '4.6s', delay: '0s' },
  { left: '42%', top: '26%', size: 3, dur: '5.8s', delay: '0.8s' },
  { left: '58%', top: '31%', size: 5, dur: '5.1s', delay: '0.3s' },
  { left: '67%', top: '46%', size: 3, dur: '6.2s', delay: '1.1s' },
  { left: '34%', top: '58%', size: 4, dur: '4.9s', delay: '1.6s' },
  { left: '53%', top: '65%', size: 3, dur: '5.5s', delay: '0.5s' },
  { left: '46%', top: '44%', size: 4, dur: '6.0s', delay: '1.9s' },
];

const DROPLET_POINTS = [
  { cx: 8, cy: 12, r: 2.2 },
  { cx: 19, cy: 28, r: 1.5 },
  { cx: 31, cy: 16, r: 2.6 },
  { cx: 44, cy: 9, r: 1.4 },
  { cx: 63, cy: 22, r: 2.1 },
  { cx: 78, cy: 11, r: 1.8 },
  { cx: 91, cy: 27, r: 2.5 },
  { cx: 14, cy: 52, r: 2.0 },
  { cx: 27, cy: 69, r: 1.4 },
  { cx: 52, cy: 48, r: 2.4 },
  { cx: 72, cy: 61, r: 1.6 },
  { cx: 87, cy: 53, r: 2.3 },
  { cx: 11, cy: 84, r: 1.7 },
  { cx: 37, cy: 88, r: 2.2 },
  { cx: 64, cy: 81, r: 1.5 },
  { cx: 83, cy: 89, r: 2.6 },
];

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (e: MediaQueryListEvent) => setReduced(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  return reduced;
}

export function AuthScreens({
  needsSetup,
  firmName,
  backendUnavailable = false,
  sessionNotice = null,
  onClearSessionNotice,
  onAuthenticated,
  onSetupComplete,
}: AuthScreensProps) {
  const prefersReducedMotion = usePrefersReducedMotion();

  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showForgotInfo, setShowForgotInfo] = useState(false);

  // Interactive overhead lamp + mascot visual state
  const [lampOn, setLampOn] = useState(Boolean(prefersReducedMotion));
  const [cordPulled, setCordPulled] = useState(false);
  const [focusedField, setFocusedField] = useState<'none' | 'identifier' | 'password'>('none');
  const [isBlinking, setIsBlinking] = useState(false);
  const [heroImgFailed, setHeroImgFailed] = useState(false);

  // First-run setup fields
  const [principalPassword, setPrincipalPassword] = useState('');
  const [techAdvisorPassword, setTechAdvisorPassword] = useState('');
  const [staffPassword, setStaffPassword] = useState('');

  // Smooth lamp illumination on initial mount
  useEffect(() => {
    if (prefersReducedMotion) {
      setLampOn(true);
      return;
    }
    const timer = window.setTimeout(() => setLampOn(true), 220);
    return () => window.clearTimeout(timer);
  }, [prefersReducedMotion]);

  // Periodic natural mascot eye blink
  useEffect(() => {
    if (prefersReducedMotion) return;
    let closeTimeout: number | undefined;
    const interval = window.setInterval(() => {
      setIsBlinking(true);
      closeTimeout = window.setTimeout(() => setIsBlinking(false), 160);
    }, 4200);
    return () => {
      window.clearInterval(interval);
      if (closeTimeout) window.clearTimeout(closeTimeout);
    };
  }, [prefersReducedMotion]);

  function handlePullCord() {
    setCordPulled(true);
    setLampOn((prev) => !prev);
    window.setTimeout(() => setCordPulled(false), 240);
  }

  async function handleBootstrap(e: React.FormEvent) {
    e.preventDefault();
    if (loading) return;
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
    if (loading) return;
    setError(null);
    onClearSessionNotice?.();
    setLoading(true);
    try {
      const session = await apiFetch<AuthSession>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ identifier, password }),
      });
      setAuthToken(session.token);
      onAuthenticated(session);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setLoading(false);
    }
  }

  const eyeShiftX = focusedField === 'identifier' ? 2.5 : focusedField === 'password' ? -1.5 : 0;
  const mascotPrivacyShield = focusedField === 'password' && !showPass;

  return (
    <div className="relative min-h-[100dvh] overflow-x-hidden bg-[#050907] text-slate-100 flex flex-col items-center justify-start sm:justify-center px-3 py-4 sm:p-6 lg:p-10">
      {/* Subtle architectural, ledger-ruled & rain-droplet glass background (blurred for readability) */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden" aria-hidden="true">
        {!heroImgFailed && (
          <img
            src="./src/assets/images/audit_firm_architecture_1796663035105.jpg"
            alt=""
            referrerPolicy="no-referrer"
            onError={() => setHeroImgFailed(true)}
            className="absolute inset-0 w-full h-full object-cover opacity-[0.11] blur-md scale-105"
          />
        )}

        {/* Precision accounting ledger double-column rule overlay */}
        <div
          className="absolute inset-0 opacity-[0.045]"
          style={{
            backgroundImage:
              'linear-gradient(to right, rgba(167,243,208,0.6) 1px, transparent 1px), linear-gradient(to bottom, rgba(167,243,208,0.45) 1px, transparent 1px)',
            backgroundSize: '72px 44px',
          }}
        />

        {/* Ambient emerald bokeh & deep obsidian vignette */}
        <div
          className="absolute -top-32 -left-24 w-[520px] h-[520px] rounded-full blur-3xl transition-opacity duration-700"
          style={{
            background:
              'radial-gradient(circle, rgba(16,185,129,0.22) 0%, rgba(6,78,59,0.08) 55%, transparent 75%)',
            opacity: lampOn ? 1 : 0.35,
          }}
        />
        <div
          className="absolute -bottom-40 -right-24 w-[560px] h-[560px] rounded-full blur-3xl"
          style={{
            background:
              'radial-gradient(circle, rgba(52,211,153,0.14) 0%, rgba(6,95,70,0.06) 50%, transparent 72%)',
          }}
        />

        {/* Blurred water-droplet glass refraction texture */}
        <svg
          className="absolute inset-0 w-full h-full opacity-25 blur-[1.5px]"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
        >
          <defs>
            <radialGradient id="dropGlow" cx="35%" cy="30%" r="65%">
              <stop offset="0%" stopColor="rgba(167,243,208,0.45)" />
              <stop offset="55%" stopColor="rgba(16,185,129,0.14)" />
              <stop offset="100%" stopColor="rgba(0,0,0,0)" />
            </radialGradient>
          </defs>
          {DROPLET_POINTS.map((d, i) => (
            <circle key={i} cx={d.cx} cy={d.cy} r={d.r} fill="url(#dropGlow)" />
          ))}
        </svg>

        <div className="absolute inset-0 bg-gradient-to-br from-[#040706]/85 via-[#07110d]/75 to-[#040706]/90" />
      </div>

      {/* Large Glassmorphism Split Login Card */}
      <div className="imc-card-enter my-auto relative z-10 w-full max-w-5xl rounded-3xl border border-emerald-400/20 bg-slate-950/65 backdrop-blur-2xl shadow-[0_32px_90px_rgba(0,0,0,0.78)] overflow-hidden grid lg:grid-cols-12 items-stretch">
        {/* LEFT SECTION: Executive Banker Desk Lamp + Pull Cord + Emerald Spotlight + Audit Assistant Mascot */}
        <div className="lg:col-span-6 relative overflow-hidden bg-gradient-to-b from-[#07130e]/90 via-[#060d0a]/95 to-[#040807] border-b lg:border-b-0 lg:border-r border-emerald-500/15 px-5 pt-4 pb-5 sm:px-8 sm:pt-7 sm:pb-8 flex flex-col justify-between min-h-[245px] sm:min-h-[300px] lg:min-h-[590px]">
          {/* Firm Identity Crest Header */}
          <div className="relative z-20 flex items-center gap-3.5">
            <div
              aria-hidden="true"
              className="w-10 h-10 rounded-xl border border-amber-300/35 bg-gradient-to-br from-emerald-950 via-slate-900 to-emerald-900/80 flex items-center justify-center shrink-0 shadow-[0_0_20px_rgba(16,185,129,0.2)]"
            >
              <span className="font-display text-xs font-bold tracking-wider text-amber-200">
                TM
              </span>
            </div>
            <div className="min-w-0">
              <div className="text-[11px] font-medium tracking-wide text-emerald-300/90 truncate">
                Chartered Audit, Tax &amp; Treasury Practice
              </div>
              <div className="text-sm sm:text-base font-semibold text-white tracking-tight truncate">
                {firmName}
              </div>
            </div>
          </div>

          {/* Interactive Banker's Lamp + Spotlight + Audit Assistant Stage */}
          <div className="relative flex-1 flex flex-col items-center justify-center mt-3 pt-14 pb-2 sm:mt-4 sm:pt-16 lg:mt-6 lg:pt-24">
            {/* Suspended Executive Emerald-Glass Banker Lamp + Interactive Pull-Cord */}
            <div className="absolute top-0 left-1/2 -translate-x-1/2 z-20 flex flex-col items-center">
              {/* Ceiling mount stem */}
              <div className="w-0.5 h-5 sm:h-7 bg-gradient-to-b from-amber-200/40 to-amber-300/70" />
              {/* Lamp hood (sleek emerald-glass banker shade with subtle brass trim) */}
              <div className="relative flex flex-col items-center">
                <div className="w-7 h-3 rounded-t-full bg-gradient-to-b from-amber-300/70 to-amber-500/60 border border-amber-200/50" />
                <div
                  className="w-30 sm:w-34 h-9 rounded-t-[48px] bg-gradient-to-b from-emerald-800/90 via-emerald-900/95 to-slate-950 border border-emerald-300/35 border-b-amber-300/45 shadow-lg flex items-end justify-center pb-1 transition-all duration-300"
                  style={{
                    boxShadow: lampOn
                      ? '0 10px 28px rgba(16, 185, 129, 0.34)'
                      : '0 8px 18px rgba(0, 0, 0, 0.6)',
                  }}
                >
                  {/* Bulb rim glow */}
                  <div
                    className={`w-22 h-2 rounded-full transition-all duration-500 ${
                      lampOn
                        ? 'bg-emerald-300 shadow-[0_0_24px_8px_rgba(52,211,153,0.72)] opacity-100'
                        : 'bg-slate-600 opacity-40'
                    }`}
                  />
                </div>
              </div>

              {/* Interactive Pull-Cord with brass bead pull */}
              <button
                type="button"
                onClick={handlePullCord}
                aria-label={lampOn ? 'Pull cord to dim spotlight' : 'Pull cord to illuminate spotlight'}
                title={lampOn ? 'Pull cord to dim spotlight' : 'Pull cord to illuminate spotlight'}
                className="group relative -mr-20 sm:-mr-24 -mt-1 flex flex-col items-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 rounded-full p-2 cursor-pointer"
              >
                <div
                  className="flex flex-col items-center transition-transform duration-200 ease-out"
                  style={{ transform: cordPulled ? 'translate3d(0, 9px, 0)' : 'translate3d(0, 0, 0)' }}
                >
                  <div className="w-[2px] h-14 sm:h-16 lg:h-20 bg-gradient-to-b from-amber-200/70 to-emerald-400/90 group-hover:from-amber-100 group-hover:to-emerald-300" />
                  <div
                    className={`w-3.5 h-3.5 rounded-full border transition-all duration-200 ${
                      lampOn
                        ? 'bg-emerald-400 border-amber-200 shadow-[0_0_12px_rgba(52,211,153,0.9)]'
                        : 'bg-slate-600 border-slate-400 shadow-none'
                    } group-hover:scale-110`}
                  />
                </div>
              </button>
            </div>

            {/* Volumetric Emerald-Green Spotlight Cone */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute top-10 sm:top-12 left-1/2 -translate-x-1/2 w-[310px] sm:w-[360px] h-[250px] sm:h-[310px] lg:h-[390px] transition-opacity duration-700"
              style={{
                opacity: lampOn ? 1 : 0.08,
                clipPath: 'polygon(36% 0%, 64% 0%, 96% 100%, 4% 100%)',
                background:
                  'linear-gradient(180deg, rgba(52,211,153,0.34) 0%, rgba(16,185,129,0.14) 45%, rgba(6,78,59,0.02) 100%)',
              }}
            />

            {/* Floating Ambient Emerald Particles inside spotlight */}
            <div
              aria-hidden="true"
              className={`pointer-events-none absolute inset-0 transition-opacity duration-700 ${
                lampOn ? 'opacity-100' : 'opacity-10'
              }`}
            >
              {PARTICLES.map((p, idx) => (
                <span
                  key={idx}
                  className="imc-particle hidden sm:block absolute rounded-full bg-emerald-300/70 shadow-[0_0_8px_rgba(52,211,153,0.8)]"
                  style={
                    {
                      left: p.left,
                      top: p.top,
                      width: `${p.size}px`,
                      height: `${p.size}px`,
                      '--dur': p.dur,
                      '--delay': p.delay,
                    } as React.CSSProperties
                  }
                />
              ))}
            </div>

            {/* Friendly Audit Practice Robot Mascot + Illuminated Ledger Desk */}
            <div className={`${prefersReducedMotion ? '' : 'imc-mascot-float'} relative z-10 mt-5 sm:mt-8 lg:mt-12 flex flex-col items-center`}>
              <svg
                viewBox="0 0 240 236"
                className="w-34 h-34 sm:w-44 sm:h-44 lg:w-56 lg:h-56 drop-shadow-[0_18px_34px_rgba(0,0,0,0.65)]"
                role="img"
                aria-label="Friendly audit practice assistant mascot"
              >
                <defs>
                  <linearGradient id="botChassis" x1="0%" y1="0%" x2="100%" y2="100%">
                    <stop offset="0%" stopColor="#334155" />
                    <stop offset="50%" stopColor="#1e293b" />
                    <stop offset="100%" stopColor="#0f172a" />
                  </linearGradient>
                  <linearGradient id="botHighlight" x1="0%" y1="0%" x2="0%" y2="100%">
                    <stop offset="0%" stopColor={lampOn ? '#6ee7b7' : '#475569'} stopOpacity="0.45" />
                    <stop offset="100%" stopColor="#0f172a" stopOpacity="0.1" />
                  </linearGradient>
                  <linearGradient id="visorScreen" x1="0%" y1="0%" x2="100%" y2="100%">
                    <stop offset="0%" stopColor="#020617" />
                    <stop offset="100%" stopColor="#041913" />
                  </linearGradient>
                  <linearGradient id="ledgerGlass" x1="0%" y1="0%" x2="100%" y2="100%">
                    <stop offset="0%" stopColor="#064e3b" stopOpacity="0.55" />
                    <stop offset="100%" stopColor="#020617" stopOpacity="0.88" />
                  </linearGradient>
                </defs>

                {/* Subtle Auditor Ledger Archival Halo */}
                <circle
                  cx="120"
                  cy="120"
                  r="86"
                  fill="none"
                  stroke={lampOn ? 'rgba(52, 211, 153, 0.14)' : 'rgba(100, 116, 139, 0.1)'}
                  strokeWidth="1"
                  strokeDasharray="4 6"
                />

                {/* Antenna & Beacon */}
                <line
                  x1="120"
                  y1="38"
                  x2="120"
                  y2="18"
                  stroke={lampOn ? '#34d399' : '#64748b'}
                  strokeWidth="4"
                  strokeLinecap="round"
                />
                <circle
                  cx="120"
                  cy="14"
                  r="6.5"
                  fill={lampOn ? '#fcd34d' : '#475569'}
                />
                {lampOn && (
                  <circle cx="120" cy="14" r="12" fill="rgba(252,211,77,0.22)" />
                )}

                {/* Head */}
                <g
                  style={{
                    transform:
                      focusedField === 'identifier'
                        ? 'rotate(-2deg)'
                        : focusedField === 'password'
                          ? 'rotate(2deg)'
                          : 'rotate(0deg)',
                    transformOrigin: '120px 85px',
                    transition: 'transform 260ms cubic-bezier(0.16, 1, 0.3, 1)',
                  }}
                >
                  {/* Side Ear Nodes */}
                  <rect x="56" y="64" width="12" height="30" rx="6" fill="#0f172a" stroke="#34d399" strokeOpacity="0.45" strokeWidth="2" />
                  <rect x="172" y="64" width="12" height="30" rx="6" fill="#0f172a" stroke="#34d399" strokeOpacity="0.45" strokeWidth="2" />

                  {/* Head Shell */}
                  <rect
                    x="66"
                    y="38"
                    width="108"
                    height="78"
                    rx="28"
                    fill="url(#botChassis)"
                    stroke={lampOn ? '#34d399' : '#475569'}
                    strokeOpacity={lampOn ? '0.65' : '0.4'}
                    strokeWidth="2.5"
                  />
                  {/* Top spotlight sheen on head */}
                  <rect x="74" y="42" width="92" height="16" rx="8" fill="url(#botHighlight)" />

                  {/* Face Visor */}
                  <rect
                    x="79"
                    y="52"
                    width="82"
                    height="50"
                    rx="16"
                    fill="url(#visorScreen)"
                    stroke="#10b981"
                    strokeOpacity="0.42"
                    strokeWidth="1.5"
                  />

                  {/* Expressive Eyes + Subtle Brass Auditor Glasses Rim Hint */}
                  {mascotPrivacyShield ? (
                    <>
                      <path
                        d="M 92 74 Q 100 67 108 74"
                        fill="none"
                        stroke="#34d399"
                        strokeWidth="3.5"
                        strokeLinecap="round"
                      />
                      <path
                        d="M 132 74 Q 140 67 148 74"
                        fill="none"
                        stroke="#34d399"
                        strokeWidth="3.5"
                        strokeLinecap="round"
                      />
                    </>
                  ) : (
                    <>
                      {/* Delicate spectacles bridge */}
                      <line
                        x1="110"
                        y1="72"
                        x2="130"
                        y2="72"
                        stroke={lampOn ? 'rgba(252,211,77,0.45)' : 'rgba(100,116,139,0.35)'}
                        strokeWidth="1.5"
                      />
                      <g
                        style={{
                          transform: `translateX(${eyeShiftX}px) scaleY(${isBlinking ? 0.12 : 1})`,
                          transformOrigin: '100px 73px',
                          transition: 'transform 140ms ease-out',
                        }}
                      >
                        <circle
                          cx="100"
                          cy="73"
                          r="11.5"
                          fill="none"
                          stroke={lampOn ? 'rgba(252,211,77,0.42)' : 'rgba(100,116,139,0.28)'}
                          strokeWidth="1.4"
                        />
                        <rect
                          x="92"
                          y="65"
                          width="16"
                          height="16"
                          rx="8"
                          fill={lampOn ? '#34d399' : '#64748b'}
                        />
                        <circle cx="97" cy="70" r="2.8" fill="#ecfdf5" opacity={lampOn ? 0.9 : 0.35} />
                      </g>
                      <g
                        style={{
                          transform: `translateX(${eyeShiftX}px) scaleY(${isBlinking ? 0.12 : 1})`,
                          transformOrigin: '140px 73px',
                          transition: 'transform 140ms ease-out',
                        }}
                      >
                        <circle
                          cx="140"
                          cy="73"
                          r="11.5"
                          fill="none"
                          stroke={lampOn ? 'rgba(252,211,77,0.42)' : 'rgba(100,116,139,0.28)'}
                          strokeWidth="1.4"
                        />
                        <rect
                          x="132"
                          y="65"
                          width="16"
                          height="16"
                          rx="8"
                          fill={lampOn ? '#34d399' : '#64748b'}
                        />
                        <circle cx="137" cy="70" r="2.8" fill="#ecfdf5" opacity={lampOn ? 0.9 : 0.35} />
                      </g>
                    </>
                  )}

                  {/* Friendly Smile Arc */}
                  <path
                    d="M 108 89 Q 120 97 132 89"
                    fill="none"
                    stroke={lampOn ? '#6ee7b7' : '#64748b'}
                    strokeWidth="2.8"
                    strokeLinecap="round"
                    opacity={lampOn ? 0.9 : 0.45}
                  />
                </g>

                {/* Neck Link */}
                <rect x="107" y="116" width="26" height="10" rx="4" fill="#0f172a" stroke="#334155" strokeWidth="1.5" />

                {/* Executive Jacket / Torso Body */}
                <rect
                  x="74"
                  y="124"
                  width="92"
                  height="70"
                  rx="22"
                  fill="url(#botChassis)"
                  stroke={lampOn ? '#34d399' : '#475569'}
                  strokeOpacity={lampOn ? '0.45' : '0.35'}
                  strokeWidth="2"
                />

                {/* Lapel Collar & Tie Hint */}
                <path
                  d="M 106 124 L 120 137 L 134 124"
                  fill="none"
                  stroke={lampOn ? '#fcd34d' : '#64748b'}
                  strokeOpacity="0.6"
                  strokeWidth="1.8"
                  strokeLinejoin="round"
                />

                {/* Accounting Balance Scale Chest Emblem */}
                <rect
                  x="98"
                  y="142"
                  width="44"
                  height="34"
                  rx="9"
                  fill="#020617"
                  stroke="#10b981"
                  strokeOpacity="0.55"
                  strokeWidth="1.6"
                />
                {/* Balance Scale Icon Inside Chest Plate */}
                <line
                  x1="120"
                  y1="149"
                  x2="120"
                  y2="169"
                  stroke={lampOn ? '#34d399' : '#64748b'}
                  strokeWidth="2"
                  strokeLinecap="round"
                />
                <line
                  x1="108"
                  y1="153"
                  x2="132"
                  y2="153"
                  stroke={lampOn ? '#fcd34d' : '#64748b'}
                  strokeWidth="2"
                  strokeLinecap="round"
                />
                <path
                  d="M 105 162 Q 109 166 113 162 Z"
                  fill={lampOn ? '#34d399' : '#475569'}
                />
                <path
                  d="M 127 162 Q 131 166 135 162 Z"
                  fill={lampOn ? '#34d399' : '#475569'}
                />
                <line
                  x1="114"
                  y1="169"
                  x2="126"
                  y2="169"
                  stroke={lampOn ? '#34d399' : '#64748b'}
                  strokeWidth="2"
                  strokeLinecap="round"
                />

                {/* Left & Right Articulated Arms */}
                <rect
                  x="48"
                  y="132"
                  width="18"
                  height="46"
                  rx="9"
                  fill="url(#botChassis)"
                  stroke={lampOn ? '#34d399' : '#475569'}
                  strokeOpacity="0.4"
                  strokeWidth="2"
                  style={{
                    transform: mascotPrivacyShield ? 'translate(14px, -44px) rotate(24deg)' : 'rotate(6deg)',
                    transformOrigin: '57px 140px',
                    transition: 'transform 320ms cubic-bezier(0.16, 1, 0.3, 1)',
                  }}
                />
                <rect
                  x="174"
                  y="132"
                  width="18"
                  height="46"
                  rx="9"
                  fill="url(#botChassis)"
                  stroke={lampOn ? '#34d399' : '#475569'}
                  strokeOpacity="0.4"
                  strokeWidth="2"
                  style={{
                    transform: mascotPrivacyShield ? 'translate(-14px, -44px) rotate(-24deg)' : 'rotate(-6deg)',
                    transformOrigin: '183px 140px',
                    transition: 'transform 320ms cubic-bezier(0.16, 1, 0.3, 1)',
                  }}
                />

                {/* Floating Translucent Financial Audit Ledger Tablet at Desk Base */}
                <g opacity={lampOn ? 1 : 0.45}>
                  <rect
                    x="44"
                    y="196"
                    width="152"
                    height="34"
                    rx="10"
                    fill="url(#ledgerGlass)"
                    stroke={lampOn ? '#34d399' : '#475569'}
                    strokeOpacity="0.5"
                    strokeWidth="1.5"
                  />
                  {/* Mini Ledger Columns & Bar Indicators */}
                  <rect x="56" y="206" width="38" height="4" rx="2" fill="#a7f3d0" opacity="0.7" />
                  <rect x="56" y="215" width="52" height="4" rx="2" fill="#34d399" opacity="0.45" />
                  <rect x="128" y="214" width="6" height="8" rx="1.5" fill="#10b981" />
                  <rect x="138" y="210" width="6" height="12" rx="1.5" fill="#34d399" />
                  <rect x="148" y="205" width="6" height="17" rx="1.5" fill="#fcd34d" />
                  {/* Audit Verified Check */}
                  <circle cx="174" cy="213" r="8" fill="rgba(16,185,129,0.22)" stroke="#34d399" strokeWidth="1.2" />
                  <path d="M 170 213 L 173 216 L 178 210" fill="none" stroke="#6ee7b7" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                </g>
              </svg>
            </div>

            {/* Soft Green Glow Ellipse Beneath Mascot */}
            <div
              aria-hidden="true"
              className="w-44 sm:w-52 h-6 rounded-full blur-md transition-all duration-500 -mt-2"
              style={{
                background: lampOn
                  ? 'radial-gradient(ellipse, rgba(16,185,129,0.52) 0%, rgba(16,185,129,0.12) 60%, transparent 80%)'
                  : 'radial-gradient(ellipse, rgba(15,23,42,0.5) 0%, transparent 75%)',
              }}
            />
          </div>

          {/* Accounting Practice Controls Summary */}
          <div className="relative z-20 hidden lg:grid grid-cols-2 gap-4 border-t border-emerald-500/15 pt-4 text-xs text-slate-300/80">
            <div>
              <div className="font-semibold text-emerald-200">Statutory Practice Controls</div>
              <div className="mt-0.5 text-slate-400">
                Partner sign-off, disbursement verification &amp; working papers
              </div>
            </div>
            <div>
              <div className="font-semibold text-emerald-200">60-Min Session Guard</div>
              <div className="mt-0.5 text-slate-400">
                Immutable audit trail &amp; automatic inactivity protection
              </div>
            </div>
          </div>
        </div>

        {/* RIGHT SECTION: Unified Login Form / First-Run Setup */}
        <div className="lg:col-span-6 p-5 sm:p-10 lg:p-12 flex flex-col justify-center bg-slate-950/35">
          {needsSetup ? (
            <div>
              <div className="flex items-center gap-2.5 text-emerald-400">
                <ShieldCheck className="w-5 h-5" />
                <h1 className="text-2xl font-bold text-white tracking-tight">
                  Initial Organization Setup
                </h1>
              </div>
              <p className="mt-2 text-sm text-slate-300 leading-relaxed">
                Set secure initial passwords for the Principal, Tech Advisor Super Administrator,
                and seeded staff accounts. Passwords are hashed server-side and this setup locks
                permanently upon completion.
              </p>

              {error && (
                <div
                  role="alert"
                  className="mt-4 p-3 text-xs font-medium text-rose-200 bg-rose-950/60 border border-rose-500/40 rounded-xl"
                >
                  {error}
                </div>
              )}

              <form onSubmit={handleBootstrap} className="mt-6 space-y-4">
                <div>
                  <label
                    htmlFor="setup-principal-pw"
                    className="block text-xs font-medium text-slate-300 mb-1.5"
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
                    className="w-full px-3.5 py-3 text-sm text-white placeholder:text-slate-500 bg-white/[0.04] border border-white/15 rounded-xl focus:outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-500/25 transition-all"
                  />
                </div>

                <div>
                  <label
                    htmlFor="setup-tech-pw"
                    className="block text-xs font-medium text-slate-300 mb-1.5"
                  >
                    Tech Advisor Super Admin Password (Amanuealhailu@gmail.com)
                  </label>
                  <input
                    id="setup-tech-pw"
                    type="password"
                    required
                    minLength={8}
                    value={techAdvisorPassword}
                    onChange={(e) => setTechAdvisorPassword(e.target.value)}
                    placeholder="Distinct password, minimum 8 characters"
                    className="w-full px-3.5 py-3 text-sm text-white placeholder:text-slate-500 bg-white/[0.04] border border-white/15 rounded-xl focus:outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-500/25 transition-all"
                  />
                </div>

                <div>
                  <label
                    htmlFor="setup-staff-pw"
                    className="block text-xs font-medium text-slate-300 mb-1.5"
                  >
                    Initial Receptionist &amp; Employee Password
                  </label>
                  <input
                    id="setup-staff-pw"
                    type="password"
                    required
                    minLength={8}
                    value={staffPassword}
                    onChange={(e) => setStaffPassword(e.target.value)}
                    placeholder="Applies to initial seeded staff accounts"
                    className="w-full px-3.5 py-3 text-sm text-white placeholder:text-slate-500 bg-white/[0.04] border border-white/15 rounded-xl focus:outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-500/25 transition-all"
                  />
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full min-h-[48px] py-3 px-5 text-sm font-semibold text-slate-950 bg-gradient-to-r from-emerald-400 to-teal-300 hover:from-emerald-300 hover:to-teal-200 disabled:opacity-60 rounded-xl shadow-[0_0_26px_rgba(16,185,129,0.35)] transition-all inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  {loading ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Provisioning Accounts...</span>
                    </>
                  ) : (
                    <>
                      <span>Complete Initial Setup</span>
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>
              </form>
            </div>
          ) : (
            <div className="w-full max-w-md mx-auto">
              <div>
                <div className="text-xs font-medium text-emerald-300/90 mb-1.5">
                  Client Assurance · Internal Practice Portal
                </div>
                <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-white">
                  Welcome <span className="text-emerald-400">Back.</span>
                </h1>
                <p className="mt-2 text-sm text-slate-300">
                  Pull the cord to illuminate your path.
                </p>
                <p className="mt-1 text-xs text-slate-400">
                  Authorized gateway for Managing Partner, Treasury, Audit Teams &amp; Systems
                </p>
              </div>

              {backendUnavailable && (
                <div
                  role="status"
                  className="mt-5 p-3.5 text-xs text-amber-200 bg-amber-950/50 border border-amber-500/35 rounded-xl flex items-start gap-2.5"
                >
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-semibold text-amber-100">
                      Authentication Server Unreachable
                    </div>
                    <div className="mt-0.5 text-amber-200/85 leading-relaxed">
                      Static hosting serves the interface only. Connect your running Express API server via{' '}
                      <span className="font-mono text-amber-100">VITE_API_BASE_URL</span> to sign in.
                    </div>
                  </div>
                </div>
              )}

              {sessionNotice && !error && (
                <div
                  role="status"
                  className="mt-4 p-3 text-xs font-medium text-emerald-100 bg-emerald-950/60 border border-emerald-500/35 rounded-xl"
                >
                  {sessionNotice}
                </div>
              )}

              {error && (
                <div
                  role="alert"
                  className="mt-4 p-3.5 text-xs font-medium text-rose-200 bg-rose-950/65 border border-rose-500/40 rounded-xl"
                >
                  {error}
                </div>
              )}

              <form onSubmit={handleLogin} className="mt-7 space-y-5">
                <div>
                  <label
                    htmlFor="login-identifier"
                    className="block text-xs font-medium text-slate-300 mb-2"
                  >
                    Username or Work Email
                  </label>
                  <div className="relative">
                    <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="login-identifier"
                      type="text"
                      required
                      autoComplete="username"
                      value={identifier}
                      onChange={(e) => setIdentifier(e.target.value)}
                      onFocus={() => setFocusedField('identifier')}
                      onBlur={() => setFocusedField('none')}
                      placeholder="Username or work email"
                      className="w-full min-h-[46px] pl-10 pr-4 py-2.5 text-sm text-white placeholder:text-slate-500 bg-white/[0.045] border border-white/15 rounded-xl focus:outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-500/30 focus:bg-white/[0.07] transition-all"
                    />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <label
                      htmlFor="login-password"
                      className="block text-xs font-medium text-slate-300"
                    >
                      Password
                    </label>
                    <button
                      type="button"
                      onClick={() => setShowForgotInfo((v) => !v)}
                      className="text-xs font-medium text-emerald-400 hover:text-emerald-300 transition-colors inline-flex items-center gap-1 cursor-pointer"
                    >
                      <HelpCircle className="w-3.5 h-3.5" />
                      <span>Forgot password?</span>
                    </button>
                  </div>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="login-password"
                      type={showPass ? 'text' : 'password'}
                      required
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      onFocus={() => setFocusedField('password')}
                      onBlur={() => setFocusedField('none')}
                      placeholder="Enter your password"
                      className="w-full min-h-[46px] pl-10 pr-12 py-2.5 text-sm text-white placeholder:text-slate-500 bg-white/[0.045] border border-white/15 rounded-xl focus:outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-500/30 focus:bg-white/[0.07] transition-all"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPass((v) => !v)}
                      aria-label={showPass ? 'Hide password' : 'Show password'}
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 min-w-[40px] min-h-[40px] flex items-center justify-center text-slate-400 hover:text-emerald-300 rounded-lg transition-colors cursor-pointer"
                    >
                      {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                {showForgotInfo && (
                  <div className="p-3.5 rounded-xl bg-white/[0.04] border border-emerald-500/25 text-xs text-slate-300 leading-relaxed">
                    <div className="font-semibold text-emerald-300">
                      Password Reset Policy
                    </div>
                    <p className="mt-1 text-slate-400">
                      For statutory audit security, password resets must be authorized by the
                      Principal or Tech Advisor in the Employees directory. Once signed in, you can
                      update your password anytime under Account Settings.
                    </p>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full min-h-[48px] py-3 px-5 text-sm font-semibold tracking-wide text-slate-950 bg-gradient-to-r from-emerald-400 via-emerald-400 to-teal-300 hover:from-emerald-300 hover:to-teal-200 disabled:opacity-60 rounded-xl shadow-[0_0_28px_rgba(16,185,129,0.4)] hover:shadow-[0_0_38px_rgba(52,211,153,0.6)] active:scale-[0.99] transition-all inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  {loading ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>VERIFYING CREDENTIALS...</span>
                    </>
                  ) : (
                    <>
                      <span>SIGN IN</span>
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>
              </form>

              {/* Standard Practice Directory Quick-Fill (Username only — no credentials stored) */}
              <div className="mt-7 pt-5 border-t border-white/10">
                <div className="text-xs text-slate-400 mb-2.5">
                  Practice directory quick-fill (username only)
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {[
                    { label: 'Managing Partner', uname: 'Tibebe_M' },
                    { label: 'Treasury Desk', uname: 'Selamawit_B' },
                    { label: 'Senior Auditor', uname: 'Dawit_H' },
                  ].map((acct) => (
                    <button
                      key={acct.uname}
                      type="button"
                      onClick={() => setIdentifier(acct.uname)}
                      className="text-left px-3 py-2 min-h-[44px] bg-white/[0.03] border border-white/10 rounded-xl hover:border-emerald-400/45 hover:bg-emerald-500/10 transition-colors cursor-pointer"
                    >
                      <div className="text-xs font-semibold text-slate-200">{acct.label}</div>
                      <div className="text-[11px] font-mono text-emerald-300/80 truncate">
                        {acct.uname}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
