<script lang="ts">
import type { ResolutionTierCode } from '~~/schemas/image-resolution-presets'

export type PrimaryAspectRatioOption = {
  value: string
  label: string
  supported: boolean
  group: 'common' | 'extra'
}

export type PrimaryQualityOption = {
  value: string
  label: string
}

export type PrimaryResolutionTierOption = {
  tier: ResolutionTierCode
  value?: string
  detail?: string
  supported: boolean
  unsupportedReason?: string
}
</script>

<script setup lang="ts">
const props = withDefaults(defineProps<{
  aspectRatioMode: 'selectable' | 'unsupported'
  aspectRatioValue?: string
  aspectRatioOptions?: readonly PrimaryAspectRatioOption[]
  allowAspectDefault?: boolean
  aspectUnsupportedLabel?: string
  supportsCustomDimensions?: boolean
  customActive?: boolean
  qualityOptions?: readonly PrimaryQualityOption[]
  qualityValue?: string
  qualityUnsupportedLabel?: string
  resolutionMode: 'selectable' | 'fixed' | 'unsupported'
  allowResolutionAuto?: boolean
  resolutionAutoActive?: boolean
  resolutionTiers: readonly PrimaryResolutionTierOption[]
  activeResolutionTier?: ResolutionTierCode | null
  resolutionSummary: string
  resolutionNote?: string
  experimental?: boolean
  disabled?: boolean
  hasAdvanced?: boolean
  advancedLabel?: string
}>(), {
  aspectRatioValue: '',
  aspectRatioOptions: () => [],
  allowAspectDefault: true,
  aspectUnsupportedLabel: '',
  supportsCustomDimensions: false,
  customActive: false,
  qualityOptions: () => [],
  qualityValue: '',
  qualityUnsupportedLabel: '',
  allowResolutionAuto: false,
  resolutionAutoActive: false,
  activeResolutionTier: null,
  resolutionNote: '',
  experimental: false,
  disabled: false,
  hasAdvanced: false,
  advancedLabel: '',
})

const emit = defineEmits<{
  'update:aspectRatio': [value: string]
  'update:quality': [value: string]
  'update:resolution': [tier: PrimaryResolutionTierOption | null]
}>()

const { t } = useI18n()

const commonAspectOptions = computed(() =>
  props.aspectRatioOptions.filter(option => option.group === 'common'),
)
const extraAspectOptions = computed(() =>
  props.aspectRatioOptions.filter(option => option.group === 'extra' && option.supported),
)
const aspectDisabled = computed(() => props.disabled || props.aspectRatioMode === 'unsupported')
const qualitySupported = computed(() => props.qualityOptions.length > 0)
const qualityDisabled = computed(() => props.disabled || !qualitySupported.value)

type SliderStep = { kind: 'auto' } | { kind: 'tier'; option: PrimaryResolutionTierOption }

const selectableSteps = computed<SliderStep[]>(() => {
  const steps: SliderStep[] = []
  if (props.allowResolutionAuto) steps.push({ kind: 'auto' })
  for (const option of props.resolutionTiers) {
    if (option.supported) steps.push({ kind: 'tier', option })
  }
  return steps
})

const sliderEnabled = computed(() =>
  !props.disabled
  && props.resolutionMode === 'selectable'
  && selectableSteps.value.length > 1,
)

const sliderMax = computed(() => Math.max(1, selectableSteps.value.length - 1))

const sliderValue = computed(() => {
  if (!selectableSteps.value.length) return 0
  if (props.resolutionAutoActive && props.allowResolutionAuto) return 0
  if (props.activeResolutionTier) {
    const index = selectableSteps.value.findIndex(
      step => step.kind === 'tier' && step.option.tier === props.activeResolutionTier,
    )
    if (index >= 0) return index
  }
  return 0
})

const hasUnsupportedTier = computed(() =>
  props.resolutionTiers.some(option => !option.supported),
)

const resolvedResolutionNote = computed(() => {
  if (props.resolutionNote) return props.resolutionNote
  if (props.resolutionMode === 'unsupported') {
    return t('models.settings.primary.resolutionUnsupportedNote')
  }
  if (props.resolutionMode === 'fixed' && props.activeResolutionTier) {
    return t('models.settings.primary.resolutionFixedNote', { tier: props.activeResolutionTier })
  }
  if (hasUnsupportedTier.value) {
    return t('models.settings.primary.greyedUnsupportedNote')
  }
  return ''
})

function onAspectChange(event: Event) {
  if (aspectDisabled.value) return
  const next = (event.target as HTMLSelectElement).value
  if (next === '' && props.allowAspectDefault) {
    emit('update:aspectRatio', '')
    return
  }
  if (next === '__custom__' && props.supportsCustomDimensions) {
    emit('update:aspectRatio', '__custom__')
    return
  }
  const matched = props.aspectRatioOptions.find(option => option.value === next && option.supported)
  if (matched) emit('update:aspectRatio', matched.value)
}

function onQualityChange(event: Event) {
  if (qualityDisabled.value) return
  const next = (event.target as HTMLSelectElement).value
  if (props.qualityOptions.some(option => option.value === next)) {
    emit('update:quality', next)
  }
}

function onSliderInput(event: Event) {
  if (!sliderEnabled.value) return
  const index = Number((event.target as HTMLInputElement).value)
  const step = selectableSteps.value[index]
  if (!step) return
  if (step.kind === 'auto') emit('update:resolution', null)
  else emit('update:resolution', step.option)
}

function onAutoClick() {
  if (props.disabled || !props.allowResolutionAuto) return
  emit('update:resolution', null)
}

function onTierClick(option: PrimaryResolutionTierOption) {
  if (props.disabled || !option.supported || props.resolutionMode !== 'selectable') return
  emit('update:resolution', option)
}
</script>

<template>
  <div class="primary-controls-root">
    <div class="primary-controls-card">
      <div class="primary-select-row">
        <label class="primary-field" :class="{ 'is-disabled': aspectDisabled }">
          <span class="primary-field-head">
            <span class="primary-field-label">{{ t('models.settings.primary.aspectRatio') }}</span>
            <span
              v-if="aspectRatioMode === 'unsupported'"
              class="primary-status-pill is-muted"
            >{{ t('models.settings.primary.unsupportedShort') }}</span>
          </span>
          <select
            class="setting-input primary-select"
            :value="aspectRatioMode === 'unsupported' ? '' : (customActive ? '__custom__' : aspectRatioValue)"
            :disabled="aspectDisabled"
            :aria-label="t('models.settings.primary.aspectRatio')"
            @change="onAspectChange"
          >
            <template v-if="aspectRatioMode === 'unsupported'">
              <option value="">{{ aspectUnsupportedLabel || t('models.settings.primary.aspectUnsupported') }}</option>
            </template>
            <template v-else>
              <option v-if="allowAspectDefault" value="">{{ t('models.settings.modelDefault') }}</option>
              <optgroup :label="t('models.settings.primary.commonRatios')">
                <option
                  v-for="option in commonAspectOptions"
                  :key="option.value"
                  :value="option.value"
                  :disabled="!option.supported"
                >
                  {{ option.supported ? option.label : `${option.label} — ${t('models.settings.primary.unsupportedShort')}` }}
                </option>
              </optgroup>
              <optgroup v-if="extraAspectOptions.length" :label="t('models.settings.primary.moreRatios')">
                <option
                  v-for="option in extraAspectOptions"
                  :key="option.value"
                  :value="option.value"
                >
                  {{ option.label }}
                </option>
              </optgroup>
              <option v-if="supportsCustomDimensions" value="__custom__">
                {{ t('models.settings.primary.customOption') }}
              </option>
            </template>
          </select>
        </label>

        <label class="primary-field" :class="{ 'is-disabled': qualityDisabled }">
          <span class="primary-field-head">
            <span class="primary-field-label">{{ t('models.settings.primary.quality') }}</span>
            <span
              v-if="!qualitySupported"
              class="primary-status-pill is-muted"
            >{{ t('models.settings.primary.unsupportedShort') }}</span>
          </span>
          <select
            class="setting-input primary-select"
            :value="qualitySupported ? qualityValue : ''"
            :disabled="qualityDisabled"
            :aria-label="t('models.settings.primary.quality')"
            @change="onQualityChange"
          >
            <template v-if="!qualitySupported">
              <option value="">{{ qualityUnsupportedLabel || t('models.settings.primary.qualityUnsupported') }}</option>
            </template>
            <template v-else>
              <option v-for="option in qualityOptions" :key="option.value" :value="option.value">
                {{ option.label }}
              </option>
            </template>
          </select>
        </label>
      </div>

      <div class="primary-resolution">
        <div class="primary-resolution-header">
          <span class="primary-field-head">
            <span class="primary-field-label">{{ t('models.settings.primary.resolution') }}</span>
            <span v-if="resolutionMode === 'fixed'" class="primary-status-pill">
              {{ t('models.settings.primary.fixedTag') }}
            </span>
            <span v-else-if="resolutionMode === 'unsupported'" class="primary-status-pill is-muted">
              {{ t('models.settings.primary.unsupportedShort') }}
            </span>
          </span>
          <span class="primary-summary">
            <span>{{ resolutionSummary }}</span>
            <span v-if="experimental" class="primary-experimental-badge">
              {{ t('models.settings.openai.experimentalTag') }}
            </span>
          </span>
        </div>

        <input
          type="range"
          class="primary-range"
          :class="{ 'is-inactive': !sliderEnabled || customActive }"
          min="0"
          :max="sliderMax"
          step="1"
          :value="sliderValue"
          :disabled="!sliderEnabled"
          :aria-label="t('models.settings.primary.resolutionSliderAria')"
          :aria-valuetext="resolutionSummary"
          @input="onSliderInput"
        >

        <div class="primary-tier-buttons" role="group" :aria-label="t('models.settings.primary.resolutionGroupAria')">
          <button
            v-if="allowResolutionAuto"
            type="button"
            class="primary-tier-btn"
            data-tier="auto"
            :class="{ 'is-active': resolutionAutoActive }"
            :disabled="disabled"
            :aria-pressed="resolutionAutoActive"
            @click="onAutoClick"
          >
            <span>{{ t('models.settings.openai.presetDefaultShort') }}</span>
            <small>{{ t('models.settings.options.auto') }}</small>
          </button>
          <button
            v-for="item in resolutionTiers"
            :key="item.tier"
            type="button"
            class="primary-tier-btn"
            :data-tier="item.tier"
            :data-supported="item.supported ? 'true' : 'false'"
            :class="{
              'is-active': item.supported && !resolutionAutoActive && !customActive && activeResolutionTier === item.tier,
              'is-unsupported': !item.supported,
              'is-fixed': item.supported && resolutionMode === 'fixed',
            }"
            :disabled="disabled || !item.supported || resolutionMode !== 'selectable'"
            :aria-pressed="item.supported && !resolutionAutoActive && !customActive && activeResolutionTier === item.tier"
            :title="item.supported
              ? (item.detail ? `${item.tier} (${item.detail})` : item.tier)
              : (item.unsupportedReason || t('models.settings.primary.tierUnsupportedTitle', { tier: item.tier }))"
            @click="onTierClick(item)"
          >
            <span>{{ item.tier }}</span>
            <small v-if="item.supported && item.detail">{{ item.detail }}</small>
            <small v-else-if="!item.supported" class="primary-tier-na">{{ t('models.settings.primary.naShort') }}</small>
          </button>
        </div>

        <p v-if="resolvedResolutionNote" class="primary-help">{{ resolvedResolutionNote }}</p>
      </div>

      <div v-if="supportsCustomDimensions && customActive" class="primary-custom-slot">
        <slot name="custom" />
      </div>

      <div v-if="$slots.notice" class="primary-notice-slot">
        <slot name="notice" />
      </div>
    </div>

    <details v-if="hasAdvanced" class="model-advanced-settings">
      <summary class="model-advanced-summary">
        <span>{{ advancedLabel || t('models.settings.primary.advancedSettings') }}</span>
        <span class="model-advanced-chevron" aria-hidden="true">▾</span>
      </summary>
      <div class="model-advanced-body">
        <slot name="advanced" />
      </div>
    </details>
  </div>
</template>

<style scoped>
.primary-controls-root {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.primary-controls-card {
  display: flex;
  flex-direction: column;
  gap: 12px;
  border: 1px solid var(--ui-border, var(--workspace-border, #3a3730));
  border-radius: 0.5rem;
  padding: 0.75rem;
  background: var(--workspace-bg, var(--ui-bg, #1c1b19));
}
.primary-select-row {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
@media (max-width: 320px) {
  .primary-select-row {
    grid-template-columns: 1fr;
  }
}
.primary-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}
.primary-field.is-disabled {
  opacity: 0.62;
}
.primary-field-head {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
  min-width: 0;
}
.primary-field-label {
  font-size: 0.75rem;
  font-weight: 600;
  color: var(--ui-text, var(--workspace-text, #f0ebe3));
}
.primary-select {
  margin-top: 2px;
  font-size: 0.75rem;
}
.primary-select:disabled {
  cursor: not-allowed;
  opacity: 0.75;
}
.primary-status-pill {
  font-size: 0.625rem;
  font-weight: 500;
  line-height: 1.3;
  padding: 1px 6px;
  border-radius: 999px;
  border: 1px solid var(--ui-border-accented, var(--workspace-border, #554f43));
  background: var(--workspace-surface, #25231f);
  color: var(--workspace-accent, #e8a271);
  white-space: nowrap;
}
.primary-status-pill.is-muted {
  color: var(--ui-text-muted, var(--workspace-muted, #9a9387));
}
.primary-resolution {
  display: flex;
  flex-direction: column;
  gap: 7px;
}
.primary-resolution-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.primary-summary {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
  font-size: 0.75rem;
  font-weight: 500;
  color: var(--workspace-accent, #e8a271);
}
.primary-experimental-badge {
  font-size: 0.625rem;
  padding: 1px 6px;
  border-radius: 999px;
  border: 1px solid #8a634a;
  background: #403126;
  color: #f4c49e;
}
.primary-range {
  width: 100%;
  accent-color: var(--workspace-accent, #e8a271);
  cursor: pointer;
}
.primary-range.is-inactive {
  opacity: 0.4;
  cursor: not-allowed;
}
.primary-tier-buttons {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(54px, 1fr));
  gap: 5px;
}
.primary-tier-btn {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 1px;
  padding: 6px 4px;
  border-radius: 0.375rem;
  border: 1px solid var(--ui-border, var(--workspace-border, #3a3730));
  background: var(--workspace-surface, #25231f);
  color: var(--ui-text, var(--workspace-text, #ddd6ca));
  cursor: pointer;
  min-width: 0;
  transition: border-color 0.15s, background-color 0.15s, color 0.15s, opacity 0.15s;
}
.primary-tier-btn:hover:not(:disabled) {
  border-color: var(--workspace-accent, #e8a271);
}
.primary-tier-btn.is-active {
  background: #403126;
  border-color: var(--workspace-accent, #e8a271);
  color: #f4c49e;
}
.primary-tier-btn.is-fixed.is-active {
  cursor: default;
  opacity: 0.92;
}
.primary-tier-btn.is-unsupported {
  opacity: 0.36;
  border-style: dashed;
  background: transparent;
  color: var(--ui-text-muted, var(--workspace-muted, #8c857a));
  cursor: not-allowed;
}
.primary-tier-btn > span {
  font-size: 0.75rem;
  font-weight: 600;
  line-height: 1.2;
}
.primary-tier-btn > small {
  font-size: 0.625rem;
  line-height: 1.15;
  color: var(--ui-text-muted, var(--workspace-muted, #aaa398));
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.primary-tier-btn.is-active > small {
  color: #f2dfc0;
}
.primary-tier-na {
  opacity: 0.75;
}
.primary-help {
  margin: 0;
  font-size: 0.6875rem;
  line-height: 1.45;
  color: var(--ui-text-muted, var(--workspace-muted, #9a9387));
}
.primary-custom-slot {
  padding-top: 8px;
  border-top: 1px dashed var(--ui-border, var(--workspace-border, #3a3730));
}
.primary-notice-slot {
  font-size: 0.75rem;
  line-height: 1.5;
  color: var(--ui-text-muted, var(--workspace-muted, #aaa398));
}
.model-advanced-settings {
  border: 1px solid var(--ui-border, var(--workspace-border, #3a3730));
  border-radius: 0.5rem;
  background: var(--workspace-surface, transparent);
}
.model-advanced-summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 12px;
  cursor: pointer;
  list-style: none;
  font-size: 0.75rem;
  font-weight: 600;
  color: var(--ui-text-muted, var(--workspace-muted, #b5aea2));
}
.model-advanced-summary::-webkit-details-marker {
  display: none;
}
.model-advanced-chevron {
  transition: transform 0.15s ease;
}
.model-advanced-settings[open] .model-advanced-chevron {
  transform: rotate(180deg);
}
.model-advanced-body {
  padding: 4px 12px 12px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
</style>
