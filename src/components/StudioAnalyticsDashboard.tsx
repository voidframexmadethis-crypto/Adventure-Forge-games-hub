import {useMemo, useState} from 'react';
import {
  ArrowUpDown,
  BarChart3,
  Cloud,
  Download,
  Eye,
  Film,
  Gamepad2,
  MousePointerClick,
  RefreshCw,
  RotateCcw,
  ShoppingBag,
  Smartphone,
} from 'lucide-react';
import type {
  AnalyticsDailyBucket,
  AnalyticsEventType,
  AnalyticsGameMetrics,
  LiveAnalyticsSummary,
} from '../../shared/types.ts';

interface StudioAnalyticsDashboardProps {
  analyticsData: LiveAnalyticsSummary | null;
  loading: boolean;
  error: string | null;
  cloudConnected: boolean;
  lastCloudSyncedAt: string | null;
  onRefresh: () => void;
  onReset: () => Promise<void>;
}

type TimeRangeKey = 'today' | '7d' | '30d' | 'all';
type ChartSeriesKey = 'all' | 'traffic' | 'conversions';
type SortField = 'gameViews' | 'trailerPlays' | 'checkoutClicks' | 'verifiedPurchases' | 'authorizedDownloads';
type EventFilterKey = 'all' | AnalyticsEventType;

function formatEventLabel(type: AnalyticsEventType): string {
  switch (type) {
    case 'page_view':
      return 'Page View';
    case 'game_view':
      return 'Game View';
    case 'checkout_click':
      return 'Buy Click';
    case 'trailer_play':
      return 'Trailer Play';
    case 'download_authorized':
      return 'Authorized Download';
  }
}

function formatRouteName(route: string): string {
  switch (route) {
    case 'home':
      return 'Storefront Home';
    case 'discover':
      return 'Discover Games';
    case 'trailers':
      return 'Game Trailers';
    case 'library':
      return 'Customer Library';
    case 'vault':
      return 'Exclusive Vault';
    case 'about':
      return 'About Studio';
    case 'account':
      return 'Customer Account';
    case 'game':
      return 'Game Detail';
    default:
      return route;
  }
}

function formatShortDate(isoDate: string): string {
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  const d = new Date(Date.UTC(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2])));
  return d.toLocaleDateString('en-US', {month: 'short', day: 'numeric', timeZone: 'UTC'});
}

function formatPercent(numerator: number, denominator: number): string {
  if (denominator <= 0) return '—';
  const pct = (numerator / denominator) * 100;
  return pct >= 10 || pct === 0 ? `${pct.toFixed(0)}%` : `${pct.toFixed(1)}%`;
}

function buildContinuousDailySeries(
  buckets: AnalyticsDailyBucket[],
  daysCount: number,
): AnalyticsDailyBucket[] {
  const byDate = new Map(buckets.map((b) => [b.date, b]));
  const result: AnalyticsDailyBucket[] = [];
  const today = new Date();
  for (let i = daysCount - 1; i >= 0; i -= 1) {
    const dt = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - i));
    const key = dt.toISOString().slice(0, 10);
    const existing = byDate.get(key);
    result.push(
      existing ?? {
        date: key,
        pageViews: 0,
        gameViews: 0,
        checkoutClicks: 0,
        trailerPlays: 0,
        authorizedDownloads: 0,
      },
    );
  }
  return result;
}

export function StudioAnalyticsDashboard({
  analyticsData,
  loading,
  error,
  cloudConnected,
  lastCloudSyncedAt,
  onRefresh,
  onReset,
}: StudioAnalyticsDashboardProps) {
  const [timeRange, setTimeRange] = useState<TimeRangeKey>('7d');
  const [chartSeries, setChartSeries] = useState<ChartSeriesKey>('all');
  const [selectedGameFilter, setSelectedGameFilter] = useState<string>('all');
  const [eventFilter, setEventFilter] = useState<EventFilterKey>('all');
  const [sortField, setSortField] = useState<SortField>('gameViews');
  const [hoveredDayIndex, setHoveredDayIndex] = useState<number | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetting, setResetting] = useState(false);

  const todayKey = new Date().toISOString().slice(0, 10);

  const chartDays = useMemo(() => {
    const raw = analyticsData?.daily ?? [];
    if (timeRange === 'today') {
      return buildContinuousDailySeries(raw, 1);
    }
    if (timeRange === '7d') {
      return buildContinuousDailySeries(raw, 7);
    }
    if (timeRange === '30d') {
      return buildContinuousDailySeries(raw, 14);
    }
    // All Time: show at least 14 days or all recorded buckets chronologically
    if (raw.length === 0) return buildContinuousDailySeries([], 7);
    const oldest = [...raw].sort((a, b) => a.date.localeCompare(b.date));
    return oldest.length < 7 ? buildContinuousDailySeries(raw, 7) : oldest.slice(-30);
  }, [analyticsData?.daily, timeRange]);

  const scopedSummary = useMemo(() => {
    if (!analyticsData) return null;
    if (selectedGameFilter !== 'all') {
      const gm = analyticsData.perGame.find((g) => g.gameId === selectedGameFilter);
      return {
        pageViews: gm?.gameViews ?? 0,
        uniqueVisitors: analyticsData.totals.uniqueVisitors,
        gameViews: gm?.gameViews ?? 0,
        trailerPlays: gm?.trailerPlays ?? 0,
        checkoutClicks: gm?.checkoutClicks ?? 0,
        verifiedPurchases: gm?.verifiedPurchases ?? 0,
        pendingPurchases: 0,
        refundedPurchases: gm?.refundedPurchases ?? 0,
        authorizedDownloads: gm?.authorizedDownloads ?? 0,
        isGameScoped: true,
        scopedGameTitle: gm?.gameTitle ?? selectedGameFilter,
      };
    }

    if (timeRange === 'all') {
      return {
        ...analyticsData.totals,
        isGameScoped: false,
        scopedGameTitle: null,
      };
    }

    const daysWindow = timeRange === 'today' ? 1 : timeRange === '7d' ? 7 : 30;
    const windowBuckets = buildContinuousDailySeries(analyticsData.daily, daysWindow);
    const summed = windowBuckets.reduce(
      (acc, d) => {
        acc.pageViews += d.pageViews;
        acc.gameViews += d.gameViews;
        acc.checkoutClicks += d.checkoutClicks;
        acc.trailerPlays += d.trailerPlays;
        acc.authorizedDownloads += d.authorizedDownloads;
        return acc;
      },
      {
        pageViews: 0,
        gameViews: 0,
        checkoutClicks: 0,
        trailerPlays: 0,
        authorizedDownloads: 0,
      },
    );

    return {
      ...summed,
      uniqueVisitors: analyticsData.totals.uniqueVisitors,
      verifiedPurchases: analyticsData.totals.verifiedPurchases,
      pendingPurchases: analyticsData.totals.pendingPurchases,
      refundedPurchases: analyticsData.totals.refundedPurchases,
      isGameScoped: false,
      scopedGameTitle: null,
    };
  }, [analyticsData, selectedGameFilter, timeRange]);

  const sortedPerGame = useMemo(() => {
    const list = [...(analyticsData?.perGame ?? [])];
    list.sort((a, b) => b[sortField] - a[sortField]);
    return list;
  }, [analyticsData?.perGame, sortField]);

  const filteredEvents = useMemo(() => {
    const events = analyticsData?.recentEvents ?? [];
    return events.filter((ev) => {
      if (selectedGameFilter !== 'all' && ev.gameId !== selectedGameFilter) return false;
      if (eventFilter !== 'all' && ev.type !== eventFilter) return false;
      return true;
    });
  }, [analyticsData?.recentEvents, selectedGameFilter, eventFilter]);

  const chartMax = useMemo(() => {
    let maxVal = 1;
    for (const day of chartDays) {
      const value =
        chartSeries === 'traffic'
          ? day.pageViews + day.gameViews
          : chartSeries === 'conversions'
            ? day.checkoutClicks + day.trailerPlays + day.authorizedDownloads
            : day.pageViews + day.gameViews + day.checkoutClicks + day.trailerPlays + day.authorizedDownloads;
      if (value > maxVal) maxVal = value;
    }
    return maxVal;
  }, [chartDays, chartSeries]);

  const activeHoveredDay =
    hoveredDayIndex !== null && chartDays[hoveredDayIndex] ? chartDays[hoveredDayIndex] : null;

  const hasChartActivity = chartDays.some(
    (d) =>
      d.pageViews > 0 ||
      d.gameViews > 0 ||
      d.checkoutClicks > 0 ||
      d.trailerPlays > 0 ||
      d.authorizedDownloads > 0,
  );

  const funnelStages = useMemo(() => {
    if (!scopedSummary) return [];
    const topAnchor = Math.max(
      scopedSummary.pageViews,
      scopedSummary.gameViews,
      scopedSummary.checkoutClicks,
      1,
    );
    return [
      {
        label: scopedSummary.isGameScoped ? 'Game Page Views' : 'Storefront Page Views',
        value: scopedSummary.pageViews,
        rate: '100%',
        barClass: 'bg-sky-400',
        pctWidth: scopedSummary.pageViews > 0 ? Math.max(6, Math.round((scopedSummary.pageViews / topAnchor) * 100)) : 0,
      },
      {
        label: 'Game Detail Views',
        value: scopedSummary.gameViews,
        rate: formatPercent(scopedSummary.gameViews, scopedSummary.pageViews),
        barClass: 'bg-emerald-400',
        pctWidth: scopedSummary.gameViews > 0 ? Math.max(6, Math.round((scopedSummary.gameViews / topAnchor) * 100)) : 0,
      },
      {
        label: 'Trailer Plays',
        value: scopedSummary.trailerPlays,
        rate: formatPercent(scopedSummary.trailerPlays, scopedSummary.gameViews),
        barClass: 'bg-sky-300',
        pctWidth: scopedSummary.trailerPlays > 0 ? Math.max(6, Math.round((scopedSummary.trailerPlays / topAnchor) * 100)) : 0,
      },
      {
        label: 'Payhip Buy Clicks',
        value: scopedSummary.checkoutClicks,
        rate: formatPercent(scopedSummary.checkoutClicks, scopedSummary.gameViews),
        barClass: 'bg-amber-400',
        pctWidth: scopedSummary.checkoutClicks > 0 ? Math.max(6, Math.round((scopedSummary.checkoutClicks / topAnchor) * 100)) : 0,
      },
      {
        label: 'Verified Sales',
        value: scopedSummary.verifiedPurchases,
        rate: formatPercent(scopedSummary.verifiedPurchases, scopedSummary.checkoutClicks),
        barClass: 'bg-emerald-500',
        pctWidth:
          scopedSummary.verifiedPurchases > 0
            ? Math.max(6, Math.round((scopedSummary.verifiedPurchases / topAnchor) * 100))
            : 0,
      },
      {
        label: 'Authorized Downloads',
        value: scopedSummary.authorizedDownloads,
        rate: formatPercent(scopedSummary.authorizedDownloads, scopedSummary.verifiedPurchases),
        barClass: 'bg-teal-400',
        pctWidth:
          scopedSummary.authorizedDownloads > 0
            ? Math.max(6, Math.round((scopedSummary.authorizedDownloads / topAnchor) * 100))
            : 0,
      },
    ];
  }, [scopedSummary]);

  const totalDeviceEvents = useMemo(
    () => (analyticsData?.byDevice ?? []).reduce((sum, d) => sum + d.events, 0),
    [analyticsData?.byDevice],
  );

  const handleConfirmReset = async () => {
    setResetting(true);
    try {
      await onReset();
      setConfirmReset(false);
    } finally {
      setResetting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Controls Toolbar */}
      <section className="obsidian-surface rounded-3xl border border-amber-400/20 p-6 space-y-5">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
              <span className="text-amber-300 font-semibold">Owner Studio / Live Analytics</span>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1.5">
                <Cloud className={`w-3.5 h-3.5 ${cloudConnected ? 'text-emerald-400' : 'text-zinc-500'}`} />
                <span>
                  {cloudConnected
                    ? `Cloud Persisted${lastCloudSyncedAt ? ` · Synced ${new Date(lastCloudSyncedAt).toLocaleTimeString()}` : ''}`
                    : 'Local Runtime (Configure Cloud Firestore & GCS in Durable Storage above)'}
                </span>
              </span>
            </div>
            <h2 className="font-display text-2xl sm:text-3xl font-bold text-white [text-wrap:balance]">
              Storefront Performance &amp; Conversion Analytics
            </h2>
            <p className="text-xs sm:text-sm text-zinc-400 max-w-3xl">
              Live server telemetry recorded from storefront browsing, game detail views, trailer playback, Payhip checkout clicks, verified sales, and authorized downloads. Zero simulated or placeholder data.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onRefresh}
              disabled={loading}
              className="min-h-[42px] px-4 rounded-xl border border-emerald-400/40 bg-emerald-500/15 hover:bg-emerald-500/25 disabled:opacity-60 text-xs sm:text-sm font-semibold text-emerald-200 inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
              <span>{loading ? 'Refreshing...' : 'Refresh'}</span>
            </button>

            {!confirmReset ? (
              <button
                type="button"
                onClick={() => setConfirmReset(true)}
                className="min-h-[42px] px-4 rounded-xl border border-white/15 bg-white/5 hover:bg-white/10 text-xs sm:text-sm font-medium text-zinc-300 inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                <span>Reset</span>
              </button>
            ) : (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={resetting}
                  onClick={() => void handleConfirmReset()}
                  className="min-h-[42px] px-4 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-60 text-xs font-bold text-white whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {resetting ? 'Resetting...' : 'Confirm Reset to 0'}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmReset(false)}
                  className="min-h-[42px] px-3 rounded-xl border border-white/15 text-xs font-medium text-zinc-300 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Segmented Timeframe + Game Scope Filter Bar */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pt-4 border-t border-white/[0.07]">
          <div className="flex flex-wrap items-center gap-3">
            <div
              role="group"
              aria-label="Analytics timeframe"
              className="inline-flex items-center gap-1 p-1 rounded-xl border border-white/[0.08] bg-[#07080A]"
            >
              {(
                [
                  {key: 'today', label: 'Today'},
                  {key: '7d', label: '7 Days'},
                  {key: '30d', label: '30 Days'},
                  {key: 'all', label: 'All Time'},
                ] as Array<{key: TimeRangeKey; label: string}>
              ).map((item) => (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setTimeRange(item.key)}
                  className={`min-h-[36px] px-3.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    timeRange === item.key
                      ? 'gold-pill-button text-[#07080A]'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            <select
              aria-label="Filter analytics by game"
              value={selectedGameFilter}
              onChange={(e) => setSelectedGameFilter(e.target.value)}
              className="min-h-[40px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-xs font-medium text-zinc-200 focus:outline-none focus:border-emerald-400"
            >
              <option value="all">All Catalog Games ({analyticsData?.totals.totalGames ?? 0})</option>
              {(analyticsData?.perGame ?? []).map((gm) => (
                <option key={gm.gameId} value={gm.gameId}>
                  {gm.gameTitle}
                </option>
              ))}
            </select>
          </div>

          {analyticsData && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-zinc-400 font-mono tabular-nums">
              <span>Tracking since {new Date(analyticsData.startedAt).toLocaleDateString()}</span>
              <span aria-hidden="true">·</span>
              <span>
                Last event:{' '}
                {analyticsData.lastUpdatedAt
                  ? new Date(analyticsData.lastUpdatedAt).toLocaleString()
                  : 'Waiting for first visit'}
              </span>
            </div>
          )}
        </div>
      </section>

      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
          {error}
        </div>
      )}

      {!analyticsData || !scopedSummary ? (
        <div className="rounded-2xl border border-white/[0.08] bg-[#0E1116] p-10 text-center text-sm text-zinc-400">
          {loading ? 'Loading live analytics...' : 'Click Refresh to load analytics.'}
        </div>
      ) : (
        <>
          {/* 4-Card Executive KPI Strip */}
          <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-2xl border border-white/[0.08] bg-[#0E1116] p-5">
              <div className="flex items-center justify-between text-xs text-zinc-400">
                <span>{scopedSummary.isGameScoped ? 'Title Page Views' : 'Storefront Page Views'}</span>
                <Eye className="w-4 h-4 text-sky-400 shrink-0" />
              </div>
              <p className="mt-3 font-display text-3xl font-bold text-white tabular-nums">
                {scopedSummary.pageViews.toLocaleString()}
              </p>
              <div className="mt-2 flex items-center justify-between text-xs text-zinc-400 font-mono tabular-nums">
                <span>{scopedSummary.uniqueVisitors.toLocaleString()} unique visitors</span>
                <span className="text-sky-300">
                  {scopedSummary.uniqueVisitors > 0
                    ? `${(scopedSummary.pageViews / scopedSummary.uniqueVisitors).toFixed(1)} pg/vis`
                    : '—'}
                </span>
              </div>
            </div>

            <div className="rounded-2xl border border-white/[0.08] bg-[#0E1116] p-5">
              <div className="flex items-center justify-between text-xs text-zinc-400">
                <span>Game Detail Views</span>
                <Gamepad2 className="w-4 h-4 text-emerald-400 shrink-0" />
              </div>
              <p className="mt-3 font-display text-3xl font-bold text-white tabular-nums">
                {scopedSummary.gameViews.toLocaleString()}
              </p>
              <div className="mt-2 flex items-center justify-between text-xs text-zinc-400 font-mono tabular-nums">
                <span>{scopedSummary.trailerPlays.toLocaleString()} trailer plays</span>
                <span className="text-emerald-300">
                  {formatPercent(scopedSummary.trailerPlays, scopedSummary.gameViews)} play rate
                </span>
              </div>
            </div>

            <div className="rounded-2xl border border-white/[0.08] bg-[#0E1116] p-5">
              <div className="flex items-center justify-between text-xs text-zinc-400">
                <span>Payhip Buy Clicks</span>
                <MousePointerClick className="w-4 h-4 text-amber-300 shrink-0" />
              </div>
              <p className="mt-3 font-display text-3xl font-bold text-white tabular-nums">
                {scopedSummary.checkoutClicks.toLocaleString()}
              </p>
              <div className="mt-2 flex items-center justify-between text-xs text-zinc-400 font-mono tabular-nums">
                <span>Buy intent CTR</span>
                <span className="text-amber-300">
                  {formatPercent(scopedSummary.checkoutClicks, scopedSummary.gameViews)}
                </span>
              </div>
            </div>

            <div className="rounded-2xl border border-white/[0.08] bg-[#0E1116] p-5">
              <div className="flex items-center justify-between text-xs text-zinc-400">
                <span>Verified Sales &amp; Downloads</span>
                <ShoppingBag className="w-4 h-4 text-emerald-400 shrink-0" />
              </div>
              <p className="mt-3 font-display text-3xl font-bold text-emerald-300 tabular-nums">
                {scopedSummary.verifiedPurchases.toLocaleString()}
              </p>
              <div className="mt-2 flex items-center justify-between text-xs text-zinc-400 font-mono tabular-nums">
                <span>
                  {scopedSummary.authorizedDownloads.toLocaleString()} downloads ·{' '}
                  {scopedSummary.pendingPurchases} pend
                </span>
                <span className="text-emerald-300">
                  {formatPercent(scopedSummary.verifiedPurchases, scopedSummary.checkoutClicks)} conv
                </span>
              </div>
            </div>
          </section>

          {/* Main Visual Analytics Row: Daily Trend Chart + Conversion Funnel */}
          <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Daily Activity Timeline SVG Chart */}
            <div className="lg:col-span-8 rounded-2xl border border-white/[0.08] bg-[#0E1116] p-6 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h3 className="font-display text-lg font-semibold text-white">
                    Daily Activity Trend
                  </h3>
                  <p className="text-xs text-zinc-400">
                    Hover or tap any day bar to inspect exact page views, game views, trailers, checkout clicks, and downloads.
                  </p>
                </div>

                <div
                  role="group"
                  aria-label="Chart metrics filter"
                  className="inline-flex items-center gap-1 p-1 rounded-xl border border-white/[0.08] bg-[#07080A] shrink-0"
                >
                  {(
                    [
                      {key: 'all', label: 'All Activity'},
                      {key: 'traffic', label: 'Views'},
                      {key: 'conversions', label: 'Clicks & Sales'},
                    ] as Array<{key: ChartSeriesKey; label: string}>
                  ).map((item) => (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => setChartSeries(item.key)}
                      className={`min-h-[34px] px-3 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        chartSeries === item.key
                          ? 'bg-white/15 text-white'
                          : 'text-zinc-400 hover:text-white'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Hover Inspector Strip */}
              <div className="min-h-[38px] rounded-xl border border-white/[0.06] bg-[#07080A] px-4 py-2 flex flex-wrap items-center justify-between gap-3 text-xs font-mono tabular-nums">
                {activeHoveredDay ? (
                  <>
                    <span className="font-semibold text-white">
                      {formatShortDate(activeHoveredDay.date)}
                      {activeHoveredDay.date === todayKey ? ' (Today)' : ''}
                    </span>
                    <div className="flex flex-wrap items-center gap-4">
                      <span className="text-sky-300">Pages: {activeHoveredDay.pageViews}</span>
                      <span className="text-emerald-300">Games: {activeHoveredDay.gameViews}</span>
                      <span className="text-zinc-300">Trailers: {activeHoveredDay.trailerPlays}</span>
                      <span className="text-amber-300">Buy Clicks: {activeHoveredDay.checkoutClicks}</span>
                      <span className="text-teal-300">Downloads: {activeHoveredDay.authorizedDownloads}</span>
                    </div>
                  </>
                ) : (
                  <>
                    <span className="text-zinc-400">
                      Showing {chartDays.length} {chartDays.length === 1 ? 'day' : 'days'} ({timeRange === 'today' ? 'Today' : timeRange === '7d' ? 'Last 7 days' : timeRange === '30d' ? 'Last 14 days' : 'Recorded history'})
                    </span>
                    <div className="flex flex-wrap items-center gap-4 text-[11px]">
                      <span className="text-sky-300">■ Page Views</span>
                      <span className="text-emerald-300">■ Game Views</span>
                      <span className="text-amber-300">■ Buy Clicks &amp; Downloads</span>
                    </div>
                  </>
                )}
              </div>

              {/* Clean Stacked Bar SVG Chart */}
              <div className="relative w-full">
                <svg
                  viewBox="0 0 680 220"
                  className="w-full h-56 overflow-visible"
                  role="img"
                  aria-label="Daily storefront activity bar chart"
                >
                  {[0, 0.25, 0.5, 0.75, 1].map((tick) => {
                    const y = 180 - tick * 150;
                    const tickVal = Math.round(chartMax * tick);
                    return (
                      <g key={tick}>
                        <line
                          x1={38}
                          y1={y}
                          x2={670}
                          y2={y}
                          stroke="rgba(255,255,255,0.07)"
                          strokeDasharray={tick === 0 ? undefined : '3 3'}
                        />
                        <text
                          x={30}
                          y={y + 4}
                          textAnchor="end"
                          className="fill-zinc-500 text-[10px] font-mono tabular-nums"
                        >
                          {tickVal}
                        </text>
                      </g>
                    );
                  })}

                  {chartDays.map((day, idx) => {
                    const plotWidth = 620;
                    const slotWidth = plotWidth / Math.max(chartDays.length, 1);
                    const barWidth = Math.min(34, Math.max(10, slotWidth * 0.58));
                    const xCenter = 44 + idx * slotWidth + slotWidth / 2;
                    const xLeft = xCenter - barWidth / 2;

                    const viewsPart =
                      chartSeries === 'conversions' ? 0 : day.pageViews;
                    const gamesPart =
                      chartSeries === 'conversions' ? 0 : day.gameViews;
                    const convPart =
                      chartSeries === 'traffic'
                        ? 0
                        : day.checkoutClicks + day.trailerPlays + day.authorizedDownloads;

                    const hViews = (viewsPart / chartMax) * 150;
                    const hGames = (gamesPart / chartMax) * 150;
                    const hConv = (convPart / chartMax) * 150;

                    const yViews = 180 - hViews;
                    const yGames = yViews - hGames;
                    const yConv = yGames - hConv;

                    const isHovered = hoveredDayIndex === idx;
                    const showLabel =
                      chartDays.length <= 10 || idx === 0 || idx === chartDays.length - 1 || idx % 2 === 0;

                    return (
                      <g
                        key={day.date}
                        onMouseEnter={() => setHoveredDayIndex(idx)}
                        onMouseLeave={() => setHoveredDayIndex(null)}
                        onClick={() => setHoveredDayIndex(idx)}
                        className="cursor-pointer"
                      >
                        <rect
                          x={44 + idx * slotWidth}
                          y={20}
                          width={slotWidth}
                          height={165}
                          fill={isHovered ? 'rgba(255,255,255,0.03)' : 'transparent'}
                          rx={6}
                        />
                        {/* Baseline micro-bar when 0 so timeline stays visible */}
                        {hViews + hGames + hConv === 0 ? (
                          <rect
                            x={xLeft}
                            y={178}
                            width={barWidth}
                            height={2}
                            rx={1}
                            fill="rgba(255,255,255,0.12)"
                          />
                        ) : (
                          <>
                            {hViews > 0 && (
                              <rect
                                x={xLeft}
                                y={yViews}
                                width={barWidth}
                                height={hViews}
                                rx={2}
                                fill="#38BDF8"
                                opacity={isHovered ? 1 : 0.85}
                              />
                            )}
                            {hGames > 0 && (
                              <rect
                                x={xLeft}
                                y={yGames}
                                width={barWidth}
                                height={hGames}
                                rx={2}
                                fill="#34D399"
                                opacity={isHovered ? 1 : 0.9}
                              />
                            )}
                            {hConv > 0 && (
                              <rect
                                x={xLeft}
                                y={yConv}
                                width={barWidth}
                                height={hConv}
                                rx={2}
                                fill="#FBBF24"
                                opacity={isHovered ? 1 : 0.95}
                              />
                            )}
                          </>
                        )}
                        {showLabel && (
                          <text
                            x={xCenter}
                            y={202}
                            textAnchor="middle"
                            className={`text-[10px] font-mono ${
                              day.date === todayKey ? 'fill-emerald-300 font-semibold' : 'fill-zinc-500'
                            }`}
                          >
                            {formatShortDate(day.date)}
                          </text>
                        )}
                      </g>
                    );
                  })}
                </svg>

                {!hasChartActivity && (
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center pb-6">
                    <p className="rounded-xl border border-white/10 bg-[#0E1116]/95 px-4 py-2 text-xs text-zinc-400">
                      No events recorded in this timeframe yet — live traffic plots here automatically.
                    </p>
                  </div>
                )}
              </div>
            </div>

            {/* Conversion Funnel */}
            <div className="lg:col-span-4 rounded-2xl border border-white/[0.08] bg-[#0E1116] p-6 flex flex-col justify-between space-y-5">
              <div>
                <h3 className="font-display text-lg font-semibold text-white">
                  Conversion Funnel
                </h3>
                <p className="mt-0.5 text-xs text-zinc-400">
                  {scopedSummary.scopedGameTitle
                    ? `Drop-off for ${scopedSummary.scopedGameTitle}`
                    : 'Progression from storefront visit to authorized download.'}
                </p>
              </div>

              <div className="space-y-3.5 flex-1">
                {funnelStages.map((stage) => (
                  <div key={stage.label} className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-zinc-300 font-medium">{stage.label}</span>
                      <div className="flex items-center gap-2 font-mono tabular-nums">
                        <span className="text-zinc-500">{stage.rate}</span>
                        <span className="font-bold text-white">{stage.value.toLocaleString()}</span>
                      </div>
                    </div>
                    <div className="h-2 rounded-full bg-white/[0.06] overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${stage.barClass}`}
                        style={{width: `${stage.pctWidth}%`}}
                      />
                    </div>
                  </div>
                ))}
              </div>

              <div className="pt-4 border-t border-white/[0.07] flex items-center justify-between text-xs text-zinc-400">
                <span>Catalog Live</span>
                <span className="font-mono text-zinc-200 tabular-nums">
                  {analyticsData.totals.publishedGames} Published · {analyticsData.totals.draftGames} Draft
                </span>
              </div>
            </div>
          </section>

          {/* Storefront Sections & Visitor Devices */}
          <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="rounded-2xl border border-white/[0.08] bg-[#0E1116] p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-base font-semibold text-white">
                  Traffic by Storefront Section
                </h3>
                <BarChart3 className="w-4 h-4 text-sky-400" />
              </div>
              {analyticsData.byRoute.length === 0 ? (
                <p className="text-xs text-zinc-500 py-4">
                  No storefront section visits recorded yet. Real page visits appear here live.
                </p>
              ) : (
                <div className="space-y-3">
                  {analyticsData.byRoute.map((item) => {
                    const maxViews = Math.max(...analyticsData.byRoute.map((r) => r.views), 1);
                    const pct = Math.max(4, Math.round((item.views / maxViews) * 100));
                    return (
                      <div key={item.route} className="space-y-1.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-medium text-zinc-200">
                            {formatRouteName(item.route)}
                          </span>
                          <span className="font-mono text-sky-300 tabular-nums">
                            {item.views.toLocaleString()} views
                          </span>
                        </div>
                        <div className="h-2 rounded-full bg-white/[0.06] overflow-hidden">
                          <div className="h-full rounded-full bg-sky-400" style={{width: `${pct}%`}} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="rounded-2xl border border-white/[0.08] bg-[#0E1116] p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-base font-semibold text-white">
                  Visitor Platforms &amp; Devices
                </h3>
                <Smartphone className="w-4 h-4 text-emerald-400" />
              </div>
              {(analyticsData.byDevice ?? []).length === 0 ? (
                <p className="text-xs text-zinc-500 py-4">
                  No device telemetry recorded yet. Platform shares (iPhone, iPad, Android, Windows, Mac, Xbox One, Xbox One S, Xbox Series S, Xbox Series X, Xbox Scorpio, Wii U) populate as visitors browse.
                </p>
              ) : (
                <div className="space-y-3">
                  {(analyticsData.byDevice ?? []).map((item) => {
                    const sharePct =
                      totalDeviceEvents > 0
                        ? Math.round((item.events / totalDeviceEvents) * 100)
                        : 0;
                    return (
                      <div key={item.device} className="space-y-1.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-medium text-zinc-200">{item.device}</span>
                          <span className="font-mono text-emerald-300 tabular-nums">
                            {item.events.toLocaleString()} ({sharePct}%)
                          </span>
                        </div>
                        <div className="h-2 rounded-full bg-white/[0.06] overflow-hidden">
                          <div
                            className="h-full rounded-full bg-emerald-400"
                            style={{width: `${Math.max(4, sharePct)}%`}}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </section>

          {/* Per-Game Performance Leaderboard */}
          <section className="rounded-2xl border border-white/[0.08] bg-[#0E1116] p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-base font-semibold text-white">
                  Per-Game Performance ({sortedPerGame.length})
                </h3>
                <p className="text-xs text-zinc-400">
                  Click any column metric to sort titles by engagement, checkout intent, verified sales, or downloads.
                </p>
              </div>
              {selectedGameFilter !== 'all' && (
                <button
                  type="button"
                  onClick={() => setSelectedGameFilter('all')}
                  className="min-h-[36px] px-3 rounded-lg border border-white/10 text-xs text-zinc-300 hover:text-white self-start cursor-pointer"
                >
                  Show All Games
                </button>
              )}
            </div>

            {sortedPerGame.length === 0 ? (
              <p className="text-xs text-zinc-500 py-4">
                No games in the catalog yet. Upload or create a game in Owner Studio to track title metrics here.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-white/[0.08] text-zinc-400">
                      <th className="py-2.5 pr-4 font-medium">Game Title</th>
                      <th className="py-2.5 px-2 font-medium">Status</th>
                      {(
                        [
                          {key: 'gameViews', label: 'Views'},
                          {key: 'trailerPlays', label: 'Trailers'},
                          {key: 'checkoutClicks', label: 'Buy Clicks'},
                        ] as Array<{key: SortField; label: string}>
                      ).map((col) => (
                        <th key={col.key} className="py-2.5 px-2 text-right">
                          <button
                            type="button"
                            onClick={() => setSortField(col.key)}
                            className={`inline-flex items-center gap-1 font-medium cursor-pointer ${
                              sortField === col.key ? 'text-emerald-300' : 'text-zinc-400 hover:text-white'
                            }`}
                          >
                            <span>{col.label}</span>
                            <ArrowUpDown className="w-3 h-3" />
                          </button>
                        </th>
                      ))}
                      <th className="py-2.5 px-2 font-medium text-right">Buy CTR</th>
                      <th className="py-2.5 px-2 text-right">
                        <button
                          type="button"
                          onClick={() => setSortField('verifiedPurchases')}
                          className={`inline-flex items-center gap-1 font-medium cursor-pointer ${
                            sortField === 'verifiedPurchases'
                              ? 'text-emerald-300'
                              : 'text-zinc-400 hover:text-white'
                          }`}
                        >
                          <span>Verified Sales</span>
                          <ArrowUpDown className="w-3 h-3" />
                        </button>
                      </th>
                      <th className="py-2.5 px-2 text-right">
                        <button
                          type="button"
                          onClick={() => setSortField('authorizedDownloads')}
                          className={`inline-flex items-center gap-1 font-medium cursor-pointer ${
                            sortField === 'authorizedDownloads'
                              ? 'text-emerald-300'
                              : 'text-zinc-400 hover:text-white'
                          }`}
                        >
                          <span>Downloads</span>
                          <ArrowUpDown className="w-3 h-3" />
                        </button>
                      </th>
                      <th className="py-2.5 pl-3 font-medium text-right">Last Activity</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06]">
                    {sortedPerGame.map((gm: AnalyticsGameMetrics) => {
                      const isSelected = selectedGameFilter === gm.gameId;
                      return (
                        <tr
                          key={gm.gameId}
                          onClick={() =>
                            setSelectedGameFilter(isSelected ? 'all' : gm.gameId)
                          }
                          className={`transition-colors cursor-pointer ${
                            isSelected ? 'bg-emerald-500/10' : 'hover:bg-white/[0.03]'
                          }`}
                        >
                          <td className="py-3 pr-4 font-semibold text-white">{gm.gameTitle}</td>
                          <td className="py-3 px-2 capitalize text-zinc-400">{gm.status}</td>
                          <td className="py-3 px-2 text-right font-mono tabular-nums text-zinc-200">
                            {gm.gameViews}
                          </td>
                          <td className="py-3 px-2 text-right font-mono tabular-nums text-zinc-200">
                            {gm.trailerPlays}
                          </td>
                          <td className="py-3 px-2 text-right font-mono tabular-nums text-amber-300">
                            {gm.checkoutClicks}
                          </td>
                          <td className="py-3 px-2 text-right font-mono tabular-nums text-zinc-400">
                            {formatPercent(gm.checkoutClicks, gm.gameViews)}
                          </td>
                          <td className="py-3 px-2 text-right font-mono tabular-nums text-emerald-300">
                            {gm.verifiedPurchases}
                            {gm.refundedPurchases > 0 ? (
                              <span className="text-rose-400 ml-1">(-{gm.refundedPurchases})</span>
                            ) : null}
                          </td>
                          <td className="py-3 px-2 text-right font-mono tabular-nums text-zinc-200">
                            {gm.authorizedDownloads}
                          </td>
                          <td className="py-3 pl-3 text-right font-mono text-zinc-400 whitespace-nowrap">
                            {gm.lastActivityAt
                              ? new Date(gm.lastActivityAt).toLocaleString()
                              : '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Filterable Live Activity Stream */}
          <section className="rounded-2xl border border-white/[0.08] bg-[#0E1116] p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <h3 className="font-display text-base font-semibold text-white">
                Live Activity Stream ({filteredEvents.length})
              </h3>
              <div className="flex flex-wrap gap-1 p-1 rounded-xl border border-white/[0.08] bg-[#07080A]">
                {(
                  [
                    {key: 'all', label: 'All'},
                    {key: 'page_view', label: 'Pages'},
                    {key: 'game_view', label: 'Games'},
                    {key: 'trailer_play', label: 'Trailers'},
                    {key: 'checkout_click', label: 'Buy Clicks'},
                    {key: 'download_authorized', label: 'Downloads'},
                  ] as Array<{key: EventFilterKey; label: string}>
                ).map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => setEventFilter(item.key)}
                    className={`min-h-[32px] px-2.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      eventFilter === item.key
                        ? 'bg-white/15 text-white'
                        : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            {filteredEvents.length === 0 ? (
              <p className="text-xs text-zinc-500 py-4">
                No matching live storefront events recorded yet.
              </p>
            ) : (
              <div className="divide-y divide-white/[0.06] max-h-80 overflow-y-auto">
                {filteredEvents.map((ev) => (
                  <div
                    key={ev.id}
                    className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                  >
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <span
                        className={`inline-flex items-center gap-1.5 font-mono font-semibold ${
                          ev.type === 'checkout_click'
                            ? 'text-amber-300'
                            : ev.type === 'download_authorized'
                              ? 'text-emerald-300'
                              : ev.type === 'trailer_play'
                                ? 'text-sky-300'
                                : 'text-zinc-200'
                        }`}
                      >
                        {ev.type === 'checkout_click' ? (
                          <MousePointerClick className="w-3.5 h-3.5 shrink-0" />
                        ) : ev.type === 'download_authorized' ? (
                          <Download className="w-3.5 h-3.5 shrink-0" />
                        ) : ev.type === 'trailer_play' ? (
                          <Film className="w-3.5 h-3.5 shrink-0" />
                        ) : (
                          <Eye className="w-3.5 h-3.5 shrink-0" />
                        )}
                        <span>{formatEventLabel(ev.type)}</span>
                      </span>
                      <span aria-hidden="true" className="text-zinc-600">
                        ·
                      </span>
                      {ev.gameTitle ? (
                        <span className="font-semibold text-white truncate">{ev.gameTitle}</span>
                      ) : ev.route ? (
                        <span className="text-zinc-300">{formatRouteName(ev.route)}</span>
                      ) : null}
                      {ev.device && (
                        <>
                          <span aria-hidden="true" className="text-zinc-600">
                            ·
                          </span>
                          <span className="text-zinc-400 font-mono">{ev.device}</span>
                        </>
                      )}
                    </div>
                    <span className="font-mono text-zinc-500 tabular-nums shrink-0">
                      {new Date(ev.timestamp).toLocaleString()}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
