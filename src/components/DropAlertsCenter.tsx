import {
  Bell,
  BellRing,
  CheckCircle2,
  Gamepad2,
  MonitorSmartphone,
  Smartphone,
  Sparkles,
  X,
} from 'lucide-react';
import type {DropAlertsController, StoreDrop} from '../hooks/useDropAlerts.ts';
import {ResilientImage} from './ResilientImage.tsx';

interface DropAlertsBannerProps {
  alerts: DropAlertsController;
  onManage: () => void;
}

interface DropAlertsPanelProps {
  open: boolean;
  alerts: DropAlertsController;
  onClose: () => void;
  onSelectDrop: (drop: StoreDrop) => void;
}

interface DropAlertToastProps {
  drop: StoreDrop | null;
  onView: () => void;
  onDismiss: () => void;
}

function formatDropDate(value: string): string {
  if (!value) return '';
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) return value;
  return new Date(parsed).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function dropBadgeClass(kind: StoreDrop['kind']): string {
  if (kind === 'upcoming') return 'border-sky-400/40 bg-sky-500/10 text-sky-200';
  if (kind === 'release') return 'border-emerald-400/40 bg-emerald-500/10 text-emerald-200';
  return 'border-amber-400/45 bg-amber-400/10 text-amber-200';
}

function DropRow({
  drop,
  onSelect,
}: {
  drop: StoreDrop;
  onSelect: (drop: StoreDrop) => void;
}) {
  const dated = formatDropDate(drop.date);
  return (
    <li className="rounded-2xl border border-white/[0.08] bg-[#080A0F] p-3.5 sm:p-4">
      <div className="flex items-start gap-3">
        <div className="h-16 w-24 shrink-0 overflow-hidden rounded-xl border border-white/10 bg-[#141822]">
          <ResilientImage
            src={drop.image}
            alt={drop.title}
            fallbackTitle={drop.title}
            className="h-full w-full object-cover"
          />
        </div>
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${dropBadgeClass(
                drop.kind,
              )}`}
            >
              {drop.label}
            </span>
            {dated && <span className="text-[11px] text-zinc-500">{dated}</span>}
          </div>
          <p className="truncate font-display text-base font-bold text-white">{drop.title}</p>
          <p className="line-clamp-2 text-xs leading-relaxed text-zinc-400">{drop.subtitle}</p>
        </div>
        {drop.gameId && (
          <button
            type="button"
            onClick={() => onSelect(drop)}
            className="min-h-[42px] shrink-0 cursor-pointer rounded-full border border-amber-400/40 bg-amber-400/10 px-3.5 text-xs font-semibold text-amber-200 transition-colors hover:bg-amber-400/20"
          >
            View
          </button>
        )}
      </div>
    </li>
  );
}

export function DropAlertsBanner({alerts, onManage}: DropAlertsBannerProps) {
  const isNative = alerts.deliveryMode === 'native';
  const unread = alerts.unreadCount;
  const title =
    unread > 0
      ? `${unread} new game drop${unread === 1 ? '' : 's'} waiting`
      : isNative
        ? 'Game drop alerts are on'
        : !alerts.notificationsSupported || alerts.permission === 'denied'
          ? 'Game drop alerts are active in this store'
          : 'Never miss a new game drop';
  const actionLabel = isNative
    ? 'Manage Drop Alerts'
    : alerts.notificationsSupported && alerts.permission !== 'denied'
      ? 'Set Up Drop Alerts'
      : 'View Drop Alerts';

  return (
    <section
      aria-label="Game drop alerts"
      className="obsidian-surface flex flex-col gap-3 rounded-2xl border border-amber-400/30 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5"
    >
      <div className="flex items-start gap-3">
        <div
          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border ${
            isNative
              ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-300'
              : 'border-amber-400/40 bg-amber-400/10 text-amber-300'
          }`}
        >
          {isNative ? <BellRing className="h-5 w-5" /> : <Bell className="h-5 w-5" />}
        </div>
        <div className="min-w-0">
          <p className="text-sm font-semibold text-white">{title}</p>
          <p className="mt-0.5 text-xs leading-relaxed text-zinc-400">
            Get told when Owner Studio publishes a new game or release. Works on phones,
            tablets, computers, Xbox One, Xbox One S, Xbox Series S, Xbox Series X, Xbox
            Scorpio, and Wii U. On phones and computers, turn on device alerts to show drops
            in your notification box or lock screen. Xbox and Wii U browsers show drops inside
            this store page.
          </p>
        </div>
      </div>
      <button
        type="button"
        onClick={onManage}
        className="gold-pill-button inline-flex min-h-[44px] shrink-0 cursor-pointer items-center justify-center gap-2 rounded-full px-5 text-xs font-extrabold text-[#07080A] sm:text-sm"
      >
        <BellRing className="h-4 w-4" />
        <span>{actionLabel}</span>
      </button>
    </section>
  );
}

export function DropAlertsPanel({
  open,
  alerts,
  onClose,
  onSelectDrop,
}: DropAlertsPanelProps) {
  if (!open) return null;

  const isNative = alerts.deliveryMode === 'native';
  const canEnable =
    alerts.notificationsSupported &&
    alerts.permission !== 'denied' &&
    !alerts.deviceAlertsEnabled;
  const showDisable = alerts.notificationsSupported && alerts.permission === 'granted' && alerts.deviceAlertsEnabled;

  let statusTitle = 'In-store drop alerts are active';
  let statusBody =
    'New drops show a notice on this store page while it is open. Turn on device notifications to also get alerts through this browser.';
  if (isNative) {
    statusTitle = 'Device drop notifications are on';
    statusBody = alerts.backgroundChecksSupported
      ? 'New drops show a device notification and appear in the Latest drops list below. In-store notices also stay active. When you install this store as an app, this browser can also check for new drops in the background while the app is closed.'
      : 'New drops show a device notification and appear in the Latest drops list below. In-store notices also stay active. This browser shows device alerts while the store is open.';
  } else if (!alerts.notificationsSupported) {
    statusTitle = 'In-store drop alerts are active on this browser';
    statusBody = `This browser on ${alerts.platformLabel} does not support device notifications, which is normal on Xbox and Wii U browsers. New drops show on this page and in Latest drops while the store is open.`;
  } else if (alerts.permission === 'denied') {
    statusTitle = 'In-store drop alerts are active';
    statusBody =
      'Device notifications are blocked in this browser. New drops still show on this page and in Latest drops while the store is open. You can unblock notifications in browser settings later.';
  } else if (alerts.deviceAlertsEnabled && alerts.permission !== 'granted') {
    statusTitle = 'In-store drop alerts are active';
    statusBody =
      'Device notifications need permission from this browser. New drops still show on this page until device notifications are allowed.';
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="drop-alerts-title"
      onClick={onClose}
    >
      <div
        className="max-h-[90vh] w-full overflow-y-auto rounded-t-3xl border border-amber-400/25 bg-[#0E1116] p-5 pb-safe shadow-2xl sm:max-w-2xl sm:rounded-3xl sm:p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-300">
              <BellRing className="h-3.5 w-3.5" />
              <span>Game Drop Alerts</span>
            </p>
            <h2
              id="drop-alerts-title"
              className="mt-1 font-display text-2xl font-extrabold tracking-tight text-white"
            >
              Know when the next game drops
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-zinc-400 sm:text-sm">
              Alerts cover new games, upcoming games, and new releases. They work on phones,
              tablets, computers, Xbox One, Xbox One S, Xbox Series S, Xbox Series X, Xbox
              Scorpio, and Wii U.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close game drop alerts"
            className="flex min-h-[44px] min-w-[44px] shrink-0 cursor-pointer items-center justify-center rounded-xl text-zinc-400 hover:bg-white/5 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2 text-[11px] font-medium text-zinc-400">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.03] px-2.5 py-1">
            {alerts.isXbox || alerts.isWiiU ? (
              <Gamepad2 className="h-3.5 w-3.5 text-emerald-300" />
            ) : (
              <Smartphone className="h-3.5 w-3.5 text-sky-300" />
            )}
            <span>{alerts.platformLabel}</span>
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.03] px-2.5 py-1">
            <MonitorSmartphone className="h-3.5 w-3.5 text-amber-300" />
            <span>{alerts.drops.length} drop{alerts.drops.length === 1 ? '' : 's'} listed</span>
          </span>
        </div>

        <div
          className={`mt-4 rounded-2xl border p-4 ${
            isNative
              ? 'border-emerald-500/35 bg-emerald-500/[0.07]'
              : 'border-amber-400/30 bg-amber-400/[0.05]'
          }`}
        >
          <p className="flex items-start gap-2 text-sm font-semibold text-white">
            {isNative ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" />
            ) : (
              <Bell className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
            )}
            <span>{statusTitle}</span>
          </p>
          <p className="mt-1.5 text-xs leading-relaxed text-zinc-300">{statusBody}</p>

          <div className="mt-3.5 flex flex-wrap items-center gap-2">
            {canEnable && (
              <button
                type="button"
                onClick={() => void alerts.enableDeviceAlerts()}
                className="gold-pill-button inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-full px-5 text-xs font-extrabold text-[#07080A] sm:text-sm"
              >
                <BellRing className="h-4 w-4" />
                <span>Turn On Drop Alerts</span>
              </button>
            )}
            {showDisable && (
              <button
                type="button"
                onClick={alerts.disableDeviceAlerts}
                className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-full border border-white/15 bg-white/[0.04] px-4 text-xs font-semibold text-zinc-200 hover:bg-white/[0.08]"
              >
                Turn Off Device Notifications
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-full border border-white/10 px-4 text-xs font-medium text-zinc-300 hover:text-white"
            >
              Keep Alerts Active
            </button>
          </div>
        </div>

        <div className="mt-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-display text-lg font-bold text-white">Latest drops</h3>
            {alerts.unreadCount > 0 && (
              <button
                type="button"
                onClick={alerts.markAllSeen}
                className="min-h-[36px] cursor-pointer text-xs font-semibold text-amber-300 hover:text-amber-200"
              >
                Mark all {alerts.unreadCount} read
              </button>
            )}
          </div>

          {alerts.drops.length === 0 ? (
            <div className="mt-3 rounded-2xl border border-dashed border-white/10 bg-[#080A0F] px-4 py-6 text-center">
              <Sparkles className="mx-auto h-5 w-5 text-amber-300" />
              <p className="mt-2 text-sm font-semibold text-white">No drops yet</p>
              <p className="mt-1 text-xs leading-relaxed text-zinc-400">
                New public games, upcoming games, and releases will appear here after Owner
                Studio publishes them.
              </p>
            </div>
          ) : (
            <ul className="mt-3 space-y-2.5">
              {alerts.drops.slice(0, 12).map((drop) => (
                <DropRow key={drop.key} drop={drop} onSelect={onSelectDrop} />
              ))}
            </ul>
          )}
        </div>

        <div className="mt-5 space-y-1.5 border-t border-white/[0.07] pt-4 text-[11px] leading-relaxed text-zinc-500">
          <p>
            Adventure Forge checks for new drops when you open the store, when you return to
            this tab, and about once a minute while the page stays open. No account, token, or
            outside service is needed.
          </p>
          <p>
            Device notifications use the browser&apos;s own notification permission. When you
            install this store as an app on a supported Android or computer browser, the
            browser can also run background checks while the app is closed. The browser decides
            when background checks run. iPhone Safari tabs and console browsers cannot run
            those checks without a push server, so they show drop alerts while the store is
            open. Xbox and Wii U browsers show drop alerts inside this store page.
          </p>
        </div>
      </div>
    </div>
  );
}

export function DropAlertToast({drop, onView, onDismiss}: DropAlertToastProps) {
  if (!drop) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-20 left-4 right-4 z-50 flex items-start gap-3 rounded-2xl border border-amber-400/45 bg-[#11141B] p-3.5 shadow-2xl sm:bottom-6 sm:left-auto sm:right-6 sm:w-[22rem]"
    >
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-amber-400/40 bg-amber-400/10 text-amber-300">
        <BellRing className="h-5 w-5" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-[11px] font-bold uppercase tracking-wide text-amber-300">
          {drop.label}
        </p>
        <p className="mt-0.5 truncate text-sm font-semibold text-white">{drop.title}</p>
        <p className="mt-0.5 line-clamp-2 text-[11px] leading-relaxed text-zinc-400">
          {drop.subtitle}
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {drop.gameId && (
            <button
              type="button"
              onClick={onView}
              className="inline-flex min-h-[36px] cursor-pointer items-center justify-center rounded-full bg-amber-400 px-3.5 text-xs font-extrabold text-[#07080A] hover:bg-amber-300"
            >
              View game
            </button>
          )}
          <button
            type="button"
            onClick={onDismiss}
            className="min-h-[36px] cursor-pointer px-2 text-xs font-medium text-zinc-400 hover:text-white"
          >
            Dismiss
          </button>
        </div>
      </div>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Close drop alert"
        className="flex min-h-[36px] min-w-[36px] shrink-0 cursor-pointer items-center justify-center rounded-xl text-zinc-500 hover:bg-white/5 hover:text-white"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
