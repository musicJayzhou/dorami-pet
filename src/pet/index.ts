export { PetAudioEngine, AUDIO_ASSETS } from "./audio";
export {
  BUILTIN_CHARACTER_SPECS,
  CharacterRegistry,
  characterRegistry,
  resolveBehavior,
  resolveCharacterSpec,
  type ResolvedBehavior,
  type ResolvedCharacter,
  type ResolvedFeatures,
  type ResolvedHowlBehavior,
  type ResolvedPalette,
  type ResolvedPattern,
  type ResolvedProportions,
  type ResolvedWhiskerStyle,
  type SkeletonTopology,
} from "./character";
export {
  ANCHOR_X,
  ANCHOR_Y,
  BASE_SCALE,
  DEFAULT_BREED,
  MAX_DPR,
  STAGE_HEIGHT,
  STAGE_WIDTH,
  normalizeBreed,
} from "./constants";
export { DemoDriver, parseDemoQuery, type PetDemoApi } from "./demo";
export { HandoverController, HANDOVER_DURATION_MS } from "./handover";
export {
  HitRegionSyncer,
  buildSceneHitShapes,
  buildSeatedCatEllipses,
  isPointOnCat,
  projectHitRegionsToStage,
} from "./hit-regions";
export { KEYCAPS, KEYCAP_MAP, getBubbleText, getKeyPosition } from "./keymap";
export { PoseController } from "./pose";
export {
  effectiveScale,
  projectDesk,
  sceneToStage,
  stageToScene,
  unprojectDesk,
} from "./projection";
export { PetCanvasRenderer } from "./renderer";
export type * from "./types";
