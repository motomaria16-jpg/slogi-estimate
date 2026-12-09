<script setup lang="ts">
defineProps<{
  field: { label: string; type: string; step?: string; options?: Array<{ value: string; label: string }> }
  value?: string | number | boolean | null
  disabled?: boolean
}>()
defineEmits<{ change: [event: Event] }>()
</script>

<template>
  <label :class="{ 'repair-editor-field--check': field.type === 'checkbox' }" class="repair-editor-field">
    <span>{{ field.label }}</span>
    <select v-if="field.type === 'select'" :value="value ?? ''" :disabled="disabled" @change="$emit('change', $event)">
      <option v-for="option in field.options" :key="option.value" :value="option.value">{{ option.label }}</option>
    </select>
    <input
      v-else-if="field.type === 'checkbox'"
      type="checkbox"
      :checked="Boolean(value)"
      :disabled="disabled"
      @change="$emit('change', $event)"
    />
    <input
      v-else
      :value="value ?? ''"
      :type="field.type"
      :disabled="disabled"
      :min="field.type === 'number' ? 0 : undefined"
      :step="field.type === 'number' ? field.step || '0.01' : undefined"
      @change="$emit('change', $event)"
    />
  </label>
</template>

<style scoped>
.repair-editor-field { display: grid; min-width: 0; gap: 4px; }
.repair-editor-field > span { color: var(--muted); font-size: 13px; }
.repair-editor-field input:not([type='checkbox']), .repair-editor-field select {
  width: 100%; min-width: 0; min-height: 38px; padding: 6px 9px;
  border: 1px solid var(--line); border-radius: 8px; background: #fff; color: var(--ink); font: inherit;
}
.repair-editor-field--check {
  display: flex; flex-direction: row-reverse; justify-content: flex-end; align-items: center;
  align-self: end; gap: 7px; min-height: 38px; padding: 4px 8px;
}
.repair-editor-field--check input { flex: 0 0 auto; width: 16px; height: 16px; margin: 0; accent-color: var(--green); }
</style>
