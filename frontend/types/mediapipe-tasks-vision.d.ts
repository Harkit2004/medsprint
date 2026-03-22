declare module "@mediapipe/tasks-vision" {
  export type PoseLandmarkerResult = {
    landmarks: Array<Array<{ x: number; y: number; z: number; visibility?: number }>>;
  };

  export class FilesetResolver {
    static forVisionTasks(basePath: string): Promise<unknown>;
  }

  export class PoseLandmarker {
    static createFromOptions(
      vision: unknown,
      options: {
        baseOptions: { modelAssetPath: string; delegate?: "GPU" | "CPU" };
        runningMode: "VIDEO" | "IMAGE";
        numPoses?: number;
      },
    ): Promise<PoseLandmarker>;

    detectForVideo(video: HTMLVideoElement, timestampMs: number): PoseLandmarkerResult;
    close(): void;
  }
}
