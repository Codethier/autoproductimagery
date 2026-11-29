<script setup lang="ts">
import ModelPrimaryControls, {
  type PrimaryResolutionTierOption,
} from './ModelPrimaryControls.vue'
import {
  CATALOG_IMAGE_DEFINITIONS, CatalogImageSettingsSchema,
  type CatalogImageSettings, type CatalogImageControl,
} from '~~/schemas/catalog-image-models'
import {
  FLUX_11_RATIO_PRESETS,
  FLUX_2_RATIO_PRESETS,
  RESOLUTION_TIERS,
  buildPrimaryAspectOptions,
  findFixedSizePreset,
  normalizeResolutionTier,
  type FixedSizeRatioMap,
  type ResolutionTier,
} from '~~/schemas/image-resolution-presets'
import {imageControlHelp} from '~~/schemas/image-model-guidance'
import {createModelText} from '../../utils/modelText'

const settings = defineModel<CatalogImageSettings>({required: true})
const i18n = useI18n()
const {t} = i18n
// Curated English control labels and help come from shared schemas.
const {modelText} = createModelText(i18n)
const definition = computed(() => CATALOG_IMAGE_DEFINITIONS[settings.value.kind])
const primary = computed(() => definition.value.primaryControls)
const invalid = ref(false)

function valueFor(key: CatalogImageControl['key']) {
  const value: unknown = Reflect.get(settings.value, key)
  return typeof value === 'string' || typeof value === 'number' ? value : ''
}
function checkedFor(key: CatalogImageControl['key']) {
  return Reflect.get(settings.value, key) === true
}
function applyKeyValue(key: CatalogImageControl['key'], value: unknown) {
  const parsed = CatalogImageSettingsSchema.safeParse({...settings.value, [key]: value})
  invalid.value = !parsed.success
  if (parsed.success) settings.value = parsed.data
}
function update(control: CatalogImageControl, event: Event) {
  const input = event.target as HTMLInputElement
  const value = control.type === 'checkbox' ? input.checked
    : input.value === '' && control.optional ? undefined
    : control.type === 'number' ? Number(input.value) : input.value
  applyKeyValue(control.key, value)
}

const fixedSizeMap = computed<FixedSizeRatioMap | null>(() => {
  if (primary.value.aspectRatioMode !== 'fixed-sizes') return null
  return settings.value.kind === 'bfl/flux-pro-1.1' ? FLUX_11_RATIO_PRESETS : FLUX_2_RATIO_PRESETS
})

const matchedFixed = computed(() => {
  if (!fixedSizeMap.value) return undefined
  const raw = valueFor('size')
  return findFixedSizePreset(fixedSizeMap.value, typeof raw === 'string' ? raw : undefined)
})

const aspectRatioOptions = computed(() => {
  if (primary.value.aspectRatioMode === 'unsupported') return []
  if (primary.value.aspectRatioMode === 'fixed-sizes' && fixedSizeMap.value) {
    const map = fixedSizeMap.value
    return buildPrimaryAspectOptions(primary.value.supportedAspectRatios, {
      extraSizeOptions: primary.value.extraSizeOptions,
      labelForRatio: (ratio) => {
        const entry = map[ratio]
        if (!entry) return ratio
        const sizes = Object.values(entry).map(size => size!.replace('x', '×'))
        return `${ratio} (${sizes.join(' / ')})`
      },
    })
  }
  return buildPrimaryAspectOptions(primary.value.supportedAspectRatios)
})

const aspectRatioValue = computed(() => {
  if (primary.value.aspectRatioMode === 'aspect-ratio') {
    return String(valueFor('aspectRatio'))
  }
  if (primary.value.aspectRatioMode === 'fixed-sizes') {
    return matchedFixed.value?.aspectRatio ?? ''
  }
  return ''
})

const aspectUnsupportedLabel = computed(() =>
  definition.value.requiresMask ? t('models.settings.primary.matchesSource') : '',
)

const resolutionControl = computed(() =>
  definition.value.controls.find(control => control.key === 'resolution'),
)

const allowResolutionAuto = computed(() =>
  primary.value.aspectRatioMode === 'fixed-sizes' && primary.value.resolutionMode === 'selectable',
)

const resolutionAutoActive = computed(() =>
  allowResolutionAuto.value && !matchedFixed.value,
)

const activeResolutionTier = computed(() => {
  if (resolutionControl.value) {
    return normalizeResolutionTier(String(valueFor('resolution'))) ?? null
  }
  if (primary.value.aspectRatioMode === 'fixed-sizes') {
    if (primary.value.resolutionMode === 'fixed') return '1K'
    return matchedFixed.value?.tier ?? null
  }
  return null
})

const resolutionTiers = computed<PrimaryResolutionTierOption[]>(() => {
  if (resolutionControl.value?.options?.length) {
    const optionMap = new Map<string, string>()
    for (const option of resolutionControl.value.options) {
      const normalized = normalizeResolutionTier(option)
      if (normalized) optionMap.set(normalized, option)
    }
    return RESOLUTION_TIERS.map((tier) => {
      const exact = optionMap.get(tier)
      return {
        tier,
        value: exact,
        supported: exact !== undefined,
      }
    })
  }
  if (primary.value.aspectRatioMode === 'fixed-sizes' && fixedSizeMap.value) {
    const previewRatio = matchedFixed.value?.aspectRatio ?? '1:1'
    const entry = fixedSizeMap.value[previewRatio]
    return RESOLUTION_TIERS.map((tier) => {
      const exactSize = entry?.[tier]
      return {
        tier,
        value: exactSize,
        detail: exactSize ? exactSize.replace('x', '×') : undefined,
        supported: Boolean(exactSize),
        unsupportedReason: !exactSize && tier === '2K' && primary.value.supportedResolutionTiers.includes('2K')
          ? t('models.settings.primary.flux2SquareOnly2K')
          : undefined,
      }
    })
  }
  return RESOLUTION_TIERS.map(tier => ({
    tier,
    supported: false,
  }))
})

const resolutionSummary = computed(() => {
  if (primary.value.aspectRatioMode === 'fixed-sizes') {
    if (matchedFixed.value) {
      const ratioPart = matchedFixed.value.aspectRatio.includes('x')
        ? matchedFixed.value.size.replace('x', ' × ') + ' px'
        : `${matchedFixed.value.aspectRatio} · ${matchedFixed.value.tier} · ${matchedFixed.value.size.replace('x', ' × ')} px`
      return ratioPart
    }
    return primary.value.resolutionMode === 'fixed'
      ? `${t('models.settings.modelDefault')} · 1K`
      : t('models.settings.modelDefault')
  }
  if (resolutionControl.value && activeResolutionTier.value) {
    const ratio = aspectRatioValue.value
    return ratio
      ? `${ratio} · ${activeResolutionTier.value}`
      : activeResolutionTier.value
  }
  if (primary.value.aspectRatioMode === 'aspect-ratio') {
    const ratio = aspectRatioValue.value
    return ratio
      ? `${ratio} · ${t('models.settings.modelDefault')}`
      : t('models.settings.modelDefault')
  }
  return definition.value.requiresMask
    ? t('models.settings.primary.matchesSource')
    : t('models.settings.modelDefault')
})

const resolutionNote = computed(() => {
  if (definition.value.requiresMask) {
    return t('models.settings.primary.matchesSourceNote')
  }
  if (
    primary.value.aspectRatioMode === 'fixed-sizes'
    && primary.value.supportedResolutionTiers.includes('2K')
    && matchedFixed.value
    && matchedFixed.value.aspectRatio !== '1:1'
  ) {
    return t('models.settings.primary.flux2SquareOnly2K')
  }
  return ''
})

const advancedControls = computed(() =>
  definition.value.controls.filter(
    control => control.key !== 'aspectRatio' && control.key !== 'size' && control.key !== 'resolution',
  ),
)

function onAspectRatioChange(value: string) {
  if (primary.value.aspectRatioMode === 'aspect-ratio') {
    applyKeyValue('aspectRatio', value === '' ? undefined : value)
    return
  }
  if (primary.value.aspectRatioMode === 'fixed-sizes' && fixedSizeMap.value) {
    if (value === '') {
      applyKeyValue('size', undefined)
      return
    }
    const entry = fixedSizeMap.value[value]
    if (!entry) return
    const preferredTier: ResolutionTier = matchedFixed.value?.tier ?? '1K'
    const nextSize = entry[preferredTier] ?? entry['1K'] ?? Object.values(entry)[0]
    if (nextSize) applyKeyValue('size', nextSize)
  }
}

function onResolutionChange(option: PrimaryResolutionTierOption | null) {
  if (primary.value.aspectRatioMode === 'fixed-sizes') {
    applyKeyValue('size', option?.value ?? undefined)
    return
  }
  if (resolutionControl.value && option?.value) {
    applyKeyValue('resolution', option.value)
  }
}

watch(() => settings.value.kind, () => { invalid.value = false }, {flush: 'sync'})
</script>

<template>
  <div class="space-y-3">
    <ModelPrimaryControls
      :aspect-ratio-mode="primary.aspectRatioMode === 'unsupported' ? 'unsupported' : 'selectable'"
      :aspect-ratio-value="aspectRatioValue"
      :aspect-ratio-options="aspectRatioOptions"
      :allow-aspect-default="true"
      :aspect-unsupported-label="aspectUnsupportedLabel"
      :resolution-mode="primary.resolutionMode"
      :allow-resolution-auto="allowResolutionAuto"
      :resolution-auto-active="resolutionAutoActive"
      :resolution-tiers="resolutionTiers"
      :active-resolution-tier="activeResolutionTier"
      :resolution-summary="resolutionSummary"
      :resolution-note="resolutionNote"
      :has-advanced="advancedControls.length > 0"
      @update:aspect-ratio="onAspectRatioChange"
      @update:resolution="onResolutionChange"
    >
      <template v-if="!definition.controls.length" #notice>
        <p class="text-xs text-gray-500 dark:text-gray-400">{{ t('models.settings.catalog.noControls') }}</p>
      </template>
      <template #advanced>
        <div class="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <label v-for="control in advancedControls" :key="`${settings.kind}:${control.key}`" class="text-sm font-medium">
            {{ modelText(control.label) }}
            <select v-if="control.type === 'select'" class="setting-input" :value="valueFor(control.key)" @change="update(control, $event)">
              <option v-if="control.optional" value="">{{ t('models.settings.modelDefault') }}</option>
              <option v-for="option in control.options" :key="option" :value="option">{{ option }}</option>
            </select>
            <input v-else-if="control.type === 'checkbox'" type="checkbox" class="ml-2" :checked="checkedFor(control.key)" @change="update(control, $event)">
            <input v-else class="setting-input" type="number" :min="control.min" :max="control.max" :step="control.step"
                   :placeholder="control.optional ? t('models.settings.modelDefault') : undefined" :value="valueFor(control.key)" @change="update(control, $event)">
            <span v-if="imageControlHelp(settings.kind, control.key)" class="setting-help">{{ modelText(imageControlHelp(settings.kind, control.key)) }}</span>
          </label>
        </div>
      </template>
    </ModelPrimaryControls>
    <p v-if="invalid" role="alert" class="text-sm text-red-600">{{ t('models.settings.catalog.invalidValue') }}</p>
  </div>
</template>
