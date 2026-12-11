import "server-only";
import { cache } from "react";
import { db } from "@/lib/db";
import { ttlCache } from "@/lib/ttl-cache";

type Settings = Awaited<ReturnType<typeof loadSettings>>;
const loadSettings = (organizationId: string) => db.storeSettings.findUniqueOrThrow({ where: { organizationId } });
const settingsCache = ttlCache<Settings>(30_000);

/**
 * Store settings for display (layout, pages), cached 30 s per process to save a database
 * round-trip per click. Sales and receipts read the settings fresh from the database.
 */
export const getSettings = cache((organizationId: string) => settingsCache.get(organizationId, () => loadSettings(organizationId)));

/** Fresh read, bypassing the cache (settings screen). */
export const getSettingsFresh = cache((organizationId: string) => loadSettings(organizationId));

export const clearSettingsCache = (organizationId?: string) => (organizationId ? settingsCache.delete(organizationId) : settingsCache.clear());

export function mediaUrl(id: string | null | undefined) {
  return id ? `/api/media/${id}` : null;
}
