import {
  API,
  APIEvent,
  IndependentPlatformPlugin,
  Logging,
  PlatformConfig,
} from "homebridge";
import path from "path";
import { CameraAccessory, CameraConfig } from "./cameraAccessory";
import { Go2rtcManager } from "./streaming/go2rtcManager";
import { SourceProvider } from "./streaming/sourceProvider";

export interface CameraPlatformConfig extends PlatformConfig {
  cameras?: CameraConfig[];
  go2rtcPath?: string;
}

type Shutdownable = { shutdown(): void };

export class CameraPlatform implements IndependentPlatformPlugin {
  public readonly kDefaultPullInterval = 60000;

  public readonly sourceProvider: SourceProvider;

  private readonly delegates: Shutdownable[] = [];
  private readonly cameraIds = new Set<string>();

  constructor(
    public readonly log: Logging,
    public readonly config: CameraPlatformConfig,
    public readonly api: API
  ) {
    const workDir = path.join(api.user.storagePath(), "tapo-camera-ng");
    this.sourceProvider = new Go2rtcManager(log, { workDir, binaryPath: this.config.go2rtcPath });

    api.on(APIEvent.SHUTDOWN, () => {
      this.delegates.forEach((d) => d.shutdown());
      this.sourceProvider.stop();
    });

    void this.discoverDevices();
  }

  public claimCameraId(name: string): string {
    const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "cam";
    let id = base;
    let n = 2;
    while (this.cameraIds.has(id)) id = `${base}-${n++}`;
    this.cameraIds.add(id);
    return id;
  }

  public registerStreamingCamera(delegate: Shutdownable): void {
    this.delegates.push(delegate);
  }

  private async discoverDevices(): Promise<void> {
    await Promise.allSettled((this.config.cameras ?? []).map((c) => this.setupTapoCamera(c)));

    if (this.delegates.length === 0) return;
    try {
      await this.sourceProvider.start();
    } catch (err) {
      this.log.error(`Buffered video source failed to start: ${(err as Error).message}`);
    }
  }

  private async setupTapoCamera(cameraConfig: CameraConfig, retry = false): Promise<void> {
    try {
      const cameraAccessory = new CameraAccessory(this, cameraConfig);
      await cameraAccessory.setup();
    } catch (err) {
      const m = err instanceof Error && err.message.match(/Try again in (\d+) seconds/);
      if (m && !retry) {
        const seconds = parseInt(m[1], 10);
        this.log.warn(`Camera "${cameraConfig.name}" suspended. Retrying in ${seconds}s...`);
        await new Promise((r) => setTimeout(r, seconds * 1000));
        return this.setupTapoCamera(cameraConfig, true);
      }
      this.log.error(`Error during setup of camera "${cameraConfig.name}"`, err);
    }
  }
}
