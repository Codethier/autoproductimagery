<script setup lang="ts">
import ModelPrimaryControls, {
  type PrimaryQualityOption,
  type PrimaryResolutionTierOption,
} from './ModelPrimaryControls.vue'
import {
  DEFAULT_PRESET_ASPECT_RATIO,
  GPT_IMAGE_2_RESOLUTION_PRESETS,
  RESOLUTION_PRESET_ASPECT_RATIOS,
  RESOLUTION_TIERS,
  buildPrimaryAspectOptions,
  findGptImage2Preset,
  getGptImage2Preset,
  isGptImage2ExperimentalSize,
  isValidGptImage2Size,
  parsePixelSize,
  type ResolutionPresetAspectRatio,
  type ResolutionTier,
} from '~~/schemas/image-resolution-presets'

const props = defineProps<{
  size?: string
  quality: string
  qualityOptions: readonly PrimaryQualityOption[]
  modelLabel: string
}>()

const emit = defineEmits<{
  'update:size': [value: string | undefined]
  'update:quality': [value: string]
}>()

const { t } = useI18n()

const sizeDraft = ref(props.size ?? '')
const selectedRatio = ref<ResolutionPresetAspectRatio>(
  findGptImage2Preset(props.size)?.aspectRatio ?? DEFAULT_PRESET_ASPECT_RATIO,
)
const customRequested = ref(false)

watch(() => props.size, (value) => {
  const normalized = value ?? ''
  if (normalized !== sizeDraft.value.trim()) {
    sizeDraft.value = normalized
  }
  const matched = findGptImage2Preset(value)
  if (matched) {
    selectedRatio.value = matched.aspectRatio
  } else if (!normalized) {
    customRequested.value = false
  }
}, { flush: 'sync' })

const trimmedDraft = computed(() => sizeDraft.value.trim())
const isDefault = computed(() => trimmedDraft.value === '' && !customRequested.value)
const matchedPreset = computed(() => findGptImage2Preset(trimmedDraft.value))
const parsedSize = computed(() => parsePixelSize(trimmedDraft.value))
const sizeError = computed(() => trimmedDraft.value !== '' && !isValidGptImage2Size(trimmedDraft.value))
const isExperimental = computed(() => isGptImage2ExperimentalSize(trimmedDraft.value))
const customActive = computed(() => customRequested.value || (trimmedDraft.value !== '' && !matchedPreset.value))

const aspectRatioOptions = computed(() =>
  buildPrimaryAspectOptions(RESOLUTION_PRESET_ASPECT_RATIOS),
)

const aspectRatioValue = computed(() => {
  if (customActive.value) return '__custom__'
  if (matchedPreset.value) return matchedPreset.value.aspectRatio
  return ''
})

const ratioPresets = computed(() => GPT_IMAGE_2_RESOLUTION_PRESETS[selectedRatio.value])

const resolutionTiers = computed<PrimaryResolutionTierOption[]>(() =>
  RESOLUTION_TIERS.map((tier) => {
    const item = ratioPresets.value[tier]
    return {
      tier,
      value: item.size,
      detail: `${item.width}×${item.height}`,
      supported: true,
    }
  }),
)

const activeSummary = computed(() => {
  if (trimmedDraft.value === '') return t('models.settings.modelDefault')
  if (matchedPreset.value && !customRequested.value) {
    return `${matchedPreset.value.aspectRatio} · ${matchedPreset.value.tier} · ${matchedPreset.value.width} × ${matchedPreset.value.height} px`
  }
  if (parsedSize.value && !sizeError.value) {
    return `${t('models.settings.openai.customBadge')} · ${parsedSize.value.width} × ${parsedSize.value.height} px`
  }
  return trimmedDraft.value
})

function applySize(value: string | undefined) {
  sizeDraft.value = value ?? ''
  emit('update:size', value)
}

function onAspectRatioChange(value: string) {
  if (value === '') {
    customRequested.value = false
    applySize(undefined)
    return
  }
  if (value === '__custom__') {
    customRequested.value = true
    return
  }
  if ((RESOLUTION_PRESET_ASPECT_RATIOS as readonly string[]).includes(value)) {
    const ratio = value as ResolutionPresetAspectRatio
    const tier: ResolutionTier = matchedPreset.value?.tier ?? '1K'
    customRequested.value = false
    selectedRatio.value = ratio
    applySize(getGptImage2Preset(ratio, tier).size)
  }
}

function onResolutionChange(option: PrimaryResolutionTierOption | null) {
  customRequested.value = false
  if (!option) {
    applySize(undefined)
    return
  }
  if ((RESOLUTION_TIERS as readonly string[]).includes(option.tier)) {
    applySize(getGptImage2Preset(selectedRatio.value, option.tier as ResolutionTier).size)
  }
}

function onManualInput(event: Event) {
  const raw = (event.target as HTMLInputElement).value
  sizeDraft.value = raw
  const trimmed = raw.trim()
  const matched = findGptImage2Preset(trimmed)
  if (matched) selectedRatio.value = matched.aspectRatio
  emit('update:size', trimmed || undefined)
}
</script>

<template>
  <ModelPrimaryControls
    aspect-ratio-mode="selectable"
    :aspect-ratio-value="aspectRatioValue"
    :aspect-ratio-options="aspectRatioOptions"
    :allow-aspect-default="true"
    :supports-custom-dimensions="true"
    :custom-active="customActive"
    :quality-options="props.qualityOptions"
    :quality-value="props.quality"
    resolution-mode="selectable"
    :allow-resolution-auto="true"
    :resolution-auto-active="isDefault"
    :resolution-tiers="resolutionTiers"
    :active-resolution-tier="matchedPreset && !customRequested ? matchedPreset.tier : null"
    :resolution-summary="activeSummary"
    :experimental="isExperimental"
    :has-advanced="true"
    @update:aspect-ratio="onAspectRatioChange"
    @update:quality="value => emit('update:quality', value)"
    @update:resolution="onResolutionChange"
  >
    <template #custom>
      <label class="openai-manual-field">
        <span class="openai-manual-label">{{ t('models.settings.openai.manualSizeLabel') }}</span>
        <input
          :value="sizeDraft"
          class="setting-input"
          :placeholder="t('models.settings.openai.sizePlaceholder')"
          @input="onManualInput"
        >
        <span class="setting-help">{{ t('models.settings.openai.sizeHelp') }}</span>
        <span v-if="sizeError" class="setting-error">{{ t('models.settings.openai.sizeError', { model: props.modelLabel }) }}</span>
      </label>
    </template>
    <template #advanced>
      <label v-if="!customActive" class="openai-manual-field">
        <span class="openai-manual-label">{{ t('models.settings.openai.manualSizeLabel') }}</span>
        <input
          :value="sizeDraft"
          class="setting-input"
          :placeholder="t('models.settings.openai.sizePlaceholder')"
          @input="onManualInput"
        >
        <span class="setting-help">{{ t('models.settings.openai.sizeHelp') }}</span>
        <span v-if="sizeError" class="setting-error">{{ t('models.settings.openai.sizeError', { model: props.modelLabel }) }}</span>
      </label>
      <slot name="advanced" />
    </template>
  </ModelPrimaryControls>
</template>

<style scoped>
.openai-manual-field {
  display: block;
}
.openai-manual-label {
  display: block;
  font-size: 0.75rem;
  font-weight: 500;
  color: var(--ui-text-muted, var(--workspace-muted, #aaa398));
  margin-bottom: 4px;
}
</style>
