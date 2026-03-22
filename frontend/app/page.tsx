"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import GameScene from "../components/GameScene";
import {
  completeCalibration,
  predictSample,
  sendCalibrationSample,
  startCalibration,
} from "../lib/api";
import { SensorSimulator } from "../lib/sensor";
import { Severity, UpperBodyPose } from "../lib/types";

type Phase = "idle" | "calibrating" | "playing";

type Tile = {
  id: number;
  beatIndex: number;
  targetPitch: number;
};

const CALIBRATION_SECONDS = 150;
const TICK_MS = 1000;
const BEAT_SECONDS = 1;
const INITIAL_RESPONSE_SECONDS = 3;
const TILE_TRAVEL_SECONDS = INITIAL_RESPONSE_SECONDS;
const HIT_PITCH_WINDOW = 0.22;
const TILE_PITCH_MIN = -0.35;
const TILE_PITCH_MAX = 0.35;
const BACKGROUND_MUSIC_PATH = process.env.NEXT_PUBLIC_BACKGROUND_MUSIC_PATH ?? "/background_music.mp3";
const AUDIO_UNLOCK_KEY = "medsprint_audio_unlocked";
const MEDIAPIPE_BUNDLE_URL = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.33/vision_bundle.mjs";
const MEDIAPIPE_WASM_BASE = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.33/wasm";
const MEDIAPIPE_MODEL_PATH =
  "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task";

const MUSIC_RATE_BY_SEVERITY: Record<Severity, number> = {
  mild: 1,
  moderate: 1.15,
  severe: 1.32,
};

export default function Home() {
  const [phase, setPhase] = useState<Phase>("idle");
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(CALIBRATION_SECONDS);
  const [severity, setSeverity] = useState<Severity>("mild");
  const [pitch, setPitch] = useState(0);
  const [roll, setRoll] = useState(0);
  const [yaw, setYaw] = useState(0);
  const [score, setScore] = useState(0);
  const [gameTime, setGameTime] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [tiles, setTiles] = useState<Tile[]>([]);
  const [cameraStatus, setCameraStatus] = useState("Starting camera...");
  const [upperBodyPose, setUpperBodyPose] = useState<UpperBodyPose | null>(null);
  const [restCalibrated, setRestCalibrated] = useState(false);

  const simulatorRef = useRef<SensorSimulator | null>(null);
  const calibrationSampleCountRef = useRef(0);
  const tickBusyRef = useRef(false);
  const liveTickRef = useRef<number | null>(null);
  const gameRafRef = useRef<number | null>(null);
  const tileIdRef = useRef(0);
  const beatIndexRef = useRef(0);
  const gameStartedAtMsRef = useRef<number>(0);
  const latestPitchRef = useRef(0);
  const tilesRef = useRef<Tile[]>([]);
  const bgMusicRef = useRef<HTMLAudioElement | null>(null);
  const cameraVideoRef = useRef<HTMLVideoElement | null>(null);

  const overlayStyle = useMemo(() => {
    if (severity === "moderate") {
      return { backgroundColor: "rgba(255, 208, 0, 0.05)" };
    }
    if (severity === "severe") {
      return { backgroundColor: "rgba(255, 20, 20, 0.09)" };
    }
    return { backgroundColor: "rgba(0,0,0,0)" };
  }, [severity]);

  useEffect(() => {
    const audio = bgMusicRef.current;
    if (!audio) {
      return;
    }

    audio.playbackRate = MUSIC_RATE_BY_SEVERITY[severity];
  }, [severity]);

  useEffect(() => {
    const audio = bgMusicRef.current;
    if (!audio) {
      return;
    }

    audio.loop = true;
    audio.playbackRate = MUSIC_RATE_BY_SEVERITY.mild;

    let lastPlayAttemptAt = 0;

    const tryPlay = () => {
      const now = Date.now();
      if (now - lastPlayAttemptAt < 350) {
        return;
      }
      lastPlayAttemptAt = now;
      const playPromise = audio.play();
      if (playPromise) {
        playPromise
          .then(() => {
            window.localStorage.setItem(AUDIO_UNLOCK_KEY, "1");
          })
          .catch(() => {
          });
      }
    };

    const handleCanPlay = () => {
      tryPlay();
    };

    const handleVisible = () => {
      if (!document.hidden) {
        tryPlay();
      }
    };

    const handleWindowFocus = () => {
      tryPlay();
    };

    const handlePageShow = () => {
      tryPlay();
    };

    const handleAudioPause = () => {
      if (!document.hidden) {
        window.setTimeout(tryPlay, 140);
      }
    };

    const keepAliveId = window.setInterval(() => {
      if (!document.hidden && audio.paused) {
        tryPlay();
      }
    }, 1800);

    const wasUnlocked = window.localStorage.getItem(AUDIO_UNLOCK_KEY) === "1";
    if (wasUnlocked) {
      tryPlay();
    }

    window.setTimeout(tryPlay, 0);
    audio.addEventListener("canplay", handleCanPlay);
    audio.addEventListener("pause", handleAudioPause);
    document.addEventListener("visibilitychange", handleVisible);
    window.addEventListener("focus", handleWindowFocus);
    window.addEventListener("pageshow", handlePageShow);

    const unlockAndPlay = () => {
      window.localStorage.setItem(AUDIO_UNLOCK_KEY, "1");
      tryPlay();
      window.removeEventListener("pointerdown", unlockAndPlay);
      window.removeEventListener("keydown", unlockAndPlay);
      window.removeEventListener("touchstart", unlockAndPlay);
    };

    window.addEventListener("pointerdown", unlockAndPlay, { passive: true });
    window.addEventListener("keydown", unlockAndPlay);
    window.addEventListener("touchstart", unlockAndPlay, { passive: true });

    return () => {
      window.clearInterval(keepAliveId);
      audio.removeEventListener("canplay", handleCanPlay);
      audio.removeEventListener("pause", handleAudioPause);
      document.removeEventListener("visibilitychange", handleVisible);
      window.removeEventListener("focus", handleWindowFocus);
      window.removeEventListener("pageshow", handlePageShow);
      window.removeEventListener("pointerdown", unlockAndPlay);
      window.removeEventListener("keydown", unlockAndPlay);
      window.removeEventListener("touchstart", unlockAndPlay);
    };
  }, []);

  useEffect(() => {
    return () => {
      if (liveTickRef.current !== null) {
        window.clearInterval(liveTickRef.current);
      }
      if (gameRafRef.current !== null) {
        window.cancelAnimationFrame(gameRafRef.current);
      }
    };
  }, []);

  useEffect(() => {
    let disposed = false;
    let animationFrameId: number | null = null;
    let mediaStream: MediaStream | null = null;
    let lastDetectTimeMs = 0;
    // Use the actual PoseLandmarker type shape from the .d.ts
    let poseLandmarker: {
      detectForVideo: (
        video: HTMLVideoElement,
        timestampMs: number,
      ) => {
        landmarks: Array<Array<{ x: number; y: number; z: number; visibility?: number }>>;
      };
      close: () => void;
    } | null = null;
    let statusText = "Starting camera...";

    const setStatus = (nextStatus: string) => {
      if (statusText === nextStatus) {
        return;
      }
      statusText = nextStatus;
      setCameraStatus(nextStatus);
    };

    const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);
    const applyDeadzone = (value: number, threshold: number) => (Math.abs(value) < threshold ? 0 : value);

    const zeroPose = (tracked: boolean): UpperBodyPose => ({
      tracked,
      leftArmLift: 0,
      rightArmLift: 0,
      leftArmSpread: 0,
      rightArmSpread: 0,
      leftArmForward: 0,
      rightArmForward: 0,
      leftElbowBend: 0,
      rightElbowBend: 0,
      leftForearmYaw: 0,
      rightForearmYaw: 0,
      shoulderRoll: 0,
      torsoLean: 0,
      torsoTwist: 0,
      headTilt: 0,
      headNod: 0,
      headYaw: 0,
    });

    const toDegrees = (radians: number) => (radians * 180) / Math.PI;
    const angleFromPoints3D = (
      a: { x: number; y: number; z: number },
      b: { x: number; y: number; z: number },
      c: { x: number; y: number; z: number },
    ): number => {
      const abX = a.x - b.x;
      const abY = a.y - b.y;
      const abZ = a.z - b.z;
      const cbX = c.x - b.x;
      const cbY = c.y - b.y;
      const cbZ = c.z - b.z;
      const dot = abX * cbX + abY * cbY + abZ * cbZ;
      const magAB = Math.hypot(abX, abY, abZ);
      const magCB = Math.hypot(cbX, cbY, cbZ);
      if (magAB < 1e-6 || magCB < 1e-6) return 180;
      return toDegrees(Math.acos(clamp(dot / (magAB * magCB), -1, 1)));
    };

    type Point3 = { x: number; y: number; z: number };
    const subtract3 = (a: Point3, b: Point3): Point3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
    const scale3    = (v: Point3, s: number): Point3  => ({ x: v.x * s, y: v.y * s, z: v.z * s });
    const dot3      = (a: Point3, b: Point3): number  => a.x * b.x + a.y * b.y + a.z * b.z;
    const cross3    = (a: Point3, b: Point3): Point3  => ({
      x: a.y * b.z - a.z * b.y,
      y: a.z * b.x - a.x * b.z,
      z: a.x * b.y - a.y * b.x,
    });
    const norm3      = (v: Point3): number => Math.hypot(v.x, v.y, v.z);
    const normalize3 = (v: Point3): Point3 => {
      const len = norm3(v);
      return len < 1e-6 ? { x: 0, y: 0, z: 0 } : scale3(v, 1 / len);
    };

    // ── buildPose ────────────────────────────────────────────────────────────
    // PoseLandmarkerResult only exposes `landmarks` (normalised image coords).
    // We use those directly — no worldLandmarks available from this API version.
    const buildPose = (
      lm: Array<{ x: number; y: number; z: number; visibility?: number }> | null | undefined,
    ): UpperBodyPose => {
      if (!lm || lm.length < 33) return zeroPose(false);

      // ── landmark indices ──────────────────────────────────────────────────
      const nose      = lm[0];
      const leftEye   = lm[2];
      const rightEye  = lm[5];
      const leftEar   = lm[7];
      const rightEar  = lm[8];
      const lShoulder = lm[11];
      const rShoulder = lm[12];
      const lElbow    = lm[13];
      const rElbow    = lm[14];
      const lWrist    = lm[15];
      const rWrist    = lm[16];
      const lHip      = lm[23];
      const rHip      = lm[24];

      const confidence = [lShoulder, rShoulder, lElbow, rElbow, lWrist, rWrist]
        .map((p) => p.visibility ?? 1)
        .reduce((s, v) => s + v, 0) / 6;

      // ── torso reference frame ─────────────────────────────────────────────
      const shoulderMid: Point3 = {
        x: (lShoulder.x + rShoulder.x) * 0.5,
        y: (lShoulder.y + rShoulder.y) * 0.5,
        z: (lShoulder.z + rShoulder.z) * 0.5,
      };
      const hipMid: Point3 = {
        x: (lHip.x + rHip.x) * 0.5,
        y: (lHip.y + rHip.y) * 0.5,
        z: (lHip.z + rHip.z) * 0.5,
      };

      // In image-normalised coords Y increases downward (top=0, bottom=1).
      // Shoulders have smaller Y than hips, so shoulderMid - hipMid points toward the head
      // (negative Y direction = anatomically upward). We use this as torsoUp.
      const torsoUp    = normalize3(subtract3(shoulderMid, hipMid));   // anatomical up (negative-Y in image)
      const rawRight   = subtract3(rShoulder, lShoulder);              // anatomical right
      const torsoRight = normalize3(subtract3(rawRight, scale3(torsoUp, dot3(rawRight, torsoUp))));
      // Forward: cross(torsoUp, torsoRight). With image-Y-down convention, Z is unreliable but
      // the cross product gives a consistent perpendicular axis for forward/back discrimination.
      let torsoForward = cross3(torsoUp, torsoRight);
      if (norm3(torsoForward) < 1e-6) torsoForward = { x: 0, y: 0, z: -1 };
      torsoForward = normalize3(torsoForward);

      // ── upper-arm vectors ─────────────────────────────────────────────────
      const lUA = normalize3(subtract3(lElbow, lShoulder));
      const rUA = normalize3(subtract3(rElbow, rShoulder));

      // Lift: dot with torsoUp. Image Y is down, so "arm raised" = negative Y delta from shoulder.
      // torsoUp already points toward-head (negative Y in image), so dot(lUA, torsoUp) > 0 = arm raised.
      const lUA_up    = dot3(lUA, torsoUp);
      const rUA_up    = dot3(rUA, torsoUp);
      // Spread: left arm outward = negative torsoRight direction.
      const lUA_right = dot3(lUA, torsoRight);
      const rUA_right = dot3(rUA, torsoRight);
      // Forward: positive = arm in front of body.
      const lUA_fwd   = dot3(lUA, torsoForward);
      const rUA_fwd   = dot3(rUA, torsoForward);

      // Map -1..+1 → 0..1 for lift (arm down=0, horizontal=0.5, overhead=1).
      const leftArmLift    = applyDeadzone(clamp((lUA_up  + 1) * 0.5, 0, 1), 0.02);
      const rightArmLift   = applyDeadzone(clamp((rUA_up  + 1) * 0.5, 0, 1), 0.02);
      // Spread: left arm outward = -lUA_right; right arm outward = +rUA_right.
      const leftArmSpread  = applyDeadzone(clamp(-lUA_right, -1, 1), 0.02);
      const rightArmSpread = applyDeadzone(clamp( rUA_right, -1, 1), 0.02);
      // Forward: direct dot product.
      const leftArmForward  = applyDeadzone(clamp(lUA_fwd, -1, 1), 0.02);
      const rightArmForward = applyDeadzone(clamp(rUA_fwd, -1, 1), 0.02);

      // ── elbow bend ────────────────────────────────────────────────────────
      const leftElbowBend  = applyDeadzone(clamp((180 - angleFromPoints3D(lShoulder, lElbow, lWrist))  / 130, 0, 1), 0.02);
      const rightElbowBend = applyDeadzone(clamp((180 - angleFromPoints3D(rShoulder, rElbow, rWrist)) / 130, 0, 1), 0.02);

      // ── forearm yaw (pronation / supination) ──────────────────────────────
      // Build a frame local to each upper arm and measure how far the forearm has
      // twisted around that axis relative to the "hanging down" reference.
      const computeForearmYaw = (upperArm: Point3, forearm: Point3, sideSign: number): number => {
        const upPerp = normalize3(subtract3(torsoUp, scale3(upperArm, dot3(torsoUp, upperArm))));
        if (norm3(upPerp) < 1e-6) return 0;
        const sidePerp = cross3(upperArm, upPerp);
        const raw = Math.atan2(dot3(forearm, sidePerp) * sideSign, dot3(forearm, upPerp)) / Math.PI;
        return applyDeadzone(clamp(raw, -1, 1), 0.03);
      };

      const lForearm = normalize3(subtract3(lWrist, lElbow));
      const rForearm = normalize3(subtract3(rWrist, rElbow));
      const leftForearmYaw  = computeForearmYaw(lUA, lForearm,  1);
      const rightForearmYaw = computeForearmYaw(rUA, rForearm, -1);

      // ── torso lean / twist ────────────────────────────────────────────────
      // Mirror correction: video is CSS scaleX(-1), so lateral signals need negating.
      const hipAxis    = normalize3(subtract3(rHip, lHip));
      const shoulderRoll = applyDeadzone(clamp(-(rShoulder.y - lShoulder.y) * 3.5, -1, 1), 0.02);
      const torsoLean    = applyDeadzone(clamp(-dot3(torsoUp, torsoRight) * 2.8, -1, 1), 0.02);
      const torsoTwist   = applyDeadzone(
        clamp(-dot3(cross3(hipAxis, normalize3(subtract3(rShoulder, lShoulder))), torsoUp) * 1.7, -1, 1),
        0.02,
      );

      // ── head orientation ──────────────────────────────────────────────────
      const eyeCenter = { x: (leftEye.x + rightEye.x) * 0.5, y: (leftEye.y + rightEye.y) * 0.5 };
      const earMid3: Point3 = {
        x: (lm[7].x + lm[8].x) * 0.5,
        y: (lm[7].y + lm[8].y) * 0.5,
        z: (lm[7].z + lm[8].z) * 0.5,
      };
      const headFwd3D          = normalize3(subtract3(lm[0], earMid3));
      const nodFromOrientation = clamp(-dot3(headFwd3D, torsoUp) * 2.6, -1, 1);
      const nodFromFaceGeom    = clamp((nose.y - eyeCenter.y) * 10.5, -1, 1);
      const earDepthDiff       = clamp((rightEar.z - leftEar.z) *  9.5, -1, 1);
      const eyeDepthDiff       = clamp((rightEye.z - leftEye.z) * 12.5, -1, 1);
      const headTilt = applyDeadzone(clamp((leftEye.y - rightEye.y) * 9.2, -1, 1), 0.015);
      const headNod  = applyDeadzone(clamp(nodFromOrientation * 0.72 + nodFromFaceGeom * 0.46, -1, 1), 0.01);
      // headYaw: negate for mirror correction (ear depth is world-space, not CSS-flipped).
      const headYaw  = applyDeadzone(
        clamp(-(earDepthDiff * 0.8 + eyeDepthDiff * 0.35 + (nose.x - eyeCenter.x) * 5.4), -1, 1),
        0.015,
      );

      return {
        tracked: confidence > 0.45,
        leftArmLift,  rightArmLift,
        leftArmSpread, rightArmSpread,
        leftArmForward, rightArmForward,
        leftElbowBend, rightElbowBend,
        leftForearmYaw, rightForearmYaw,
        shoulderRoll, torsoLean, torsoTwist,
        headTilt, headNod, headYaw,
      };
    };

    const startPosePipeline = async () => {
      if (!cameraVideoRef.current || typeof window === "undefined" || !navigator.mediaDevices?.getUserMedia) {
        setStatus("Camera unavailable in this browser.");
        return;
      }

      try {
        setStatus("Requesting camera permission...");
        mediaStream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 360 } },
        });

        if (disposed || !cameraVideoRef.current) return;

        cameraVideoRef.current.srcObject = mediaStream;
        await cameraVideoRef.current.play();
        setStatus("Loading pose model...");

        const visionModule = (await import(
          /* webpackIgnore: true */ MEDIAPIPE_BUNDLE_URL
        )) as {
          FilesetResolver: { forVisionTasks: (basePath: string) => Promise<unknown> };
          PoseLandmarker: {
            createFromOptions: (
              vision: unknown,
              options: {
                baseOptions: { modelAssetPath: string; delegate?: "GPU" | "CPU" };
                runningMode: "VIDEO" | "IMAGE";
                numPoses?: number;
              },
            ) => Promise<{
              detectForVideo: (
                video: HTMLVideoElement,
                timestampMs: number,
              ) => { landmarks: Array<Array<{ x: number; y: number; z: number; visibility?: number }>> };
              close: () => void;
            }>;
          };
        };

        const vision = await visionModule.FilesetResolver.forVisionTasks(MEDIAPIPE_WASM_BASE);
        poseLandmarker = await visionModule.PoseLandmarker.createFromOptions(vision, {
          baseOptions: { modelAssetPath: MEDIAPIPE_MODEL_PATH, delegate: "GPU" },
          runningMode: "VIDEO",
          numPoses: 1,
        });

        if (disposed) {
          poseLandmarker.close();
          return;
        }

        setStatus("Pose tracking active");

        const detectFrame = () => {
          if (disposed || !cameraVideoRef.current || !poseLandmarker) return;

          const nowMs = performance.now();
          if (nowMs - lastDetectTimeMs < 33) {
            animationFrameId = window.requestAnimationFrame(detectFrame);
            return;
          }
          lastDetectTimeMs = nowMs;

          const result = poseLandmarker.detectForVideo(cameraVideoRef.current, nowMs);
          // landmarks[0] = first detected person; may be undefined if no one in frame.
          const pose = buildPose(result.landmarks[0]);
          setUpperBodyPose(pose);
          setStatus(pose.tracked ? "Pose tracking active" : "Move into frame to track pose");
          animationFrameId = window.requestAnimationFrame(detectFrame);
        };

        detectFrame();
      } catch (cameraError) {
        const message = cameraError instanceof Error ? cameraError.message : "Failed to start camera";
        setStatus(`Camera error: ${message}`);
        setUpperBodyPose(zeroPose(false));
      }
    };

    startPosePipeline();

    return () => {
      disposed = true;
      if (animationFrameId !== null) window.cancelAnimationFrame(animationFrameId);
      if (mediaStream) mediaStream.getTracks().forEach((t) => t.stop());
      if (poseLandmarker) poseLandmarker.close();
    };
  }, []);

  function createTile(beatIndex: number): Tile {
    tileIdRef.current += 1;
    return {
      id: tileIdRef.current,
      beatIndex,
      targetPitch: TILE_PITCH_MIN + Math.random() * (TILE_PITCH_MAX - TILE_PITCH_MIN),
    };
  }

  function syncTiles(queue: Tile[]) {
    tilesRef.current = queue;
    setTiles(queue);
  }

  function startGameClock() {
    if (gameRafRef.current !== null) {
      window.cancelAnimationFrame(gameRafRef.current);
    }

    const loop = () => {
      const elapsed = (performance.now() - gameStartedAtMsRef.current) / 1000;
      setGameTime(elapsed);
      gameRafRef.current = window.requestAnimationFrame(loop);
    };

    loop();
  }

  async function handleStart() {
    setError(null);
    setScore(0);
    setGameTime(0);
    setTiles([]);
    setSeverity("mild");
    simulatorRef.current = new SensorSimulator();
    calibrationSampleCountRef.current = 0;
    latestPitchRef.current = 0;
    beatIndexRef.current = 0;
    tileIdRef.current = 0;
    syncTiles([]);
    tickBusyRef.current = false;

    const audio = bgMusicRef.current;
    if (audio) {
      audio.playbackRate = MUSIC_RATE_BY_SEVERITY.mild;
      const playPromise = audio.play();
      if (playPromise) {
        playPromise.catch(() => {
        });
      }
    }

    try {
      const started = await startCalibration();
      setSessionId(started.session_id);
      setPhase("calibrating");
      setSecondsLeft(CALIBRATION_SECONDS);

      if (liveTickRef.current !== null) {
        window.clearInterval(liveTickRef.current);
      }
      if (gameRafRef.current !== null) {
        window.cancelAnimationFrame(gameRafRef.current);
        gameRafRef.current = null;
      }

      liveTickRef.current = window.setInterval(async () => {
        if (!simulatorRef.current || !started.session_id || tickBusyRef.current) {
          return;
        }
        tickBusyRef.current = true;
        const sample = simulatorRef.current.next();

        setPitch(sample.gyro_x_rads);
        setRoll(sample.gyro_y_rads);
        setYaw(sample.gyro_z_rads);
        latestPitchRef.current = sample.gyro_x_rads;

        try {
          if (calibrationSampleCountRef.current < CALIBRATION_SECONDS) {
            await sendCalibrationSample(started.session_id, sample);
            calibrationSampleCountRef.current += 1;
            setSecondsLeft(Math.max(CALIBRATION_SECONDS - calibrationSampleCountRef.current, 0));
            return;
          }

          await completeCalibration(started.session_id);
          setPhase("playing");
          setGameTime(0);
          beatIndexRef.current = 0;
          gameStartedAtMsRef.current = performance.now();

          const firstTile = createTile(0);
          syncTiles([firstTile]);
          startGameClock();

          if (liveTickRef.current !== null) {
            window.clearInterval(liveTickRef.current);
          }

          liveTickRef.current = window.setInterval(async () => {
            if (!simulatorRef.current) {
              return;
            }

            const nextBeat = beatIndexRef.current + 1;
            beatIndexRef.current = nextBeat;

            let queue = [...tilesRef.current, createTile(nextBeat)];
            const dueBeat = nextBeat - INITIAL_RESPONSE_SECONDS;
            if (dueBeat >= 0) {
              const dueTile = queue.find((tile) => tile.beatIndex === dueBeat);
              if (dueTile && Math.abs(latestPitchRef.current - dueTile.targetPitch) <= HIT_PITCH_WINDOW) {
                setScore((value) => value + 1);
              }
            }

            const minBeatToKeep = nextBeat - (INITIAL_RESPONSE_SECONDS + 2);
            queue = queue.filter((tile) => tile.beatIndex >= minBeatToKeep);
            syncTiles(queue);

            if (tickBusyRef.current) {
              return;
            }

            tickBusyRef.current = true;
            const liveSample = simulatorRef.current.next();

            try {
              const predicted = await predictSample(started.session_id, liveSample);
              setPitch(predicted.ankle_pitch);
              setRoll(predicted.ankle_roll);
              setYaw(predicted.ankle_yaw);
              latestPitchRef.current = predicted.ankle_pitch;
              if (predicted.severity) {
                setSeverity(predicted.severity);
              }
            } catch (predictionError) {
              const message = predictionError instanceof Error ? predictionError.message : "Prediction loop failed";
              setError(message);
            } finally {
              tickBusyRef.current = false;
            }
          }, TICK_MS);
        } catch (calibrationError) {
          const message = calibrationError instanceof Error ? calibrationError.message : "Calibration loop failed";
          setError(message);
        } finally {
          tickBusyRef.current = false;
        }
      }, TICK_MS);
    } catch (startError) {
      const message = startError instanceof Error ? startError.message : "Failed to start game";
      setError(message);
      setPhase("idle");
    }
  }

  return (
    <main>
      <audio ref={bgMusicRef} src={BACKGROUND_MUSIC_PATH} loop preload="auto" autoPlay />

      <video
        src="/background_video.webm"
        autoPlay
        muted
        loop
        playsInline
        style={{
          position: "absolute",
          inset: 0,
          width: "100%",
          height: "100%",
          objectFit: "cover",
          opacity: 0.68,
          pointerEvents: "none",
        }}
      />

      <div className="overlay-warning" style={overlayStyle} />

      <div style={{ position: "absolute", inset: 0 }}>
        <GameScene pitch={pitch} roll={roll} yaw={yaw} upperBodyPose={upperBodyPose} onRestCalibrated={() => setRestCalibrated(true)} />
      </div>

      <div style={{ position: "absolute", top: 20, left: 20, display: "grid", gap: 8, minWidth: 280 }}>
        <div className="hud-card">Phase: {phase}</div>
        <div className="hud-card">Severity: {severity}</div>
        <div className="hud-card">Session: {sessionId ?? "-"}</div>
        {phase === "playing" ? <div className="hud-card">Score: {score}</div> : null}
        {phase === "calibrating" ? <div className="hud-card">Calibration: {secondsLeft}s left</div> : null}
        {phase === "playing" ? <div className="hud-card">Game Time: {gameTime.toFixed(1)}s</div> : null}
        {error ? <div className="hud-card" style={{ borderColor: "#ff6b6b" }}>{error}</div> : null}
      </div>

      <div style={{ position: "absolute", top: 20, right: 20, display: "grid", gap: 10, width: 250 }}>
        <div className="hud-card" style={{ padding: 8 }}>
          <video
            ref={cameraVideoRef}
            autoPlay
            muted
            playsInline
            style={{
              width: "100%",
              borderRadius: 8,
              border: "1px solid rgba(255,255,255,0.35)",
              aspectRatio: "16 / 9",
              objectFit: "cover",
              background: "rgba(0,0,0,0.65)",
              transform: "scaleX(-1)",
            }}
          />
          <div style={{ marginTop: 8, fontSize: 12, color: "rgba(255,255,255,0.88)" }}>{cameraStatus}</div>
        </div>

        <button
          type="button"
          onClick={handleStart}
          disabled={phase === "calibrating"}
          style={{
            fontSize: 16,
            fontWeight: 700,
            padding: "12px 16px",
            borderRadius: 12,
            border: "1px solid rgba(255,255,255,0.45)",
            background: "rgba(18, 23, 32, 0.75)",
            color: "#fff",
            cursor: "pointer",
          }}
        >
          {phase === "idle" ? "Start 150s Calibration" : "Restart Session"}
        </button>
      </div>

      {/* ── Pose debug overlay ── */}
      {upperBodyPose && (
        <div style={{
          position: "absolute",
          bottom: 20,
          left: 20,
          background: "rgba(0,0,0,0.75)",
          color: "#0f0",
          fontFamily: "monospace",
          fontSize: 11,
          padding: "8px 12px",
          borderRadius: 8,
          lineHeight: 1.7,
          pointerEvents: "none",
          minWidth: 260,
        }}>
          <div style={{ color: upperBodyPose.tracked ? "#0f0" : "#f55", marginBottom: 4, fontWeight: "bold" }}>
            POSE {upperBodyPose.tracked ? "✓ tracked" : "✗ lost"}{" "}
            <span style={{ color: restCalibrated ? "#0af" : "#fa0", fontSize: 10 }}>
              {restCalibrated ? "● REST CALIBRATED" : "◌ calibrating rest…"}
            </span>
          </div>
          {([
            ["L lift",    upperBodyPose.leftArmLift],
            ["R lift",    upperBodyPose.rightArmLift],
            ["L spread",  upperBodyPose.leftArmSpread],
            ["R spread",  upperBodyPose.rightArmSpread],
            ["L fwd",     upperBodyPose.leftArmForward],
            ["R fwd",     upperBodyPose.rightArmForward],
            ["L elbow",   upperBodyPose.leftElbowBend],
            ["R elbow",   upperBodyPose.rightElbowBend],
            ["L foreYaw", upperBodyPose.leftForearmYaw],
            ["R foreYaw", upperBodyPose.rightForearmYaw],
            ["shldRoll",  upperBodyPose.shoulderRoll],
            ["torsoLean", upperBodyPose.torsoLean],
            ["torsoTwst", upperBodyPose.torsoTwist],
            ["headTilt",  upperBodyPose.headTilt],
            ["headNod",   upperBodyPose.headNod],
            ["headYaw",   upperBodyPose.headYaw],
          ] as [string, number][]).map(([label, val]) => (
            <div key={label} style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <span style={{ width: 72, color: "#aaa" }}>{label}</span>
              <span style={{ width: 44, textAlign: "right", color: Math.abs(val) > 0.05 ? "#0f0" : "#555" }}>
                {val.toFixed(3)}
              </span>
              <span style={{
                display: "inline-block",
                width: 80,
                height: 6,
                background: "#222",
                borderRadius: 3,
                overflow: "hidden",
                position: "relative",
              }}>
                <span style={{
                  position: "absolute",
                  top: 0,
                  height: "100%",
                  background: val >= 0 ? "#0f0" : "#f55",
                  left: val >= 0 ? "50%" : `${50 + val * 50}%`,
                  width: `${Math.abs(val) * 50}%`,
                }} />
                <span style={{ position: "absolute", left: "50%", top: 0, width: 1, height: "100%", background: "#444" }} />
              </span>
            </div>
          ))}
        </div>
      )}

      {phase === "playing" ? (
        <div className="tile-track">
          <div className="hit-line" />
          {tiles.map((tile) => {
            const spawnAtSeconds = tile.beatIndex * BEAT_SECONDS;
            const age = gameTime - spawnAtSeconds;
            const progress = Math.min(Math.max(age / TILE_TRAVEL_SECONDS, 0), 1);
            const y = progress * (280 - 60);
            const opacity = age < 0 ? 0 : age > TILE_TRAVEL_SECONDS + 0.7 ? 0 : 1;

            return (
              <div
                key={tile.id}
                className="tile"
                style={{
                  transform: `translateY(${y}px)`,
                  opacity,
                }}
              >
                Keep pitch: {tile.targetPitch.toFixed(2)}
              </div>
            );
          })}
        </div>
      ) : null}
    </main>
  );
}