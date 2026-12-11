export type ClientAnalyticsEventType =
  | 'page_view'
  | 'game_view'
  | 'checkout_click'
  | 'trailer_play';

export interface ClientAnalyticsPayload {
  type: ClientAnalyticsEventType;
  route?: string;
  gameId?: string;
}

export function reportAnalyticsEvent(payload: ClientAnalyticsPayload): void {
  try {
    const body = JSON.stringify(payload);
    if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      const blob = new Blob([body], {type: 'application/json'});
      if (navigator.sendBeacon('/api/analytics/event', blob)) {
        return;
      }
    }
    void fetch('/api/analytics/event', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body,
      keepalive: true,
    }).catch(() => undefined);
  } catch {
    // Analytics must never interrupt storefront navigation or checkout
  }
}
