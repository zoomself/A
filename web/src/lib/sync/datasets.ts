export type SyncDatasetId = "stocks" | "kline";

export type SyncDataset = {
  id: SyncDatasetId;
  label: string;
  hint: string;
  defaultChecked: boolean;
};

export const SYNC_DATASETS: SyncDataset[] = [
  {
    id: "stocks",
    label: "股票列表",
    hint: "更新本地收录的股票。新股、更名和退市都靠这一项。",
    defaultChecked: false,
  },
  {
    id: "kline",
    label: "日K线",
    hint: "按本地名单补齐日K。平时点开股票也会自动更新那一只。",
    defaultChecked: true,
  },
];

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
