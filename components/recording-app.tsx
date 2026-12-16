"use client";

import { useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";

type Point = { x: number; y: number; z: number; visibility?: number };
type LandmarkFrame = {
  timestamp_seconds: number;
  pose: Point[] | null;
  left_hand: Point[] | null;
  right_hand: Point[] | null;
};

const MODEL_URL = "https://storage.googleapis.com/mediapipe-models/holistic_landmarker/holistic_landmarker/float16/1/holistic_landmarker.task";
const WASM_URL = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.4.0/wasm";

type WorkerResponse =
  | { id: number; type: "ready" }
  | { id: number; type: "frame"; frame: LandmarkFrame }
  | { id: number; type: "error"; message: string };

function once(target: HTMLMediaElement, event: "loadedmetadata" | "loadeddata" | "seeked") {
  return new Promise<void>((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cleanup = () => {
      target.removeEventListener(event, onSuccess);
      target.removeEventListener("error", onError);
      if (timer !== undefined) clearTimeout(timer);
    };
    const onSuccess = () => { cleanup(); resolve(); };
    const onError = () => { cleanup(); reject(new Error("Could not read the recorded video.")); };
    target.addEventListener(event, onSuccess, { once: true });
    target.addEventListener("error", onError, { once: true });
    timer = setTimeout(() => {
      cleanup();
      reject(new Error(`Timed out waiting for the recorded video (${event}).`));
    }, 20_000);
  });
}

function withTimeout<T>(promise: PromiseLike<T>, step: string, milliseconds = 90_000) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    Promise.resolve(promise),
    new Promise<T>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${step} timed out. Check your internet connection and try again.`)), milliseconds);
    }),
  ]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

async function extractLandmarks(
  blob: Blob,
  recordedDurationSeconds: number,
  onProgress: (value: number) => void,
  onStage: (value: string) => void,
) {
  let nextRequestId = 0;
  const worker = new Worker(new URL("./mediapipe.worker.ts", import.meta.url), { type: "module" });
  const video = document.createElement("video");
  const url = URL.createObjectURL(blob);
  video.muted = true;
  video.preload = "auto";
  video.src = url;
  try {
    onStage("Loading MediaPipe runtime and landmark model...");
    const ready = await withTimeout(workerRequest(worker, ++nextRequestId, {
      type: "init", wasmUrl: WASM_URL, modelUrl: MODEL_URL,
    }), "Loading the MediaPipe runtime and landmark model");
    if (ready.type !== "ready") throw new Error("MediaPipe did not finish initializing.");

    onStage("Reading the recorded video...");
    const metadata = once(video, "loadedmetadata");
    video.load();
    await metadata;
    if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
      await once(video, "loadeddata");
    }
    // MediaRecorder WebM clips may report Infinity because they lack duration metadata.
    // Use the elapsed recording time captured by this app in that case.
    const mediaDuration = video.duration;
    const duration = Number.isFinite(mediaDuration) && mediaDuration > 0
      ? mediaDuration
      : recordedDurationSeconds;
    if (!Number.isFinite(duration) || duration <= 0) {
      throw new Error("Could not determine the recording length. Please record another clip.");
    }
    const samplingRateHz = 30;
    const interval = 1 / samplingRateHz;
    const lastFrameTime = Math.max(0, duration - 0.05);
    // Select only timestamps that fall before the end guard. Clamping the final
    // samples to lastFrameTime can move a timestamp backwards near clip endings.
    const count = Math.max(1, Math.floor(lastFrameTime / interval) + 1);
    const frames: LandmarkFrame[] = [];
    let lastTimestampMs = 0;
    onStage("Extracting pose and hand landmarks...");
    for (let index = 0; index < count; index += 1) {
      onStage(`Extracting pose and hand landmarks: frame ${index + 1} of ${count}...`);
      const seconds = index * interval;
      // MediaPipe requires strictly increasing millisecond timestamps.
      const timestampMs = Math.max(lastTimestampMs + 1, Math.round(seconds * 1000), 1);
      lastTimestampMs = timestampMs;
      if (seconds > 0) {
        const seeked = once(video, "seeked");
        video.currentTime = seconds;
        await seeked;
      }
      // Match the Streamlit pipeline's 960px maximum while keeping landmarks normalized.
      const scale = Math.min(1, 960 / Math.max(video.videoWidth, video.videoHeight));
      const bitmap = await createImageBitmap(video, {
        resizeWidth: Math.round(video.videoWidth * scale),
        resizeHeight: Math.round(video.videoHeight * scale),
        resizeQuality: "high",
      });
      const frame = await withTimeout(workerRequest(worker, ++nextRequestId, {
        type: "detect",
        timestampMs,
        bitmap,
      }, [bitmap]), "MediaPipe frame processing");
      if (frame.type !== "frame") throw new Error("MediaPipe did not return landmarks for a video frame.");
      frames.push({ ...frame.frame, timestamp_seconds: Number((timestampMs / 1000).toFixed(6)) });
      onProgress(Math.round(((index + 1) / count) * 100));
    }
    return {
      format: "mediapipe-holistic-landmarks-json",
      model: "MediaPipe Holistic Landmarker",
      sampling_rate_hz: samplingRateHz,
      sampling_interval_seconds: interval,
      coordinate_note: "Pose and hand coordinates are normalized to the video frame; z is relative depth.",
      frames,
    };
  } finally {
    worker.terminate();
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}

function workerRequest(
  worker: Worker,
  id: number,
  payload: Record<string, unknown>,
  transfer: Transferable[] = [],
): Promise<WorkerResponse> {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      worker.removeEventListener("message", onMessage);
      worker.removeEventListener("error", onError);
    };
    const onMessage = (event: MessageEvent<WorkerResponse>) => {
      if (event.data.id !== id) return;
      cleanup();
      if (event.data.type === "error") reject(new Error(event.data.message));
      else resolve(event.data);
    };
    const onError = (event: ErrorEvent) => {
      cleanup();
      reject(new Error(event.message || "The MediaPipe worker failed."));
    };
    worker.addEventListener("message", onMessage);
    worker.addEventListener("error", onError);
    worker.postMessage({ id, ...payload }, transfer);
  });
}

export function RecordingApp({ sentences }: { sentences: string[] }) {
  const [sentence, setSentence] = useState("");
  const [cameraOn, setCameraOn] = useState(false);
  const [recording, setRecording] = useState(false);
  const [clip, setClip] = useState<Blob | null>(null);
  const [clipDurationSeconds, setClipDurationSeconds] = useState(0);
  const [clipUrl, setClipUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [saveStage, setSaveStage] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const liveVideo = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const recordingStartedAtRef = useRef<number | null>(null);
  const sentenceRef = useRef("");

  useEffect(() => {
    setSentence(sentences[Math.floor(Math.random() * sentences.length)] ?? "");
  }, [sentences]);

  useEffect(() => () => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
  }, []);

  useEffect(() => {
    if (clipUrl) return () => URL.revokeObjectURL(clipUrl);
  }, [clipUrl]);

  useEffect(() => {
    if (!clipUrl && cameraOn && liveVideo.current) {
      liveVideo.current.srcObject = streamRef.current;
    }
  }, [cameraOn, clipUrl]);

  function chooseAnother() {
    if (sentences.length < 2) return;
    const choices = sentences.filter((item) => item !== sentence);
    setSentence(choices[Math.floor(Math.random() * choices.length)] ?? sentence);
    setError(null);
    setMessage(null);
  }

  async function openCamera() {
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
      });
      streamRef.current = stream;
      if (liveVideo.current) liveVideo.current.srcObject = stream;
      setClip(null);
      setClipUrl(null);
      setCameraOn(true);
    } catch {
      setError("Camera access was unavailable. Allow camera access in your browser and try again.");
    }
  }

  function startRecording() {
    const stream = streamRef.current;
    if (!stream) return;
    setError(null);
    setMessage(null);
    const mimeType = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm", "video/mp4"]
      .find((type) => MediaRecorder.isTypeSupported(type));
    if (!mimeType) {
      setError("This browser cannot record a supported video format.");
      return;
    }
    sentenceRef.current = sentence;
    chunksRef.current = [];
    const recorder = new MediaRecorder(stream, { mimeType });
    recorderRef.current = recorder;
    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) chunksRef.current.push(event.data);
    };
    recorder.onstop = () => {
      const blob = new Blob(chunksRef.current, { type: mimeType });
      const startedAt = recordingStartedAtRef.current;
      const elapsedSeconds = startedAt === null ? 0 : (performance.now() - startedAt) / 1000;
      setClipDurationSeconds(elapsedSeconds);
      setRecording(false);
      if (blob.size === 0) {
        setError("No video was captured. Please try recording again.");
        return;
      }
      setClip(blob);
      setClipUrl(URL.createObjectURL(blob));
    };
    recordingStartedAtRef.current = performance.now();
    recorder.start(500);
    setClip(null);
    setClipDurationSeconds(0);
    setClipUrl(null);
    setRecording(true);
  }

  function stopRecording() {
    if (recorderRef.current?.state === "recording") recorderRef.current.stop();
  }

  function discardClip() {
    setClip(null);
    setClipDurationSeconds(0);
    setClipUrl(null);
    setMessage(null);
    setError(null);
  }

  async function saveRecording() {
    if (!clip) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    let videoPath: string | null = null;
    let landmarksPath: string | null = null;
    const supabase = createClient();
    try {
      setProgress(0);
      const landmarks = await extractLandmarks(clip, clipDurationSeconds, setProgress, setSaveStage);
      setSaveStage("Checking your Supabase session...");
      const { data: { user }, error: userError } = await withTimeout(
        supabase.auth.getUser(),
        "Checking the Supabase session",
        30_000,
      );
      if (userError || !user) throw new Error("Your sign-in session expired. Please sign in again.");

      const id = crypto.randomUUID();
      const extension = clip.type.includes("mp4") ? "mp4" : "webm";
      videoPath = `${user.id}/${id}.${extension}`;
      landmarksPath = `${user.id}/${id}.json`;
      setSaveStage("Uploading video directly to Supabase...");
      const videoResult = await withTimeout(
        supabase.storage.from("ASL videos").upload(videoPath, clip, {
          contentType: clip.type, upsert: false,
        }),
        "Uploading the video to Supabase",
        120_000,
      );
      if (videoResult.error) throw new Error(`Video upload failed: ${videoResult.error.message}`);

      const landmarkBlob = new Blob([JSON.stringify(landmarks)], { type: "application/json" });
      setSaveStage("Uploading landmarks directly to Supabase...");
      const landmarkResult = await withTimeout(
        supabase.storage.from("MediaPipe landmarks").upload(landmarksPath, landmarkBlob, {
          contentType: "application/json", upsert: false,
        }),
        "Uploading the landmarks to Supabase",
        120_000,
      );
      if (landmarkResult.error) throw new Error(`Landmark upload failed: ${landmarkResult.error.message}`);

      setSaveStage("Saving the recording details...");
      const rowResult = await withTimeout(
        supabase.from("ASL recordings").insert({
          video_path: videoPath,
          sentence: sentenceRef.current,
          user_id: user.id,
          mediapipe_landmarks_path: landmarksPath,
        }),
        "Saving the recording row in Supabase",
        30_000,
      );
      if (rowResult.error) throw new Error(`Recording row could not be created: ${rowResult.error.message}`);

      discardClip();
      chooseAnother();
      setMessage("Recording saved. Thank you for contributing!");
    } catch (cause) {
      if (videoPath) void supabase.storage.from("ASL videos").remove([videoPath]).catch(() => undefined);
      if (landmarksPath) void supabase.storage.from("MediaPipe landmarks").remove([landmarksPath]).catch(() => undefined);
      setError(cause instanceof Error ? cause.message : "The recording could not be saved.");
    } finally {
      setBusy(false);
      setProgress(0);
    }
  }

  function closeCamera() {
    if (recording) stopRecording();
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    setCameraOn(false);
  }

  return (
    <section className="mx-auto flex w-full max-w-4xl flex-col gap-7">
      <header>
        <p className="text-sm font-semibold uppercase tracking-widest text-indigo-700">ASL Data Collection</p>
        <h1 className="mt-2 text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">Sign a sentence</h1>
        <p className="mt-2 text-slate-600">Choose a sentence, record your signing, then save your video and pose and hand landmarks.</p>
      </header>

      <div className="rounded-2xl border border-indigo-100 bg-indigo-50 p-6 sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-indigo-900">Sentence to sign</h2>
          <button type="button" onClick={chooseAnother} disabled={busy || recording || Boolean(clip) || sentences.length < 2} className="rounded-lg border border-indigo-200 bg-white px-4 py-2 text-sm font-semibold text-indigo-900 hover:bg-indigo-100 disabled:cursor-not-allowed disabled:opacity-50">Choose another sentence</button>
        </div>
        <p className="mt-5 text-2xl font-semibold leading-relaxed text-slate-900 sm:text-3xl">{sentence || "Loading a sentence..."}</p>
      </div>

      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-slate-950">
        {clipUrl ? (
          // eslint-disable-next-line jsx-a11y/media-has-caption
          <video key={clipUrl} className="aspect-video w-full bg-black object-contain" src={clipUrl} controls playsInline />
        ) : (
          // eslint-disable-next-line jsx-a11y/media-has-caption
          <video ref={liveVideo} className="aspect-video w-full bg-black object-contain" autoPlay muted playsInline />
        )}
      </div>

      <p className="-mt-4 text-sm text-slate-600">Frame your upper body and keep both hands visible. The browser needs camera permission to record.</p>

      <div className="flex flex-wrap gap-3">
        {!cameraOn ? (
          <button type="button" onClick={openCamera} disabled={busy} className="rounded-lg bg-indigo-700 px-5 py-3 font-semibold text-white hover:bg-indigo-800 disabled:opacity-50">Open camera</button>
        ) : recording ? (
          <button type="button" onClick={stopRecording} className="rounded-lg bg-rose-700 px-5 py-3 font-semibold text-white hover:bg-rose-800">Stop recording</button>
        ) : (
          <>
            <button type="button" onClick={startRecording} disabled={busy} className="rounded-lg bg-rose-700 px-5 py-3 font-semibold text-white hover:bg-rose-800 disabled:opacity-50">Start recording</button>
            <button type="button" onClick={closeCamera} disabled={busy} className="rounded-lg border border-slate-300 bg-white px-5 py-3 font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50">Close camera</button>
          </>
        )}
        {clip && !busy && (
          <>
            <button type="button" onClick={saveRecording} className="rounded-lg bg-emerald-700 px-5 py-3 font-semibold text-white hover:bg-emerald-800">Save recording</button>
            <button type="button" onClick={discardClip} className="rounded-lg border border-slate-300 bg-white px-5 py-3 font-semibold text-slate-800 hover:bg-slate-100">Discard and record again</button>
          </>
        )}
      </div>

      {recording && <p role="status" className="text-sm font-medium text-rose-700">Recording in progress. Stop when you finish signing.</p>}
      {busy && <div role="status" className="text-sm text-slate-700">{saveStage} {saveStage.startsWith("Extracting") ? `${progress}%` : ""}</div>}
      {message && <p role="status" className="rounded-lg bg-emerald-50 p-4 text-emerald-900">{message}</p>}
      {error && <p role="alert" className="rounded-lg bg-rose-50 p-4 text-rose-800">{error}</p>}
    </section>
  );
}

