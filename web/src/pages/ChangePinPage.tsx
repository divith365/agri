import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { isValidPin, ROLE_HOME_PATH } from '@agri/shared';
import { AlertTriangle, KeyRound } from 'lucide-react';
import { useAuth } from '../auth/AuthContext';
import { api, ApiError } from '../lib/api';

export function ChangePinPage() {
  const { user, setUser } = useAuth();
  const navigate = useNavigate();

  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!user) return null;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);

    if (!isValidPin(currentPin) || !isValidPin(newPin)) {
      setError('Both current and new PINs must be exactly 6 digits.');
      return;
    }
    if (newPin !== confirmPin) {
      setError('New PIN and confirmation do not match.');
      return;
    }
    if (newPin === currentPin) {
      setError('New PIN must be different from the current PIN.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.auth.changePin(currentPin, newPin);
      setUser(res.user);
      navigate(ROLE_HOME_PATH[res.user.role], { replace: true });
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Failed to update PIN.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="mx-auto max-w-md pt-6">
      <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
        <div className="mb-4 flex items-center gap-2 border-b border-slate-100 pb-3">
          <KeyRound className="h-5 w-5 text-emerald-700" />
          <h1 className="text-lg font-semibold text-slate-900">Change 6-Digit PIN</h1>
        </div>

        {user.mustChangePin && (
          <div className="mb-4 flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <span>
              You signed in with an initial or reset PIN. Set a new personal 6-digit PIN before
              continuing.
            </span>
          </div>
        )}

        {error && (
          <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700">
            {error}
          </div>
        )}

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          <div>
            <label htmlFor="currentPin" className="block text-sm font-medium text-slate-700">
              Current PIN
            </label>
            <input
              id="currentPin"
              type="password"
              inputMode="numeric"
              maxLength={6}
              value={currentPin}
              onChange={(e) => setCurrentPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
              className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm tracking-widest focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
              required
            />
          </div>

          <div>
            <label htmlFor="newPin" className="block text-sm font-medium text-slate-700">
              New 6-Digit PIN
            </label>
            <input
              id="newPin"
              type="password"
              inputMode="numeric"
              maxLength={6}
              value={newPin}
              onChange={(e) => setNewPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
              className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm tracking-widest focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
              required
            />
          </div>

          <div>
            <label htmlFor="confirmPin" className="block text-sm font-medium text-slate-700">
              Confirm New PIN
            </label>
            <input
              id="confirmPin"
              type="password"
              inputMode="numeric"
              maxLength={6}
              value={confirmPin}
              onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
              className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm tracking-widest focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
              required
            />
          </div>

          <div className="flex items-center gap-3 pt-1">
            <button
              type="submit"
              disabled={submitting}
              className="flex-1 rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-60"
            >
              {submitting ? 'Updating...' : 'Update PIN'}
            </button>
            {!user.mustChangePin && (
              <Link
                to={ROLE_HOME_PATH[user.role]}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </Link>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}
