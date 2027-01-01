export type StreamTier = "main" | "sub";

/** A camera with two RTSP tiers (Tapo, Xiaomi, any ONVIF/RTSP camera). */
export type CameraSourceConfig = {
  id: string;
  mainUrl: string;
  subUrl: string;
};

/**
 * A buffered source of camera video: holds persistent connections to each
 * camera, absorbs reconnects, and fans out to any number of local consumers.
 * go2rtc implements this today; a pure-TS buffer could replace it behind the
 * same interface.
 */
export interface SourceProvider {
  /** Must be called for every camera before start(). */
  registerCamera(config: CameraSourceConfig): void;

  /** Resolve the binary, write config, spawn and wait until healthy. */
  start(): Promise<void>;

  isReady(): boolean;

  /** Local relay URL for one tier of a camera. */
  getSourceUrl(cameraId: string, tier: StreamTier): string;

  /** Latest JPEG frame for a camera. */
  getFrame(cameraId: string): Promise<Buffer>;

  stop(): void;
}
