import { tr } from "../../i18n";
/**
 * The AI capabilities the editor uses, and their request/response shapes.
 *
 * A capability is a job ("segment", "inpaint", …), not a model. Any number
 * of models can serve one, and the user picks among them in the AI panel.
 * The shapes below match the local AI server's HTTP API (ai-server/README).
 * All images and masks are data URLs; masks are greyscale PNGs, white = yes.
 */

export type Capability =
  | "segment"
  | "subject"
  | "segment_text"
  | "matte"
  | "remove"
  | "inpaint"
  | "generate"
  | "variations"
  | "edit"
  | "stylize";

export const CAPABILITIES: { id: Capability; label: string; hint: string }[] = [
  { id: "segment", get label() { return tr("common.objectSelection"); }, get hint() { return tr("ai.types.clickToSelectObjectSelectionAi"); } },
  { id: "subject", get label() { return tr("common.selectSubject"); }, get hint() { return tr("ai.types.selectSubjectBackgroundRemove"); } },
  { id: "segment_text", get label() { return tr("common.selectByDescription"); }, get hint() { return tr("ai.types.selectSkySelectObjectsByName"); } },
  { id: "matte", get label() { return tr("common.refineHair"); }, get hint() { return tr("ai.types.selectAndMaskRefineHair"); } },
  { id: "remove", get label() { return tr("ai.types.removePromptFree"); }, get hint() { return tr("ai.types.removeToolGenerativeRemove"); } },
  { id: "inpaint", get label() { return tr("common.generativeFill"); }, get hint() { return tr("ai.types.generativeFillReplaceExpandOutpainting"); } },
  { id: "generate", get label() { return tr("ai.types.textToImage"); }, get hint() { return tr("common.generateImage"); } },
  { id: "variations", get label() { return tr("common.generateSimilar"); }, get hint() { return tr("ai.types.variationsOfAPicture"); } },
  { id: "edit", get label() { return tr("ai.types.editWithInstructions"); }, get hint() { return tr("ai.types.instructionBasedEditing"); } },
  { id: "stylize", get label() { return tr("common.styleTransfer"); }, get hint() { return tr("ai.types.filterStyleTransferRestyleAfter"); } },
];

export interface Point {
  x: number;
  y: number;
  /** 1 = part of the object, 0 = not. */
  label: 0 | 1;
}

export interface SegmentParams {
  image: string;
  points?: Point[];
  boxes?: [number, number, number, number][];
  multimask?: boolean;
}

export interface MaskResult {
  mask: string;
  score?: number;
  found?: boolean;
}

export interface ImagesResult {
  images: string[];
  seeds: number[];
}

export interface CapabilityParams {
  segment: SegmentParams;
  subject: { image: string };
  segment_text: { image: string; prompt: string; threshold?: number };
  matte: { image: string; mask: string; radius?: number };
  remove: { image: string; mask: string };
  inpaint: {
    image: string;
    mask: string;
    prompt: string;
    negative_prompt?: string;
    count?: number;
    seed?: number;
    steps?: number;
    guidance?: number;
    strength?: number;
  };
  generate: {
    prompt: string;
    negative_prompt?: string;
    width: number;
    height: number;
    count?: number;
    seed?: number;
    steps?: number;
    guidance?: number;
  };
  variations: { image: string; prompt?: string; strength?: number; count?: number; seed?: number };
  edit: { image: string; instruction: string; count?: number; seed?: number; steps?: number; guidance?: number };
  /** `style` is the reference image; `strength` 0–1; `scale` the size of its marks relative to the picture (1 = as they are). */
  stylize: { image: string; style: string; strength?: number; scale?: number; prompt?: string; seed?: number; steps?: number };
}

export interface CapabilityResults {
  segment: MaskResult;
  subject: MaskResult;
  segment_text: MaskResult;
  matte: MaskResult;
  remove: ImagesResult;
  inpaint: ImagesResult;
  generate: ImagesResult;
  variations: ImagesResult;
  edit: ImagesResult;
  stylize: ImagesResult;
}

/** Quality ladder; "basic" = classical tools that need no AI model. */
export type ModelTier = "basic" | "lite" | "standard" | "quality";
/** How well a model suits this computer (see ai-server/label_ai/recommend.py). */
export type ModelFit = "good" | "ok" | "slow" | "too_heavy";
export type DownloadState = "builtin" | "on_first_use" | "missing" | "partial" | "ready" | "downloading";

export interface DownloadJob {
  id: string;
  state: "planning" | "downloading" | "done" | "error" | "cancelled";
  /** 0–1, or null before the size is known. */
  progress: number | null;
  doneBytes: number;
  totalBytes: number | null;
  message: string | null;
  error: { code: string; message: string } | null;
}

export interface ModelDownload {
  state: DownloadState;
  /** Bytes the weights take on disk now. */
  diskBytes: number;
  repos: string[];
  job: DownloadJob | null;
}

export interface ModelInfo {
  id: string;
  name: string;
  capabilities: Capability[];
  description: string;
  license: string;
  available: boolean;
  loaded: boolean;
  reason: string | null;
  size: string | null;
  // Newer servers also describe how the model suits this computer and what is downloaded.
  sizeBytes?: number | null;
  tier?: ModelTier;
  fit?: ModelFit | null;
  fitNote?: string | null;
  recommended?: boolean;
  download?: ModelDownload;
}

export interface CapabilityModels {
  default: string | null;
  /** The best model for this computer's hardware (newer servers). */
  recommended?: string | null;
  models: ModelInfo[];
}

export type ModelCatalog = Partial<Record<Capability, CapabilityModels>>;

export interface Health {
  status: string;
  version: string;
  device: string;
  profile: string;
  /** "auto" = the profile was picked from the hardware. */
  profileMode?: "auto" | "manual";
}

export type ProfileName = "auto" | "lite" | "standard" | "quality";

export interface GpuInfo {
  name: string;
  vendor: "nvidia" | "apple" | string;
  vramBytes: number | null;
  driver: string | null;
}

export interface HardwareInfo {
  os: string;
  arch: string | null;
  cpu: { name: string | null; cores: number | null };
  ramBytes: number | null;
  gpus: GpuInfo[];
  cudaDriver: string | null;
  appleSilicon: boolean;
  torch: { installed: boolean; version: string | null; build: string | null };
  diskFreeBytes: number | null;
}

export interface Recommendation {
  profile: Exclude<ProfileName, "auto">;
  profileText: string;
  accelerator: { kind: "cuda" | "mps" | "cpu"; name: string; memoryBytes: number | null; potential: boolean };
  summary: string;
  notes: string[];
  models: Record<string, { fit: ModelFit; note: string; recommended: boolean }>;
  capabilities: Partial<Record<Capability, string | null>>;
}

export interface HardwareReport {
  hardware: HardwareInfo;
  recommendation: Recommendation;
  profile: string;
  profileMode: "auto" | "manual";
  device: string;
}

export interface InstallPlan {
  id: string;
  label: string;
  description: string;
  build: string;
  approxBytes: number;
  recommended: boolean;
}

export interface InstallStatus {
  state: "idle" | "running" | "done" | "error" | "cancelled";
  plan: string | null;
  step: number;
  steps: string[];
  error: { code: string; message: string } | null;
  /** PyTorch was already loaded: restart the server to use the new build. */
  restartRequired: boolean;
  log: string[];
}

export interface SetupStatus {
  /** All AI packages are installed. */
  ready: boolean;
  missing: string[];
  torch: { installed: boolean; version: string | null; build: string | null };
  /** PyTorch is installed but not the build that suits this computer (e.g. CPU-only on an NVIDIA PC). */
  buildMismatch: boolean;
  canInstall: boolean;
  reason: string | null;
  virtualenv: boolean;
  plans: InstallPlan[];
  recommendedPlan: string | null;
  install: InstallStatus;
}

/**
 * Model management: hardware, recommendations, downloads and package setup.
 * Only the local server implements it; the editor hides the manager otherwise.
 */
export interface ModelManager {
  hardware(signal?: AbortSignal): Promise<HardwareReport>;
  setProfile(profile: ProfileName): Promise<{ profile: string; profileMode: "auto" | "manual" }>;
  downloads(signal?: AbortSignal): Promise<DownloadJob[]>;
  download(model: string): Promise<DownloadJob>;
  cancelDownload(model: string): Promise<DownloadJob>;
  deleteModel(model: string): Promise<{ id: string; affected: string[]; freedBytes: number }>;
  setup(signal?: AbortSignal): Promise<SetupStatus>;
  install(plan: string): Promise<InstallStatus>;
  cancelInstall(): Promise<InstallStatus>;
}

export const isModelManager = (p: unknown): p is ModelManager =>
  !!p && typeof (p as ModelManager).hardware === "function" && typeof (p as ModelManager).download === "function";

export interface Progress {
  /** 0–1, or null when unknown. */
  fraction: number | null;
  message: string | null;
}

export interface RunOptions {
  model?: string;
  signal?: AbortSignal;
  onProgress?: (p: Progress) => void;
  /** Long-running work goes through the job queue (progress + cancel). */
  background?: boolean;
}

/**
 * Anything that can run capabilities. The HTTP provider talks to the local
 * Python server; another provider (say, in-browser ONNX models) only has to
 * implement this to plug in.
 */
export interface AiProvider {
  readonly id: string;
  health(signal?: AbortSignal): Promise<Health>;
  models(signal?: AbortSignal): Promise<ModelCatalog>;
  run<C extends Capability>(capability: C, params: CapabilityParams[C], opts?: RunOptions): Promise<CapabilityResults[C]>;
}

export class AiError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly status = 0
  ) {
    super(message);
    this.name = tr("ai.types.aierror");
  }
}

/** Capabilities that are slow enough to deserve progress and a Cancel button. */
export const HEAVY: Capability[] = ["remove", "inpaint", "generate", "variations", "edit", "matte", "stylize"];
