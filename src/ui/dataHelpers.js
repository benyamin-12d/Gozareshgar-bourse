import { comparePersian } from '../utils/format.js';

export function buildSectorLabelMap(state) {
  const labels = new Map();
  for (const [code, entry] of state.sectorCache || []) {
    if (entry?.sector_name) labels.set(String(code), entry.sector_name);
  }
  for (const info of state.instrumentInfo?.values?.() || []) {
    if (info?.sectorCode && info?.sectorName) labels.set(String(info.sectorCode), info.sectorName);
  }
  return labels;
}

export function sectorLabel(state, code, labels = null) {
  const key = String(code ?? '');
  if (!key) return 'صنعت نامشخص';
  const map = labels || buildSectorLabelMap(state);
  return map.get(key) || `صنعت ${key}`;
}

export function getSectorOptions(state) {
  const labels = buildSectorLabelMap(state);
  const codes = new Set();
  for (const stock of state.stocks || []) {
    if (stock.sectorCode) codes.add(String(stock.sectorCode));
  }
  for (const code of state.sectorCache?.keys?.() || []) codes.add(String(code));
  return [...codes]
    .map((code) => ({ code, label: sectorLabel(state, code, labels) }))
    .sort((a, b) => comparePersian(a.label, b.label));
}
