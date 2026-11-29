<script setup lang="ts">
import GeminiCommonSettings from './GeminiCommonSettings.vue'
import ResolutionTierSlider from './ResolutionTierSlider.vue'
import {
  GEMINI_STANDARD_ASPECT_RATIOS,
  type Gemini3ProImageSettings,
} from '~~/schemas/image-generation'

const settings = defineModel<Gemini3ProImageSettings>({required: true})
const imageSizes = ['1K', '2K', '4K'] as const
const {t} = useI18n()

function setImageSize(value: string) {
  if ((imageSizes as readonly string[]).includes(value)) {
    settings.value = { ...settings.value, imageSize: value as Gemini3ProImageSettings['imageSize'] }
  }
}
</script>

<template>
  <div class="space-y-4">
    <div class="grid grid-cols-1 gap-4 sm:grid-cols-3">
      <ResolutionTierSlider
        :model-value="settings.imageSize"
        :options="imageSizes"
        :label="t('models.settings.gemini.imageSize')"
        :help="t('models.settings.gemini.imageSizeHelpPro')"
        @update:model-value="setImageSize"
      />
      <label class="text-sm font-medium">{{ t('models.settings.gemini.grounding') }}
        <select v-model="settings.grounding" class="setting-input">
          <option value="off">{{ t('models.settings.options.off') }}</option><option value="web">{{ t('models.settings.options.webSearch') }}</option>
        </select>
        <span class="setting-help">{{ t('models.settings.gemini.groundingHelpPro') }}</span>
      </label>
      <div class="rounded-lg border border-gray-200 p-3 dark:border-gray-700">
        <UCheckbox v-model="settings.includeThoughts" :label="t('models.settings.gemini.includeThoughts')" />
        <p class="setting-help">{{ t('models.settings.gemini.includeThoughtsHelpPro') }}</p>
      </div>
    </div>
    <GeminiCommonSettings v-model="settings" :aspect-ratios="GEMINI_STANDARD_ASPECT_RATIOS" />
  </div>
</template>
