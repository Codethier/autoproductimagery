import { isValidGptImage2Size } from './image-generation'

export const RESOLUTION_TIERS = ['1K', '2K', '3K', '4K'] as const
export type ResolutionTier = (typeof RESOLUTION_TIERS)[number]

// 9:16 is first because vertical fashion product imagery is the primary workflow.
export const RESOLUTION_PRESET_ASPECT_RATIOS = [
  '9:16',
  '3:4',
  '2:3',
  '4:5',
  '1:1',
  '16:9',
] as const
export type ResolutionPresetAspectRatio = (typeof RESOLUTION_PRESET_ASPECT_RATIOS)[number]
export const DEFAULT_PRESET_ASPECT_RATIO: ResolutionPresetAspectRatio = '9:16'

export type DimensionPreset = {
  aspectRatio: ResolutionPresetAspectRatio
  tier: ResolutionTier
  width: number
  height: number
  size: `${number}x${number}`
  megapixels: number
}

function preset(
  aspectRatio: ResolutionPresetAspectRatio,
  tier: ResolutionTier,
  width: number,
  height: number,
): DimensionPreset {
  return {
    aspectRatio,
    tier,
    width,
    height,
    size: `${width}x${height}`,
    megapixels: Number(((width * height) / 1_000_000).toFixed(2)),
  }
}

function ratioRow(
  aspectRatio: ResolutionPresetAspectRatio,
  dimensions: Record<ResolutionTier, readonly [number, number]>,
): Record<ResolutionTier, DimensionPreset> {
  return {
    '1K': preset(aspectRatio, '1K', dimensions['1K'][0], dimensions['1K'][1]),
    '2K': preset(aspectRatio, '2K', dimensions['2K'][0], dimensions['2K'][1]),
    '3K': preset(aspectRatio, '3K', dimensions['3K'][0], dimensions['3K'][1]),
    '4K': preset(aspectRatio, '4K', dimensions['4K'][0], dimensions['4K'][1]),
  }
}

/**
 * Validated 1K–4K pixel presets for OpenAI GPT Image 2 and GPT Image 2.5.
 * Every dimension satisfies the exact API constraints: divisible by 16,
 * max edge 3840, aspect ratio <= 3:1, and 655,360–8,294,400 total pixels.
 * Presets write the exact WIDTHxHEIGHT string into `settings.size`.
 */
export const GPT_IMAGE_2_RESOLUTION_PRESETS: Readonly<
  Record<ResolutionPresetAspectRatio, Readonly<Record<ResolutionTier, DimensionPreset>>>
> = {
  '9:16': ratioRow('9:16', {
    '1K': [720, 1280],
    '2K': [1440, 2560],
    '3K': [1728, 3072],
    '4K': [2160, 3840],
  }),
  '3:4': ratioRow('3:4', {
    '1K': [864, 1152],
    '2K': [1536, 2048],
    '3K': [2112, 2816],
    '4K': [2448, 3264],
  }),
  '2:3': ratioRow('2:3', {
    '1K': [832, 1248],
    '2K': [1536, 2304],
    '3K': [2048, 3072],
    '4K': [2336, 3504],
  }),
  '4:5': ratioRow('4:5', {
    '1K': [896, 1120],
    '2K': [1600, 2000],
    '3K': [2240, 2800],
    '4K': [2560, 3200],
  }),
  '1:1': ratioRow('1:1', {
    '1K': [1024, 1024],
    '2K': [2048, 2048],
    '3K': [2496, 2496],
    '4K': [2880, 2880],
  }),
  '16:9': ratioRow('16:9', {
    '1K': [1280, 720],
    '2K': [2560, 1440],
    '3K': [3072, 1728],
    '4K': [3840, 2160],
  }),
}

/**
 * 1K–4K pixel presets for local Pipeline Resize and Crop steps (max 8192 px,
 * 40 MP). Vertical 9:16 and horizontal 16:9 match the OpenAI presets exactly.
 */
export const LOCAL_DIMENSION_PRESETS: Readonly<
  Record<ResolutionPresetAspectRatio, Readonly<Record<ResolutionTier, DimensionPreset>>>
> = {
  '9:16': ratioRow('9:16', {
    '1K': [720, 1280],
    '2K': [1440, 2560],
    '3K': [1728, 3072],
    '4K': [2160, 3840],
  }),
  '3:4': ratioRow('3:4', {
    '1K': [864, 1152],
    '2K': [1536, 2048],
    '3K': [2304, 3072],
    '4K': [3072, 4096],
  }),
  '2:3': ratioRow('2:3', {
    '1K': [832, 1248],
    '2K': [1536, 2304],
    '3K': [2048, 3072],
    '4K': [2560, 3840],
  }),
  '4:5': ratioRow('4:5', {
    '1K': [896, 1120],
    '2K': [1600, 2000],
    '3K': [2400, 3000],
    '4K': [3200, 4000],
  }),
  '1:1': ratioRow('1:1', {
    '1K': [1024, 1024],
    '2K': [2048, 2048],
    '3K': [3072, 3072],
    '4K': [4096, 4096],
  }),
  '16:9': ratioRow('16:9', {
    '1K': [1280, 720],
    '2K': [2560, 1440],
    '3K': [3072, 1728],
    '4K': [3840, 2160],
  }),
}

const GPT_IMAGE_2_EXPERIMENTAL_MAX_EDGE = 2560
const GPT_IMAGE_2_EXPERIMENTAL_MAX_PIXELS = 2560 * 1440

export function parsePixelSize(
  value: string | undefined,
): { width: number; height: number; megapixels: number } | undefined {
  if (!value) return undefined
  const match = /^(\d{1,4})x(\d{1,4})$/.exec(value.trim())
  if (!match) return undefined
  const width = Number(match[1])
  const height = Number(match[2])
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0) {
    return undefined
  }
  return {
    width,
    height,
    megapixels: Number(((width * height) / 1_000_000).toFixed(2)),
  }
}

export function getGptImage2Preset(
  aspectRatio: ResolutionPresetAspectRatio,
  tier: ResolutionTier,
): DimensionPreset {
  return GPT_IMAGE_2_RESOLUTION_PRESETS[aspectRatio][tier]
}

export function findGptImage2Preset(size: string | undefined): DimensionPreset | undefined {
  const normalized = size?.trim()
  if (!normalized) return undefined
  for (const ratio of RESOLUTION_PRESET_ASPECT_RATIOS) {
    for (const tier of RESOLUTION_TIERS) {
      const candidate = GPT_IMAGE_2_RESOLUTION_PRESETS[ratio][tier]
      if (candidate.size === normalized) return candidate
    }
  }
  return undefined
}

export function isGptImage2ExperimentalSize(size: string | undefined): boolean {
  const normalized = size?.trim()
  if (!normalized || !isValidGptImage2Size(normalized)) return false
  const parsed = parsePixelSize(normalized)
  if (!parsed) return false
  return (
    Math.max(parsed.width, parsed.height) > GPT_IMAGE_2_EXPERIMENTAL_MAX_EDGE
    || parsed.width * parsed.height > GPT_IMAGE_2_EXPERIMENTAL_MAX_PIXELS
  )
}

export function getLocalDimensionPreset(
  aspectRatio: ResolutionPresetAspectRatio,
  tier: ResolutionTier,
): DimensionPreset {
  return LOCAL_DIMENSION_PRESETS[aspectRatio][tier]
}

export function findLocalDimensionPreset(
  width: number,
  height: number,
): DimensionPreset | undefined {
  for (const ratio of RESOLUTION_PRESET_ASPECT_RATIOS) {
    for (const tier of RESOLUTION_TIERS) {
      const candidate = LOCAL_DIMENSION_PRESETS[ratio][tier]
      if (candidate.width === width && candidate.height === height) return candidate
    }
  }
  return undefined
}
