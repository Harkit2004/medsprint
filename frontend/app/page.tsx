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
import { Severity } from "../lib/types";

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
        <GameScene pitch={pitch} roll={roll} yaw={yaw} />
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

      <div style={{ position: "absolute", top: 20, right: 20 }}>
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
