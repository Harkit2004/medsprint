"use client";

import { Suspense, useEffect, useMemo, useRef } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import { OrbitControls, useFBX } from "@react-three/drei";
import {
  BackSide,
  Box3,
  DataTexture,
  Mesh,
  MeshBasicMaterial,
  MeshToonMaterial,
  NearestFilter,
  Object3D,
  RGBAFormat,
  SkinnedMesh,
  Vector3,
} from "three";

import { UpperBodyPose } from "../lib/types";

const MODEL_PATH = process.env.NEXT_PUBLIC_MODEL_PATH ?? "/man.fbx";
const TARGET_MODEL_HEIGHT = 2.15;
const FLOOR_Y = -1.35;
const OUTLINE_SCALE = 1.075;
const DANCE_PROFILE_INTERVAL_SECONDS = 5.5;
const DANCE_PROFILE_BLEND_SECONDS = 1.15;

type Props = {
  pitch: number;
  roll: number;
  yaw: number;
  upperBodyPose?: UpperBodyPose | null;
  onRestCalibrated?: () => void;
};

type BoneRotation = [number, number, number];
type BonePosition = [number, number, number];

type DanceProfile = {
  armLift: number;
  armSpread: number;
  elbowBend: number;
  shoulderBounce: number;
  torsoTwist: number;
  torsoDip: number;
  headTilt: number;
  grooveFreq: number;
  syncopation: number;
  wristTwist: number;
  phaseShift: number;
};

type LegRig = {
  thigh: Object3D;
  shin: Object3D;
  foot: Object3D;
  thighBase: BoneRotation;
  shinBase: BoneRotation;
  footBase: BoneRotation;
};

type ArmRig = {
  shoulder: Object3D | null;
  upperArm: Object3D;
  foreArm: Object3D;
  hand: Object3D | null;
  shoulderBase: BoneRotation | null;
  upperArmBase: BoneRotation;
  foreArmBase: BoneRotation;
  handBase: BoneRotation | null;
};

type FullRig = {
  left: LegRig;
  right: LegRig;
  leftArm: ArmRig | null;
  rightArm: ArmRig | null;
  hips: Object3D | null;
  hipsBase: BoneRotation | null;
  hipsBasePosition: BonePosition | null;
  spine: Object3D | null;
  spineBase: BoneRotation | null;
  chest: Object3D | null;
  chestBase: BoneRotation | null;
  neck: Object3D | null;
  neckBase: BoneRotation | null;
  neckBasePosition: BonePosition | null;
  head: Object3D | null;
  headBase: BoneRotation | null;
  headBasePosition: BonePosition | null;
  modelRoot: Object3D;
};

function randomRange(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

function createDanceProfile(): DanceProfile {
  return {
    armLift: randomRange(0.34, 0.72),
    armSpread: randomRange(0.06, 0.26),
    elbowBend: randomRange(0.18, 0.52),
    shoulderBounce: randomRange(0.05, 0.18),
    torsoTwist: randomRange(0.02, 0.075),
    torsoDip: randomRange(0.06, 0.2),
    headTilt: randomRange(0.02, 0.085),
    grooveFreq: randomRange(0.84, 1.36),
    syncopation: randomRange(0.16, 0.48),
    wristTwist: randomRange(0.04, 0.18),
    phaseShift: randomRange(0, Math.PI * 2),
  };
}

function mixNumber(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function blendDanceProfiles(a: DanceProfile, b: DanceProfile, t: number): DanceProfile {
  return {
    armLift: mixNumber(a.armLift, b.armLift, t),
    armSpread: mixNumber(a.armSpread, b.armSpread, t),
    elbowBend: mixNumber(a.elbowBend, b.elbowBend, t),
    shoulderBounce: mixNumber(a.shoulderBounce, b.shoulderBounce, t),
    torsoTwist: mixNumber(a.torsoTwist, b.torsoTwist, t),
    torsoDip: mixNumber(a.torsoDip, b.torsoDip, t),
    headTilt: mixNumber(a.headTilt, b.headTilt, t),
    grooveFreq: mixNumber(a.grooveFreq, b.grooveFreq, t),
    syncopation: mixNumber(a.syncopation, b.syncopation, t),
    wristTwist: mixNumber(a.wristTwist, b.wristTwist, t),
    phaseShift: mixNumber(a.phaseShift, b.phaseShift, t),
  };
}

function normalizeBoneToken(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function findBone(root: Object3D, prefixes: string[]): Object3D | null {
  const normalizedTargets = prefixes.map(normalizeBoneToken);
  let match: Object3D | null = null;

  root.traverse((obj) => {
    if (match) {
      return;
    }
    const normalizedName = normalizeBoneToken(obj.name);
    if (normalizedTargets.some((target) => normalizedName === target)) {
      match = obj;
    }
  });

  if (match) {
    return match;
  }

  root.traverse((obj) => {
    if (match) {
      return;
    }
    const normalizedName = normalizeBoneToken(obj.name);
    if (normalizedTargets.some((target) => normalizedName.includes(target))) {
      match = obj;
    }
  });

  return match;
}

function buildRig(root: Object3D): FullRig | null {
  const leftThigh = findBone(root, [
    "mixamorig:LeftUpLeg",
    "mixamorigLeftUpLeg",
    "LeftUpLeg",
    "DEF-thigh.L",
    "thigh_fk.L",
    "ORG-thigh.L",
    "thigh_ik.L",
  ]);
  const leftShin = findBone(root, [
    "mixamorig:LeftLeg",
    "mixamorigLeftLeg",
    "LeftLeg",
    "DEF-shin.L",
    "shin_fk.L",
    "ORG-shin.L",
  ]);
  const leftFoot = findBone(root, [
    "mixamorig:LeftFoot",
    "mixamorigLeftFoot",
    "LeftFoot",
    "DEF-foot.L",
    "foot_fk.L",
    "ORG-foot.L",
  ]);

  const rightThigh = findBone(root, [
    "mixamorig:RightUpLeg",
    "mixamorigRightUpLeg",
    "RightUpLeg",
    "DEF-thigh.R",
    "thigh_fk.R",
    "ORG-thigh.R",
    "thigh_ik.R",
  ]);
  const rightShin = findBone(root, [
    "mixamorig:RightLeg",
    "mixamorigRightLeg",
    "RightLeg",
    "DEF-shin.R",
    "shin_fk.R",
    "ORG-shin.R",
  ]);
  const rightFoot = findBone(root, [
    "mixamorig:RightFoot",
    "mixamorigRightFoot",
    "RightFoot",
    "DEF-foot.R",
    "foot_fk.R",
    "ORG-foot.R",
  ]);

  if (!leftThigh || !leftShin || !leftFoot || !rightThigh || !rightShin || !rightFoot) {
    return null;
  }

  const hips = findBone(root, ["mixamorig:Hips", "mixamorigHips", "Hips", "hips_", "hips", "pelvis"]);
  const spine = findBone(root, ["mixamorig:Spine", "mixamorigSpine", "Spine", "spine", "mixamorigSpine0", "spine_01"]);
  const chest = findBone(root, [
    "mixamorig:Spine1",
    "mixamorig:Spine2",
    "mixamorigSpine1",
    "mixamorigSpine2",
    "Spine1",
    "Spine2",
    "Chest",
    "chest",
    "spine_02",
    "spine_03",
  ]);
  const neck = findBone(root, ["mixamorig:Neck", "mixamorigNeck", "Neck", "neck", "spine_04"]);
  const head = findBone(root, ["mixamorig:Head", "mixamorigHead", "Head", "head", "DEF-head"]);

  const leftShoulder = findBone(root, [
    "mixamorig:LeftShoulder",
    "mixamorigLeftShoulder",
    "LeftShoulder",
    "shoulder_l",
    "clavicle_l",
  ]);
  const leftUpperArm = findBone(root, [
    "mixamorig:LeftArm",
    "mixamorigLeftArm",
    "LeftArm",
    "upperarm_l",
    "DEF-upper_arm.L",
    "upper_arm_fk.L",
  ]);
  const leftForeArm = findBone(root, [
    "mixamorig:LeftForeArm",
    "mixamorigLeftForeArm",
    "LeftForeArm",
    "forearm_l",
    "DEF-forearm.L",
    "forearm_fk.L",
  ]);
  const leftHand = findBone(root, [
    "mixamorig:LeftHand",
    "mixamorigLeftHand",
    "LeftHand",
    "hand_l",
    "DEF-hand.L",
    "hand_fk.L",
  ]);

  const rightShoulder = findBone(root, [
    "mixamorig:RightShoulder",
    "mixamorigRightShoulder",
    "RightShoulder",
    "shoulder_r",
    "clavicle_r",
  ]);
  const rightUpperArm = findBone(root, [
    "mixamorig:RightArm",
    "mixamorigRightArm",
    "RightArm",
    "upperarm_r",
    "DEF-upper_arm.R",
    "upper_arm_fk.R",
  ]);
  const rightForeArm = findBone(root, [
    "mixamorig:RightForeArm",
    "mixamorigRightForeArm",
    "RightForeArm",
    "forearm_r",
    "DEF-forearm.R",
    "forearm_fk.R",
  ]);
  const rightHand = findBone(root, [
    "mixamorig:RightHand",
    "mixamorigRightHand",
    "RightHand",
    "hand_r",
    "DEF-hand.R",
    "hand_fk.R",
  ]);

  const leftArm: ArmRig | null =
    leftUpperArm && leftForeArm
      ? {
          shoulder: leftShoulder,
          upperArm: leftUpperArm,
          foreArm: leftForeArm,
          hand: leftHand,
          shoulderBase: leftShoulder
            ? [leftShoulder.rotation.x, leftShoulder.rotation.y, leftShoulder.rotation.z]
            : null,
          upperArmBase: [leftUpperArm.rotation.x, leftUpperArm.rotation.y, leftUpperArm.rotation.z],
          foreArmBase: [leftForeArm.rotation.x, leftForeArm.rotation.y, leftForeArm.rotation.z],
          handBase: leftHand ? [leftHand.rotation.x, leftHand.rotation.y, leftHand.rotation.z] : null,
        }
      : null;

  const rightArm: ArmRig | null =
    rightUpperArm && rightForeArm
      ? {
          shoulder: rightShoulder,
          upperArm: rightUpperArm,
          foreArm: rightForeArm,
          hand: rightHand,
          shoulderBase: rightShoulder
            ? [rightShoulder.rotation.x, rightShoulder.rotation.y, rightShoulder.rotation.z]
            : null,
          upperArmBase: [rightUpperArm.rotation.x, rightUpperArm.rotation.y, rightUpperArm.rotation.z],
          foreArmBase: [rightForeArm.rotation.x, rightForeArm.rotation.y, rightForeArm.rotation.z],
          handBase: rightHand ? [rightHand.rotation.x, rightHand.rotation.y, rightHand.rotation.z] : null,
        }
      : null;

  if (!leftArm || !rightArm) {
    console.warn(
      "Upper-body tracking: missing one or more Mixamo arm bones (Left/Right Shoulder, Arm, ForeArm).",
    );
  }

  return {
    left: {
      thigh: leftThigh,
      shin: leftShin,
      foot: leftFoot,
      thighBase: [leftThigh.rotation.x, leftThigh.rotation.y, leftThigh.rotation.z],
      shinBase: [leftShin.rotation.x, leftShin.rotation.y, leftShin.rotation.z],
      footBase: [leftFoot.rotation.x, leftFoot.rotation.y, leftFoot.rotation.z],
    },
    right: {
      thigh: rightThigh,
      shin: rightShin,
      foot: rightFoot,
      thighBase: [rightThigh.rotation.x, rightThigh.rotation.y, rightThigh.rotation.z],
      shinBase: [rightShin.rotation.x, rightShin.rotation.y, rightShin.rotation.z],
      footBase: [rightFoot.rotation.x, rightFoot.rotation.y, rightFoot.rotation.z],
    },
    leftArm,
    rightArm,
    hips,
    hipsBase: hips ? [hips.rotation.x, hips.rotation.y, hips.rotation.z] : null,
    hipsBasePosition: hips ? [hips.position.x, hips.position.y, hips.position.z] : null,
    spine,
    spineBase: spine ? [spine.rotation.x, spine.rotation.y, spine.rotation.z] : null,
    chest,
    chestBase: chest ? [chest.rotation.x, chest.rotation.y, chest.rotation.z] : null,
    neck,
    neckBase: neck ? [neck.rotation.x, neck.rotation.y, neck.rotation.z] : null,
    neckBasePosition: neck ? [neck.position.x, neck.position.y, neck.position.z] : null,
    head,
    headBase: head ? [head.rotation.x, head.rotation.y, head.rotation.z] : null,
    headBasePosition: head ? [head.position.x, head.position.y, head.position.z] : null,
    modelRoot: root,
  };
}

function RiggedHuman({ pitch, roll, yaw, upperBodyPose, onRestCalibrated }: Props) {
  const fbx = useFBX(MODEL_PATH);
  const modelRoot = fbx;
  const rigRef = useRef<FullRig | null>(null);
  const warnedMissingRigRef = useRef(false);
  const targetMotionRef = useRef({ pitch: 0, roll: 0, yaw: 0 });
  const filteredTargetRef = useRef({ pitch: 0, roll: 0, yaw: 0 });
  const smoothMotionRef = useRef({ pitch: 0, roll: 0, yaw: 0 });
  const smoothActivityRef = useRef(0);
  const gaitPhaseRef = useRef(0);
  const danceProfileRef = useRef<DanceProfile>(createDanceProfile());
  const nextDanceProfileRef = useRef<DanceProfile>(createDanceProfile());
  const danceProfileTimerRef = useRef(0);
  const danceProfileBlendRef = useRef(1);
  const upperBodyPoseTargetRef = useRef<UpperBodyPose | null>(null);
  const upperBodyPoseSmoothRef = useRef<UpperBodyPose | null>(null);

  // Rest-pose calibration: accumulate the first CALIBRATION_FRAMES of stable tracked
  // pose to find the person's natural standing position, then use that as the zero-delta
  // reference so the model's arms sit at the correct bind-pose angle regardless of the
  // model's actual bind-pose (A-pose, T-pose, etc.).
  const REST_CALIBRATION_FRAMES = 45; // ~1.5 s at 30 fps
  type RestPose = { liftL: number; liftR: number; spreadL: number; spreadR: number; fwdL: number; fwdR: number; foreYawL: number; foreYawR: number };
  const restPoseRef = useRef<RestPose | null>(null);
  const restAccumRef = useRef<(RestPose & { n: number }) | null>(null);
  const toonGradientMap = useMemo(() => {
    const data = new Uint8Array([
      8, 8, 8, 255,
      42, 42, 42, 255,
      112, 112, 112, 255,
      255, 255, 255, 255,
    ]);
    const texture = new DataTexture(data, 4, 1, RGBAFormat);
    texture.minFilter = NearestFilter;
    texture.magFilter = NearestFilter;
    texture.needsUpdate = true;
    return texture;
  }, []);

  const modelFit = useMemo(() => {
    modelRoot.updateWorldMatrix(true, true);
    const box = new Box3().setFromObject(modelRoot, true);
    const size = new Vector3();
    const center = new Vector3();
    box.getSize(size);
    box.getCenter(center);

    const safeHeight = Math.max(size.y, 1e-3);
    const unclampedScale = TARGET_MODEL_HEIGHT / safeHeight;
    const scale = Math.min(Math.max(unclampedScale, 0.05), 6);
    const scaledMinY = box.min.y * scale;
    const positionY = FLOOR_Y - scaledMinY;

    return {
      position: [-center.x * scale, positionY, -center.z * scale] as [number, number, number],
      scale,
    };
  }, [modelRoot]);

  useEffect(() => {
    const createdToonMaterials: MeshToonMaterial[] = [];
    const meshesToOutline: Array<Mesh & { isSkinnedMesh?: boolean; userData: Record<string, unknown> }> = [];

    modelRoot.traverse((obj) => {
      obj.visible = true;
      const meshObj = obj as Object3D & {
        isMesh?: boolean;
        userData?: Record<string, unknown>;
        material?:
          | {
              visible?: boolean;
              transparent?: boolean;
              opacity?: number;
              depthWrite?: boolean;
            }
          | Array<{
              visible?: boolean;
              transparent?: boolean;
              opacity?: number;
              depthWrite?: boolean;
            }>;
      };
      if (!meshObj.isMesh || !meshObj.material) {
        return;
      }

      const maybeSkinned = obj as Object3D & { isSkinnedMesh?: boolean; normalizeSkinWeights?: () => void };
      if (maybeSkinned.isSkinnedMesh && maybeSkinned.normalizeSkinWeights) {
        maybeSkinned.normalizeSkinWeights();
      }

      const sourceMaterials = Array.isArray(meshObj.material) ? meshObj.material : [meshObj.material];
      const toonMaterials = sourceMaterials.map((material) => {
        const source = material as {
          color?: { clone: () => unknown };
          map?: unknown;
        };
        const toonMaterial = new MeshToonMaterial({
          color: source.color ? (source.color.clone() as never) : 0xf2f4ff,
          map: source.map ? (source.map as never) : null,
          gradientMap: toonGradientMap,
          transparent: false,
          opacity: 1,
          depthWrite: true,
          toneMapped: false,
        });
        toonMaterial.needsUpdate = true;
        createdToonMaterials.push(toonMaterial);
        return toonMaterial;
      });

      meshObj.material = Array.isArray(meshObj.material) ? toonMaterials : toonMaterials[0];

      const baseMesh = obj as Mesh & { isSkinnedMesh?: boolean; userData: Record<string, unknown> };
      if (baseMesh.userData.justDanceOutlineShell || baseMesh.userData.justDanceOutlineChild) {
        return;
      }

      meshesToOutline.push(baseMesh);
    });

    for (const baseMesh of meshesToOutline) {
      if (baseMesh.userData.justDanceOutlineShell || baseMesh.userData.justDanceOutlineChild) {
        continue;
      }

      const outlineMaterial = new MeshBasicMaterial({
        color: 0x000000,
        side: BackSide,
        depthWrite: false,
        toneMapped: false,
      });

      if (baseMesh.isSkinnedMesh) {
        const skinned = baseMesh as SkinnedMesh;
        const outlineMesh = new SkinnedMesh(skinned.geometry, outlineMaterial);
        outlineMesh.bind(skinned.skeleton, skinned.bindMatrix);
        outlineMesh.frustumCulled = false;
        outlineMesh.renderOrder = (skinned.renderOrder ?? 0) - 1;
        outlineMesh.scale.setScalar(OUTLINE_SCALE);
        outlineMesh.userData.justDanceOutlineChild = true;
        skinned.add(outlineMesh);
      } else {
        const staticMesh = baseMesh as Mesh;
        const outlineMesh = new Mesh(staticMesh.geometry, outlineMaterial);
        outlineMesh.frustumCulled = false;
        outlineMesh.renderOrder = (staticMesh.renderOrder ?? 0) - 1;
        outlineMesh.scale.setScalar(OUTLINE_SCALE);
        outlineMesh.userData.justDanceOutlineChild = true;
        staticMesh.add(outlineMesh);
      }

      baseMesh.userData.justDanceOutlineShell = true;
    }

    const primaryRig = buildRig(modelRoot);

    if (primaryRig) {
      rigRef.current = primaryRig;
      return () => {
        for (const material of createdToonMaterials) {
          material.dispose();
        }
      };
    }

    rigRef.current = null;

    if (!warnedMissingRigRef.current) {
      console.warn(
        `Model ${MODEL_PATH} does not expose required leg bones (thigh/shin/foot L+R). Provide a rigged model for manipulation.`,
      );
      warnedMissingRigRef.current = true;
    }

    return () => {
      for (const material of createdToonMaterials) {
        material.dispose();
      }
    };
  }, [modelRoot, toonGradientMap]);

  useEffect(() => {
    targetMotionRef.current = { pitch, roll, yaw };
  }, [pitch, roll, yaw]);

  useEffect(() => {
    upperBodyPoseTargetRef.current = upperBodyPose ?? null;
  }, [upperBodyPose]);

  useFrame((state, delta) => {
    if (!rigRef.current) {
      return;
    }

    const deadband = (value: number, threshold: number) => (Math.abs(value) < threshold ? 0 : value);
    const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);
    const rateLimit = (current: number, target: number, maxDelta: number) => {
      const diff = target - current;
      if (Math.abs(diff) <= maxDelta) {
        return target;
      }
      return current + Math.sign(diff) * maxDelta;
    };

    const rawPitch = clamp(targetMotionRef.current.pitch, -1.6, 1.6);
    const rawRoll = clamp(targetMotionRef.current.roll, -1.6, 1.6);
    const rawYaw = clamp(targetMotionRef.current.yaw, -1.6, 1.6);

    const targetPitch = deadband(rawPitch, 0.055);
    const targetRoll = deadband(rawRoll, 0.055);
    const targetYaw = deadband(rawYaw, 0.045);

    const targetAlpha = 1 - Math.exp(-delta * 2.9);
    filteredTargetRef.current.pitch += (targetPitch - filteredTargetRef.current.pitch) * targetAlpha;
    filteredTargetRef.current.roll += (targetRoll - filteredTargetRef.current.roll) * targetAlpha;
    filteredTargetRef.current.yaw += (targetYaw - filteredTargetRef.current.yaw) * targetAlpha;

    const smoothAlpha = 1 - Math.exp(-delta * 2.15);
    smoothMotionRef.current.pitch += (filteredTargetRef.current.pitch - smoothMotionRef.current.pitch) * smoothAlpha;
    smoothMotionRef.current.roll += (filteredTargetRef.current.roll - smoothMotionRef.current.roll) * smoothAlpha;
    smoothMotionRef.current.yaw += (filteredTargetRef.current.yaw - smoothMotionRef.current.yaw) * smoothAlpha;

    const maxRate = delta * 2.35;
    smoothMotionRef.current.pitch = rateLimit(smoothMotionRef.current.pitch, filteredTargetRef.current.pitch, maxRate);
    smoothMotionRef.current.roll = rateLimit(smoothMotionRef.current.roll, filteredTargetRef.current.roll, maxRate);
    smoothMotionRef.current.yaw = rateLimit(smoothMotionRef.current.yaw, filteredTargetRef.current.yaw, maxRate);

    const motion = smoothMotionRef.current;
    const activityRaw = Math.min(Math.sqrt(motion.pitch ** 2 + motion.roll ** 2 + motion.yaw ** 2), 1.4);
    const activityAlpha = 1 - Math.exp(-delta * 1.8);
    smoothActivityRef.current += (activityRaw - smoothActivityRef.current) * activityAlpha;
    const activity = smoothActivityRef.current;
    danceProfileTimerRef.current += delta;

    if (
      danceProfileTimerRef.current >= DANCE_PROFILE_INTERVAL_SECONDS
      && danceProfileBlendRef.current >= 1
    ) {
      danceProfileTimerRef.current = 0;
      nextDanceProfileRef.current = createDanceProfile();
      danceProfileBlendRef.current = 0;
    }

    if (danceProfileBlendRef.current < 1) {
      danceProfileBlendRef.current = Math.min(
        danceProfileBlendRef.current + (delta / DANCE_PROFILE_BLEND_SECONDS),
        1,
      );
      if (danceProfileBlendRef.current >= 1) {
        danceProfileRef.current = nextDanceProfileRef.current;
      }
    }

    const profile = blendDanceProfiles(
      danceProfileRef.current,
      nextDanceProfileRef.current,
      danceProfileBlendRef.current,
    );
    const gaitAmplitude = 0.06 + activity * 0.1;
    const gaitSpeed = (0.95 + activity * 0.28) * profile.grooveFreq;
    gaitPhaseRef.current += delta * gaitSpeed;
    const phase = gaitPhaseRef.current;
    const sideStep = Math.sin(phase) * (0.2 + activity * 0.14);
    const bodyBob = Math.abs(Math.sin(phase)) * (0.03 + activity * 0.05);
    const armPhase = phase * (1.65 + profile.syncopation * 0.55);
    const armPulse = Math.sin(armPhase + profile.phaseShift * 0.25);
    const foreArmLift = Math.max(0, Math.sin(armPhase + Math.PI / 5));
    const armSwing = Math.sin(armPhase + Math.PI / 8 + profile.phaseShift * 0.2);
    const armReach = Math.sin(armPhase * (0.72 + profile.syncopation * 0.2) + Math.PI / 6);
    const danceSway = Math.sin(phase * 1.5 + Math.PI / 4 + profile.phaseShift * 0.1);
    const waistSway = Math.sin(phase * 1.25);
    const headBop = Math.sin(phase * 2.8);
    const upperTwist = Math.sin(phase * (0.85 + profile.syncopation * 0.25) + Math.PI / 3);
    const syncopatedPulse = Math.sin(phase * 2.35 + profile.phaseShift);
    const shoulderBounce = Math.sin(phase * 3.25 + profile.phaseShift * 0.5);
    const accent = Math.max(0, Math.sin(phase * 4.45 + profile.phaseShift)) * profile.syncopation;
    const foreArmSnap = Math.sin(phase * 4.9 + profile.phaseShift * 1.35);
    const foreArmTwistWave = Math.sin(phase * 5.6 + profile.phaseShift * 0.75);
    const foreArmOpenClose = Math.sin(phase * 3.9 + profile.phaseShift * 0.95);
    const leadLeft = Math.sin(phase * 0.45 + profile.phaseShift) >= 0;

    const poseTarget = upperBodyPoseTargetRef.current;
    if (poseTarget) {
      const source = upperBodyPoseSmoothRef.current;
      // Slower response for less jitter: exp(-delta*10)
      const smoothFactor = 1 - Math.exp(-delta * 10);
      
      if (!source) {
        upperBodyPoseSmoothRef.current = { ...poseTarget };
      } else {
        source.tracked = poseTarget.tracked;
        source.leftArmLift      += (poseTarget.leftArmLift      - source.leftArmLift)      * smoothFactor;
        source.rightArmLift     += (poseTarget.rightArmLift     - source.rightArmLift)     * smoothFactor;
        source.leftArmSpread    += (poseTarget.leftArmSpread    - source.leftArmSpread)    * smoothFactor;
        source.rightArmSpread   += (poseTarget.rightArmSpread   - source.rightArmSpread)   * smoothFactor;
        source.leftArmForward   += (poseTarget.leftArmForward   - source.leftArmForward)   * smoothFactor;
        source.rightArmForward  += (poseTarget.rightArmForward  - source.rightArmForward)  * smoothFactor;
        source.leftElbowBend    += (poseTarget.leftElbowBend    - source.leftElbowBend)    * smoothFactor;
        source.rightElbowBend   += (poseTarget.rightElbowBend   - source.rightElbowBend)   * smoothFactor;
        source.leftForearmYaw   += (poseTarget.leftForearmYaw   - source.leftForearmYaw)   * smoothFactor;
        source.rightForearmYaw  += (poseTarget.rightForearmYaw  - source.rightForearmYaw)  * smoothFactor;
        source.shoulderRoll     += (poseTarget.shoulderRoll     - source.shoulderRoll)     * smoothFactor;
        source.torsoLean        += (poseTarget.torsoLean        - source.torsoLean)        * smoothFactor;
        source.torsoTwist       += (poseTarget.torsoTwist       - source.torsoTwist)       * smoothFactor;
        source.headTilt         += (poseTarget.headTilt         - source.headTilt)         * smoothFactor;
        source.headNod          += (poseTarget.headNod          - source.headNod)          * smoothFactor;
        source.headYaw          += (poseTarget.headYaw          - source.headYaw)          * smoothFactor;
      }
    }

    const trackedPose = upperBodyPoseSmoothRef.current?.tracked ? upperBodyPoseSmoothRef.current : null;

    // ── Rest-pose auto-calibration ──────────────────────────────────────────
    // Accumulate the first REST_CALIBRATION_FRAMES of tracked pose at natural standing
    // position. Once complete, this becomes the zero-delta reference for all arm signals,
    // so the model's arms sit at the bind-pose angle regardless of whether it's A-pose,
    // T-pose, or anything else.
    if (trackedPose && restPoseRef.current === null) {
      const acc = restAccumRef.current;
      if (!acc) {
        restAccumRef.current = {
          n: 1,
          liftL: trackedPose.leftArmLift,   liftR: trackedPose.rightArmLift,
          spreadL: trackedPose.leftArmSpread, spreadR: trackedPose.rightArmSpread,
          fwdL: trackedPose.leftArmForward,  fwdR: trackedPose.rightArmForward,
          foreYawL: trackedPose.leftForearmYaw, foreYawR: trackedPose.rightForearmYaw,
        };
      } else {
        acc.n += 1;
        acc.liftL    += trackedPose.leftArmLift;
        acc.liftR    += trackedPose.rightArmLift;
        acc.spreadL  += trackedPose.leftArmSpread;
        acc.spreadR  += trackedPose.rightArmSpread;
        acc.fwdL     += trackedPose.leftArmForward;
        acc.fwdR     += trackedPose.rightArmForward;
        acc.foreYawL += trackedPose.leftForearmYaw;
        acc.foreYawR += trackedPose.rightForearmYaw;

        if (acc.n >= REST_CALIBRATION_FRAMES) {
          restPoseRef.current = {
            liftL:    acc.liftL    / acc.n,
            liftR:    acc.liftR    / acc.n,
            spreadL:  acc.spreadL  / acc.n,
            spreadR:  acc.spreadR  / acc.n,
            fwdL:     acc.fwdL     / acc.n,
            fwdR:     acc.fwdR     / acc.n,
            foreYawL: acc.foreYawL / acc.n,
            foreYawR: acc.foreYawR / acc.n,
          };
          onRestCalibrated?.();
        }
      }
    }

    // Use calibrated rest or fall back to sensible defaults (T-pose = lift 0.5)
    const rest = restPoseRef.current ?? {
      liftL: 0.5, liftR: 0.5,
      spreadL: 0.0, spreadR: 0.0,
      fwdL: 0.0, fwdR: 0.0,
      foreYawL: 0.0, foreYawR: 0.0,
    };

    const leftSwing = Math.sin(phase) * gaitAmplitude;
    const rightSwing = Math.sin(phase + Math.PI) * gaitAmplitude;

    const applyLeg = (leg: LegRig, swing: number, sideSign: number) => {
      leg.thigh.rotation.x = leg.thighBase[0] + motion.pitch * 0.18 + swing * 0.62;
      leg.thigh.rotation.y = leg.thighBase[1] + sideStep * 1.1 * sideSign;
      leg.thigh.rotation.z = leg.thighBase[2] + motion.roll * 0.08 * sideSign;

      leg.shin.rotation.x = leg.shinBase[0] + Math.max(0, -swing * 0.95) + Math.abs(motion.pitch) * 0.06;
      leg.shin.rotation.y = leg.shinBase[1] + sideStep * 0.45 * sideSign;

      leg.foot.rotation.x = leg.footBase[0] + motion.pitch * 0.26 - swing * 0.34;
      leg.foot.rotation.y = leg.footBase[1] + motion.yaw * 0.16 * sideSign + sideStep * 0.22 * sideSign;
      leg.foot.rotation.z = leg.footBase[2] + motion.roll * 0.2 * sideSign;
    };

    applyLeg(rigRef.current.left, leftSwing, 1);
    applyLeg(rigRef.current.right, rightSwing, -1);

    const applyArm = (arm: ArmRig | null, sideSign: number) => {
      if (!arm) {
        return;
      }

      // Mirror mapping: the model faces the viewer, so its LEFT arm (sideSign=1) appears on
      // the viewer's RIGHT side. The camera video is CSS-mirrored (scaleX(-1)), so MediaPipe
      // "left" landmarks = person's anatomical left = viewer's LEFT after the flip.
      // To make the avatar mirror the person, drive model-left with person-RIGHT data and vice versa.
      const poseArmLift    = sideSign === 1 ? trackedPose?.rightArmLift   : trackedPose?.leftArmLift;
      const poseSpread     = sideSign === 1 ? trackedPose?.rightArmSpread  : trackedPose?.leftArmSpread;
      const poseForward    = sideSign === 1 ? trackedPose?.rightArmForward : trackedPose?.leftArmForward;
      const poseElbow      = sideSign === 1 ? trackedPose?.rightElbowBend  : trackedPose?.leftElbowBend;
      const poseForearmYaw = sideSign === 1 ? trackedPose?.rightForearmYaw : trackedPose?.leftForearmYaw;

      if (
        trackedPose
        && poseArmLift !== undefined
        && poseSpread !== undefined
        && poseForward !== undefined
        && poseElbow !== undefined
        && poseForearmYaw !== undefined
      ) {
        const lift    = clamp(poseArmLift, 0, 1);
        const spread  = clamp(poseSpread, -1, 1);
        const forward = clamp(poseForward, -1, 1);
        const elbow   = clamp(poseElbow, 0, 1);
        const foreYaw = clamp(poseForearmYaw, -1, 1);

        // ── calibrated rest-relative deltas ──────────────────────────────────
        // Subtract the person's natural standing position so the model sits at its
        // bind pose when they stand still, regardless of whether it's A-pose or T-pose.
        const restLift    = sideSign === 1 ? rest.liftR    : rest.liftL;
        const restSpread  = sideSign === 1 ? rest.spreadR  : rest.spreadL;
        const restFwd     = sideSign === 1 ? rest.fwdR     : rest.fwdL;
        const restForeYaw = sideSign === 1 ? rest.foreYawR : rest.foreYawL;

        // Arm lift: (lift – restLift) = 0 at natural standing position → zero delta on bone.
        // Full range: person lifts arm from rest to overhead = (1 – restLift) units → map to –π/2.
        // Person lowers arm below rest = (0 – restLift) units → map to +π/2 (arm down).
        // Scale factor = π / (1 – restLift) ensures full overhead = –π/2 from rest.
        const liftRange  = Math.max(1 - restLift, 0.2);   // guard against division by zero
const liftDelta  = -(lift - restLift) / liftRange * (Math.PI / 1.5);

          // Spread and forward: relative deltas, scaled up for more reach.
          const spreadDelta  = (spread  - restSpread) * 1.6;
          const forwardDelta = (forward - restFwd)    * 1.6;

        // Forearm yaw: relative to rest twist so bind-pose = no pronation change.
        const pronationDelta = (foreYaw - restForeYaw) * 1.57;

        // ── shoulder / clavicle ───────────────────────────────────────────────
        if (arm.shoulder && arm.shoulderBase) {
          arm.shoulder.rotation.x = arm.shoulderBase[0] + liftDelta * 0.12 + forwardDelta * 0.08;
          arm.shoulder.rotation.y = arm.shoulderBase[1] + sideSign * (forwardDelta * 0.1);
          arm.shoulder.rotation.z = arm.shoulderBase[2]
            + sideSign * (spreadDelta * 0.32)
            + trackedPose.shoulderRoll * 0.1;
        }

        // ── upper arm ────────────────────────────────────────────────────────
        arm.upperArm.rotation.x = arm.upperArmBase[0] + liftDelta + forwardDelta * 0.3;
        arm.upperArm.rotation.y = arm.upperArmBase[1] + sideSign * forwardDelta;
        arm.upperArm.rotation.z = arm.upperArmBase[2] + sideSign * spreadDelta;

        // ── forearm ──────────────────────────────────────────────────────────
        // Elbow flexion on rotation.x; pronation/supination on rotation.y.
        const elbowFlex = elbow * 2.0;

        arm.foreArm.rotation.x = arm.foreArmBase[0] + elbowFlex;
        arm.foreArm.rotation.y = arm.foreArmBase[1] + sideSign * pronationDelta;
        arm.foreArm.rotation.z = arm.foreArmBase[2] + sideSign * (spreadDelta * 0.2);

        // ── hand / wrist ─────────────────────────────────────────────────────
        if (arm.hand && arm.handBase) {
          arm.hand.rotation.x = arm.handBase[0] + elbowFlex * 0.1;
          arm.hand.rotation.y = arm.handBase[1] + sideSign * (pronationDelta * 0.35);
          arm.hand.rotation.z = arm.handBase[2];
        }
        return;
      }

      const outward = sideSign;
      const leadBoost = (leadLeft ? sideSign === 1 : sideSign === -1) ? 1 : 0.8;

      if (arm.shoulder && arm.shoulderBase) {
        arm.shoulder.rotation.x =
          arm.shoulderBase[0]
          + 0.02
          + armPulse * (0.04 + profile.shoulderBounce * 0.5)
          + shoulderBounce * 0.025 * leadBoost;
        arm.shoulder.rotation.y =
          arm.shoulderBase[1]
          + outward * (profile.armSpread * 0.24 + danceSway * 0.03 + syncopatedPulse * 0.02 * leadBoost)
          + armReach * 0.05;
        arm.shoulder.rotation.z =
          arm.shoulderBase[2]
          + outward * (0.04 + profile.armSpread * 0.22 + danceSway * (0.03 + profile.syncopation * 0.03));
      }

      arm.upperArm.rotation.x =
        arm.upperArmBase[0]
        - (0.16 + profile.armLift * 0.42)
        + armSwing * (0.14 + profile.syncopation * 0.12)
        - bodyBob * 0.04
        + accent * 0.06 * leadBoost;
      arm.upperArm.rotation.y =
        arm.upperArmBase[1]
        + outward * (0.03 + profile.armSpread * 0.35 + armReach * 0.08 + syncopatedPulse * 0.03 * leadBoost)
        + armSwing * 0.05;
      arm.upperArm.rotation.z =
        arm.upperArmBase[2]
        + outward * (0.02 + profile.armSpread * 0.2 + danceSway * 0.07 * leadBoost);

      arm.foreArm.rotation.x =
        arm.foreArmBase[0]
        + profile.elbowBend * 0.9
        + foreArmLift * (0.26 + profile.elbowBend * 0.46)
        + Math.max(0, armSwing) * 0.16
        + foreArmSnap * (0.08 + profile.syncopation * 0.12) * leadBoost
        + accent * 0.07;
      arm.foreArm.rotation.y =
        arm.foreArmBase[1]
        + outward
          * (
            profile.wristTwist * 0.55
            + armReach * 0.08
            + syncopatedPulse * 0.045 * leadBoost
            + foreArmTwistWave * 0.06
          );
      arm.foreArm.rotation.z =
        arm.foreArmBase[2]
        + outward
          * (
            0.03
            + profile.wristTwist * 0.42
            + danceSway * 0.06
            + syncopatedPulse * 0.04
            + foreArmOpenClose * 0.05 * leadBoost
          );

      if (arm.hand && arm.handBase) {
        arm.hand.rotation.x = arm.handBase[0] + Math.max(0, armSwing) * 0.2 + foreArmLift * 0.12;
        arm.hand.rotation.y = arm.handBase[1] + outward * (profile.wristTwist * 0.4 + foreArmTwistWave * 0.16);
        arm.hand.rotation.z = arm.handBase[2] + outward * (0.04 + foreArmOpenClose * 0.12);
      }
    };

    applyArm(rigRef.current.leftArm, 1);
    applyArm(rigRef.current.rightArm, -1);

    if (rigRef.current.hips && rigRef.current.hipsBase) {
      const poseWaistLean = trackedPose ? trackedPose.torsoLean : 0;
      const poseWaistTwist = trackedPose ? trackedPose.torsoTwist : 0;
      rigRef.current.hips.rotation.x = rigRef.current.hipsBase[0] + motion.pitch * 0.05 + bodyBob * 0.22;
      rigRef.current.hips.rotation.y = rigRef.current.hipsBase[1] + motion.yaw * 0.015 + poseWaistTwist * 0.22;
      rigRef.current.hips.rotation.z = rigRef.current.hipsBase[2] + motion.roll * 0.05 + waistSway * 0.05 + poseWaistLean * 0.2;

      if (rigRef.current.hipsBasePosition) {
        rigRef.current.hips.position.x =
          rigRef.current.hipsBasePosition[0]
          + waistSway * (0.028 + activity * 0.018)
          + poseWaistLean * 0.06;
        rigRef.current.hips.position.y = rigRef.current.hipsBasePosition[1] + bodyBob * 0.42;
        rigRef.current.hips.position.z = rigRef.current.hipsBasePosition[2];
      }
    } else {
      rigRef.current.modelRoot.rotation.x = -bodyBob * 0.11;
      rigRef.current.modelRoot.rotation.z = sideStep * 0.045;
    }

    if (rigRef.current.spine && rigRef.current.spineBase) {
      if (trackedPose) {
        rigRef.current.spine.rotation.x =
          rigRef.current.spineBase[0] + trackedPose.headNod * 0.04 - trackedPose.torsoLean * 0.03;
        rigRef.current.spine.rotation.y = rigRef.current.spineBase[1] + trackedPose.torsoTwist * 0.18;
        rigRef.current.spine.rotation.z =
          rigRef.current.spineBase[2] + trackedPose.torsoLean * 0.12 + trackedPose.shoulderRoll * 0.1;
      } else {
      rigRef.current.spine.rotation.x =
        rigRef.current.spineBase[0]
        - bodyBob * (0.16 + profile.torsoDip * 0.75)
        + danceSway * 0.06
        + accent * 0.03;
      rigRef.current.spine.rotation.y =
        rigRef.current.spineBase[1]
        + motion.yaw * 0.03
        + upperTwist * (0.012 + profile.torsoTwist * 0.42);
      rigRef.current.spine.rotation.z =
        rigRef.current.spineBase[2]
        + waistSway * (0.09 + profile.torsoTwist * 0.7);
      }
    }

    if (rigRef.current.chest && rigRef.current.chestBase) {
      if (trackedPose) {
        rigRef.current.chest.rotation.x = rigRef.current.chestBase[0] + trackedPose.headNod * 0.08;
        rigRef.current.chest.rotation.y = rigRef.current.chestBase[1] + trackedPose.torsoTwist * 0.28;
        rigRef.current.chest.rotation.z =
          rigRef.current.chestBase[2] + trackedPose.torsoLean * 0.2 + trackedPose.shoulderRoll * 0.2;
      } else {
      rigRef.current.chest.rotation.x =
        rigRef.current.chestBase[0]
        + 0.05
        + danceSway * (0.08 + profile.torsoDip * 0.36)
        + accent * 0.05;
      rigRef.current.chest.rotation.y =
        rigRef.current.chestBase[1]
        + upperTwist * (0.022 + profile.torsoTwist)
        + syncopatedPulse * 0.012;
      rigRef.current.chest.rotation.z =
        rigRef.current.chestBase[2]
        + motion.roll * 0.04
        + danceSway * (0.07 + profile.torsoTwist * 0.9);
      }
    } else if (rigRef.current.spine && rigRef.current.spineBase) {
      rigRef.current.spine.rotation.x = rigRef.current.spineBase[0] - bodyBob * 0.35;
      rigRef.current.spine.rotation.z = rigRef.current.spineBase[2] + sideStep * 0.04;
    }

    if (rigRef.current.neck && rigRef.current.neckBase) {
      if (trackedPose) {
        rigRef.current.neck.rotation.x = rigRef.current.neckBase[0] + trackedPose.headNod * 0.15;
        rigRef.current.neck.rotation.y = rigRef.current.neckBase[1] + trackedPose.headYaw * 0.22 + trackedPose.torsoTwist * 0.08;
        rigRef.current.neck.rotation.z = rigRef.current.neckBase[2] + trackedPose.headTilt * 0.34;
      } else {
      rigRef.current.neck.rotation.x = rigRef.current.neckBase[0] + headBop * 0.07;
      rigRef.current.neck.rotation.y = rigRef.current.neckBase[1] + upperTwist * 0.015;
      rigRef.current.neck.rotation.z = rigRef.current.neckBase[2] + danceSway * 0.04 + syncopatedPulse * profile.headTilt;
      }

      if (rigRef.current.neckBasePosition) {
        rigRef.current.neck.position.x = rigRef.current.neckBasePosition[0];
        rigRef.current.neck.position.y = rigRef.current.neckBasePosition[1] + headBop * 0.006;
        rigRef.current.neck.position.z = rigRef.current.neckBasePosition[2];
      }
    }

    if (rigRef.current.head && rigRef.current.headBase) {
      if (trackedPose) {
        rigRef.current.head.rotation.x = rigRef.current.headBase[0] + trackedPose.headNod * 0.22;
        rigRef.current.head.rotation.y = rigRef.current.headBase[1] + trackedPose.headYaw * 0.42 + trackedPose.torsoTwist * 0.04;
        rigRef.current.head.rotation.z = rigRef.current.headBase[2] + trackedPose.headTilt * 0.45;
      } else {
      rigRef.current.head.rotation.x = rigRef.current.headBase[0] + headBop * 0.16 + accent * 0.04;
      rigRef.current.head.rotation.y = rigRef.current.headBase[1] + upperTwist * 0.012;
      rigRef.current.head.rotation.z = rigRef.current.headBase[2] + danceSway * 0.03 + syncopatedPulse * profile.headTilt;
      }

      if (rigRef.current.headBasePosition) {
        rigRef.current.head.position.x = rigRef.current.headBasePosition[0];
        rigRef.current.head.position.y = rigRef.current.headBasePosition[1] + headBop * 0.012;
        rigRef.current.head.position.z = rigRef.current.headBasePosition[2];
      }
    }
  });

  return (
    <primitive object={modelRoot} position={modelFit.position} scale={modelFit.scale} />
  );
}

export default function GameScene({ pitch, roll, yaw, upperBodyPose, onRestCalibrated }: Props) {
  return (
    <Canvas camera={{ position: [0, 1.45, 3.25], fov: 44 }}>
      <ambientLight intensity={0.28} />
      <hemisphereLight intensity={0.34} groundColor="#222222" />
      <directionalLight position={[2, 4, 2]} intensity={1.65} />

      <Suspense fallback={null}>
        <RiggedHuman pitch={pitch} roll={roll} yaw={yaw} upperBodyPose={upperBodyPose} onRestCalibrated={onRestCalibrated} />
      </Suspense>

      <OrbitControls
        enableZoom={false}
        enablePan={false}
        enableRotate={false}
        minPolarAngle={1.0}
        maxPolarAngle={1.8}
      />
    </Canvas>
  );
}

useFBX.preload(MODEL_PATH);