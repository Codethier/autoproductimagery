import assert from 'node:assert/strict'
import test from 'node:test'
import {
  OpenAiGptImage2SettingsSchema,
  OpenAiGptImage25FlareSettingsSchema,
  OpenAiGptImage25SunburstSettingsSchema,
  isValidGptImage2Size,
} from '../schemas/image-generation.ts'
import {
  DEFAULT_PRESET_ASPECT_RATIO,
  GPT_IMAGE_2_RESOLUTION_PRESETS,
  LOCAL_DIMENSION_PRESETS,
  RESOLUTION_PRESET_ASPECT_RATIOS,
  RESOLUTION_TIERS,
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
  assert.equal(RESOLUTION_PRESET_ASPECT_RATIOS[0], '9:16')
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

test('every local Pipeline Resize and Crop preset passes strict pipeline validation', () => {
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

test('custom non-preset and invalid sizes do not falsely match a preset', () => {
  assert.equal(findGptImage2Preset(undefined), undefined)
  assert.equal(findGptImage2Preset(''), undefined)
  assert.equal(findGptImage2Preset('1024x1536'), undefined)
  assert.equal(findGptImage2Preset('not-a-size'), undefined)
  assert.equal(findLocalDimensionPreset(1200, 1800), undefined)
  assert.deepEqual(parsePixelSize('1440x2560'), { width: 1440, height: 2560, megapixels: 3.69 })
  assert.equal(parsePixelSize('invalid'), undefined)
})
