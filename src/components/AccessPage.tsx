import {useState} from 'react';
import {motion} from 'motion/react';
import {
  AlertCircle,
  ArrowRight,
  Download,
  ExternalLink,
  Loader2,
  Lock,
  MonitorSmartphone,
  Receipt,
  ShieldCheck,
} from 'lucide-react';
import {DELIVERY_TYPE_LABELS, type AppDeliveryType, type GameDeviceSupport} from '../../shared/types.ts';

interface DeliveryApp {
  id: string;
  slug: string;
  title: string;
  category: string;
  deliveryType?: AppDeliveryType;
  launchUrl: string;
  installNotes: string;
  downloadUrl: string;
  downloadPackageName: string;
  downloadFormatLabel: string;
  supportedDevices: GameDeviceSupport[];
  testedInstallPlatforms: string[];
}

interface DeliveryResult {
  verified: boolean;
  purchase: {id: string; gameTitle: string; recordedAt: string};
  app: DeliveryApp;
}

interface AccessPageProps {
  onSelectGame: (gameId: string) => void;
}

const INSTALL_STEPS: Record<AppDeliveryType, Array<{title: string; body: string}>> = {
  pwa: [
    {
      title: 'iPhone & iPad (Safari)',
      body: 'Open the launch link in Safari, tap Share, then Add to Home Screen.',
    },
    {
      title: 'Android (Chrome)',
      body: 'Open the launch link in Chrome, open the menu, then tap Install app or Add to Home screen.',
    },
    {
      title: 'Desktop (Chrome, Edge, Safari)',
      body: 'Open the launch link and use the install icon in the address bar, or Safari’s Add to Dock.',
    },
  ],
  browser: [
    {
      title: 'Any modern browser',
      body: 'Open the launch link. The app runs in your browser on phone, tablet or desktop.',
    },
  ],
  download: [
    {
      title: 'Download the package',
      body: 'Use the download button below. The link is short-lived and tied to your order.',
    },
    {
      title: 'Open or unzip',
      body: 'Unzip the package if needed, then follow the included instructions for your device.',
    },
  ],
};

export function AccessPage({onSelectGame}: AccessPageProps) {
  const [email, setEmail] = useState('');
  const [transactionId, setTransactionId] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<DeliveryResult | null>(null);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setLoading(true);
    setError(null);
    setResult(null);
    try {
      const res = await fetch('/api/delivery/lookup', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({email: email.trim(), transactionId: transactionId.trim()}),
      });
      const data = (await res.json()) as DeliveryResult & {error?: string};
      if (!res.ok) {
        setError(data.error || 'We could not find that purchase.');
        return;
      }
      setResult(data);
    } catch {
      setError('Network error. Check your connection and try again.');
    } finally {
      setLoading(false);
    }
  };

  const deliveryType: AppDeliveryType = result?.app.deliveryType || 'browser';

  return (
    <motion.div
      initial={{opacity: 0, y: 8}}
      animate={{opacity: 1, y: 0}}
      transition={{duration: 0.3, ease: [0.22, 1, 0.36, 1]}}
      className="mx-auto max-w-3xl space-y-7"
    >
      <div>
        <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.16em] text-[#ff8a5c]">
          <Receipt className="h-3.5 w-3.5" />
          Delivery
        </p>
        <h1 className="mt-1.5 font-display text-3xl font-extrabold tracking-tight text-white sm:text-4xl">
          My purchase
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-zinc-400">
          Get your app launch link or download again. Enter the email you used at checkout
          and the transaction ID from your Payhip receipt. No account is needed.
        </p>
      </div>

      <form onSubmit={submit} className="af-panel rounded-2xl p-5 sm:p-6">
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block text-xs font-medium text-zinc-300">
            Email used at checkout
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              placeholder="you@example.com"
              className="mt-1.5 min-h-[44px] w-full rounded-xl border border-white/10 bg-[#08090c] px-3.5 text-sm text-white placeholder:text-zinc-600 focus:border-[#ff5f28] focus:outline-none"
            />
          </label>

          <label className="block text-xs font-medium text-zinc-300">
            Payhip transaction ID
            <input
              type="text"
              required
              value={transactionId}
              onChange={(e) => setTransactionId(e.target.value)}
              placeholder="From your receipt email"
              className="mt-1.5 min-h-[44px] w-full rounded-xl border border-white/10 bg-[#08090c] px-3.5 font-mono text-sm text-white placeholder:font-sans placeholder:text-zinc-600 focus:border-[#ff5f28] focus:outline-none"
            />
          </label>
        </div>

        {error && (
          <p
            role="alert"
            className="mt-4 flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </p>
        )}

        <button
          type="submit"
          disabled={loading}
          className="af-primary mt-4 inline-flex min-h-[46px] w-full cursor-pointer items-center justify-center gap-2 rounded-full px-5 text-sm font-bold disabled:opacity-60"
        >
          {loading ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              Checking purchase…
            </>
          ) : (
            <>
              <Lock className="h-4 w-4" />
              Get my app
            </>
          )}
        </button>

        <p className="mt-3 flex items-start gap-1.5 text-[11px] leading-relaxed text-zinc-500">
          <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          We only use your purchase record to check the order and deliver the app. We do not
          create an account for you.
        </p>
      </form>

      {result && (
        <section className="af-panel rounded-2xl p-5 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-emerald-400">
                Purchase verified
              </p>
              <h2 className="mt-1 font-display text-xl font-bold text-white">
                {result.app.title}
              </h2>
              <p className="mt-1 text-xs text-zinc-400">
                {result.app.category} · {DELIVERY_TYPE_LABELS[deliveryType]} ·{' '}
                {new Date(result.purchase.recordedAt).toLocaleDateString()}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onSelectGame(result.app.id)}
              className="af-outline inline-flex min-h-[38px] items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold"
            >
              App page
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="mt-5 flex flex-col gap-2.5 sm:flex-row">
            {result.app.launchUrl ? (
              <a
                href={result.app.launchUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="af-primary inline-flex min-h-[46px] flex-1 items-center justify-center gap-2 rounded-full px-5 text-sm font-bold"
              >
                <ExternalLink className="h-4 w-4" />
                Launch app
              </a>
            ) : (
              <p className="flex-1 rounded-xl border border-white/[0.08] bg-white/[0.02] p-3 text-xs text-zinc-400">
                The owner has not added a launch link for this app yet. Check your receipt
                email for delivery details.
              </p>
            )}

            {result.app.downloadUrl && (
              <a
                href={result.app.downloadUrl}
                className="inline-flex min-h-[46px] flex-1 items-center justify-center gap-2 rounded-full border border-emerald-400/40 bg-emerald-500/15 px-5 text-sm font-semibold text-emerald-200 transition-colors hover:bg-emerald-500/25"
              >
                <Download className="h-4 w-4" />
                Download package
              </a>
            )}
          </div>

          {result.app.downloadUrl && (
            <p className="mt-2 text-[11px] text-zinc-500">
              Download links expire after a few minutes. Reload this page with the same
              receipt details to get a new link.
            </p>
          )}

          {result.app.installNotes && (
            <div className="mt-5 rounded-xl border border-white/[0.08] bg-white/[0.02] p-3.5">
              <p className="text-xs font-semibold text-white">Notes from the developer</p>
              <p className="mt-1 whitespace-pre-line text-xs leading-relaxed text-zinc-400">
                {result.app.installNotes}
              </p>
            </div>
          )}

          <div className="mt-5 border-t border-white/[0.07] pt-4">
            <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-white">
              <MonitorSmartphone className="h-4 w-4 text-[#ff8a5c]" />
              How to install or open it
            </p>
            <div className="mt-3 space-y-2.5">
              {INSTALL_STEPS[deliveryType].map((step) => (
                <div key={step.title} className="rounded-xl bg-white/[0.02] p-3">
                  <p className="text-xs font-semibold text-zinc-200">{step.title}</p>
                  <p className="mt-0.5 text-xs leading-relaxed text-zinc-400">{step.body}</p>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}
    </motion.div>
  );
}
