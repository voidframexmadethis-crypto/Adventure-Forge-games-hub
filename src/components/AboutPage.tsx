import {motion} from 'motion/react';
import {
  Download,
  MonitorSmartphone,
  Receipt,
  ShieldCheck,
  ShoppingBag,
  Smartphone,
} from 'lucide-react';

interface AboutPageProps {
  onBrowseCatalog: () => void;
}

export function AboutPage({onBrowseCatalog}: AboutPageProps) {
  return (
    <motion.div
      initial={{opacity: 0, y: 8}}
      animate={{opacity: 1, y: 0}}
      transition={{duration: 0.3, ease: [0.22, 1, 0.36, 1]}}
      className="mx-auto max-w-5xl space-y-8"
    >
      <section className="relative overflow-hidden rounded-3xl border border-white/[0.08] bg-[radial-gradient(circle_at_20%_0%,rgba(255,95,40,0.18),transparent_55%)] p-6 sm:p-10">
        <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#ff8a5c]">
          About the store
        </p>
        <h1 className="mt-2 font-display text-3xl font-extrabold tracking-tight text-white [text-wrap:balance] sm:text-5xl">
          A small store for games, PWAs and tools.
        </h1>
        <p className="mt-4 max-w-2xl text-sm leading-relaxed text-zinc-300 sm:text-base">
          Adventure Forge sells browser games and installable applications. Every listing
          states its delivery type, price and device support. There are no accounts and no
          subscriptions. You pay, you get your app, you leave.
        </p>
        <button
          type="button"
          onClick={onBrowseCatalog}
          className="af-primary mt-7 inline-flex min-h-[46px] cursor-pointer items-center gap-2 rounded-full px-6 text-sm font-bold"
        >
          <ShoppingBag className="h-4 w-4" />
          <span>Browse apps</span>
        </button>
      </section>

      <section className="grid gap-4 md:grid-cols-3">
        {[
          {
            icon: Receipt,
            title: 'Simple checkout',
            body: 'Payment runs on Payhip. Payhip sends the receipt to your email and handles the transaction.',
          },
          {
            icon: Download,
            title: 'Clear delivery',
            body: 'Installable PWA, browser app or download package. The product page always says which one you get.',
          },
          {
            icon: ShieldCheck,
            title: 'Private owner studio',
            body: 'One person runs the store. Owner Studio is private and protected by a server-verified owner session.',
          },
        ].map((item) => {
          const Icon = item.icon;
          return (
            <article
              key={item.title}
              className="af-panel rounded-2xl p-5"
            >
              <Icon className="h-5 w-5 text-[#ff8a5c]" />
              <h2 className="mt-3 text-sm font-bold text-white">{item.title}</h2>
              <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">{item.body}</p>
            </article>
          );
        })}
      </section>

      <section className="af-panel rounded-3xl p-6 sm:p-8">
        <h2 className="flex items-center gap-2 font-display text-xl font-bold text-white">
          <MonitorSmartphone className="h-5 w-5 text-[#ff8a5c]" />
          Where your app runs
        </h2>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-4">
            <p className="flex items-center gap-1.5 text-sm font-semibold text-white">
              <Smartphone className="h-4 w-4 text-[#ff8a5c]" />
              Phones and tablets
            </p>
            <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">
              Installable apps can be added to the home screen from Safari on iPhone and iPad,
              or from Chrome on Android. Browser apps run without installing anything.
            </p>
          </div>
          <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-4">
            <p className="flex items-center gap-1.5 text-sm font-semibold text-white">
              <MonitorSmartphone className="h-4 w-4 text-[#ff8a5c]" />
              Desktop
            </p>
            <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">
              Open the launch link in Chrome, Edge or Safari. Use the install icon in the
              address bar, or Safari’s Add to Dock, when the app supports it.
            </p>
          </div>
        </div>
        <p className="mt-4 text-xs leading-relaxed text-zinc-500">
          You do not need to install Adventure Forge itself. Each app is delivered on its own
          link after your purchase is verified.
        </p>
      </section>
    </motion.div>
  );
}
