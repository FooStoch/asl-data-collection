import { FilesetResolver, HolisticLandmarker } from "@mediapipe/tasks-vision";

type Point = { x: number; y: number; z: number; visibility?: number };
type LandmarkFrame = {
  timestamp_seconds: number;
  pose: Point[] | null;
  left_hand: Point[] | null;
  right_hand: Point[] | null;
};
type Request =
  | { id: number; type: "init"; wasmUrl: string; modelUrl: string }
  | { id: number; type: "detect"; timestampMs: number; bitmap: ImageBitmap };
type Response =
  | { id: number; type: "ready" }
  | { id: number; type: "frame"; frame: LandmarkFrame }
  | { id: number; type: "error"; message: string };
type WorkerScope = {
  onmessage: ((event: MessageEvent<Request>) => void) | null;
  postMessage(message: Response): void;
};

const workerScope = self as unknown as WorkerScope;
let landmarker: HolisticLandmarker | null = null;

function pack(points?: Point[][]): Point[] | null {
  const first = points?.[0];
  return first?.map(({ x, y, z, visibility }) => ({
    x: Number(x.toFixed(5)),
    y: Number(y.toFixed(5)),
    z: Number(z.toFixed(5)),
    ...(visibility === undefined ? {} : { visibility: Number(visibility.toFixed(5)) }),
  })) ?? null;
}

workerScope.onmessage = async (event) => {
  const request = event.data;
  try {
    if (request.type === "init") {
      const vision = await FilesetResolver.forVisionTasks(request.wasmUrl);
      landmarker = await HolisticLandmarker.createFromOptions(vision, {
        baseOptions: { modelAssetPath: request.modelUrl },
        runningMode: "VIDEO",
        minPoseDetectionConfidence: 0.5,
      });
      workerScope.postMessage({ id: request.id, type: "ready" });
      return;
    }

    if (!landmarker) throw new Error("The MediaPipe worker was not initialized.");
    const result = landmarker.detectForVideo(request.bitmap, request.timestampMs);
    request.bitmap.close();
    workerScope.postMessage({
      id: request.id,
      type: "frame",
      frame: {
        timestamp_seconds: request.timestampMs / 1000,
        pose: pack(result.poseLandmarks),
        left_hand: pack(result.leftHandLandmarks),
        right_hand: pack(result.rightHandLandmarks),
      },
    });
  } catch (cause) {
    if (request.type === "detect") request.bitmap.close();
    workerScope.postMessage({
      id: request.id,
      type: "error",
      message: cause instanceof Error ? cause.message : "MediaPipe processing failed.",
    });
  }
};
