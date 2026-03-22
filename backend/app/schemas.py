from __future__ import annotations

from typing import Literal, Optional

from pydantic import BaseModel, Field


Severity = Literal["mild", "moderate", "severe"]


class SensorSample(BaseModel):
    timestamp_s: float = Field(..., description="Timestamp in seconds")
    accel_x_g: float
    accel_y_g: float
    accel_z_g: float
    gyro_x_rads: float
    gyro_y_rads: float
    gyro_z_rads: float


class StartCalibrationResponse(BaseModel):
    session_id: str
    calibration_seconds: int = 150


class CalibrationStatusResponse(BaseModel):
    session_id: str
    sample_count: int
    completed: bool


class PredictResponse(BaseModel):
    session_id: str
    status: Literal["warming_up", "predicted"]
    severity: Optional[Severity] = None
    overlay: Optional[Literal["none", "yellow", "red"]] = None
    ankle_pitch: float
    ankle_roll: float
    ankle_yaw: float
    samples_in_buffer: int
