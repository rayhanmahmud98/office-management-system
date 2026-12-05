import React, { useState } from 'react';
import { AlertTriangle, Globe, Lock, Mail, MapPin, Phone, ShieldCheck } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { BrandLogo } from '../components/BrandLogo';

export function LoginPage() {
  const { initialized, databaseReady, databaseError, tenant, login, setupWorkspace } = useAuth();
  const [email, setEmail] = useState('admin@itsolutionandservice.com');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (password.length < 8) {
      setError('Workspace password must be at least 8 characters.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setSubmitting(true);
    try {
      await setupWorkspace(password);
    } catch (err: any) {
      setError(err.message || 'Failed to initialize workspace.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!email.trim() || !password) {
      setError('Please enter your email and password.');
      return;
    }
    setSubmitting(true);
    try {
      await login(email.trim(), password);
    } catch (err: any) {
      setError(err.message || 'Invalid credentials.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F3F4F6] flex flex-col lg:flex-row">
      {/* Left Brand Identity Panel */}
      <div className="lg:w-[44%] bg-[#111827] text-white p-8 sm:p-12 flex flex-col justify-between">
        <div>
          <div className="flex items-center gap-3.5">
            <BrandLogo logoPath={tenant?.logoPath} size="lg" />
            <div>
              <p className="text-xs font-semibold tracking-widest text-[#B8AD89] uppercase">
                {tenant?.name || 'IT SOLUTION & SERVICE'}
              </p>
              <h1 className="text-2xl font-display font-bold text-white tracking-tight">
                LEADFLOW CRM
              </h1>
            </div>
          </div>

          <div className="mt-8 pt-8 border-t border-white/10">
            <p className="text-xs tracking-[0.16em] text-[#B8AD89] font-semibold uppercase">
              {tenant?.tagline || 'YOUR GROWTH, OUR MISSION'}
            </p>
            <h2 className="mt-3 text-3xl font-display font-bold leading-tight text-white">
              Enterprise CRM, Proof Verification &amp; Workforce Operations Platform
            </h2>
            <p className="mt-4 text-sm text-slate-300 leading-relaxed max-w-md">
              Built for IT Solution &amp; Service to manage client leads, sales pipelines, Proofly
              task execution, proof verification workflows, daily attendance, and team KPIs.
            </p>
          </div>
        </div>

        <div className="mt-10 pt-6 border-t border-white/10 space-y-2.5 text-xs text-slate-300">
          <p className="font-semibold text-[#F5F2E8]">
            {tenant?.founderName || 'Saiful Islam'} · Founder &amp; CEO
          </p>
          <p className="flex items-center gap-2">
            <Phone className="w-3.5 h-3.5 text-[#079FE0]" />
            <span>+880 1869-183702 · +880 1888-022808</span>
          </p>
          <p className="flex items-center gap-2">
            <Mail className="w-3.5 h-3.5 text-[#079FE0]" />
            <span>itssinfobd@gmail.com</span>
          </p>
          <p className="flex items-center gap-2">
            <Globe className="w-3.5 h-3.5 text-[#079FE0]" />
            <span>itsolutionandservice.com</span>
          </p>
          <p className="flex items-start gap-2">
            <MapPin className="w-3.5 h-3.5 text-[#079FE0] shrink-0 mt-0.5" />
            <span>
              Shah Niketan, 2nd Floor, Opposite Hotel Peninsula, G.E.C. Circle, Chattogram 4000,
              Bangladesh.
            </span>
          </p>
        </div>
      </div>

      {/* Right Auth Form Panel */}
      <div className="flex-1 flex items-center justify-center p-6 sm:p-12">
        <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-6 sm:p-8 shadow-xs">
          <div className="mb-6">
            <span className="inline-block px-2.5 py-1 rounded bg-[#F5F2E8] text-[#111827] border border-[#B8AD89]/40 text-xs font-medium">
              PostgreSQL · LeadFlow CRM + Proofly
            </span>
            <h2 className="mt-3 text-xl font-display font-bold text-[#111827]">
              {!databaseReady
                ? 'PostgreSQL Connection Required'
                : initialized
                ? 'Sign in to LeadFlow CRM'
                : 'Initial Workspace Setup'}
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              {!databaseReady
                ? 'Configure your PostgreSQL DATABASE_URL environment variable and run database migrations to activate authentication.'
                : initialized
                ? 'Authenticate with your IT Solution & Service team credentials.'
                : 'Claim the Admin workspace password to activate your PostgreSQL CRM database and team accounts.'}
            </p>
          </div>

          {!databaseReady && (
            <div
              role="alert"
              className="mb-4 p-3.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-1.5"
            >
              <div className="flex items-center gap-2 font-semibold">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                <span>PostgreSQL is not configured or unreachable</span>
              </div>
              <p className="text-amber-800 leading-relaxed">
                {databaseError || 'Set DATABASE_URL in your environment, run `npm run db:migrate`, and restart the server.'}
              </p>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="mb-4 px-3.5 py-2.5 rounded-lg bg-rose-50 border border-rose-200 text-xs font-medium text-rose-700"
            >
              {error}
            </div>
          )}

          {!initialized ? (
            <form onSubmit={handleSetup} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="setup-email">
                  Admin Account
                </label>
                <input
                  id="setup-email"
                  type="email"
                  value="admin@itsolutionandservice.com"
                  disabled
                  className="w-full px-3.5 py-2.5 rounded-lg bg-slate-100 border border-slate-200 text-sm text-slate-600"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="setup-pass">
                  Set Workspace Password (min 8 characters)
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    id="setup-pass"
                    type="password"
                    required
                    minLength={8}
                    disabled={!databaseReady}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Choose a strong password"
                    className="w-full pl-9 pr-3.5 py-2.5 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm focus:outline-none focus:bg-white focus:border-[#079FE0] disabled:opacity-60"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="setup-confirm">
                  Confirm Password
                </label>
                <div className="relative">
                  <ShieldCheck className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    id="setup-confirm"
                    type="password"
                    required
                    minLength={8}
                    disabled={!databaseReady}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter password"
                    className="w-full pl-9 pr-3.5 py-2.5 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm focus:outline-none focus:bg-white focus:border-[#079FE0] disabled:opacity-60"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting || !databaseReady}
                className="w-full py-2.5 px-4 rounded-lg bg-[#079FE0] hover:bg-[#0689C2] text-white text-sm font-semibold transition-colors disabled:opacity-60 cursor-pointer"
              >
                {submitting ? 'Initializing Workspace...' : 'Claim Admin & Launch CRM'}
              </button>
              <p className="text-[11px] text-slate-500 leading-relaxed">
                This one-time setup hashes your chosen password with scrypt and applies it to the
                initial accounts so your team can sign in securely.
              </p>
            </form>
          ) : (
            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="login-email">
                  Email Address
                </label>
                <input
                  id="login-email"
                  type="email"
                  required
                  disabled={!databaseReady}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm focus:outline-none focus:bg-white focus:border-[#079FE0] disabled:opacity-60"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="login-password">
                  Password
                </label>
                <input
                  id="login-password"
                  type="password"
                  required
                  disabled={!databaseReady}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your password"
                  className="w-full px-3.5 py-2.5 rounded-lg bg-[#F3F4F6] border border-slate-200 text-sm focus:outline-none focus:bg-white focus:border-[#079FE0] disabled:opacity-60"
                />
              </div>

              <button
                type="submit"
                disabled={submitting || !databaseReady}
                className="w-full py-2.5 px-4 rounded-lg bg-[#079FE0] hover:bg-[#0689C2] text-white text-sm font-semibold transition-colors disabled:opacity-60 cursor-pointer"
              >
                {submitting ? 'Signing in...' : 'Sign In'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
