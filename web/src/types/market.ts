export type MarketCode = "sh" | "sz" | "bj";

export type Stock = {
  symbol: string;
  code: string;
  name: string;
  market: MarketCode;
};

export type ChartPeriod = "minute" | "5d" | "day" | "week" | "month";

export type KlineBar = {
  time: string;
  ts?: number;
  open: number;
  high: number;
  low: number;
  close: number;
  preClose: number | null;
  change: number | null;
  pctChg: number | null;
  volume: number | null;
  amount: number | null;
  turnoverRate: number | null;
  turnoverRateF: number | null;
  volumeRatio: number | null;
  avgPrice?: number | null;
  matchVolume?: number | null;
  unmatchedVolume?: number | null;
  unmatchedSide?: "buy" | "sell" | null;
};

export type QuoteSnapshot = {
  stock: Stock;
  bars: KlineBar[];
  latest: KlineBar | null;
  sync?: {
    updated: boolean;
    message: string;
  };
};

export type StockListItem = Stock & {
  close: number | null;
  pctChg: number | null;
  tradeDate: string | null;
};

export type StockListPage = {
  items: StockListItem[];
  total: number;
  page: number;
  pageSize: number;
  q: string;
};

export type AuctionTick = {
  time: string;
  price: number;
  matchVolume: number | null;
  unmatchedVolume: number | null;
  unmatchedSide: "buy" | "sell" | null;
};

export type MinuteSnapshot = {
  bars: KlineBar[];
  preClose: number | null;
  auctionTicks?: AuctionTick[];
  limitUp?: number | null;
  limitDown?: number | null;
};

export type OrderLevel = {
  price: number | null;
  volume: number | null;
};

export type OrderBook = {
  bids: OrderLevel[];
  asks: OrderLevel[];
  price: number | null;
  preClose: number | null;
};

export type TickSide = "buy" | "sell" | "neutral";

export type TickTrade = {
  time: string;
  price: number;
  volume: number;
  amount: number;
  side: TickSide;
};

export type PriceBucket = {
  price: number;
  volume: number;
  ratio: number;
};

export type TickSnapshot = {
  trades: TickTrade[];
  prices: PriceBucket[];
  largeOrders: TickTrade[];
  preClose: number | null;
  largeAmount: number;
};
