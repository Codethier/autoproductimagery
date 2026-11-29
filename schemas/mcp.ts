import { z } from 'zod'
import {
  DEFAULT_IMAGE_MODEL_ID,
  DEFAULT_IMAGE_SAVE_FORMAT,
  IMAGE_MODEL_PROFILES,
  IMAGE_MODEL_PROVIDERS,
  ImageGenerationRequestSchema,
  ImageModelIdSchema,
  ImagePathSchema,
  ImageSaveFormatSchema,
  canonicalizeImageModelId,
  createDefaultSettings,
  type ImageGenerationRequest,
  type ImageGenerationSettings,
  type ImageModelId,
} from './image-generation'
import {
  FLUX_11_RATIO_PRESETS,
  FLUX_2_RATIO_PRESETS,
  GPT_IMAGE_LEGACY_RATIO_PRESETS,
  RESOLUTION_PRESET_ASPECT_RATIOS,
  RESOLUTION_TIERS,
  getGptImage2Preset,
  normalizeResolutionTier,
  type ResolutionPresetAspectRatio,
  type ResolutionTier,
} from './image-resolution-presets'
import { BackgroundRemovalModelSchema } from './background-removal'

export const MCP_SERVER_INFO = {
  name: 'banana-product-imagery',
  version: '1.0.0',
} as const

export const MCP_SUPPORTED_PROTOCOL_VERSIONS = [
  '2025-11-25',
  '2025-06-18',
  '2025-03-26',
  '2024-11-05',
] as const

export const MCP_DEFAULT_PROTOCOL_VERSION = MCP_SUPPORTED_PROTOCOL_VERSIONS[0]

export const MCP_TOKEN_EXPIRY_DAYS = [30, 90, 180, 365] as const
export type McpTokenExpiryDays = (typeof MCP_TOKEN_EXPIRY_DAYS)[number]
export const MAX_ACTIVE_MCP_TOKENS_PER_USER = 10

export const CreateMcpTokenSchema = z.object({
  name: z.string().trim().min(1, 'Token name is required.').max(80, 'Token name must be at most 80 characters.'),
  expiresInDays: z.union([
    z.literal(30),
    z.literal(90),
    z.literal(180),
    z.literal(365),
  ]).default(90),
}).strict()
export type CreateMcpTokenInput = z.infer<typeof CreateMcpTokenSchema>

export type McpTokenSummary = {
  id: string
  name: string
  tokenPrefix: string
  createdAt: string
  expiresAt: string | null
  lastUsedAt: string | null
}

export type CreatedMcpToken = {
  token: string
  record: McpTokenSummary
}

export const McpListModelsInputSchema = z.object({
  provider: z.enum(IMAGE_MODEL_PROVIDERS).optional(),
  search: z.string().trim().min(1).max(120).optional(),
  transparentOnly: z.boolean().default(false),
  refresh: z.boolean().default(false),
}).strict()

export const McpListAssetsInputSchema = z.object({
  scope: z.enum(['all', 'uploads', 'generated', 'shared']).default('all'),
  path: z.string().trim().max(1024).default('/'),
  folderId: z.string().uuid().optional(),
  query: z.string().trim().max(200).regex(/^[^\x00-\x1f\x7f]*$/).default(''),
  limit: z.number().int().min(1).max(100).default(40),
  cursor: z.string().min(1).max(8192).regex(/^[a-zA-Z\d_-]+$/).optional(),
}).strict()

export const McpUploadImageInputSchema = z.object({
  imageBase64: z.string().trim().min(16).max(28_000_000),
  filename: z.string().trim().min(1).max(200),
  folderPath: z.string().trim().max(1024).default('/'),
}).strict()

export const McpListPeopleInputSchema = z.object({
  scope: z.enum(['mine', 'shared']).default('mine'),
  search: z.string().trim().max(100).default(''),
  personId: z.string().uuid().optional(),
  limit: z.number().int().min(1).max(50).default(25),
  cursor: z.string().max(512).optional(),
}).strict()

export const McpListPipelinesInputSchema = z.object({
  search: z.string().trim().max(100).default(''),
  pipelineId: z.string().uuid().optional(),
  limit: z.number().int().min(1).max(50).default(25),
  cursor: z.string().max(512).optional(),
}).strict()

export const McpRunPipelineInputSchema = z.object({
  pipelineId: z.string().uuid(),
  revision: z.number().int().positive().optional(),
  inputs: z.record(z.string().min(1).max(80), z.string().max(20_000)).default({}),
  batchInputNodeId: z.string().min(1).max(80).optional(),
  inputImages: z.array(ImagePathSchema).max(50).default([]),
  targetNodeId: z.string().min(1).max(80).optional(),
  idempotencyKey: z.string().uuid().optional(),
}).strict()

export const McpGetPipelineRunInputSchema = z.object({
  runId: z.string().uuid(),
  waitSeconds: z.number().int().min(0).max(20).default(0),
}).strict()

export const McpGenerateImageInputSchema = z.object({
  prompt: z.string().trim().min(1, 'Prompt is required.').max(20_000),
  model: z.string().trim().min(1).max(120).default(DEFAULT_IMAGE_MODEL_ID),
  inputImages: z.array(ImagePathSchema).max(50).default([]),
  modelImages: z.array(ImagePathSchema).max(16).default([]),
  maskImage: ImagePathSchema.optional(),
  saveFormat: ImageSaveFormatSchema.default(DEFAULT_IMAGE_SAVE_FORMAT),
  personId: z.string().uuid().optional(),
  personPictureCount: z.number().int().min(1).max(4).optional(),
  aspectRatio: z.string().trim().min(1).max(32).optional(),
  resolution: z.string().trim().min(1).max(16).optional(),
  size: z.string().trim().min(1).max(32).optional(),
  quality: z.string().trim().min(1).max(32).optional(),
  background: z.enum(['auto', 'opaque', 'transparent']).optional(),
  settings: z.record(z.string(), z.unknown()).optional(),
}).strict()

export const McpGetGenerationInputSchema = z.object({
  id: z.number().int().positive(),
  refreshBilling: z.boolean().default(true),
}).strict()

export const McpRemoveBackgroundInputSchema = z.object({
  sourceUrl: ImagePathSchema,
  model: BackgroundRemovalModelSchema.default('birefnet-lite'),
  idempotencyKey: z.string().uuid().optional(),
}).strict()

export const McpGetBackgroundRemovalInputSchema = z.object({
  jobId: z.string().uuid(),
  waitSeconds: z.number().int().min(0).max(20).default(0),
}).strict()

export const McpGetImageInputSchema = z.object({
  url: ImagePathSchema,
  format: z.enum(['webp', 'png']).optional(),
  previewWidth: z.union([
    z.literal(160),
    z.literal(480),
    z.literal(960),
    z.literal(1600),
    z.literal('original'),
  ]).optional(),
}).strict().refine(
  value => !(value.format !== undefined && typeof value.previewWidth === 'number'),
  'previewWidth and format cannot be combined; pass previewWidth alone for a quick preview or format alone for full-resolution conversion.',
)

/**
 * Strictly maps ergonomic MCP generation parameters (aspectRatio, resolution,
 * quality, background, size) or an explicit settings object onto the exact
 * profile's Zod-validated ImageGenerationRequest. Unsupported parameters fail
 * closed with clear, actionable error messages.
 */
export function buildMcpImageGenerationRequest(
  raw: z.infer<typeof McpGenerateImageInputSchema>,
): { request: ImageGenerationRequest; requestedModel: string } {
  const canonical = canonicalizeImageModelId(raw.model)
  const parsedModel = ImageModelIdSchema.safeParse(canonical)
  if (!parsedModel.success) {
    throw new Error(`Unsupported image model '${raw.model}'. Call banana_list_models for valid exact IDs.`)
  }
  const model: ImageModelId = parsedModel.data
  const profile = IMAGE_MODEL_PROFILES[model]
  const pc = profile.primaryControls
  const defaults = createDefaultSettings(model) as Record<string, unknown>

  let settingsCandidate: Record<string, unknown>
  if (raw.settings) {
    settingsCandidate = { ...defaults, ...raw.settings, kind: profile.settingsKind }
  } else {
    settingsCandidate = { ...defaults }

    if (raw.quality !== undefined) {
      if (!pc.qualityOptions.includes(raw.quality)) {
        throw new Error(
          pc.qualityOptions.length
            ? `${model} only supports quality: ${pc.qualityOptions.join(', ')}.`
            : `${model} does not support a quality parameter.`,
        )
      }
      settingsCandidate.quality = raw.quality
    }

    if (raw.background !== undefined) {
      if (!('background' in defaults)) {
        throw new Error(`${model} does not support a background parameter. Use banana_remove_background for transparent cutouts.`)
      }
      if (raw.background === 'transparent' && !profile.supportsTransparentBackground) {
        throw new Error(`${model} does not support transparent background output in this app.`)
      }
      settingsCandidate.background = raw.background
    }

    if (raw.size !== undefined) {
      if (pc.aspectRatioMode !== 'custom-size-presets' && pc.aspectRatioMode !== 'fixed-sizes') {
        throw new Error(`${model} does not accept pixel size strings; use aspectRatio/resolution instead.`)
      }
      settingsCandidate.size = raw.size
    } else if (raw.aspectRatio !== undefined || raw.resolution !== undefined) {
      if (pc.aspectRatioMode === 'custom-size-presets') {
        const ratio = (raw.aspectRatio ?? '9:16') as ResolutionPresetAspectRatio
        if (!(RESOLUTION_PRESET_ASPECT_RATIOS as readonly string[]).includes(ratio)) {
          throw new Error(`${model} preset aspect ratios are: ${RESOLUTION_PRESET_ASPECT_RATIOS.join(', ')}. Use size (WIDTHxHEIGHT) for custom pixels.`)
        }
        const normalizedTier = raw.resolution ? normalizeResolutionTier(raw.resolution) : '1K'
        if (!normalizedTier || !(RESOLUTION_TIERS as readonly string[]).includes(normalizedTier)) {
          throw new Error(`${model} supports resolution tiers: 1K, 2K, 3K, 4K.`)
        }
        settingsCandidate.size = getGptImage2Preset(ratio, normalizedTier as ResolutionTier).size
      } else if (pc.aspectRatioMode === 'fixed-sizes') {
        const map = profile.provider === 'openai'
          ? GPT_IMAGE_LEGACY_RATIO_PRESETS
          : model === 'bfl/flux-pro-1.1'
            ? FLUX_11_RATIO_PRESETS
            : FLUX_2_RATIO_PRESETS
        const ratio = raw.aspectRatio ?? '1:1'
        const entry = map[ratio]
        if (!entry) {
          throw new Error(`${model} supports fixed ratios/sizes: ${Object.keys(map).join(', ')}.`)
        }
        const requestedTier = raw.resolution ? normalizeResolutionTier(raw.resolution) : '1K'
        if (!requestedTier || !(RESOLUTION_TIERS as readonly string[]).includes(requestedTier)) {
          throw new Error(`${model} supports resolution tiers: ${pc.supportedResolutionTiers.join(', ')}.`)
        }
        const mapped = entry[requestedTier as ResolutionTier]
        if (!mapped) {
          throw new Error(`${model} does not support ${requestedTier} at aspect ratio ${ratio}.`)
        }
        settingsCandidate.size = mapped
      } else {
        if (raw.aspectRatio !== undefined) {
          if (pc.aspectRatioMode !== 'aspect-ratio' || !pc.supportedAspectRatios.includes(raw.aspectRatio)) {
            throw new Error(
              pc.supportedAspectRatios.length
                ? `${model} supports aspect ratios: ${pc.supportedAspectRatios.join(', ')}.`
                : `${model} does not support setting aspectRatio.`,
            )
          }
          settingsCandidate.aspectRatio = raw.aspectRatio
        }
        if (raw.resolution !== undefined) {
          const normalizedTier = normalizeResolutionTier(raw.resolution)
          if (!normalizedTier || !pc.supportedResolutionTiers.includes(normalizedTier)) {
            throw new Error(
              pc.supportedResolutionTiers.length
                ? `${model} supports resolution tiers: ${pc.supportedResolutionTiers.join(', ')}.`
                : `${model} does not support configurable resolution tiers.`,
            )
          }
          if ('imageSize' in defaults) {
            settingsCandidate.imageSize = normalizedTier
          } else if ('resolution' in defaults) {
            settingsCandidate.resolution = model === 'spacexai/grok-imagine-image-2.0'
              ? normalizedTier.toLowerCase()
              : normalizedTier
          }
        }
      }
    }
  }

  const parsed = ImageGenerationRequestSchema.safeParse({
    prompt: raw.prompt,
    model,
    inputImages: raw.inputImages,
    modelImages: raw.modelImages,
    ...(raw.maskImage ? { maskImage: raw.maskImage } : {}),
    storeInputImages: true,
    saveFormat: raw.saveFormat,
    ...(raw.personId ? { personId: raw.personId } : {}),
    ...(raw.personPictureCount !== undefined ? { personPictureCount: raw.personPictureCount } : {}),
    settings: settingsCandidate as ImageGenerationSettings,
  })
  if (!parsed.success) {
    const first = parsed.error.issues[0]
    throw new Error(first ? `${first.path.join('.') || 'request'}: ${first.message}` : 'Invalid image generation settings.')
  }
  return { request: parsed.data, requestedModel: raw.model }
}
