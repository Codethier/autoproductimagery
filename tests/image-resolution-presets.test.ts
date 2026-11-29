import assert from 'node:assert/strict'
import test from 'node:test'
import {
  IMAGE_MODEL_PROFILES,
  ImageGenerationRequestSchema,
  OpenAiGptImage2SettingsSchema,
  OpenAiGptImage25FlareSettingsSchema,
  OpenAiGptImage25SunburstSettingsSchema,
  SUPPORTED_IMAGE_MODEL_IDS,
  StoredGenerationConfigSchema,
  createDefaultSettings,
  isValidGptImage2Size,
} from '../schemas/image-generation.ts'
import { CATALOG_IMAGE_DEFINITIONS, CATALOG_IMAGE_MODEL_IDS } from '../schemas/catalog-image-models.ts'
import {
  COMMON_ASPECT_RATIOS,
  DEFAULT_PRESET_ASPECT_RATIO,
  GPT_IMAGE_2_RESOLUTION_PRESETS,
  LOCAL_DIMENSION_PRESETS,
  RESOLUTION_PRESET_ASPECT_RATIOS,
  RESOLUTION_TIERS,
  RESOLUTION_TIER_CODES,
  buildPrimaryAspectOptions,
  findGptImage2Preset,
  findLocalDimensionPreset,
  getGptImage2Preset,
  getLocalDimensionPreset,
  isGptImage2ExperimentalSize,
  parsePixelSize,
} from '../schemas/image-resolution-presets.ts'
import { PipelineDefinitionSchema, createPipelineNode } from '../schemas/pipelines.ts'

function ratioValue(ratio: string): number {
  const [w, h] = ratio.split(':').map(Number)
  return w! / h!
}

test('9:16 is the default preset aspect ratio and exposes exact 1K–4K vertical dimensions', () => {
  assert.equal(DEFAULT_PRESET_ASPECT_RATIO, '9:16')
  assert.equal(COMMON_ASPECT_RATIOS[0], '9:16')
  assert.equal(RESOLUTION_PRESET_ASPECT_RATIOS[0], '9:16')
  assert.deepEqual(COMMON_ASPECT_RATIOS, ['9:16', '3:4', '2:3', '4:5', '1:1', '16:9', '4:3', '3:2'])
  assert.deepEqual(
    RESOLUTION_TIERS.map(tier => getGptImage2Preset('9:16', tier).size),
    ['720x1280', '1440x2560', '1728x3072', '2160x3840'],
  )
  assert.deepEqual(
    RESOLUTION_TIERS.map(tier => getLocalDimensionPreset('9:16', tier).size),
    ['720x1280', '1440x2560', '1728x3072', '2160x3840'],
  )
})

test('every OpenAI GPT Image 2/2.5 preset satisfies exact API constraints, aspect ratio, and monotonic scaling', () => {
  for (const ratio of RESOLUTION_PRESET_ASPECT_RATIOS) {
    const expectedRatio = ratioValue(ratio)
    let previousPixels = 0
    for (const tier of RESOLUTION_TIERS) {
      const preset = GPT_IMAGE_2_RESOLUTION_PRESETS[ratio][tier]
      assert.equal(preset.aspectRatio, ratio)
      assert.equal(preset.tier, tier)
      assert.equal(preset.size, `${preset.width}x${preset.height}`)
      assert.equal(isValidGptImage2Size(preset.size), true, `${ratio} ${tier} (${preset.size}) must pass GPT Image 2/2.5 validation`)
      assert.ok(Math.abs(preset.width / preset.height - expectedRatio) < 1e-6, `${ratio} ${tier} (${preset.size}) must keep exact aspect ratio`)
      const pixels = preset.width * preset.height
      assert.ok(pixels > previousPixels, `${ratio} ${tier} must be larger than previous tier`)
      previousPixels = pixels
      assert.equal(
        OpenAiGptImage25SunburstSettingsSchema.safeParse({ kind: 'openai-gpt-image-2.5-sunburst', size: preset.size }).success,
        true,
      )
      assert.equal(
        OpenAiGptImage25FlareSettingsSchema.safeParse({ kind: 'openai-gpt-image-2.5-flare', size: preset.size }).success,
        true,
      )
      assert.equal(
        OpenAiGptImage2SettingsSchema.safeParse({ kind: 'openai-gpt-image-2', size: preset.size }).success,
        true,
      )
      assert.deepEqual(findGptImage2Preset(preset.size), preset)
    }
  }
})

test('experimental size flagging matches the documented 2560x1440 boundary', () => {
  assert.equal(isGptImage2ExperimentalSize(undefined), false)
  assert.equal(isGptImage2ExperimentalSize('720x1280'), false)
  assert.equal(isGptImage2ExperimentalSize('1440x2560'), false)
  assert.equal(isGptImage2ExperimentalSize('2560x1440'), false)
  assert.equal(isGptImage2ExperimentalSize('1728x3072'), true)
  assert.equal(isGptImage2ExperimentalSize('2160x3840'), true)
  assert.equal(isGptImage2ExperimentalSize('2048x2048'), true)
  assert.equal(isGptImage2ExperimentalSize('999x999'), false, 'invalid sizes are flagged as invalid, not experimental')
})

test('every local Pipeline Resize and Crop preset passes strict pipeline validation and defaults to 9:16', () => {
  const defaultResize = createPipelineNode('resize', 'r-default', { x: 0, y: 0 })
  const defaultCrop = createPipelineNode('crop', 'c-default', { x: 100, y: 0 })
  const defaultExpand = createPipelineNode('expand', 'e-default', { x: 200, y: 0 })
  assert.deepEqual({ width: defaultResize.config.width, height: defaultResize.config.height }, { width: 720, height: 1280 })
  assert.deepEqual({ width: defaultCrop.config.width, height: defaultCrop.config.height }, { width: 720, height: 1280 })
  assert.equal(defaultExpand.config.aspectRatio, '9:16')

  for (const ratio of RESOLUTION_PRESET_ASPECT_RATIOS) {
    const expectedRatio = ratioValue(ratio)
    let previousPixels = 0
    for (const tier of RESOLUTION_TIERS) {
      const preset = LOCAL_DIMENSION_PRESETS[ratio][tier]
      assert.ok(Math.abs(preset.width / preset.height - expectedRatio) < 1e-6, `local ${ratio} ${tier} exact ratio`)
      const pixels = preset.width * preset.height
      assert.ok(pixels > previousPixels, `local ${ratio} ${tier} monotonic`)
      previousPixels = pixels

      const resize = createPipelineNode('resize', 'r', { x: 0, y: 0 })
      resize.config.width = preset.width
      resize.config.height = preset.height
      const crop = createPipelineNode('crop', 'c', { x: 100, y: 0 })
      crop.config.width = preset.width
      crop.config.height = preset.height
      assert.equal(
        PipelineDefinitionSchema.safeParse({ version: 1, nodes: [resize, crop], edges: [] }).success,
        true,
        `local ${ratio} ${tier} (${preset.size})`,
      )
      assert.deepEqual(findLocalDimensionPreset(preset.width, preset.height), preset)
    }
  }
})

test('every curated model explicitly declares primaryControls matching its strict Zod schema', () => {
  for (const id of CATALOG_IMAGE_MODEL_IDS) {
    assert.equal(Object.hasOwn(CATALOG_IMAGE_DEFINITIONS[id], 'primaryControls'), true, `${id}: catalog definition must declare primaryControls`)
    assert.deepEqual(IMAGE_MODEL_PROFILES[id].primaryControls, CATALOG_IMAGE_DEFINITIONS[id].primaryControls, id)
  }

  for (const id of SUPPORTED_IMAGE_MODEL_IDS) {
    const profile = IMAGE_MODEL_PROFILES[id]
    const pc = profile.primaryControls
    assert.ok(pc, `${id}: primaryControls required`)
    const defaults = createDefaultSettings(id)
    const baseRequest = {
      model: id,
      prompt: 'Studio product photo',
      inputImages: ['/images/product.png'],
      ...(profile.requiresMask ? { maskImage: '/images/mask.png' } : {}),
    }

    // Fresh defaults start on 9:16 whenever the model supports 9:16.
    if (pc.supportedAspectRatios.includes('9:16')) {
      if (pc.aspectRatioMode === 'aspect-ratio') {
        assert.equal((defaults as any).aspectRatio, '9:16', `${id}: expected 9:16 default`)
      } else if (pc.aspectRatioMode === 'custom-size-presets') {
        assert.equal((defaults as any).size, '720x1280', `${id}: expected 9:16 1K default`)
      }
    }

    // Stored replay without optional aspectRatio/size still parses verbatim (no silent mutation).
    if ('aspectRatio' in defaults) {
      const legacyStored = {
        schemaVersion: 1 as const,
        profileVersion: profile.profileVersion,
        requestedModel: id,
        effectiveModel: id,
        settings: { ...defaults, aspectRatio: undefined },
        storeInputImages: true,
        ...(profile.requiresMask ? { maskImage: '/images/mask.png' } : {}),
      }
      const parsed = StoredGenerationConfigSchema.parse(JSON.parse(JSON.stringify(legacyStored)))
      assert.equal((parsed.settings as any).aspectRatio, undefined, `${id}: stored replay must preserve omitted aspectRatio`)
    }
    if ('size' in defaults) {
      const legacyStored = {
        schemaVersion: 1 as const,
        profileVersion: profile.profileVersion,
        requestedModel: id,
        effectiveModel: id,
        settings: { ...defaults, size: undefined },
        storeInputImages: true,
        ...(profile.requiresMask ? { maskImage: '/images/mask.png' } : {}),
      }
      const parsed = StoredGenerationConfigSchema.parse(JSON.parse(JSON.stringify(legacyStored)))
      assert.equal((parsed.settings as any).size, undefined, `${id}: stored replay must preserve omitted size`)
    }

    // Quality options must match Zod schema exactly (positive and negative).
    if (pc.qualityOptions.length) {
      for (const quality of pc.qualityOptions) {
        assert.equal(
          ImageGenerationRequestSchema.safeParse({ ...baseRequest, settings: { ...defaults, quality } }).success,
          true,
          `${id}: declared quality ${quality} must validate`,
        )
      }
      assert.equal(
        ImageGenerationRequestSchema.safeParse({ ...baseRequest, settings: { ...defaults, quality: 'ultra' } }).success,
        false,
        `${id}: undeclared quality must be rejected`,
      )
    } else {
      assert.equal(
        ImageGenerationRequestSchema.safeParse({ ...baseRequest, settings: { ...defaults, quality: 'high' } }).success,
        false,
        `${id}: models with empty qualityOptions must reject quality`,
      )
    }

    // Aspect ratio capabilities must match Zod schema.
    if (pc.aspectRatioMode === 'aspect-ratio') {
      for (const ratio of pc.supportedAspectRatios) {
        assert.equal(
          ImageGenerationRequestSchema.safeParse({ ...baseRequest, settings: { ...defaults, aspectRatio: ratio } }).success,
          true,
          `${id}: declared aspectRatio ${ratio} must validate`,
        )
      }
    } else {
      assert.equal(
        ImageGenerationRequestSchema.safeParse({ ...baseRequest, settings: { ...defaults, aspectRatio: '9:16' } }).success,
        false,
        `${id}: non-aspect-ratio model must reject aspectRatio field`,
      )
    }

    // Resolution tiers must match Zod schema for tier-based models.
    if ('imageSize' in defaults) {
      for (const tier of RESOLUTION_TIER_CODES) {
        const expected = pc.supportedResolutionTiers.includes(tier)
        assert.equal(
          ImageGenerationRequestSchema.safeParse({ ...baseRequest, settings: { ...defaults, imageSize: tier } }).success,
          expected,
          `${id}: imageSize ${tier} expected ${expected}`,
        )
      }
    }
    if ('resolution' in defaults) {
      const lowercase = id === 'spacexai/grok-imagine-image-2.0'
      for (const tier of RESOLUTION_TIERS) {
        const raw = lowercase ? tier.toLowerCase() : tier
        const expected = pc.supportedResolutionTiers.includes(tier)
        assert.equal(
          ImageGenerationRequestSchema.safeParse({ ...baseRequest, settings: { ...defaults, resolution: raw } }).success,
          expected,
          `${id}: resolution ${raw} expected ${expected}`,
        )
      }
    }
  }
})

test('buildPrimaryAspectOptions keeps 9:16 first, flags unsupported common ratios, and appends extras', () => {
  const options = buildPrimaryAspectOptions(['1:1', '9:16', '21:9'], { extraSizeOptions: ['1024x1440'] })
  const common = options.filter(option => option.group === 'common')
  const extra = options.filter(option => option.group === 'extra')
  assert.deepEqual(common.map(option => option.value), [...COMMON_ASPECT_RATIOS])
  assert.equal(common.find(option => option.value === '9:16')?.supported, true)
  assert.equal(common.find(option => option.value === '1:1')?.supported, true)
  assert.equal(common.find(option => option.value === '4:5')?.supported, false)
  assert.deepEqual(extra.map(option => option.value), ['21:9', '1024x1440'])
})

test('custom non-preset and invalid sizes do not falsely match a preset', () => {
  assert.equal(findGptImage2Preset(undefined), undefined)
  assert.equal(findGptImage2Preset(''), undefined)
  assert.equal(findGptImage2Preset('1024x1536'), undefined)
  assert.equal(findGptImage2Preset('not-a-size'), undefined)
  assert.equal(findLocalDimensionPreset(1200, 1800), undefined)
  assert.deepEqual(parsePixelSize('1440x2560'), { width: 1440, height: 2560, megapixels: 3.69 })
  assert.equal(parsePixelSize('invalid'), undefined)
})
