// The admin's choices the engine keeps (home's Control panel → Apps sets them
// through PUT /admin/conversion). One row per setting, its value JSON; a
// setting never saved, or one that no longer reads, is its default.
import { z } from "zod";
import type { Db } from "./db.js";
import { DEFAULT_CONVERSION, MEMORY_MAX_MB, MEMORY_MIN_MB, fromLegacy, legacyOf, type ConversionSettings } from "./hls.js";
import { DEFAULT_COPIES, DEFAULT_JOBS, copySettingsSchema, jobSettingsSchema, type CopySettings, type JobSettings } from "./copies.js";

export const conversionSchema = z.object({
  storage: z.enum(["memory", "memory-disk", "disk"]),
  memoryMb: z.number().int().min(MEMORY_MIN_MB).max(MEMORY_MAX_MB),
  maxViewers: z.number().int().min(1).max(50),
  hardware: z.enum(["auto", "cpu", "gpu"]),
  remoteQuality: z.union([z.literal(1080), z.literal(720), z.literal(480)]).nullable()
});

/** What engines before 0.35 had, and a home of then still sends. */
const legacySchema = z.object({
  memoryPerViewerMb: z.number().int().min(0).max(MEMORY_MAX_MB),
  whenFull: z.enum(["disk", "wait"])
}).partial();

/** `patch` over `current`. A patch in the old words (a home from before 0.35,
 *  or a row saved then) that says something else than the new settings
 *  amount to is taken in the old words; one that only repeats them is not
 *  (home's new page sends the new words alone). */
export function mergeConversion(current: ConversionSettings, patch: unknown): ConversionSettings {
  const body = patch && typeof patch === "object" ? patch as Record<string, unknown> : {};
  const merged = conversionSchema.parse({ ...current, ...body });
  const legacy = legacySchema.parse({ memoryPerViewerMb: body.memoryPerViewerMb, whenFull: body.whenFull });
  const was = legacyOf(merged);
  const asked = { memoryPerViewerMb: legacy.memoryPerViewerMb ?? was.memoryPerViewerMb, whenFull: legacy.whenFull ?? was.whenFull };
  if (asked.memoryPerViewerMb === was.memoryPerViewerMb && asked.whenFull === was.whenFull) return merged;
  return { ...merged, ...fromLegacy(asked, merged.maxViewers, merged.memoryMb) };
}

const CONVERSION_KEY = "conversion";

export function readConversion(db: Db): ConversionSettings {
  const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(CONVERSION_KEY) as { value: string } | undefined;
  if (!row) return { ...DEFAULT_CONVERSION };
  try {
    return mergeConversion(DEFAULT_CONVERSION, JSON.parse(row.value));
  } catch {
    return { ...DEFAULT_CONVERSION };
  }
}

export function saveConversion(db: Db, settings: ConversionSettings): void {
  save(db, CONVERSION_KEY, settings);
}

function save(db: Db, key: string, value: unknown): void {
  db.prepare(`INSERT INTO settings (key, value) VALUES (?, ?)
    ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`)
    .run(key, JSON.stringify(value));
}

// When the queue of copies and fills works (copies.ts, home's Settings › Video).
const JOBS_KEY = "jobs";

export function readJobs(db: Db): JobSettings {
  const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(JOBS_KEY) as { value: string } | undefined;
  try {
    return row ? jobSettingsSchema.parse({ ...DEFAULT_JOBS, ...(JSON.parse(row.value) as object) }) : { ...DEFAULT_JOBS };
  } catch {
    return { ...DEFAULT_JOBS };
  }
}

export function saveJobs(db: Db, settings: JobSettings): void {
  save(db, JOBS_KEY, settings);
}

// Copies kept for download (copies.ts): how much room they may take together.
const COPIES_KEY = "copies";

export function readCopies(db: Db): CopySettings {
  const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(COPIES_KEY) as { value: string } | undefined;
  try {
    return row ? copySettingsSchema.parse({ ...DEFAULT_COPIES, ...(JSON.parse(row.value) as object) }) : { ...DEFAULT_COPIES };
  } catch {
    return { ...DEFAULT_COPIES };
  }
}

export function saveCopies(db: Db, settings: CopySettings): void {
  save(db, COPIES_KEY, settings);
}

// The folder for video the admin chose in home (video-folder.ts); null until
// then, and the container's TRANSCODE_PATH is used.
const FOLDER_KEY = "video-folder";

export function readVideoFolder(db: Db): string | null {
  const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(FOLDER_KEY) as { value: string } | undefined;
  try {
    const value: unknown = row ? JSON.parse(row.value) : null;
    return typeof value === "string" && value.trim() !== "" ? value : null;
  } catch {
    return null;
  }
}

export function saveVideoFolder(db: Db, folder: string | null): void {
  save(db, FOLDER_KEY, folder);
}

// Finding intros, recaps and credits by itself (detect.ts): on unless the admin
// turned it off on home's Settings → Video. It reads every episode's sound and
// picture once, which a small server may rather not spend.
export const detectionSchema = z.object({ enabled: z.boolean() });
export type DetectionSettings = z.infer<typeof detectionSchema>;

const DETECTION_KEY = "detection";

export function readDetection(db: Db): DetectionSettings {
  const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(DETECTION_KEY) as { value: string } | undefined;
  try {
    return row ? detectionSchema.parse(JSON.parse(row.value)) : { enabled: true };
  } catch {
    return { enabled: true };
  }
}

export function saveDetection(db: Db, settings: DetectionSettings): void {
  save(db, DETECTION_KEY, settings);
}

// The day's sweep (app.ts) on home's clock: a home that schedules it (Scheduled
// jobs › Tidy the video app, home 4.108+) says so with each library sync, and the
// engine's own daily timer stands down while that word is fresh. A home too old
// to say it, or one that stopped calling, leaves the engine sweeping by itself.
const HOME_SWEEPS_KEY = "homeSweepsAt";

export function readHomeSweepsAt(db: Db): number | null {
  const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(HOME_SWEEPS_KEY) as { value: string } | undefined;
  try {
    const value: unknown = row ? JSON.parse(row.value) : null;
    return typeof value === "number" && Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

export function saveHomeSweepsAt(db: Db, at: number): void {
  save(db, HOME_SWEEPS_KEY, at);
}
