export type SensorSample = {
  timestamp_s: number;
  accel_x_g: number;
  accel_y_g: number;
  accel_z_g: number;
  gyro_x_rads: number;
  gyro_y_rads: number;
  gyro_z_rads: number;
};

export type Severity = "mild" | "moderate" | "severe";

export type PredictResponse = {
  session_id: string;
  status: "warming_up" | "predicted";
  severity?: Severity;
  overlay?: "none" | "yellow" | "red";
  ankle_pitch: number;
  ankle_roll: number;
  ankle_yaw: number;
  samples_in_buffer: number;
};

export type UpperBodyPose = {
  tracked: boolean;
  leftArmLift: number;
  rightArmLift: number;
  leftArmSpread: number;
  rightArmSpread: number;
  leftArmForward: number;
  rightArmForward: number;
  leftElbowBend: number;
  rightElbowBend: number;
  leftForearmYaw: number;
  rightForearmYaw: number;
  shoulderRoll: number;
  torsoLean: number;
  torsoTwist: number;
  headTilt: number;
  headNod: number;
  headYaw: number;
};
