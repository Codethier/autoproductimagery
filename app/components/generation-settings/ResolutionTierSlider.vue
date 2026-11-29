<script setup lang="ts">
const props = defineProps<{
  modelValue: string
  options: readonly string[]
  label: string
  help: string
}>()

const emit = defineEmits<{
  'update:modelValue': [value: string]
}>()

const activeIndex = computed(() => {
  const idx = props.options.indexOf(props.modelValue)
  return idx >= 0 ? idx : 0
})

function onSliderInput(event: Event) {
  const index = Number((event.target as HTMLInputElement).value)
  const chosen = props.options[index]
  if (chosen !== undefined) emit('update:modelValue', chosen)
}
</script>

<template>
  <div class="tier-slider-field">
    <div class="tier-slider-header">
      <span class="text-sm font-medium">{{ props.label }}</span>
      <span class="tier-slider-value">{{ props.modelValue }}</span>
    </div>
    <input
      type="range"
      class="tier-slider-range"
      min="0"
      :max="Math.max(0, props.options.length - 1)"
      step="1"
      :value="activeIndex"
      :aria-label="props.label"
      :aria-valuetext="props.modelValue"
      @input="onSliderInput"
    >
    <div class="tier-slider-buttons" role="group" :aria-label="props.label">
      <button
        v-for="option in props.options"
        :key="option"
        type="button"
        class="tier-slider-btn"
        :class="{ 'is-active': props.modelValue === option }"
        :aria-pressed="props.modelValue === option"
        @click="emit('update:modelValue', option)"
      >
        {{ option }}
      </button>
    </div>
    <span class="setting-help">{{ props.help }}</span>
  </div>
</template>

<style scoped>
.tier-slider-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.tier-slider-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.tier-slider-value {
  font-size: 0.75rem;
  font-weight: 600;
  color: var(--workspace-accent, #e8a271);
}
.tier-slider-range {
  width: 100%;
  accent-color: var(--workspace-accent, #e8a271);
  cursor: pointer;
}
.tier-slider-buttons {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(46px, 1fr));
  gap: 5px;
}
.tier-slider-btn {
  padding: 5px 6px;
  border-radius: 0.375rem;
  border: 1px solid var(--ui-border, var(--workspace-border, #3a3730));
  background: var(--workspace-surface, #25231f);
  color: var(--ui-text, #ddd6ca);
  font-size: 0.75rem;
  font-weight: 500;
  cursor: pointer;
  transition: border-color 0.15s, background-color 0.15s, color 0.15s;
}
.tier-slider-btn:hover {
  border-color: var(--workspace-accent, #e8a271);
}
.tier-slider-btn.is-active {
  background: #403126;
  border-color: var(--workspace-accent, #e8a271);
  color: #f4c49e;
  font-weight: 600;
}
</style>
