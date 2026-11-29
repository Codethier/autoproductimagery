import { z } from 'zod'
import { CATALOG_IMAGE_MODEL_IDS, CATALOG_IMAGE_DEFINITIONS, CatalogImageSettingsSchema, createCatalogImageDefaults, type CatalogImageModelId } from './catalog-image-models'
import {
  DEFAULT_PRESET_ASPECT_RATIO,
  RESOLUTION_PRESET_ASPECT_RATIOS,
  getGptImage2Preset,
  isValidGptImage2Size,
  type ImageModelPrimaryControls,
} from './image-resolution-presets'

export { isValidGptImage2Size, type ImageModelPrimaryControls }

export const SUPPORTED_IMAGE_MODEL_IDS = [
  'google/gemini-3.1-flash-image',
  'google/gemini-3-pro-image',
  'google/gemini-3.1-flash-lite-image',
  'google/gemini-2.5-flash-image',
  'openai/gpt-image-2.5-sunburst',
  'openai/gpt-image-2.5-flare',
  'openai/gpt-image-2',
  'openai/gpt-image-1',
  'openai/gpt-image-1-mini',
  'openai/gpt-image-1.5',
  ...CATALOG_IMAGE_MODEL_IDS,
] as const

export const DEFAULT_IMAGE_MODEL_ID = 'google/gemini-3.1-flash-image' as const
export const ImageModelIdSchema = z.enum(SUPPORTED_IMAGE_MODEL_IDS)
export type ImageModelId = z.infer<typeof ImageModelIdSchema>

export const LEGACY_IMAGE_MODEL_ALIASES: Readonly<Record<string, ImageModelId>> = {
  'google/gemini-3.1-flash-image-preview': 'google/gemini-3.1-flash-image',
  'google/gemini-3-pro-image-preview': 'google/gemini-3-pro-image',
  'google/gemini-2.5-flash-image-preview': 'google/gemini-2.5-flash-image',
}

export const GEMINI_STANDARD_ASPECT_RATIOS = [
  '1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9',
] as const

export const GEMINI_EXTREME_ASPECT_RATIOS = [
  '1:4', '1:8', '4:1', '8:1',
] as const

export const GEMINI_ALL_ASPECT_RATIOS = [
  ...GEMINI_STANDARD_ASPECT_RATIOS,
  ...GEMINI_EXTREME_ASPECT_RATIOS,
] as const

export const GeminiAspectRatioSchema = z.enum(GEMINI_ALL_ASPECT_RATIOS)
export type GeminiAspectRatio = z.infer<typeof GeminiAspectRatioSchema>

export const SafetyThresholdSchema = z.enum([
  'OFF',
  'BLOCK_NONE',
  'BLOCK_ONLY_HIGH',
  'BLOCK_MEDIUM_AND_ABOVE',
  'BLOCK_LOW_AND_ABOVE',
])
export type SafetyThreshold = z.infer<typeof SafetyThresholdSchema>

export const GeminiSafetySettingsSchema = z.object({
  hateSpeech: SafetyThresholdSchema.default('OFF'),
  dangerousContent: SafetyThresholdSchema.default('OFF'),
  harassment: SafetyThresholdSchema.default('OFF'),
  sexuallyExplicit: SafetyThresholdSchema.default('OFF'),
}).strict()
export type GeminiSafetySettings = z.infer<typeof GeminiSafetySettingsSchema>

const optionalFiniteNumber = (minimum: number, maximum: number) =>
  z.number().finite().min(minimum).max(maximum).optional()

const optionalInteger = (minimum: number, maximum: number) =>
  z.number().int().min(minimum).max(maximum).optional()

const GeminiSamplingSchema = z.object({
  temperature: optionalFiniteNumber(0, 2),
  topP: optionalFiniteNumber(0, 1),
  topK: optionalInteger(1, 1000),
  seed: z.number().int().min(-2147483648).max(2147483647).optional(),
  maxOutputTokens: optionalInteger(1, 32768),
}).strict()

const GeminiBaseSettingsSchema = z.object({
  aspectRatio: GeminiAspectRatioSchema.optional(),
  includeText: z.boolean().default(false),
  safety: GeminiSafetySettingsSchema.default({
    hateSpeech: 'OFF',
    dangerousContent: 'OFF',
    harassment: 'OFF',
    sexuallyExplicit: 'OFF',
  }),
  sampling: GeminiSamplingSchema.default({}),
}).strict()

export const Gemini31FlashImageSettingsSchema = GeminiBaseSettingsSchema.extend({
  kind: z.literal('gemini-3.1-flash-image'),
  imageSize: z.enum(['512', '1K', '2K', '4K']).default('1K'),
  thinkingLevel: z.enum(['minimal', 'high']).default('minimal'),
  includeThoughts: z.boolean().default(false),
  grounding: z.enum(['off', 'web', 'images', 'web-and-images']).default('off'),
}).strict()
export type Gemini31FlashImageSettings = z.infer<typeof Gemini31FlashImageSettingsSchema>

export const Gemini3ProImageSettingsSchema = GeminiBaseSettingsSchema.extend({
  kind: z.literal('gemini-3-pro-image'),
  aspectRatio: z.enum(GEMINI_STANDARD_ASPECT_RATIOS).optional(),
  imageSize: z.enum(['1K', '2K', '4K']).default('1K'),
  includeThoughts: z.boolean().default(false),
  grounding: z.enum(['off', 'web']).default('off'),
}).strict()
export type Gemini3ProImageSettings = z.infer<typeof Gemini3ProImageSettingsSchema>

export const Gemini31FlashLiteImageSettingsSchema = GeminiBaseSettingsSchema.extend({
  kind: z.literal('gemini-3.1-flash-lite-image'),
  imageSize: z.literal('1K').default('1K'),
  thinkingLevel: z.enum(['minimal', 'high']).default('minimal'),
  includeThoughts: z.boolean().default(false),
}).strict().superRefine((value, context) => {
  if ((value.sampling.maxOutputTokens ?? 0) > 4096) {
    context.addIssue({
      code: 'custom',
      path: ['sampling', 'maxOutputTokens'],
      message: 'Gemini 3.1 Flash Lite Image supports at most 4096 output tokens.',
    })
  }
})
export type Gemini31FlashLiteImageSettings = z.infer<typeof Gemini31FlashLiteImageSettingsSchema>

export const Gemini25FlashImageSettingsSchema = GeminiBaseSettingsSchema.extend({
  kind: z.literal('gemini-2.5-flash-image'),
  aspectRatio: z.enum(GEMINI_STANDARD_ASPECT_RATIOS).optional(),
}).strict()
export type Gemini25FlashImageSettings = z.infer<typeof Gemini25FlashImageSettingsSchema>

export const GptImage2SizeSchema = z.string()
  .trim()
  .refine(isValidGptImage2Size, {
    message: 'Use WIDTHxHEIGHT with edges divisible by 16, max 3840, ratio at most 3:1, and 655,360–8,294,400 pixels.',
  })

const OpenAiImageBaseSettingsSchema = z.object({
  size: GptImage2SizeSchema.optional(),
  outputFormat: z.enum(['png', 'jpeg', 'webp']).default('png'),
  outputCompression: z.number().int().min(0).max(100).optional(),
  moderation: z.enum(['auto', 'low']).default('auto'),
  numberOfImages: z.number().int().min(1).max(10).default(1),
  user: z.string().trim().min(1).max(256).optional(),
}).strict().superRefine((value, context) => {
  if (value.outputFormat === 'png' && value.outputCompression != null) {
    context.addIssue({
      code: 'custom',
      path: ['outputCompression'],
      message: 'Output compression is only supported for JPEG and WebP.',
    })
  }
})
export const OpenAiGptImage2SettingsSchema = OpenAiImageBaseSettingsSchema.safeExtend({
  kind: z.literal('openai-gpt-image-2'),
  quality: z.enum(['auto', 'low', 'medium', 'high']).default('auto'),
  background: z.enum(['auto', 'opaque']).default('auto'),
})
export type OpenAiGptImage2Settings = z.infer<typeof OpenAiGptImage2SettingsSchema>

// Verified against OpenAI's image generation guide and the Gateway catalog on
// 2026-09-09: https://developers.openai.com/api/docs/guides/image-generation
const OpenAiGptImage25BaseSettingsSchema = OpenAiImageBaseSettingsSchema.safeExtend({
  quality: z.enum(['auto', 'low', 'medium', 'high', 'xhigh', 'max']).default('auto'),
  background: z.enum(['auto', 'opaque', 'transparent']).default('auto'),
}).superRefine((value, context) => {
  if (value.background === 'transparent' && value.outputFormat === 'jpeg') {
    context.addIssue({
      code: 'custom',
      path: ['outputFormat'],
      message: 'Transparent backgrounds require PNG or WebP.',
    })
  }
})
export const OpenAiGptImage25SunburstSettingsSchema = OpenAiGptImage25BaseSettingsSchema.safeExtend({
  kind: z.literal('openai-gpt-image-2.5-sunburst'),
})
export const OpenAiGptImage25FlareSettingsSchema = OpenAiGptImage25BaseSettingsSchema.safeExtend({
  kind: z.literal('openai-gpt-image-2.5-flare'),
})
export type OpenAiGptImage25Settings = z.infer<typeof OpenAiGptImage25SunburstSettingsSchema>
  | z.infer<typeof OpenAiGptImage25FlareSettingsSchema>
export const GPT_IMAGE_LEGACY_SIZES = ['1024x1024', '1536x1024', '1024x1536'] as const
const OpenAiGptImageLegacyBaseSchema = OpenAiGptImage25BaseSettingsSchema.safeExtend({
  size: z.enum(GPT_IMAGE_LEGACY_SIZES).optional(),
  quality: z.enum(['auto', 'low', 'medium', 'high']).default('auto'),
})
export const OpenAiGptImage1SettingsSchema = OpenAiGptImageLegacyBaseSchema.safeExtend({kind: z.literal('openai-gpt-image-1')})
export const OpenAiGptImage1MiniSettingsSchema = OpenAiGptImageLegacyBaseSchema.safeExtend({kind: z.literal('openai-gpt-image-1-mini')})
export const OpenAiGptImage15SettingsSchema = OpenAiGptImageLegacyBaseSchema.safeExtend({kind: z.literal('openai-gpt-image-1.5')})
export type OpenAiGptImageLegacySettings = z.infer<typeof OpenAiGptImage1SettingsSchema>
  | z.infer<typeof OpenAiGptImage1MiniSettingsSchema> | z.infer<typeof OpenAiGptImage15SettingsSchema>

export type OpenAiImageGenerationSettings = OpenAiGptImage2Settings | OpenAiGptImage25Settings | OpenAiGptImageLegacySettings

export const ImageGenerationSettingsSchema = z.discriminatedUnion('kind', [
  Gemini31FlashImageSettingsSchema,
  Gemini3ProImageSettingsSchema,
  // Zod cannot place an effects schema inside a discriminated union, so the Lite
  // token ceiling is also checked by validateGenerationRequest below.
  GeminiBaseSettingsSchema.extend({
    kind: z.literal('gemini-3.1-flash-lite-image'),
    imageSize: z.literal('1K').default('1K'),
    thinkingLevel: z.enum(['minimal', 'high']).default('minimal'),
    includeThoughts: z.boolean().default(false),
  }).strict(),
  Gemini25FlashImageSettingsSchema,
  OpenAiGptImage2SettingsSchema,
  OpenAiGptImage25SunburstSettingsSchema,
  OpenAiGptImage25FlareSettingsSchema,
  OpenAiGptImage1SettingsSchema,
  OpenAiGptImage1MiniSettingsSchema,
  OpenAiGptImage15SettingsSchema,
  ...CatalogImageSettingsSchema.options,
])
export type ImageGenerationSettings = z.infer<typeof ImageGenerationSettingsSchema>
export type GeminiImageGenerationSettings = Gemini31FlashImageSettings | Gemini3ProImageSettings | Gemini31FlashLiteImageSettings | Gemini25FlashImageSettings

export function isOpenAiImageSettings(settings: ImageGenerationSettings): settings is OpenAiImageGenerationSettings {
  return settings.kind === 'openai-gpt-image-2'
    || settings.kind === 'openai-gpt-image-2.5-sunburst'
    || settings.kind === 'openai-gpt-image-2.5-flare'
    || settings.kind === 'openai-gpt-image-1'
    || settings.kind === 'openai-gpt-image-1-mini'
    || settings.kind === 'openai-gpt-image-1.5'
}

export function isGeminiImageSettings(settings: ImageGenerationSettings): settings is GeminiImageGenerationSettings {
  return settings.kind === 'gemini-3.1-flash-image' || settings.kind === 'gemini-3-pro-image'
    || settings.kind === 'gemini-3.1-flash-lite-image' || settings.kind === 'gemini-2.5-flash-image'
}

export function generationOutputCount(settings: ImageGenerationSettings): number {
  return 'numberOfImages' in settings ? settings.numberOfImages : 1
}

// Google accounts for the image itself inside maxOutputTokens. Values below
// these documented per-tier costs cannot contain a complete requested image.
export function minimumGeminiImageTokens(settings: ImageGenerationSettings): number | undefined {
  switch (settings.kind) {
    case 'gemini-3.1-flash-image':
      return ({'512': 747, '1K': 1120, '2K': 1680, '4K': 2520} as const)[settings.imageSize]
    case 'gemini-3-pro-image':
      return settings.imageSize === '4K' ? 2000 : 1120
    case 'gemini-3.1-flash-lite-image':
      return 1120
    case 'gemini-2.5-flash-image':
      return 1290
    default:
      return undefined
  }
}

export const ImagePathSchema = z.string()
  .trim()
  .min(1)
  // Canonical URLs encode each UTF-8 byte as up to three characters; the S3
  // backend separately enforces its 1024-byte object-key limit.
  .max(4096)
  .refine(value => value.startsWith('/images/'), 'Image paths must be inside /images/.')
  .refine(value => !/(^|[/\\])\.\.([/\\]|$)/.test(value), 'Parent path segments are not allowed.')
  .refine(value => !/[\0\r\n]/.test(value), 'Invalid image path.')

/**
 * How a returned image is stored. `webp` (the default) converts every decoded
 * raster output to high-quality WebP, even when the provider returned PNG or
 * JPEG; `png` converts to lossless PNG; `original` stores the exact provider
 * bytes. Alpha is preserved by both conversions. This is a storage choice,
 * kept separate from model-specific output-format settings.
 */
export const ImageSaveFormatSchema = z.enum(['webp', 'png', 'original'])
export type ImageSaveFormat = z.infer<typeof ImageSaveFormatSchema>
export const DEFAULT_IMAGE_SAVE_FORMAT: ImageSaveFormat = 'webp'

export const StoredGenerationConfigSchema = z.object({
  schemaVersion: z.literal(1),
  profileVersion: z.number().int().positive(),
  requestedModel: z.string().min(1),
  effectiveModel: ImageModelIdSchema,
  settings: ImageGenerationSettingsSchema,
  maskImage: ImagePathSchema.optional(),
  storeInputImages: z.boolean(),
  // Absent on generations created before storage conversion; those kept the provider bytes.
  saveFormat: ImageSaveFormatSchema.optional(),
}).strict()
export type StoredGenerationConfig = z.infer<typeof StoredGenerationConfigSchema>

export const OutputMetadataSchema = z.object({
  mimeType: z.string().min(1),
  bytes: z.number().int().nonnegative(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  // The provider's decoded MIME type and size when storage converted the image.
  providerMimeType: z.string().min(1).optional(),
  providerBytes: z.number().int().nonnegative().optional(),
  responseText: z.string().optional(),
  reasoningText: z.string().optional(),
  warnings: z.array(z.string()).default([]),
  grounding: z.object({
    sources: z.array(z.object({
      url: z.string().url(),
      title: z.string().optional(),
    }).strict()).max(50).default([]),
    searchEntryPointHtml: z.string().max(100_000).optional(),
  }).strict().optional(),
}).strict()
export type OutputMetadata = z.infer<typeof OutputMetadataSchema>

export const StoredGenerationErrorSchema = z.object({
  name: z.string().optional(),
  message: z.string().min(1),
  statusCode: z.number().int().optional(),
  code: z.string().optional(),
  retryable: z.boolean().optional(),
  requestId: z.string().optional(),
  details: z.unknown().optional(),
}).strict()
export type StoredGenerationError = z.infer<typeof StoredGenerationErrorSchema>

export const ImageGenerationRequestSchema = z.object({
  prompt: z.string().trim().min(1, 'Prompt is required.').max(20_000),
  model: ImageModelIdSchema,
  inputImages: z.array(ImagePathSchema).max(50).default([]),
  modelImages: z.array(ImagePathSchema).max(16).default([]),
  maskImage: ImagePathSchema.optional(),
  storeInputImages: z.boolean().default(true),
  saveFormat: ImageSaveFormatSchema.default(DEFAULT_IMAGE_SAVE_FORMAT),
  parentSystemPromptId: z.number().int().positive().optional(),
  personId: z.string().uuid().optional(),
  personPictureCount: z.number().int().min(1).max(4).optional(),
  settings: ImageGenerationSettingsSchema,
}).strict().superRefine((value, context) => {
  if (value.personPictureCount !== undefined && !value.personId) {
    context.addIssue({code: 'custom', path: ['personPictureCount'], message: 'A people profile is required for a picture count.'})
  }
  if (value.personPictureCount !== undefined && value.inputImages.length) {
    context.addIssue({code: 'custom', path: ['inputImages'], message: 'People factory picture requests use reference images, without product inputs.'})
  }
  const profile = IMAGE_MODEL_PROFILES[value.model]
  const expectedKind = profile.settingsKind
  if (value.settings.kind !== expectedKind) {
    context.addIssue({
      code: 'custom',
      path: ['settings', 'kind'],
      message: `Settings kind ${value.settings.kind} does not belong to model ${value.model}.`,
    })
  }

  const sourcesPerJob = (value.inputImages.length > 0 ? 1 : 0) + value.modelImages.length
  const maximumReferences = profile.maxReferenceImages
  if (sourcesPerJob > maximumReferences) {
    context.addIssue({
      code: 'custom',
      path: ['modelImages'],
      message: `${value.model} supports at most ${maximumReferences} reference images per generation.`,
    })
  }

  if (profile.requiresMask && !value.maskImage) {
    context.addIssue({code: 'custom', path: ['maskImage'], message: `${profile.name} requires a mask and source image.`})
  }

  if (value.maskImage && !profile.supportsMask) {
    context.addIssue({
      code: 'custom',
      path: ['maskImage'],
      message: `${profile.name} does not support masks.`,
    })
  }
  if (value.maskImage && value.inputImages.length === 0 && value.modelImages.length === 0) {
    context.addIssue({
      code: 'custom',
      path: ['maskImage'],
      message: 'A mask requires at least one source image.',
    })
  }

  const outputsPerJob = generationOutputCount(value.settings)
  const providerJobs = value.personPictureCount ?? Math.max(1, value.inputImages.length)
  if (value.personId && providerJobs * outputsPerJob > 4) {
    context.addIssue({code: 'custom', path: ['personPictureCount'], message: 'A people factory request may create at most 4 pictures.'})
  }
  if (providerJobs * outputsPerJob > 50) {
    context.addIssue({
      code: 'custom',
      path: ['settings'],
      message: 'A request may create at most 50 output images.',
    })
  }

  if (value.settings.kind === 'gemini-3.1-flash-lite-image'
    && (value.settings.sampling.maxOutputTokens ?? 0) > 4096) {
    context.addIssue({
      code: 'custom',
      path: ['settings', 'sampling', 'maxOutputTokens'],
      message: 'Gemini 3.1 Flash Lite Image supports at most 4096 output tokens.',
    })
  }

  if (isGeminiImageSettings(value.settings)) {
    const minimum = minimumGeminiImageTokens(value.settings)
    const requestedMaximum = value.settings.sampling.maxOutputTokens
    if (minimum != null && requestedMaximum != null && requestedMaximum < minimum) {
      context.addIssue({
        code: 'custom',
        path: ['settings', 'sampling', 'maxOutputTokens'],
        message: `This image tier requires at least ${minimum} output tokens before any returned text or thought summary.`,
      })
    }
  }
})
export type ImageGenerationRequest = z.infer<typeof ImageGenerationRequestSchema>

export const IMAGE_MODEL_PROVIDERS = ['google', 'openai', 'bfl', 'bytedance', 'meta', 'spacexai'] as const

export type ImageModelProfile = {
  id: ImageModelId
  profileVersion: number
  name: string
  shortName: string
  provider: typeof IMAGE_MODEL_PROVIDERS[number]
  adapter: 'gateway-language-image' | 'gateway-image'
  settingsKind: ImageGenerationSettings['kind']
  settingsComponent: 'Gemini31FlashImageSettings'
    | 'Gemini3ProImageSettings'
    | 'Gemini31FlashLiteImageSettings'
    | 'Gemini25FlashImageSettings'
    | 'OpenAiGptImage2Settings'
    | 'OpenAiGptImage25Settings'
    | 'OpenAiGptImageLegacySettings'
    | 'CatalogImageSettings'
  lifecycle: 'recommended' | 'current' | 'legacy'
  lifecycleNote?: string
  description: string
  maxReferenceImages: number
  referenceMode?: 'images' | 'image-prompt'
  referenceInputs: readonly ['image']
  supportsMask: boolean
  requiresMask?: boolean
  maskMode?: 'alpha' | 'luminance'
  supportsTextOutput: boolean
  /** Verified alpha-channel output through this app's current settings and Gateway adapter. */
  supportsTransparentBackground: boolean
  /** Verified Aspect Ratio, 1K–4K Resolution, and Quality capabilities for the uniform primary controls bar. */
  primaryControls: ImageModelPrimaryControls
  aspectRatios: readonly string[]
  imageSizes: readonly string[]
  warnings: readonly string[]
}

const catalogProfiles = Object.fromEntries(CATALOG_IMAGE_MODEL_IDS.map(id => {
  const definition = CATALOG_IMAGE_DEFINITIONS[id]
  const profile: ImageModelProfile = {
    id, profileVersion: 1, name: definition.name, shortName: definition.name,
    provider: definition.provider, adapter: 'gateway-image', settingsKind: id,
    settingsComponent: 'CatalogImageSettings', lifecycle: 'current',
    description: `${definition.name} generates product imagery from text and uploaded pictures.`,
    maxReferenceImages: definition.maxReferenceImages, referenceInputs: ['image'], referenceMode: definition.referenceMode,
    supportsMask: definition.requiresMask, requiresMask: definition.requiresMask,
    ...(definition.requiresMask ? {maskMode: 'luminance' as const} : {}),
    supportsTextOutput: false,
    supportsTransparentBackground: definition.supportsTransparentBackground,
    primaryControls: definition.primaryControls,
    aspectRatios: definition.controls.find(control => control.key === 'aspectRatio')?.options ?? [],
    imageSizes: definition.controls.find(control => control.key === 'size' || control.key === 'resolution')?.options ?? [],
    warnings: definition.warnings,
  }
  return [id, profile]
})) as Record<CatalogImageModelId, ImageModelProfile>

const OPENAI_LEGACY_QUALITY_OPTIONS = ['auto', 'low', 'medium', 'high'] as const
const OPENAI_25_QUALITY_OPTIONS = ['auto', 'low', 'medium', 'high', 'xhigh', 'max'] as const
const openaiLegacyPrimaryControls: ImageModelPrimaryControls = {
  aspectRatioMode: 'fixed-sizes',
  supportedAspectRatios: ['2:3', '1:1', '3:2'],
  supportsCustomDimensions: false,
  resolutionMode: 'fixed',
  supportedResolutionTiers: ['1K'],
  qualityOptions: OPENAI_LEGACY_QUALITY_OPTIONS,
}
const openai25PrimaryControls: ImageModelPrimaryControls = {
  aspectRatioMode: 'custom-size-presets',
  supportedAspectRatios: RESOLUTION_PRESET_ASPECT_RATIOS,
  supportsCustomDimensions: true,
  resolutionMode: 'selectable',
  supportedResolutionTiers: ['1K', '2K', '3K', '4K'],
  qualityOptions: OPENAI_25_QUALITY_OPTIONS,
}
const openai2PrimaryControls: ImageModelPrimaryControls = {
  aspectRatioMode: 'custom-size-presets',
  supportedAspectRatios: RESOLUTION_PRESET_ASPECT_RATIOS,
  supportsCustomDimensions: true,
  resolutionMode: 'selectable',
  supportedResolutionTiers: ['1K', '2K', '3K', '4K'],
  qualityOptions: OPENAI_LEGACY_QUALITY_OPTIONS,
}

export const IMAGE_MODEL_PROFILES: Readonly<Record<ImageModelId, ImageModelProfile>> = {
  ...catalogProfiles,
  'openai/gpt-image-1': {
    id: 'openai/gpt-image-1', profileVersion: 1, name: 'GPT Image 1', shortName: 'GPT Image 1',
    provider: 'openai', adapter: 'gateway-image', settingsComponent: 'OpenAiGptImageLegacySettings',
    settingsKind: 'openai-gpt-image-1', lifecycle: 'legacy',
    supportsTransparentBackground: true,
    primaryControls: openaiLegacyPrimaryControls,
    description: 'OpenAI image generation and editing with fixed sizes, transparency, masks, and up to ten outputs.',
    maxReferenceImages: 16, referenceInputs: ['image'], supportsMask: true, maskMode: 'alpha', supportsTextOutput: false,
    aspectRatios: [], imageSizes: GPT_IMAGE_LEGACY_SIZES,
    warnings: ['Reference inputs are image files only; use PNG, JPEG, or WebP.', 'Transparent backgrounds require PNG or WebP output.'],
  },
  'openai/gpt-image-1-mini': {
    id: 'openai/gpt-image-1-mini', profileVersion: 1, name: 'GPT Image 1 Mini', shortName: 'GPT Image 1 Mini',
    provider: 'openai', adapter: 'gateway-image', settingsComponent: 'OpenAiGptImageLegacySettings',
    settingsKind: 'openai-gpt-image-1-mini', lifecycle: 'legacy',
    supportsTransparentBackground: true,
    primaryControls: openaiLegacyPrimaryControls,
    description: 'OpenAI image generation and editing with fixed sizes, transparency, masks, and up to ten outputs.',
    maxReferenceImages: 16, referenceInputs: ['image'], supportsMask: true, maskMode: 'alpha', supportsTextOutput: false,
    aspectRatios: [], imageSizes: GPT_IMAGE_LEGACY_SIZES,
    warnings: ['Reference inputs are image files only; use PNG, JPEG, or WebP.', 'Transparent backgrounds require PNG or WebP output.'],
  },
  'openai/gpt-image-1.5': {
    id: 'openai/gpt-image-1.5', profileVersion: 1, name: 'GPT Image 1.5', shortName: 'GPT Image 1.5',
    provider: 'openai', adapter: 'gateway-image', settingsComponent: 'OpenAiGptImageLegacySettings',
    settingsKind: 'openai-gpt-image-1.5', lifecycle: 'legacy',
    supportsTransparentBackground: true,
    primaryControls: openaiLegacyPrimaryControls,
    description: 'OpenAI image generation and editing with fixed sizes, transparency, masks, and up to ten outputs.',
    maxReferenceImages: 16, referenceInputs: ['image'], supportsMask: true, maskMode: 'alpha', supportsTextOutput: false,
    aspectRatios: [], imageSizes: GPT_IMAGE_LEGACY_SIZES,
    warnings: ['Reference inputs are image files only; use PNG, JPEG, or WebP.', 'Transparent backgrounds require PNG or WebP output.'],
  },
  'google/gemini-3.1-flash-image': {
    id: 'google/gemini-3.1-flash-image',
    profileVersion: 1,
    name: 'Gemini 3.1 Flash Image',
    shortName: 'Gemini 3.1 Flash',
    provider: 'google',
    adapter: 'gateway-language-image',
    settingsComponent: 'Gemini31FlashImageSettings',
    settingsKind: 'gemini-3.1-flash-image',
    supportsTransparentBackground: false,
    primaryControls: {
      aspectRatioMode: 'aspect-ratio',
      supportedAspectRatios: GEMINI_ALL_ASPECT_RATIOS,
      supportsCustomDimensions: false,
      resolutionMode: 'selectable',
      supportedResolutionTiers: ['512', '1K', '2K', '4K'],
      qualityOptions: [],
    },
    lifecycle: 'recommended',
    description: 'Best general-purpose Gemini image model; supports 512–4K, thinking, and web/image grounding.',
    maxReferenceImages: 14,
    referenceInputs: ['image'],
    supportsMask: false,
    supportsTextOutput: true,
    aspectRatios: GEMINI_ALL_ASPECT_RATIOS,
    imageSizes: ['512', '1K', '2K', '4K'],
    warnings: [
      'Reference inputs are image files only; this product does not accept PDF, video, audio, or other media.',
      '4K output may still be preview-level even though the model ID is GA.',
      'Reference fidelity guidance: up to 10 object references and 4 character references (14 total).',
      'Google Image Search grounding cannot use real-world images of people.',
      'All generated images include SynthID.',
    ],
  },
  'google/gemini-3-pro-image': {
    id: 'google/gemini-3-pro-image',
    profileVersion: 1,
    name: 'Gemini 3 Pro Image',
    shortName: 'Gemini 3 Pro',
    provider: 'google',
    adapter: 'gateway-language-image',
    settingsComponent: 'Gemini3ProImageSettings',
    settingsKind: 'gemini-3-pro-image',
    supportsTransparentBackground: false,
    primaryControls: {
      aspectRatioMode: 'aspect-ratio',
      supportedAspectRatios: GEMINI_STANDARD_ASPECT_RATIOS,
      supportsCustomDimensions: false,
      resolutionMode: 'selectable',
      supportedResolutionTiers: ['1K', '2K', '4K'],
      qualityOptions: [],
    },
    lifecycle: 'current',
    description: 'Premium Gemini model for complex professional assets, text rendering, and high-fidelity edits.',
    maxReferenceImages: 14,
    referenceInputs: ['image'],
    supportsMask: false,
    supportsTextOutput: true,
    aspectRatios: GEMINI_STANDARD_ASPECT_RATIOS,
    imageSizes: ['1K', '2K', '4K'],
    warnings: [
      'Reference inputs are image files only; this product does not accept PDF, video, audio, or other media.',
      'Reference fidelity guidance: up to 6 object, 5 character, and 3 style references (14 total).',
      'Thinking is always enabled and its level is not configurable for this image model.',
      'All generated images include SynthID.',
    ],
  },
  'google/gemini-3.1-flash-lite-image': {
    id: 'google/gemini-3.1-flash-lite-image',
    profileVersion: 1,
    name: 'Gemini 3.1 Flash Lite Image',
    shortName: 'Gemini 3.1 Flash Lite',
    provider: 'google',
    adapter: 'gateway-language-image',
    settingsComponent: 'Gemini31FlashLiteImageSettings',
    settingsKind: 'gemini-3.1-flash-lite-image',
    supportsTransparentBackground: false,
    primaryControls: {
      aspectRatioMode: 'aspect-ratio',
      supportedAspectRatios: GEMINI_ALL_ASPECT_RATIOS,
      supportsCustomDimensions: false,
      resolutionMode: 'fixed',
      supportedResolutionTiers: ['1K'],
      qualityOptions: [],
    },
    lifecycle: 'current',
    description: 'Lowest-latency, low-cost Gemini image generation and editing; fixed to 1K output.',
    maxReferenceImages: 14,
    referenceInputs: ['image'],
    supportsMask: false,
    supportsTextOutput: true,
    aspectRatios: GEMINI_ALL_ASPECT_RATIOS,
    imageSizes: ['1K'],
    warnings: [
      'Reference inputs are image files only; this product does not accept PDF, video, audio, or other media.',
      'Supports up to 14 object references; this model does not define separate character or style-reference buckets.',
      'Google Search grounding is not supported.',
      'This model is less suited to complex multi-reference or multi-turn work.',
      'All generated images include SynthID and C2PA metadata.',
    ],
  },
  'google/gemini-2.5-flash-image': {
    id: 'google/gemini-2.5-flash-image',
    profileVersion: 1,
    name: 'Gemini 2.5 Flash Image',
    shortName: 'Gemini 2.5 Flash (legacy)',
    provider: 'google',
    adapter: 'gateway-language-image',
    settingsComponent: 'Gemini25FlashImageSettings',
    settingsKind: 'gemini-2.5-flash-image',
    supportsTransparentBackground: false,
    primaryControls: {
      aspectRatioMode: 'aspect-ratio',
      supportedAspectRatios: GEMINI_STANDARD_ASPECT_RATIOS,
      supportsCustomDimensions: false,
      resolutionMode: 'fixed',
      supportedResolutionTiers: ['1K'],
      qualityOptions: [],
    },
    lifecycle: 'legacy',
    lifecycleNote: 'Scheduled to retire October 2, 2026. Prefer Gemini 3.1 Flash Lite or Flash.',
    description: 'Legacy 1024-class Gemini model retained for comparison and reproducibility.',
    maxReferenceImages: 16,
    referenceInputs: ['image'],
    supportsMask: false,
    supportsTextOutput: true,
    aspectRatios: GEMINI_STANDARD_ASPECT_RATIOS,
    imageSizes: ['1K'],
    warnings: [
      'Reference inputs are image files only; this product does not accept PDF, video, audio, or other media.',
      'Thinking controls and Search grounding are not supported.',
      'Quality is best with at most three reference images; this is guidance, not a documented API hard limit.',
      'All generated images include SynthID.',
    ],
  },
  'openai/gpt-image-2.5-sunburst': {
    id: 'openai/gpt-image-2.5-sunburst',
    profileVersion: 1,
    name: 'GPT Image 2.5 Sunburst',
    shortName: 'GPT Image 2.5 Sunburst',
    provider: 'openai',
    adapter: 'gateway-image',
    settingsComponent: 'OpenAiGptImage25Settings',
    settingsKind: 'openai-gpt-image-2.5-sunburst',
    supportsTransparentBackground: true,
    primaryControls: openai25PrimaryControls,
    lifecycle: 'recommended',
    description: 'OpenAI image generation from text and pictures, focused on precise product edits.',
    maxReferenceImages: 16,
    referenceInputs: ['image'],
    supportsMask: true,
    maskMode: 'alpha',
    supportsTextOutput: false,
    aspectRatios: [],
    imageSizes: [],
    warnings: [
      'Reference inputs are image files only; use PNG, JPEG, or WebP.',
      'Transparent backgrounds require PNG or WebP output.',
      'Resolutions above 2560x1440 are experimental.',
      'Higher quality settings can increase generation time and cost.',
    ],
  },
  'openai/gpt-image-2.5-flare': {
    id: 'openai/gpt-image-2.5-flare',
    profileVersion: 1,
    name: 'GPT Image 2.5 Flare',
    shortName: 'GPT Image 2.5 Flare',
    provider: 'openai',
    adapter: 'gateway-image',
    settingsComponent: 'OpenAiGptImage25Settings',
    settingsKind: 'openai-gpt-image-2.5-flare',
    supportsTransparentBackground: true,
    primaryControls: openai25PrimaryControls,
    lifecycle: 'current',
    description: 'OpenAI image generation and editing from text and pictures, optimized for fast everyday work.',
    maxReferenceImages: 16,
    referenceInputs: ['image'],
    supportsMask: true,
    maskMode: 'alpha',
    supportsTextOutput: false,
    aspectRatios: [],
    imageSizes: [],
    warnings: [
      'Reference inputs are image files only; use PNG, JPEG, or WebP.',
      'Transparent backgrounds require PNG or WebP output.',
      'Resolutions above 2560x1440 are experimental.',
      'Higher quality settings can increase generation time and cost.',
    ],
  },
  'openai/gpt-image-2': {
    id: 'openai/gpt-image-2',
    profileVersion: 1,
    name: 'GPT Image 2',
    shortName: 'GPT Image 2',
    provider: 'openai',
    adapter: 'gateway-image',
    settingsComponent: 'OpenAiGptImage2Settings',
    settingsKind: 'openai-gpt-image-2',
    supportsTransparentBackground: false,
    primaryControls: openai2PrimaryControls,
    lifecycle: 'current',
    description: 'OpenAI image generation and editing with custom dimensions, masks, and up to ten outputs.',
    maxReferenceImages: 16,
    referenceInputs: ['image'],
    supportsMask: true,
    maskMode: 'alpha',
    supportsTextOutput: false,
    aspectRatios: [],
    imageSizes: [],
    warnings: [
      'Reference inputs are image files only; this product does not accept PDF, video, audio, or other media.',
      'Input fidelity is always high and cannot be changed.',
      'Transparent backgrounds, seed, style, and a separate aspect-ratio option are not supported.',
      'Dimensions above roughly 2K should be treated as experimental through Gateway until verified.',
    ],
  },
}

export function getImageModelProfile(model: string): ImageModelProfile | undefined {
  const canonical = LEGACY_IMAGE_MODEL_ALIASES[model] ?? model
  return IMAGE_MODEL_PROFILES[canonical as ImageModelId]
}

export function canonicalizeImageModelId(model: string | undefined | null): string {
  if (!model) return DEFAULT_IMAGE_MODEL_ID
  return LEGACY_IMAGE_MODEL_ALIASES[model] ?? model
}

const DEFAULT_OPENAI_CUSTOM_SIZE = getGptImage2Preset(DEFAULT_PRESET_ASPECT_RATIO, '1K').size

export function createDefaultSettings(model: ImageModelId): ImageGenerationSettings {
  switch (model) {
    case 'google/gemini-3.1-flash-image':
      return Gemini31FlashImageSettingsSchema.parse({kind: 'gemini-3.1-flash-image', aspectRatio: DEFAULT_PRESET_ASPECT_RATIO})
    case 'google/gemini-3-pro-image':
      return Gemini3ProImageSettingsSchema.parse({kind: 'gemini-3-pro-image', aspectRatio: DEFAULT_PRESET_ASPECT_RATIO})
    case 'google/gemini-3.1-flash-lite-image':
      return Gemini31FlashLiteImageSettingsSchema.parse({kind: 'gemini-3.1-flash-lite-image', aspectRatio: DEFAULT_PRESET_ASPECT_RATIO})
    case 'google/gemini-2.5-flash-image':
      return Gemini25FlashImageSettingsSchema.parse({kind: 'gemini-2.5-flash-image', aspectRatio: DEFAULT_PRESET_ASPECT_RATIO})
    case 'openai/gpt-image-1':
      return OpenAiGptImage1SettingsSchema.parse({kind: 'openai-gpt-image-1'})
    case 'openai/gpt-image-1-mini':
      return OpenAiGptImage1MiniSettingsSchema.parse({kind: 'openai-gpt-image-1-mini'})
    case 'openai/gpt-image-1.5':
      return OpenAiGptImage15SettingsSchema.parse({kind: 'openai-gpt-image-1.5'})
    case 'openai/gpt-image-2':
      return OpenAiGptImage2SettingsSchema.parse({kind: 'openai-gpt-image-2', size: DEFAULT_OPENAI_CUSTOM_SIZE})
    case 'openai/gpt-image-2.5-sunburst':
      return OpenAiGptImage25SunburstSettingsSchema.parse({kind: 'openai-gpt-image-2.5-sunburst', size: DEFAULT_OPENAI_CUSTOM_SIZE})
    case 'openai/gpt-image-2.5-flare':
      return OpenAiGptImage25FlareSettingsSchema.parse({kind: 'openai-gpt-image-2.5-flare', size: DEFAULT_OPENAI_CUSTOM_SIZE})
    default:
      return createCatalogImageDefaults(model)
  }
}
