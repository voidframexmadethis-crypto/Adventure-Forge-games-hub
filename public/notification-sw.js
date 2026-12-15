// Handles notification clicks and browser-scheduled drop checks for game alerts.
const DROP_STATE_CACHE = 'adf-drop-state-v1';
const DROP_STATE_URL = new URL('/__adf-drop-state-v1.json', self.location.origin).href;
const DROP_CHECK_TAG = 'adf-drop-check';

function dateValue(value) {
  const parsed = Date.parse(value || '');
  return Number.isNaN(parsed) ? 0 : parsed;
}

function findGameForRelease(release, games) {
  if (release.gameId) {
    const byId = games.find((game) => game && game.id === release.gameId);
    if (byId) return byId;
  }
  const releaseTitle = String(release.title || '').trim().toLowerCase();
  return games.find(
    (game) => game && String(game.title || '').trim().toLowerCase() === releaseTitle,
  );
}

function buildDrops(games, releases) {
  const drops = [];
  const gamesWithReleases = new Set();

  for (const release of Array.isArray(releases) ? releases : []) {
    if (!release || release.status !== 'published') continue;
    const game = findGameForRelease(release, games);
    const gameId = (game && game.id) || release.gameId || '';
    if (gameId) gamesWithReleases.add(gameId);
    const version = String(release.version || '').replace(/^v/i, '');
    const description = String(release.description || '').trim();
    drops.push({
      key: `release:${release.id}`,
      label: version === '1.0.0' ? 'New game drop' : 'New release',
      title: String(release.title || 'New release'),
      subtitle: `v${version}${description ? ` · ${description}` : ' is available now.'}`,
      date: release.publishedAt || release.createdAt || release.releaseDate || '',
      gameId,
    });
  }

  for (const game of Array.isArray(games) ? games : []) {
    if (!game || !game.id) continue;
    if (game.status === 'upcoming') {
      drops.push({
        key: `game:${game.id}`,
        label: 'Upcoming game drop',
        title: String(game.title || 'Upcoming game'),
        subtitle: String(game.tagline || `Coming soon in ${game.category || 'the store'}.`),
        date: game.updatedAt || game.releasePlaceholder || '',
        gameId: game.id,
      });
      continue;
    }
    if (game.status !== 'published') continue;
    if (gamesWithReleases.has(game.id)) continue;
    drops.push({
      key: `game:${game.id}`,
      label: 'New game drop',
      title: String(game.title || 'New game'),
      subtitle: String(game.tagline || `New in ${game.category || 'the store'}.`),
      date: game.updatedAt || game.releasePlaceholder || '',
      gameId: game.id,
    });
  }

  return drops.sort(
    (a, b) => dateValue(b.date) - dateValue(a.date) || a.title.localeCompare(b.title),
  );
}

async function readJson(path) {
  const response = await fetch(`${path}?v=${Date.now()}`, {cache: 'no-store'});
  if (!response.ok) return null;
  const type = (response.headers.get('content-type') || '').toLowerCase();
  if (!type.includes('application/json')) return null;
  return response.json();
}

async function readDropState() {
  try {
    const cache = await caches.open(DROP_STATE_CACHE);
    const response = await cache.match(DROP_STATE_URL);
    if (!response) return {initialized: false, known: []};
    const data = await response.json();
    return {
      initialized: data.initialized === true,
      known: Array.isArray(data.known)
        ? data.known.filter((item) => typeof item === 'string')
        : [],
    };
  } catch {
    return {initialized: false, known: []};
  }
}

async function writeDropState(state) {
  try {
    const cache = await caches.open(DROP_STATE_CACHE);
    await cache.put(
      DROP_STATE_URL,
      new Response(JSON.stringify(state), {
        headers: {'Content-Type': 'application/json'},
      }),
    );
  } catch {
    // Cache storage can be blocked; foreground alerts still work.
  }
}

function showDropNotification(drop) {
  const text = String(drop.subtitle || '').replace(/\s+/g, ' ').trim();
  const body = text
    ? text.length > 140
      ? `${text.slice(0, 137)}...`
      : text
    : 'Open Adventure Forge to see the new drop.';
  return self.registration.showNotification(`${drop.label}: ${drop.title}`, {
    body,
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    tag: drop.key,
    renotify: true,
    requireInteraction: true,
    timestamp: Date.now(),
    data: {
      url: drop.gameId ? `/#/game/${encodeURIComponent(drop.gameId)}` : '/#/new',
    },
  });
}

async function checkForNewDropsInBackground() {
  const [catalog, releases] = await Promise.all([
    readJson('/catalog.json').catch(() => null),
    readJson('/releases.json').catch(() => null),
  ]);
  if (!catalog || !Array.isArray(catalog.games)) return;

  const drops = buildDrops(
    catalog.games,
    releases && Array.isArray(releases.releases) ? releases.releases : [],
  );
  const state = await readDropState();
  const keys = drops.map((drop) => drop.key);

  if (!state.initialized) {
    await writeDropState({initialized: true, known: keys});
    return;
  }

  const known = new Set(state.known);
  const newDrops = drops.filter((drop) => !known.has(drop.key));
  if (newDrops.length === 0) return;

  await writeDropState({
    initialized: true,
    known: Array.from(new Set([...state.known, ...newDrops.map((drop) => drop.key)])).slice(
      -500,
    ),
  });

  for (const drop of newDrops.slice(0, 3)) {
    try {
      await showDropNotification(drop);
    } catch {
      // Some browsers reject system notifications. The in-store alert still works.
    }
  }
}

self.addEventListener('periodicsync', (event) => {
  if (event.tag !== DROP_CHECK_TAG) return;
  event.waitUntil(checkForNewDropsInBackground().catch(() => undefined));
});

self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || data.type !== 'ADF_DROP_KEYS' || !Array.isArray(data.keys)) return;
  const known = data.keys.filter((key) => typeof key === 'string').slice(-500);
  event.waitUntil(writeDropState({initialized: true, known}));
});

self.addEventListener('notificationclick', (event) => {
  const notification = event.notification;
  notification.close();
  const data = notification.data || {};
  const targetUrl = new URL(data.url || '/#/new', self.location.origin).href;

  event.waitUntil(
    (async () => {
      const windowClients = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });
      for (const client of windowClients) {
        if ('focus' in client) {
          await client.focus();
          if ('navigate' in client) {
            await client.navigate(targetUrl);
          }
          return;
        }
      }
      if (self.clients.openWindow) {
        await self.clients.openWindow(targetUrl);
      }
    })(),
  );
});
