import React, { useState } from 'react';
import { Compass, ShieldCheck, Waves } from 'lucide-react';
import { DEFAULT_LAUNCH_LOCATIONS } from '../../shared/domain';
import { api, setAuthToken } from '../lib/api';

interface AuthViewProps {
  inviteRequired: boolean;
  onAuthenticated: () => void;
}

export const AuthView: React.FC<AuthViewProps> = ({
  inviteRequired,
  onAuthenticated,
}) => {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [defaultLaunchId, setDefaultLaunchId] = useState('bendoran');
  const [inviteCode, setInviteCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (mode === 'login') {
        const res = await api.login({ email, password });
        await setAuthToken(res.token);
      } else {
        const res = await api.register({
          email,
          password,
          name,
          phone,
          defaultLaunchId,
          inviteCode: inviteCode || undefined,
        });
        await setAuthToken(res.token);
      }
      onAuthenticated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col justify-center px-4 py-10">
      <div className="max-w-md w-full mx-auto">
        <div className="flex items-center gap-3 mb-6">
          <div className="w-12 h-12 rounded-2xl bg-sky-600 flex items-center justify-center shadow-lg shadow-sky-900/50">
            <Waves className="w-7 h-7 text-white" />
          </div>
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-white">
              Mull PaddleSafe
            </h1>
            <p className="text-xs text-sky-300 font-medium">
              Kayak Float Plan, Live GPS & +30m Overdue Safety System
            </p>
          </div>
        </div>

        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 shadow-2xl">
          <div className="grid grid-cols-2 gap-1 p-1 bg-slate-950 rounded-xl mb-6 border border-slate-800">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError(null);
              }}
              className={`py-2.5 text-sm font-semibold rounded-lg transition ${
                mode === 'login'
                  ? 'bg-sky-600 text-white shadow'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('register');
                setError(null);
              }}
              className={`py-2.5 text-sm font-semibold rounded-lg transition ${
                mode === 'register'
                  ? 'bg-sky-600 text-white shadow'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Create Account
            </button>
          </div>

          {error && (
            <div className="mb-4 p-3 rounded-xl bg-red-950/70 border border-red-700 text-red-200 text-sm">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'register' && (
              <>
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-slate-400 mb-1">
                    Your Name (shown to safety contact)
                  </label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Sam Lloyd"
                    className="w-full px-4 py-3 rounded-xl bg-slate-950 border border-slate-700 text-white focus:border-sky-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-slate-400 mb-1">
                    Your Mobile Number (for pre-alert self-warnings & Coastguard card)
                  </label>
                  <input
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+447700900123"
                    className="w-full px-4 py-3 rounded-xl bg-slate-950 border border-slate-700 text-white focus:border-sky-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-slate-400 mb-1">
                    Usual Launch Spot
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    {DEFAULT_LAUNCH_LOCATIONS.map((loc) => (
                      <button
                        key={loc.id}
                        type="button"
                        onClick={() => setDefaultLaunchId(loc.id)}
                        className={`py-2.5 px-2 rounded-xl text-xs font-bold border transition ${
                          defaultLaunchId === loc.id
                            ? 'bg-sky-600/20 border-sky-400 text-sky-200'
                            : 'bg-slate-950 border-slate-800 text-slate-400'
                        }`}
                      >
                        {loc.name}
                      </button>
                    ))}
                  </div>
                </div>

                {inviteRequired && (
                  <div>
                    <label className="block text-xs font-semibold uppercase tracking-wider text-slate-400 mb-1">
                      Club / Family Invite Code
                    </label>
                    <input
                      type="text"
                      required
                      value={inviteCode}
                      onChange={(e) => setInviteCode(e.target.value)}
                      className="w-full px-4 py-3 rounded-xl bg-slate-950 border border-slate-700 text-white focus:border-sky-500 focus:outline-none"
                    />
                  </div>
                )}
              </>
            )}

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-400 mb-1">
                Email Address
              </label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full px-4 py-3 rounded-xl bg-slate-950 border border-slate-700 text-white focus:border-sky-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-400 mb-1">
                Password
              </label>
              <input
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full px-4 py-3 rounded-xl bg-slate-950 border border-slate-700 text-white focus:border-sky-500 focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={busy}
              className="w-full py-3.5 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-slate-950 font-bold text-base shadow-lg shadow-sky-900/40 transition"
            >
              {busy
                ? 'Please wait…'
                : mode === 'login'
                ? 'Log In to PaddleSafe'
                : 'Create Paddler Account'}
            </button>
          </form>
        </div>

        <div className="mt-6 grid grid-cols-2 gap-3 text-xs text-slate-400">
          <div className="bg-slate-900/60 border border-slate-800/80 rounded-2xl p-3 flex items-start gap-2.5">
            <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            <span>
              Server-side timers fire at <strong>ETA + 30m</strong> even if your phone loses signal or battery at sea.
            </span>
          </div>
          <div className="bg-slate-900/60 border border-slate-800/80 rounded-2xl p-3 flex items-start gap-2.5">
            <Compass className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
            <span>
              RYA SafeTrx parity: Ross of Mull presets, live GPS trail, kayak profile & Coastguard DDM card.
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
