import { PredictResponse, SensorSample } from "./types";

const API_BASE = process.env.NEXT_PUBLIC_API_BASE ?? "http://127.0.0.1:8000";

type StartCalibrationResponse = {
  session_id: string;
  calibration_seconds: number;
};

export async function startCalibration(): Promise<StartCalibrationResponse> {
  const response = await fetch(`${API_BASE}/api/calibrate/start`, { method: "POST" });
  if (!response.ok) {
    throw new Error("Failed to start calibration");
  }
  return response.json();
}

export async function sendCalibrationSample(sessionId: string, sample: SensorSample): Promise<void> {
  const response = await fetch(`${API_BASE}/api/calibrate/${sessionId}/sample`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(sample),
  });
  if (!response.ok) {
    throw new Error("Failed to send calibration sample");
  }
}

export async function completeCalibration(sessionId: string): Promise<void> {
  const response = await fetch(`${API_BASE}/api/calibrate/${sessionId}/complete`, { method: "POST" });
  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Failed to complete calibration: ${errorText}`);
  }
}

export async function predictSample(sessionId: string, sample: SensorSample): Promise<PredictResponse> {
  const response = await fetch(`${API_BASE}/api/predict/${sessionId}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(sample),
  });
  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Prediction failed: ${errorText}`);
  }
  return response.json();
}
