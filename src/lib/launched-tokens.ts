/**
 * Browser-local registry of verified launched/imported Ammora V4 bonding curves.
 * Stored under `my_launchpad_saved_curves` in `localStorage`.
 */

export const SAVED_CURVES_STORAGE_KEY = 'my_launchpad_saved_curves';
/** Dedicated registry for tokens explicitly created via /create on this browser. */
export const MY_CREATED_CURVES_STORAGE_KEY = 'liberty_my_created_curves_v1';

export interface SavedCurveEntry {
  curveAddress: `0x${string}`;
  tokenAddress: `0x${string}`;
  symbol: string;
  name?: string;
  status?: number;
  creator?: string;
  configId?: string;
  imageUrl?: string;
  addedAt: number;
}

function isValidHexAddress(value: unknown): value is `0x${string}` {
  return typeof value === 'string' && /^0x[0-9a-fA-F]{40}$/.test(value.trim());
}

export function readSavedCurves(): SavedCurveEntry[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(SAVED_CURVES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const cleaned: SavedCurveEntry[] = [];
    const seen = new Set<string>();
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      if (!isValidHexAddress(obj.curveAddress) || !isValidHexAddress(obj.tokenAddress)) continue;
      const key = obj.curveAddress.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      cleaned.push({
        curveAddress: obj.curveAddress.trim() as `0x${string}`,
        tokenAddress: obj.tokenAddress.trim() as `0x${string}`,
        symbol: typeof obj.symbol === 'string' && obj.symbol.trim() ? obj.symbol.trim() : 'TOKEN',
        name: typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : undefined,
        status: typeof obj.status === 'number' ? obj.status : undefined,
        imageUrl: typeof obj.imageUrl === 'string' && obj.imageUrl.trim() ? obj.imageUrl.trim() : undefined,
        addedAt: typeof obj.addedAt === 'number' ? obj.addedAt : Date.now(),
      });
    }
    return cleaned.sort((a, b) => b.addedAt - a.addedAt);
  } catch {
    return [];
  }
}

export function upsertSavedCurve(
  entry: Omit<SavedCurveEntry, 'addedAt'> & { addedAt?: number },
): SavedCurveEntry[] {
  if (typeof window === 'undefined') return [];
  if (!isValidHexAddress(entry.curveAddress) || !isValidHexAddress(entry.tokenAddress)) {
    return readSavedCurves();
  }
  const existing = readSavedCurves();
  const key = entry.curveAddress.toLowerCase();
  const prev = existing.find((e) => e.curveAddress.toLowerCase() === key);
  const merged: SavedCurveEntry = {
    curveAddress: entry.curveAddress.trim() as `0x${string}`,
    tokenAddress: entry.tokenAddress.trim() as `0x${string}`,
    symbol: entry.symbol.trim() || prev?.symbol || 'TOKEN',
    name: entry.name?.trim() || prev?.name,
    status: entry.status ?? prev?.status,
    imageUrl: entry.imageUrl?.trim() || prev?.imageUrl,
    addedAt: entry.addedAt ?? Date.now(),
  };
  const next = [merged, ...existing.filter((e) => e.curveAddress.toLowerCase() !== key)];
  try {
    window.localStorage.setItem(SAVED_CURVES_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore quota errors
  }
  return next;
}

export function removeSavedCurve(curveAddress: string): SavedCurveEntry[] {
  if (typeof window === 'undefined') return [];
  const key = curveAddress.trim().toLowerCase();
  const next = readSavedCurves().filter((e) => e.curveAddress.toLowerCase() !== key);
  try {
    window.localStorage.setItem(SAVED_CURVES_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore quota errors
  }
  return next;
}

export function readMyCreatedCurves(): SavedCurveEntry[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(MY_CREATED_CURVES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const cleaned: SavedCurveEntry[] = [];
    const seen = new Set<string>();
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      if (!isValidHexAddress(obj.curveAddress) || !isValidHexAddress(obj.tokenAddress)) continue;
      const key = obj.curveAddress.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      cleaned.push({
        curveAddress: obj.curveAddress.trim() as `0x${string}`,
        tokenAddress: obj.tokenAddress.trim() as `0x${string}`,
        symbol: typeof obj.symbol === 'string' && obj.symbol.trim() ? obj.symbol.trim() : 'TOKEN',
        name: typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : undefined,
        status: typeof obj.status === 'number' ? obj.status : undefined,
        creator: typeof obj.creator === 'string' && obj.creator.trim() ? obj.creator.trim() : undefined,
        configId: typeof obj.configId === 'string' && obj.configId.trim() ? obj.configId.trim() : undefined,
        imageUrl: typeof obj.imageUrl === 'string' && obj.imageUrl.trim() ? obj.imageUrl.trim() : undefined,
        addedAt: typeof obj.addedAt === 'number' ? obj.addedAt : Date.now(),
      });
    }
    return cleaned.sort((a, b) => b.addedAt - a.addedAt);
  } catch {
    return [];
  }
}

export function recordCreatedCurve(
  entry: Omit<SavedCurveEntry, 'addedAt'> & { addedAt?: number },
): SavedCurveEntry[] {
  if (typeof window === 'undefined') return [];
  if (!isValidHexAddress(entry.curveAddress) || !isValidHexAddress(entry.tokenAddress)) {
    return readMyCreatedCurves();
  }
  const existing = readMyCreatedCurves();
  const key = entry.curveAddress.toLowerCase();
  const prev = existing.find((e) => e.curveAddress.toLowerCase() === key);
  const merged: SavedCurveEntry = {
    curveAddress: entry.curveAddress.trim() as `0x${string}`,
    tokenAddress: entry.tokenAddress.trim() as `0x${string}`,
    symbol: entry.symbol.trim() || prev?.symbol || 'TOKEN',
    name: entry.name?.trim() || prev?.name,
    status: entry.status ?? prev?.status,
    creator: entry.creator?.trim() || prev?.creator,
    configId: entry.configId?.trim() || prev?.configId,
    imageUrl: entry.imageUrl?.trim() || prev?.imageUrl,
    addedAt: entry.addedAt ?? Date.now(),
  };
  const next = [merged, ...existing.filter((e) => e.curveAddress.toLowerCase() !== key)];
  try {
    window.localStorage.setItem(MY_CREATED_CURVES_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore quota errors
  }
  return next;
}
