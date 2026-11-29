<script setup lang="ts">
import GeminiCommonSettings from './GeminiCommonSettings.vue'
import ModelPrimaryControls, {
  type PrimaryResolutionTierOption,
} from './ModelPrimaryControls.vue'
import {
  GEMINI_ALL_ASPECT_RATIOS,
  type Gemini31FlashLiteImageSettings,
  type GeminiAspectRatio,
} from '~~/schemas/image-generation'
import { buildPrimaryAspectOptions } from '~~/schemas/image-resolution-presets'

const settings = defineModel<Gemini31FlashLiteImageSettings>({required: true})
const {t} = useI18n()

const aspectRatioOptions = computed(() =>
  buildPrimaryAspectOptions(GEMINI_ALL_ASPECT_RATIOS),
)

const resolutionTiers: readonly PrimaryResolutionTierOption[] = [
  { tier: '1K', value: '1K', supported: true },
  { tier: '2K', supported: false },
  { tier: '3K', supported: false },
  { tier: '4K', supported: false },
]

const resolutionSummary = computed(() =>
  settings.value.aspectRatio
    ? `${settings.value.aspectRatio} · 1K`
    : `${t('models.settings.modelDefault')} · 1K`,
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
</script>

<template>
  <ModelPrimaryControls
    aspect-ratio-mode="selectable"
    :aspect-ratio-value="settings.aspectRatio ?? ''"
    :aspect-ratio-options="aspectRatioOptions"
    :allow-aspect-default="true"
    resolution-mode="fixed"
    :resolution-tiers="resolutionTiers"
    active-resolution-tier="1K"
    :resolution-summary="resolutionSummary"
    :has-advanced="true"
    @update:aspect-ratio="setAspectRatio"
  >
    <template #advanced>
      <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <label class="text-sm font-medium">{{ t('models.settings.gemini.thinkingLevel') }}
          <select v-model="settings.thinkingLevel" class="setting-input">
            <option value="minimal">{{ t('models.settings.options.minimal') }}</option>
            <option value="high">{{ t('models.settings.options.high') }}</option>
          </select>
          <span class="setting-help">{{ t('models.settings.gemini.thinkingHelpLite') }}</span>
        </label>
        <div class="rounded-lg border border-gray-200 p-3 dark:border-gray-700">
          <UCheckbox v-model="settings.includeThoughts" :label="t('models.settings.gemini.includeThoughts')" />
          <p class="setting-help">{{ t('models.settings.gemini.groundingUnavailableLite') }}</p>
        </div>
      </div>
      <GeminiCommonSettings v-model="settings" :max-output-tokens="4096" />
    </template>
  </ModelPrimaryControls>
</template>
