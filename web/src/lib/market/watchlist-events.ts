const WATCHLIST_EVENT = "chengshi:watchlist";

export function notifyWatchlistChanged() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(WATCHLIST_EVENT));
}

export function subscribeWatchlistChanged(onChange: () => void) {
  window.addEventListener(WATCHLIST_EVENT, onChange);
  return () => window.removeEventListener(WATCHLIST_EVENT, onChange);
}
