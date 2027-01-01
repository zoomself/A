export type SyncDatasetId = "stocks" | "kline" | "auction";

export type SyncDataset = {
  id: SyncDatasetId;
  label: string;
  defaultChecked: boolean;
};

export const SYNC_DATASETS: SyncDataset[] = [
  {
    id: "stocks",
    label: "股票列表",
    defaultChecked: false,
  },
  {
    id: "kline",
    label: "日K线",
    defaultChecked: true,
  },
  {
    id: "auction",
    label: "集合竞价",
    defaultChecked: false,
  },
];

export const AUCTION_SYNC_DATASETS: SyncDatasetId[] = ["auction"];
export const CLOSE_SYNC_DATASETS: SyncDatasetId[] = ["kline"];

export const DEFAULT_SYNC_DATASETS: SyncDatasetId[] = SYNC_DATASETS.filter(
  (item) => item.defaultChecked,
).map((item) => item.id);

const DATASET_IDS = new Set<string>(SYNC_DATASETS.map((item) => item.id));

export function isSyncDatasetId(value: unknown): value is SyncDatasetId {
  return typeof value === "string" && DATASET_IDS.has(value);
}

export function normalizeSyncDatasets(
  value: unknown,
  fallback: SyncDatasetId[] = DEFAULT_SYNC_DATASETS,
): SyncDatasetId[] {
  if (!Array.isArray(value)) return [...fallback];
  const picked = [
    ...new Set(value.filter(isSyncDatasetId)),
  ];
  return picked;
}

export function requireSyncDatasets(value: unknown): SyncDatasetId[] {
  const picked = normalizeSyncDatasets(value, []);
  if (picked.length === 0) throw new Error("请至少选择一项数据");
  return picked;
}

export function datasetLabel(id: SyncDatasetId): string {
  return SYNC_DATASETS.find((item) => item.id === id)?.label ?? id;
}
