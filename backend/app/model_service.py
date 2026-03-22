from __future__ import annotations

from collections import deque
from dataclasses import dataclass
from pathlib import Path
from typing import Deque, Dict, List, Optional
import os
import pickle
import uuid

import numpy as np
import pandas as pd
from scipy.signal import find_peaks

from .schemas import SensorSample

WINDOW_SIZE = 3.0
STEP_SIZE = 2.0
MIN_WINDOW_SAMPLES = 3


@dataclass
class SessionState:
    session_id: str
    calibration_samples: List[dict]
    live_buffer: Deque[dict]
    user_mean: Optional[pd.Series] = None
    user_std: Optional[pd.Series] = None
    last_pred_time: Optional[float] = None


class MovementModelService:
    def __init__(self) -> None:
        model_path, scaler_path = self._resolve_model_paths()
        with open(model_path, "rb") as model_file:
            self.model = pickle.load(model_file)
        with open(scaler_path, "rb") as scaler_file:
            self.global_scaler = pickle.load(scaler_file)

        self.sessions: Dict[str, SessionState] = {}

    def _resolve_model_paths(self) -> tuple[Path, Path]:
        backend_dir = Path(__file__).resolve().parents[1]
        workspace_root = backend_dir.parent

        model_env = os.getenv("MODEL_PATH")
        scaler_env = os.getenv("SCALER_PATH")

        model_path = Path(model_env) if model_env else workspace_root / "rf_model.pkl"
        scaler_path = Path(scaler_env) if scaler_env else workspace_root / "scaler.pkl"

        if not model_path.exists():
            raise FileNotFoundError(f"Model file not found: {model_path}")
        if not scaler_path.exists():
            raise FileNotFoundError(f"Scaler file not found: {scaler_path}")

        return model_path, scaler_path

    def create_session(self) -> SessionState:
        session_id = str(uuid.uuid4())
        state = SessionState(
            session_id=session_id,
            calibration_samples=[],
            live_buffer=deque(),
        )
        self.sessions[session_id] = state
        return state

    def get_session(self, session_id: str) -> SessionState:
        if session_id not in self.sessions:
            raise KeyError("Session not found")
        return self.sessions[session_id]

    def add_calibration_sample(self, session_id: str, sample: SensorSample) -> SessionState:
        state = self.get_session(session_id)
        state.calibration_samples.append(sample.model_dump())
        return state

    def complete_calibration(self, session_id: str) -> SessionState:
        state = self.get_session(session_id)
        if len(state.calibration_samples) < 10:
            raise ValueError("Not enough calibration samples collected")

        user_df = pd.DataFrame(state.calibration_samples)
        user_rows = self.extract_user_features(user_df)
        if not user_rows:
            raise ValueError("Calibration data did not produce feature windows")

        user_feat_df = pd.DataFrame(user_rows).drop(columns=["label"], errors="ignore")
        state.user_mean = user_feat_df.mean(numeric_only=True)
        state.user_std = user_feat_df.std(numeric_only=True).replace(0, 1).fillna(1)
        return state

    def add_live_sample_and_predict(self, session_id: str, sample: SensorSample) -> dict:
        state = self.get_session(session_id)
        if state.user_mean is None or state.user_std is None:
            raise ValueError("Calibration incomplete for session")

        sample_dict = sample.model_dump()
        state.live_buffer.append(sample_dict)

        min_allowed_time = sample.timestamp_s - WINDOW_SIZE - 1.0
        while state.live_buffer and state.live_buffer[0]["timestamp_s"] < min_allowed_time:
            state.live_buffer.popleft()

        ankle_pitch, ankle_roll, ankle_yaw = self._pose_from_sample(sample)

        if len(state.live_buffer) < MIN_WINDOW_SAMPLES:
            return {
                "status": "warming_up",
                "ankle_pitch": ankle_pitch,
                "ankle_roll": ankle_roll,
                "ankle_yaw": ankle_yaw,
                "samples_in_buffer": len(state.live_buffer),
            }

        if state.last_pred_time is not None and (sample.timestamp_s - state.last_pred_time) < STEP_SIZE:
            return {
                "status": "warming_up",
                "ankle_pitch": ankle_pitch,
                "ankle_roll": ankle_roll,
                "ankle_yaw": ankle_yaw,
                "samples_in_buffer": len(state.live_buffer),
            }

        window_start = sample.timestamp_s - WINDOW_SIZE
        window_rows = [row for row in state.live_buffer if row["timestamp_s"] >= window_start]
        window_df = pd.DataFrame(window_rows)

        if len(window_df) < MIN_WINDOW_SAMPLES:
            return {
                "status": "warming_up",
                "ankle_pitch": ankle_pitch,
                "ankle_roll": ankle_roll,
                "ankle_yaw": ankle_yaw,
                "samples_in_buffer": len(state.live_buffer),
            }

        severity = self.predict_window(window_df, state.user_mean, state.user_std)
        state.last_pred_time = sample.timestamp_s

        overlay = "none"
        if severity == "moderate":
            overlay = "yellow"
        elif severity == "severe":
            overlay = "red"

        return {
            "status": "predicted",
            "severity": severity,
            "overlay": overlay,
            "ankle_pitch": ankle_pitch,
            "ankle_roll": ankle_roll,
            "ankle_yaw": ankle_yaw,
            "samples_in_buffer": len(state.live_buffer),
        }

    def _pose_from_sample(self, sample: SensorSample) -> tuple[float, float, float]:
        pitch = float(np.clip(sample.gyro_x_rads * 0.8 + sample.accel_y_g * 0.3, -1.2, 1.2))
        roll = float(np.clip(sample.gyro_y_rads * 0.8 + sample.accel_x_g * 0.3, -1.2, 1.2))
        yaw = float(np.clip(sample.gyro_z_rads * 0.8, -1.2, 1.2))
        return pitch, roll, yaw

    def compute_magnitude(self, df: pd.DataFrame) -> pd.DataFrame:
        out = df.copy()
        out["accel_mag"] = np.sqrt(
            out["accel_x_g"] ** 2 + out["accel_y_g"] ** 2 + out["accel_z_g"] ** 2
        )
        out["gyro_mag"] = np.sqrt(
            out["gyro_x_rads"] ** 2 + out["gyro_y_rads"] ** 2 + out["gyro_z_rads"] ** 2
        )
        return out

    def extract_features(self, window: pd.DataFrame) -> dict:
        features: dict = {}

        for col in ["accel_mag", "gyro_mag"]:
            data = window[col].values
            features[f"{col}_mean"] = float(np.mean(data))
            features[f"{col}_std"] = float(np.std(data))
            features[f"{col}_max"] = float(np.max(data))
            features[f"{col}_min"] = float(np.min(data))
            features[f"{col}_rms"] = float(np.sqrt(np.mean(data**2)))
            features[f"{col}_energy"] = float(np.mean(data**2))
            peaks, _ = find_peaks(data)
            features[f"{col}_peaks"] = int(len(peaks))

        accel = window["accel_mag"].values
        time = window["timestamp_s"].values

        if len(accel) > 1:
            diffs = np.diff(time)
            safe_diffs = np.where(diffs == 0, 1e-6, diffs)
            jerk = np.diff(accel) / safe_diffs
            features["jerk_mean"] = float(np.mean(jerk))
            features["jerk_std"] = float(np.std(jerk))
        else:
            features["jerk_mean"] = 0.0
            features["jerk_std"] = 0.0

        return features

    def create_windows(self, df: pd.DataFrame, label: Optional[str]) -> List[dict]:
        rows: List[dict] = []
        start = float(df["timestamp_s"].min())
        end = float(df["timestamp_s"].max())
        current = start

        while current + WINDOW_SIZE <= end:
            window = df[(df["timestamp_s"] >= current) & (df["timestamp_s"] < current + WINDOW_SIZE)]
            if len(window) < MIN_WINDOW_SAMPLES:
                current += STEP_SIZE
                continue

            feats = self.extract_features(window)
            feats["label"] = label
            rows.append(feats)
            current += STEP_SIZE

        return rows

    def extract_user_features(self, df: pd.DataFrame) -> List[dict]:
        enriched = self.compute_magnitude(df)
        return self.create_windows(enriched, label=None)

    def personalize_features(
        self, x: np.ndarray, feature_columns: List[str], user_mean: pd.Series, user_std: pd.Series
    ) -> np.ndarray:
        aligned_mean = user_mean.reindex(feature_columns).fillna(0).to_numpy(dtype=float)
        aligned_std = user_std.reindex(feature_columns).replace(0, 1).fillna(1).to_numpy(dtype=float)
        return (x - aligned_mean) / aligned_std

    def predict_window(self, window_df: pd.DataFrame, user_mean: pd.Series, user_std: pd.Series) -> str:
        window_df = self.compute_magnitude(window_df)
        feats = self.extract_features(window_df)

        if hasattr(self.global_scaler, "feature_names_in_"):
            feature_columns = [str(column) for column in self.global_scaler.feature_names_in_]
            x_input = pd.DataFrame(
                [{column: float(feats.get(column, 0.0)) for column in feature_columns}],
                columns=feature_columns,
            )
        else:
            feature_columns = list(feats.keys())
            x_input = np.array([[feats[column] for column in feature_columns]], dtype=float)

        x_scaled = self.global_scaler.transform(x_input)
        x_personal = self.personalize_features(x_scaled, feature_columns, user_mean, user_std)
        prediction = self.model.predict(x_personal)[0]
        return str(prediction)
