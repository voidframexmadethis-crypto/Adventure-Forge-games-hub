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

// The site has no backend. Analytics events stay off to avoid failed network calls.
export function reportAnalyticsEvent(_payload: ClientAnalyticsPayload): void {
  // No server endpoint in static mode.
}
