import { SensorSample } from "./types";

export class SensorSimulator {
  private startMs = performance.now();

  next(): SensorSample {
    const nowMs = performance.now();
    const t = (nowMs - this.startMs) / 1000;

    const cycle = Math.floor(t / 12) % 3;
    const intensity = cycle === 0 ? 0.85 : cycle === 1 ? 1.2 : 1.65;
    const noise = cycle === 2 ? 0.04 : 0.02;

    const pulse = Math.sin(t * 0.45);
    const burst = pulse > 0.75 ? 1.25 : 1;

    const accelX = intensity * burst * (0.22 * Math.sin(2.1 * t) + noise * (Math.random() - 0.5));
    const accelY =
      0.52 + intensity * burst * (0.26 * Math.sin(1.4 * t + 0.8) + noise * (Math.random() - 0.5));
    const accelZ =
      0.34 + intensity * burst * (0.38 * Math.cos(1.8 * t) + noise * (Math.random() - 0.5));

    const gyroX = intensity * burst * (0.46 * Math.sin(2.0 * t) + 0.05 * (Math.random() - 0.5));
    const gyroY = intensity * burst * (0.34 * Math.cos(1.7 * t + 0.3) + 0.05 * (Math.random() - 0.5));
    const gyroZ = intensity * burst * (0.27 * Math.sin(1.2 * t + 1.1) + 0.04 * (Math.random() - 0.5));

    return {
      timestamp_s: t,
      accel_x_g: accelX,
      accel_y_g: accelY,
      accel_z_g: accelZ,
      gyro_x_rads: gyroX,
      gyro_y_rads: gyroY,
      gyro_z_rads: gyroZ,
    };
  }
}
