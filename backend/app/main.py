from __future__ import annotations

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware

from .model_service import MovementModelService
from .schemas import (
    CalibrationStatusResponse,
    PredictResponse,
    SensorSample,
    StartCalibrationResponse,
)

app = FastAPI(title="LGMD Movement API", version="1.0.0")
service = MovementModelService()

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health")
def health() -> dict:
    return {"ok": True}


@app.post("/api/calibrate/start", response_model=StartCalibrationResponse)
def start_calibration() -> StartCalibrationResponse:
    state = service.create_session()
    return StartCalibrationResponse(session_id=state.session_id)


@app.post("/api/calibrate/{session_id}/sample", response_model=CalibrationStatusResponse)
def calibration_sample(session_id: str, sample: SensorSample) -> CalibrationStatusResponse:
    try:
        state = service.add_calibration_sample(session_id, sample)
    except KeyError as error:
        raise HTTPException(status_code=404, detail=str(error)) from error

    return CalibrationStatusResponse(
        session_id=session_id,
        sample_count=len(state.calibration_samples),
        completed=state.user_mean is not None,
    )


@app.post("/api/calibrate/{session_id}/complete", response_model=CalibrationStatusResponse)
def complete_calibration(session_id: str) -> CalibrationStatusResponse:
    try:
        state = service.complete_calibration(session_id)
    except KeyError as error:
        raise HTTPException(status_code=404, detail=str(error)) from error
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error)) from error

    return CalibrationStatusResponse(
        session_id=session_id,
        sample_count=len(state.calibration_samples),
        completed=state.user_mean is not None,
    )


@app.post("/api/predict/{session_id}", response_model=PredictResponse)
def predict(session_id: str, sample: SensorSample) -> PredictResponse:
    try:
        result = service.add_live_sample_and_predict(session_id, sample)
    except KeyError as error:
        raise HTTPException(status_code=404, detail=str(error)) from error
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error)) from error

    return PredictResponse(session_id=session_id, **result)
