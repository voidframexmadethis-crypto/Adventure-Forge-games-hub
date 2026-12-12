import {useState} from 'react';
import type {FormEvent} from 'react';
import {AlertCircle, ArrowLeft, KeyRound, Lock, Sparkles} from 'lucide-react';
import {openOwnerStudioWithName, type StudioSessionPayload} from '../lib/localAuth.ts';

export type {StudioSessionPayload};

interface OwnerLoginPageProps {
  sessionNotice: string | null;
  onLoginSuccess: (session: StudioSessionPayload) => Promise<void> | void;
  onBackToStorefront: () => void;
}

export function OwnerLoginPage({
  sessionNotice,
  onLoginSuccess,
  onBackToStorefront,
}: OwnerLoginPageProps) {
  const [ownerName, setOwnerName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!ownerName.trim()) {
      setError('Enter your name to open Owner Studio.');
      return;
    }
    setBusy(true);
    try {
      const session = await openOwnerStudioWithName(ownerName.trim());
      await onLoginSuccess(session);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open Owner Studio.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-md mx-auto py-6 sm:py-12 px-4 sm:px-0 space-y-6">
      <button
        type="button"
        onClick={onBackToStorefront}
        className="min-h-[44px] inline-flex items-center gap-2 text-sm font-medium text-zinc-400 hover:text-white transition-colors cursor-pointer"
      >
        <ArrowLeft className="w-4 h-4 shrink-0" />
        <span>Return to Storefront</span>
      </button>

      <div>
        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full border border-amber-400/35 bg-amber-400/10 text-xs font-semibold text-amber-300 mb-3">
          <Sparkles className="w-3.5 h-3.5 shrink-0" />
          <span>Owner Studio Portal</span>
        </div>
        <h1 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-white">
          Owner Studio
        </h1>
        <p className="mt-2 text-sm text-zinc-400 leading-relaxed">
          Type your name and open your studio. No email and no password.
        </p>
      </div>

      {sessionNotice && (
        <div
          role="status"
          className="rounded-2xl border border-amber-400/35 bg-amber-500/10 p-4 text-xs sm:text-sm text-amber-200"
        >
          {sessionNotice}
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-2xl border border-rose-500/40 bg-rose-500/10 p-4 text-xs sm:text-sm text-rose-200 flex items-start gap-2.5"
        >
          <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      <section className="obsidian-surface rounded-3xl border border-amber-400/30 p-6 space-y-5">
        <div className="flex items-center gap-2">
          <Lock className="w-4 h-4 text-amber-300 shrink-0" />
          <h2 className="font-display text-lg font-bold text-white">Your name</h2>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="owner-name" className="block text-xs font-medium text-zinc-300 mb-1">
              Owner name
            </label>
            <input
              id="owner-name"
              type="text"
              required
              maxLength={60}
              autoComplete="name"
              value={ownerName}
              onChange={(e) => setOwnerName(e.target.value)}
              placeholder="Your name"
              className="w-full min-h-[46px] rounded-xl border border-amber-400/40 bg-[#07080A] px-4 text-base sm:text-sm text-white focus:outline-none focus:border-amber-400"
            />
          </div>

          <button
            type="submit"
            disabled={busy}
            className="w-full min-h-[50px] rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-60 text-[#07080A] font-extrabold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer shadow-lg"
          >
            <KeyRound className="w-4 h-4 shrink-0" />
            <span>{busy ? 'Opening...' : 'Enter Owner Studio'}</span>
          </button>
        </form>

        <p className="text-[11px] text-zinc-500 leading-relaxed">
          This opens your studio on this device and keeps you signed in for 30 days.
          Anyone with this link can enter, so keep it to yourself.
        </p>
      </section>
    </div>
  );
}
