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
  shoulderBase: BoneRotation | null;
  upperArmBase: BoneRotation;
  foreArmBase: BoneRotation;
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

function findBone(root: Object3D, prefixes: string[]): Object3D | null {
  let match: Object3D | null = null;

  root.traverse((obj) => {
    if (match) {
      return;
    }
    if (prefixes.some((prefix) => obj.name.startsWith(prefix))) {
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
    if (prefixes.some((prefix) => obj.name.includes(prefix))) {
      match = obj;
    }
  });

  return match;
}

function buildRig(root: Object3D): FullRig | null {
  const leftThigh = findBone(root, [
    "mixamorigLeftUpLeg",
    "LeftUpLeg",
    "DEF-thigh.L",
    "thigh_fk.L",
    "ORG-thigh.L",
    "thigh_ik.L",
  ]);
  const leftShin = findBone(root, ["mixamorigLeftLeg", "LeftLeg", "DEF-shin.L", "shin_fk.L", "ORG-shin.L"]);
  const leftFoot = findBone(root, ["mixamorigLeftFoot", "LeftFoot", "DEF-foot.L", "foot_fk.L", "ORG-foot.L"]);

  const rightThigh = findBone(root, [
    "mixamorigRightUpLeg",
    "RightUpLeg",
    "DEF-thigh.R",
    "thigh_fk.R",
    "ORG-thigh.R",
    "thigh_ik.R",
  ]);
  const rightShin = findBone(root, [
    "mixamorigRightLeg",
    "RightLeg",
    "DEF-shin.R",
    "shin_fk.R",
    "ORG-shin.R",
  ]);
  const rightFoot = findBone(root, [
    "mixamorigRightFoot",
    "RightFoot",
    "DEF-foot.R",
    "foot_fk.R",
    "ORG-foot.R",
  ]);

  if (!leftThigh || !leftShin || !leftFoot || !rightThigh || !rightShin || !rightFoot) {
    return null;
  }

  const hips = findBone(root, ["mixamorigHips", "Hips", "hips_", "hips", "pelvis"]);
  const spine = findBone(root, ["mixamorigSpine", "Spine", "spine", "mixamorigSpine0", "spine_01"]);
  const chest = findBone(root, [
    "mixamorigSpine1",
    "mixamorigSpine2",
    "Spine1",
    "Spine2",
    "Chest",
    "chest",
    "spine_02",
    "spine_03",
  ]);
  const neck = findBone(root, ["mixamorigNeck", "Neck", "neck", "spine_04"]);
  const head = findBone(root, ["mixamorigHead", "Head", "head", "DEF-head"]);

  const leftShoulder = findBone(root, ["mixamorigLeftShoulder", "LeftShoulder", "shoulder_l", "clavicle_l"]);
  const leftUpperArm = findBone(root, [
    "mixamorigLeftArm",
    "LeftArm",
    "upperarm_l",
    "DEF-upper_arm.L",
    "upper_arm_fk.L",
  ]);
  const leftForeArm = findBone(root, [
    "mixamorigLeftForeArm",
    "LeftForeArm",
    "forearm_l",
    "DEF-forearm.L",
    "forearm_fk.L",
  ]);

  const rightShoulder = findBone(root, ["mixamorigRightShoulder", "RightShoulder", "shoulder_r", "clavicle_r"]);
  const rightUpperArm = findBone(root, [
    "mixamorigRightArm",
    "RightArm",
    "upperarm_r",
    "DEF-upper_arm.R",
    "upper_arm_fk.R",
  ]);
  const rightForeArm = findBone(root, [
    "mixamorigRightForeArm",
    "RightForeArm",
    "forearm_r",
    "DEF-forearm.R",
    "forearm_fk.R",
  ]);

  const leftArm: ArmRig | null =
    leftUpperArm && leftForeArm
      ? {
          shoulder: leftShoulder,
          upperArm: leftUpperArm,
          foreArm: leftForeArm,
          shoulderBase: leftShoulder
            ? [leftShoulder.rotation.x, leftShoulder.rotation.y, leftShoulder.rotation.z]
            : null,
          upperArmBase: [leftUpperArm.rotation.x, leftUpperArm.rotation.y, leftUpperArm.rotation.z],
          foreArmBase: [leftForeArm.rotation.x, leftForeArm.rotation.y, leftForeArm.rotation.z],
        }
      : null;

  const rightArm: ArmRig | null =
    rightUpperArm && rightForeArm
      ? {
          shoulder: rightShoulder,
          upperArm: rightUpperArm,
          foreArm: rightForeArm,
          shoulderBase: rightShoulder
            ? [rightShoulder.rotation.x, rightShoulder.rotation.y, rightShoulder.rotation.z]
            : null,
          upperArmBase: [rightUpperArm.rotation.x, rightUpperArm.rotation.y, rightUpperArm.rotation.z],
          foreArmBase: [rightForeArm.rotation.x, rightForeArm.rotation.y, rightForeArm.rotation.z],
        }
      : null;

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

function RiggedHuman({ pitch, roll, yaw }: Props) {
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
    };

    applyArm(rigRef.current.leftArm, 1);
    applyArm(rigRef.current.rightArm, -1);

    if (rigRef.current.hips && rigRef.current.hipsBase) {
      rigRef.current.hips.rotation.x = rigRef.current.hipsBase[0] + motion.pitch * 0.05 + bodyBob * 0.22;
      rigRef.current.hips.rotation.y = rigRef.current.hipsBase[1] + motion.yaw * 0.015;
      rigRef.current.hips.rotation.z = rigRef.current.hipsBase[2] + motion.roll * 0.05 + waistSway * 0.05;

      if (rigRef.current.hipsBasePosition) {
        rigRef.current.hips.position.x = rigRef.current.hipsBasePosition[0] + waistSway * (0.028 + activity * 0.018);
        rigRef.current.hips.position.y = rigRef.current.hipsBasePosition[1] + bodyBob * 0.42;
        rigRef.current.hips.position.z = rigRef.current.hipsBasePosition[2];
      }
    } else {
      rigRef.current.modelRoot.rotation.x = -bodyBob * 0.11;
      rigRef.current.modelRoot.rotation.z = sideStep * 0.045;
    }

    if (rigRef.current.spine && rigRef.current.spineBase) {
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

    if (rigRef.current.chest && rigRef.current.chestBase) {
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
    } else if (rigRef.current.spine && rigRef.current.spineBase) {
      rigRef.current.spine.rotation.x = rigRef.current.spineBase[0] - bodyBob * 0.35;
      rigRef.current.spine.rotation.z = rigRef.current.spineBase[2] + sideStep * 0.04;
    }

    if (rigRef.current.neck && rigRef.current.neckBase) {
      rigRef.current.neck.rotation.x = rigRef.current.neckBase[0] + headBop * 0.07;
      rigRef.current.neck.rotation.y = rigRef.current.neckBase[1] + upperTwist * 0.015;
      rigRef.current.neck.rotation.z = rigRef.current.neckBase[2] + danceSway * 0.04 + syncopatedPulse * profile.headTilt;

      if (rigRef.current.neckBasePosition) {
        rigRef.current.neck.position.x = rigRef.current.neckBasePosition[0];
        rigRef.current.neck.position.y = rigRef.current.neckBasePosition[1] + headBop * 0.006;
        rigRef.current.neck.position.z = rigRef.current.neckBasePosition[2];
      }
    }

    if (rigRef.current.head && rigRef.current.headBase) {
      rigRef.current.head.rotation.x = rigRef.current.headBase[0] + headBop * 0.16 + accent * 0.04;
      rigRef.current.head.rotation.y = rigRef.current.headBase[1] + upperTwist * 0.012;
      rigRef.current.head.rotation.z = rigRef.current.headBase[2] + danceSway * 0.03 + syncopatedPulse * profile.headTilt;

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

export default function GameScene({ pitch, roll, yaw }: Props) {
  return (
    <Canvas camera={{ position: [0, 1.45, 3.25], fov: 44 }}>
      <ambientLight intensity={0.28} />
      <hemisphereLight intensity={0.34} groundColor="#222222" />
      <directionalLight position={[2, 4, 2]} intensity={1.65} />

      <Suspense fallback={null}>
        <RiggedHuman pitch={pitch} roll={roll} yaw={yaw} />
      </Suspense>

      <OrbitControls enableZoom={false} enablePan={false} minPolarAngle={1.0} maxPolarAngle={1.8} />
    </Canvas>
  );
}

useFBX.preload(MODEL_PATH);
