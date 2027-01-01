import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { isValidMobile, isValidPin, ROLE_HOME_PATH } from '@agri/shared';
import { LockKeyhole, ShieldCheck } from 'lucide-react';
import { useAuth } from '../auth/AuthContext';
import { api, ApiError } from '../lib/api';

export function LoginPage() {
  const navigate = useNavigate();
  const { setUser } = useAuth();
  const [mobile, setMobile] = useState('');
  const [pin, setPin] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);

    if (!isValidMobile(mobile)) {
      setError('Enter a valid 10-digit mobile number.');
      return;
    }
    if (!isValidPin(pin)) {
      setError('PIN must be exactly 6 digits.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.auth.login(mobile, pin);
      setUser(res.user);
      if (res.user.mustChangePin) {
        navigate('/change-pin', { replace: true });
      } else {
        navigate(ROLE_HOME_PATH[res.user.role], { replace: true });
      }
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Unable to sign in. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col justify-center bg-slate-100 px-4 py-12">
      <div className="mx-auto w-full max-w-md">
        <div className="mb-6 text-center">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-emerald-700 text-white shadow-sm">
            <ShieldCheck className="h-7 w-7" />
          </div>
          <h1 className="text-xl font-bold text-slate-900">UAS Dharwad</h1>
          <p className="mt-1 text-sm text-slate-600">Online Answer Sheet Valuation Portal</p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="mb-5 flex items-center gap-2 border-b border-slate-100 pb-3">
            <LockKeyhole className="h-4 w-4 text-emerald-700" />
            <h2 className="text-base font-semibold text-slate-900">Sign in with Mobile & PIN</h2>
          </div>

          {error && (
            <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700">
              {error}
            </div>
          )}

          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
            <div>
              <label htmlFor="mobile" className="block text-sm font-medium text-slate-700">
                Mobile Number
              </label>
              <input
                id="mobile"
                type="tel"
                inputMode="numeric"
                maxLength={10}
                autoComplete="username"
                placeholder="10-digit mobile number"
                value={mobile}
                onChange={(e) => setMobile(e.target.value.replace(/\D/g, '').slice(0, 10))}
                className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm shadow-xs focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                required
              />
            </div>

            <div>
              <label htmlFor="pin" className="block text-sm font-medium text-slate-700">
                6-Digit PIN
              </label>
              <input
                id="pin"
                type="password"
                inputMode="numeric"
                maxLength={6}
                autoComplete="current-password"
                placeholder="••••••"
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm tracking-widest shadow-xs focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                required
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full rounded-lg bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {submitting ? 'Signing in...' : 'Sign In'}
            </button>
          </form>

          <p className="mt-4 text-xs text-slate-500">
            Accounts lock automatically after 5 failed attempts. Contact the moderator to unlock or
            reset your PIN.
          </p>
        </div>
      </div>
    </div>
  );
}
