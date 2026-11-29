<script setup lang="ts">
import GeminiCommonSettings from './GeminiCommonSettings.vue'
import ModelPrimaryControls, {
  type PrimaryResolutionTierOption,
} from './ModelPrimaryControls.vue'
import {
  GEMINI_ALL_ASPECT_RATIOS,
  type Gemini31FlashImageSettings,
  type GeminiAspectRatio,
} from '~~/schemas/image-generation'
import { buildPrimaryAspectOptions } from '~~/schemas/image-resolution-presets'

const settings = defineModel<Gemini31FlashImageSettings>({required: true})
const {t} = useI18n()

const aspectRatioOptions = computed(() =>
  buildPrimaryAspectOptions(GEMINI_ALL_ASPECT_RATIOS),
)

const resolutionTiers: readonly PrimaryResolutionTierOption[] = [
  { tier: '512', value: '512', supported: true },
  { tier: '1K', value: '1K', supported: true },
  { tier: '2K', value: '2K', supported: true },
  { tier: '3K', supported: false },
  { tier: '4K', value: '4K', supported: true },
]

const resolutionSummary = computed(() =>
  settings.value.aspectRatio
    ? `${settings.value.aspectRatio} · ${settings.value.imageSize}`
    : `${t('models.settings.modelDefault')} · ${settings.value.imageSize}`,
)

function setAspectRatio(value: string) {
  if (value === '') {
    settings.value = { ...settings.value, aspectRatio: undefined }
    return
  }
  if ((GEMINI_ALL_ASPECT_RATIOS as readonly string[]).includes(value)) {
    settings.value = { ...settings.value, aspectRatio: value as GeminiAspectRatio }
  }
}

function setResolution(option: PrimaryResolutionTierOption | null) {
  if (!option || !option.supported || !option.value) return
  if (['512', '1K', '2K', '4K'].includes(option.value)) {
    settings.value = { ...settings.value, imageSize: option.value as Gemini31FlashImageSettings['imageSize'] }
  }
}
</script>

<template>
  <ModelPrimaryControls
    aspect-ratio-mode="selectable"
    :aspect-ratio-value="settings.aspectRatio ?? ''"
    :aspect-ratio-options="aspectRatioOptions"
    :allow-aspect-default="true"
    resolution-mode="selectable"
    :resolution-tiers="resolutionTiers"
    :active-resolution-tier="settings.imageSize"
    :resolution-summary="resolutionSummary"
    :has-advanced="true"
    @update:aspect-ratio="setAspectRatio"
    @update:resolution="setResolution"
  >
    <template #advanced>
      <div class="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <label class="text-sm font-medium">{{ t('models.settings.gemini.thinkingLevel') }}
          <select v-model="settings.thinkingLevel" class="setting-input">
            <option value="minimal">{{ t('models.settings.options.minimal') }}</option>
            <option value="high">{{ t('models.settings.options.high') }}</option>
          </select>
          <span class="setting-help">{{ t('models.settings.gemini.thinkingHelp31') }}</span>
        </label>
        <label class="text-sm font-medium">{{ t('models.settings.gemini.grounding') }}
          <select v-model="settings.grounding" class="setting-input">
            <option value="off">{{ t('models.settings.options.off') }}</option>
            <option value="web">{{ t('models.settings.options.webSearch') }}</option>
            <option value="images">{{ t('models.settings.options.imageSearch') }}</option>
            <option value="web-and-images">{{ t('models.settings.options.webAndImageSearch') }}</option>
          </select>
          <span class="setting-help">{{ t('models.settings.gemini.groundingHelp31') }}</span>
        </label>
        <div class="rounded-lg border border-gray-200 p-3 dark:border-gray-700">
          <UCheckbox v-model="settings.includeThoughts" :label="t('models.settings.gemini.includeThoughts')" />
          <p class="setting-help">{{ t('models.settings.gemini.includeThoughtsHelp') }}</p>
        </div>
      </div>
      <GeminiCommonSettings v-model="settings" />
    </template>
  </ModelPrimaryControls>
</template>
