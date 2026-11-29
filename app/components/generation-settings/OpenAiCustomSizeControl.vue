<script setup lang="ts">
import { isValidGptImage2Size } from '~~/schemas/image-generation'
import {
  DEFAULT_PRESET_ASPECT_RATIO,
  GPT_IMAGE_2_RESOLUTION_PRESETS,
  RESOLUTION_PRESET_ASPECT_RATIOS,
  RESOLUTION_TIERS,
  findGptImage2Preset,
  getGptImage2Preset,
  isGptImage2ExperimentalSize,
  parsePixelSize,
  type ResolutionPresetAspectRatio,
  type ResolutionTier,
} from '~~/schemas/image-resolution-presets'

const props = defineProps<{
  modelValue?: string
  modelLabel: string
}>()

const emit = defineEmits<{
  'update:modelValue': [value: string | undefined]
}>()

const { t } = useI18n()

const sizeDraft = ref(props.modelValue ?? '')
const selectedRatio = ref<ResolutionPresetAspectRatio>(
  findGptImage2Preset(props.modelValue)?.aspectRatio ?? DEFAULT_PRESET_ASPECT_RATIO,
)

watch(() => props.modelValue, (value) => {
  const normalized = value ?? ''
  if (normalized !== sizeDraft.value.trim()) {
    sizeDraft.value = normalized
  }
  const matched = findGptImage2Preset(value)
  if (matched) selectedRatio.value = matched.aspectRatio
}, { flush: 'sync' })

const trimmedDraft = computed(() => sizeDraft.value.trim())
const isDefault = computed(() => trimmedDraft.value === '')
const matchedPreset = computed(() => findGptImage2Preset(trimmedDraft.value))
const parsedSize = computed(() => parsePixelSize(trimmedDraft.value))
const sizeError = computed(() => trimmedDraft.value !== '' && !isValidGptImage2Size(trimmedDraft.value))
const isExperimental = computed(() => isGptImage2ExperimentalSize(trimmedDraft.value))

const ratioPresets = computed(() => GPT_IMAGE_2_RESOLUTION_PRESETS[selectedRatio.value])

const sliderValue = computed(() => {
  if (isDefault.value) return 0
  if (matchedPreset.value) return RESOLUTION_TIERS.indexOf(matchedPreset.value.tier) + 1
  return 0
})

const sliderValueText = computed(() => {
  if (matchedPreset.value) {
    return `${matchedPreset.value.tier} (${matchedPreset.value.width}×${matchedPreset.value.height})`
  }
  if (!isDefault.value && parsedSize.value && !sizeError.value) {
    return `${t('models.settings.openai.customBadge')} (${parsedSize.value.width}×${parsedSize.value.height})`
  }
  return t('models.settings.modelDefault')
})

const activeSummary = computed(() => {
  if (isDefault.value) return t('models.settings.modelDefault')
  if (matchedPreset.value) {
    return `${matchedPreset.value.aspectRatio} · ${matchedPreset.value.tier} · ${matchedPreset.value.width} × ${matchedPreset.value.height} px`
  }
  if (parsedSize.value && !sizeError.value) {
    return `${t('models.settings.openai.customBadge')} · ${parsedSize.value.width} × ${parsedSize.value.height} px`
  }
  return trimmedDraft.value
})

function applySize(value: string | undefined) {
  sizeDraft.value = value ?? ''
  emit('update:modelValue', value)
}

function selectRatio(ratio: ResolutionPresetAspectRatio) {
  selectedRatio.value = ratio
  if (matchedPreset.value) {
    applySize(getGptImage2Preset(ratio, matchedPreset.value.tier).size)
  }
}

function selectTier(tier: ResolutionTier | null) {
  if (!tier) {
    applySize(undefined)
    return
  }
  applySize(getGptImage2Preset(selectedRatio.value, tier).size)
}

function onSliderInput(event: Event) {
  const step = Number((event.target as HTMLInputElement).value)
  if (!Number.isInteger(step) || step <= 0) {
    selectTier(null)
    return
  }
  const tier = RESOLUTION_TIERS[step - 1]
  if (tier) selectTier(tier)
}

function onManualInput(event: Event) {
  const raw = (event.target as HTMLInputElement).value
  sizeDraft.value = raw
  const trimmed = raw.trim()
  const matched = findGptImage2Preset(trimmed)
  if (matched) selectedRatio.value = matched.aspectRatio
  emit('update:modelValue', trimmed || undefined)
}
</script>

<template>
  <div class="resolution-preset-box sm:col-span-2 lg:col-span-3">
    <div class="resolution-preset-header">
      <span class="text-sm font-medium">{{ t('models.settings.openai.customSize') }}</span>
      <span class="resolution-preset-summary">
        {{ activeSummary }}
        <span v-if="isExperimental" class="resolution-experimental-badge">
          {{ t('models.settings.openai.experimentalTag') }}
        </span>
      </span>
    </div>

    <div class="resolution-ratio-row" role="group" :aria-label="t('models.settings.openai.presetAspectRatio')">
      <span class="resolution-sub-label">{{ t('models.settings.openai.presetAspectRatio') }}</span>
      <div class="resolution-ratio-buttons">
        <button
          v-for="ratio in RESOLUTION_PRESET_ASPECT_RATIOS"
          :key="ratio"
          type="button"
          class="resolution-pill"
          :class="{ 'is-active': selectedRatio === ratio }"
          :aria-pressed="selectedRatio === ratio"
          @click="selectRatio(ratio)"
        >
          {{ ratio }}
        </button>
      </div>
    </div>

    <div class="resolution-slider-group">
      <input
        type="range"
        class="resolution-range"
        :class="{ 'is-custom': !isDefault && !matchedPreset }"
        min="0"
        max="4"
        step="1"
        :value="sliderValue"
        :aria-label="t('models.settings.openai.presetSliderLabel')"
        :aria-valuetext="sliderValueText"
        @input="onSliderInput"
      >
      <div class="resolution-tier-buttons" role="group" :aria-label="t('models.settings.openai.presetTierGroup')">
        <button
          type="button"
          class="resolution-tier-btn"
          :class="{ 'is-active': isDefault }"
          :aria-pressed="isDefault"
          @click="selectTier(null)"
        >
          <span>{{ t('models.settings.openai.presetDefaultShort') }}</span>
          <small>{{ t('models.settings.options.auto') }}</small>
        </button>
        <button
          v-for="tier in RESOLUTION_TIERS"
          :key="tier"
          type="button"
          class="resolution-tier-btn"
          :class="{ 'is-active': matchedPreset?.tier === tier && matchedPreset?.aspectRatio === selectedRatio }"
          :aria-pressed="matchedPreset?.tier === tier && matchedPreset?.aspectRatio === selectedRatio"
          :title="`${selectedRatio} · ${tier} (${ratioPresets[tier].width} × ${ratioPresets[tier].height} px)`"
          @click="selectTier(tier)"
        >
          <span>{{ tier }}</span>
          <small>{{ ratioPresets[tier].width }}×{{ ratioPresets[tier].height }}</small>
        </button>
      </div>
    </div>

    <label class="resolution-manual-field">
      <span class="resolution-sub-label">{{ t('models.settings.openai.manualSizeLabel') }}</span>
      <input
        :value="sizeDraft"
        class="setting-input"
        :placeholder="t('models.settings.openai.sizePlaceholder')"
        @input="onManualInput"
      >
      <span class="setting-help">{{ t('models.settings.openai.sizeHelp') }}</span>
      <span v-if="sizeError" class="setting-error">{{ t('models.settings.openai.sizeError', { model: props.modelLabel }) }}</span>
    </label>
  </div>
</template>

<style scoped>
.resolution-preset-box {
  display: flex;
  flex-direction: column;
  gap: 12px;
  border: 1px solid var(--ui-border, var(--workspace-border, #3a3730));
  border-radius: 0.5rem;
  padding: 0.75rem;
  background: var(--workspace-bg, var(--ui-bg, #1c1b19));
}
.resolution-preset-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.resolution-preset-summary {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  font-size: 0.75rem;
  color: var(--workspace-accent, #e8a271);
  font-weight: 500;
}
.resolution-experimental-badge {
  font-size: 0.6875rem;
  padding: 1px 6px;
  border-radius: 999px;
  border: 1px solid #8a634a;
  background: #403126;
  color: #f4c49e;
}
.resolution-sub-label {
  display: block;
  font-size: 0.75rem;
  color: var(--ui-text-muted, var(--workspace-muted, #aaa398));
  margin-bottom: 6px;
}
.resolution-ratio-buttons {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.resolution-pill {
  padding: 4px 10px;
  border-radius: 999px;
  border: 1px solid var(--ui-border-accented, var(--workspace-border, #554f43));
  background: var(--workspace-surface, #25231f);
  color: var(--ui-text, #ddd6ca);
  font-size: 0.75rem;
  line-height: 1.3;
  cursor: pointer;
  transition: border-color 0.15s, background-color 0.15s, color 0.15s;
}
.resolution-pill:hover {
  border-color: var(--workspace-accent, #e8a271);
}
.resolution-pill.is-active {
  background: #403126;
  border-color: var(--workspace-accent, #e8a271);
  color: #f4c49e;
  font-weight: 600;
}
.resolution-slider-group {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.resolution-range {
  width: 100%;
  accent-color: var(--workspace-accent, #e8a271);
  cursor: pointer;
}
.resolution-range.is-custom {
  opacity: 0.65;
}
.resolution-tier-buttons {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(76px, 1fr));
  gap: 6px;
}
.resolution-tier-btn {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  padding: 6px 4px;
  border-radius: 0.375rem;
  border: 1px solid var(--ui-border, var(--workspace-border, #3a3730));
  background: var(--workspace-surface, #25231f);
  color: var(--ui-text, #ddd6ca);
  cursor: pointer;
  min-width: 0;
  transition: border-color 0.15s, background-color 0.15s, color 0.15s;
}
.resolution-tier-btn:hover {
  border-color: var(--workspace-accent, #e8a271);
}
.resolution-tier-btn.is-active {
  background: #403126;
  border-color: var(--workspace-accent, #e8a271);
  color: #f4c49e;
}
.resolution-tier-btn > span {
  font-size: 0.75rem;
  font-weight: 600;
  line-height: 1.2;
}
.resolution-tier-btn > small {
  font-size: 0.625rem;
  line-height: 1.2;
  color: var(--ui-text-muted, var(--workspace-muted, #aaa398));
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.resolution-tier-btn.is-active > small {
  color: #f2dfc0;
}
.resolution-manual-field {
  display: block;
}
</style>
