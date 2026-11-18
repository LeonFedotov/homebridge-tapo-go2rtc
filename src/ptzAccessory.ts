/**
 * HomeKit has no pan/tilt UI, so PTZ is exposed as momentary switches on the
 * camera accessory: four step buttons and one switch per preset. A tap runs the
 * move and the switch springs back off. They appear next to the camera's other
 * toggles and work with Siri and automations.
 */
import type { API, Logging, PlatformAccessory, Service } from "homebridge";
import {
  createSerialQueue,
  describePtzError,
  PresetSwitch,
  presetSubtype,
  PtzDirection,
  PTZ_STEP_BUTTONS,
} from "./ptz";
import { tapoErrorCode } from "./tapoError";

type HAP = API["hap"];

export type PtzControl = {
  move(direction: PtzDirection): Promise<void>;
  gotoPreset(name: string): Promise<void>;
};

export type PtzServiceOptions = {
  presets: readonly PresetSwitch[];
  stepButtons: boolean;
  /** How long a tapped switch shows "on" before springing back. */
  resetMs?: number;
};

const DEFAULT_RESET_MS = 1_000;

export function addPtzServices(
  hap: HAP,
  accessory: Pick<PlatformAccessory, "addService">,
  log: Pick<Logging, "warn">,
  control: PtzControl,
  options: PtzServiceOptions
): Service[] {
  // One motor: taps reach the camera one at a time, in the order they were made.
  const serial = createSerialQueue();
  const resetMs = options.resetMs ?? DEFAULT_RESET_MS;
  const momentary = (
    label: string,
    subtype: string,
    command: () => Promise<void>
  ): Service =>
    addMomentarySwitch(hap, accessory, log, label, subtype, () => serial(command), resetMs);

  const steps = options.stepButtons
    ? PTZ_STEP_BUTTONS.map(({ direction, name }) =>
        momentary(name, `ptz-step-${direction}`, () => control.move(direction))
      )
    : [];
  const presets = options.presets.map(({ preset, label }) =>
    momentary(label, presetSubtype(preset), () => control.gotoPreset(preset))
  );
  return [...steps, ...presets];
}

function addMomentarySwitch(
  hap: HAP,
  accessory: Pick<PlatformAccessory, "addService">,
  log: Pick<Logging, "warn">,
  label: string,
  subtype: string,
  run: () => Promise<void>,
  resetMs: number
): Service {
  const service = accessory.addService(hap.Service.Switch, label, subtype);
  service.addOptionalCharacteristic(hap.Characteristic.ConfiguredName);
  service.setCharacteristic(hap.Characteristic.ConfiguredName, label);

  const on = service.getCharacteristic(hap.Characteristic.On);
  on.onGet(() => false);
  on.onSet(async (value) => {
    if (!value) return;
    try {
      await run();
    } catch (err) {
      log.warn(`${label}: ${failureReason(err)}`);
      throw new hap.HapStatusError(hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE);
    } finally {
      setTimeout(() => on.updateValue(false), resetMs);
    }
  });
  return service;
}

function failureReason(err: unknown): string {
  const code = tapoErrorCode(err);
  if (code !== undefined) return describePtzError(code);
  return err instanceof Error ? err.message : String(err);
}
