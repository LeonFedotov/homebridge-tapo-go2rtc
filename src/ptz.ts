/**
 * Pure pan/tilt (PTZ) helpers: TAPO request shapes, preset parsing and
 * selection, and HomeKit-safe naming. HomeKit has no PTZ controls, so the
 * plugin exposes moves as momentary switches (see ptzAccessory.ts).
 */
import { tapoApiError, tapoErrorCode } from "./tapoError";
import type { TAPOCameraPtzRequest } from "./types/tapo";

export type PtzDirection = "left" | "right" | "up" | "down";

export type PtzPreset = { readonly id: string; readonly name: string };

/** A preset switch to create: the camera's preset name, and the HomeKit label to show. */
export type PresetSwitch = { readonly preset: string; readonly label: string };

export const DEFAULT_PTZ_STEP_DEGREES = 15;
export const MAX_PTZ_STEP_DEGREES = 180;

export const PTZ_STEP_BUTTONS: ReadonlyArray<{
  readonly direction: PtzDirection;
  readonly name: string;
}> = [
  { direction: "left", name: "Pan Left" },
  { direction: "right", name: "Pan Right" },
  { direction: "up", name: "Tilt Up" },
  { direction: "down", name: "Tilt Down" },
];

const UNIT_VECTORS: Record<PtzDirection, readonly [number, number]> = {
  left: [-1, 0],
  right: [1, 0],
  up: [0, 1],
  down: [0, -1],
};

/** Codes a camera without a pan/tilt motor answers preset/motor requests with. */
const UNSUPPORTED_CODES: ReadonlySet<number> = new Set([-40210, -40106, -40105]);
/** The preset id we sent no longer exists (deleted, or re-saved under a new id). */
const STALE_PRESET_CODES: ReadonlySet<number> = new Set([-64302, -64321]);
const PRESET_NOT_FOUND = -64302;

const PTZ_ERROR_MESSAGES: Readonly<Record<number, string>> = {
  [-64324]:
    "privacy mode is on: turn the camera's Eyes (privacy) switch back on to move it",
  [-64303]: "the camera is on patrol: stop patrol in the Tapo app first",
  [-64304]: "the camera is at the end of its pan/tilt range",
  [-64302]: "preset not found on the camera: check its name in the Tapo app",
  [-64321]: "preset not found on the camera: check its name in the Tapo app",
  [-40210]: "this camera does not support pan/tilt",
  [-40106]: "this camera does not support pan/tilt",
  [-40105]: "this camera does not support pan/tilt",
};

export const GET_PRESETS_REQUEST: TAPOCameraPtzRequest = {
  method: "getPresetConfig",
  params: { preset: { name: ["preset"] } },
};

export function resolveStepDegrees(configured: number | undefined): number {
  if (configured === undefined || !Number.isFinite(configured)) {
    return DEFAULT_PTZ_STEP_DEGREES;
  }
  return Math.min(MAX_PTZ_STEP_DEGREES, Math.max(1, Math.round(configured)));
}

/** A relative move of `degrees` in `direction`. */
export function moveRequest(
  direction: PtzDirection,
  degrees: number
): TAPOCameraPtzRequest {
  const [x, y] = UNIT_VECTORS[direction];
  return {
    method: "motorMove",
    params: {
      motor: {
        move: { x_coord: String(x * degrees), y_coord: String(y * degrees) },
      },
    },
  };
}

export function gotoPresetRequest(id: string): TAPOCameraPtzRequest {
  return {
    method: "motorMoveToPreset",
    params: { preset: { goto_preset: { id } } },
  };
}

/** Parses `getPresetConfig`'s parallel `id[]` / `name[]` arrays. */
export function parsePresets(result: unknown): PtzPreset[] {
  const list = (
    result as { preset?: { preset?: { id?: unknown; name?: unknown } } } | undefined
  )?.preset?.preset;
  if (!list || !Array.isArray(list.id) || !Array.isArray(list.name)) {
    return [];
  }
  const names = list.name as unknown[];
  return (list.id as unknown[])
    .slice(0, names.length)
    .map((id, i) => ({ id: String(id), name: String(names[i] ?? "").trim() }))
    .filter((preset) => preset.name.length > 0);
}

/** Case- and whitespace-insensitive identity of a preset name. */
export function presetKey(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

export function presetSubtype(name: string): string {
  return `ptz-preset-${presetKey(name).replace(/ /g, "-")}`;
}

/**
 * A name HomeKit accepts: letters, digits, spaces and apostrophes, starting
 * and ending with a letter or digit. Preset names come from the Tapo app and
 * can hold anything.
 */
export function homeKitName(raw: string, fallback: string): string {
  const cleaned = raw
    .replace(/[^\p{L}\p{N} ']+/gu, " ")
    .replace(/\s+/g, " ")
    .replace(/^[ ']+|[ ']+$/g, "");
  if (cleaned.length === 0) {
    return fallback;
  }
  return cleaned.length === 1 ? `Preset ${cleaned}` : cleaned;
}

function uniqueByKey(names: readonly string[]): string[] {
  const seen = new Set<string>();
  return names
    .map((name) => name.trim())
    .filter((name) => {
      const key = presetKey(name);
      if (key.length === 0 || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

function withUniqueLabels(presets: readonly string[]): PresetSwitch[] {
  const used = new Set<string>();
  return presets.map((preset, i) => {
    const base = homeKitName(preset, `Preset ${i + 1}`);
    let label = base;
    for (let n = 2; used.has(label.toLowerCase()); n++) label = `${base} ${n}`;
    used.add(label.toLowerCase());
    return { preset, label };
  });
}

/**
 * Which preset switches to create.
 *
 * - No names configured: every preset found on the camera.
 * - Names configured: those, in config order and with the camera's spelling.
 *   Names the camera doesn't have are returned as `missing`.
 * - Camera unreachable at startup (`discovered` undefined): the configured
 *   names as given. They are resolved to ids when tapped.
 */
export function planPresetSwitches(
  configured: readonly string[] | undefined,
  discovered: readonly PtzPreset[] | undefined
): { switches: PresetSwitch[]; missing: string[] } {
  const wanted = uniqueByKey(configured ?? []);
  if (!discovered) {
    return { switches: withUniqueLabels(wanted), missing: [] };
  }
  if (wanted.length === 0) {
    return {
      switches: withUniqueLabels(uniqueByKey(discovered.map((p) => p.name))),
      missing: [],
    };
  }
  const byKey = new Map(discovered.map((p) => [presetKey(p.name), p.name]));
  const found = wanted.flatMap((name) => byKey.get(presetKey(name)) ?? []);
  const missing = wanted.filter((name) => !byKey.has(presetKey(name)));
  return { switches: withUniqueLabels(found), missing };
}

/**
 * Go to a preset by name. Ids are cached (seeded from the startup list) and
 * refetched when a name is unknown, or after the camera reports a stale id.
 */
export function createPresetGoto(
  fetchPresets: () => Promise<readonly PtzPreset[]>,
  gotoPresetId: (id: string) => Promise<void>,
  initial?: readonly PtzPreset[]
): (name: string) => Promise<void> {
  let cache = initial;
  const find = (name: string) =>
    cache?.find((preset) => presetKey(preset.name) === presetKey(name));

  return async (name) => {
    let preset = find(name);
    if (!preset) {
      cache = await fetchPresets();
      preset = find(name);
    }
    if (!preset) {
      throw tapoApiError(PRESET_NOT_FOUND, `Preset "${name}" not found on the camera`);
    }
    try {
      await gotoPresetId(preset.id);
    } catch (err) {
      const code = tapoErrorCode(err);
      if (code !== undefined && STALE_PRESET_CODES.has(code)) cache = undefined;
      throw err;
    }
  };
}

/** Runs tasks one at a time in submission order; a failure does not stop the queue. */
export function createSerialQueue(): <T>(task: () => Promise<T>) => Promise<T> {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(task: () => Promise<T>): Promise<T> => {
    const run = tail.then(task);
    tail = run.catch(() => undefined);
    return run;
  };
}

export function isPtzUnsupported(code: number | undefined): boolean {
  return code !== undefined && UNSUPPORTED_CODES.has(code);
}

export function describePtzError(code: number | undefined): string {
  if (code === undefined) return "camera error";
  return PTZ_ERROR_MESSAGES[code] ?? `camera error ${code}`;
}
