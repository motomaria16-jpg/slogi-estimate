<script setup lang="ts">
import { projectCard } from '~/utils/format'

const { projectId, closeRejection } = usePropertyRejection()
const { state: propertyModal, close: closeProperty } = usePropertyModal()
const { projects } = useProjects()
const { api } = useSlogiRuntime()
const { show } = useToast()
const dialog = ref<HTMLDialogElement | null>(null)
const reasonInput = ref<HTMLTextAreaElement | null>(null)
const reason = ref('')
const error = ref('')
const busy = ref(false)

const address = computed(() => {
  const project = projects.value.find(item => String(item.id) === projectId.value)
  return String(project?.address || projectCard(project).address || '')
    .replace(/^Россия\s*,\s*/iu, '').trim() || 'Адрес не указан'
})

watch(projectId, async (id) => {
  if (!id) {
    dialog.value?.close()
    return
  }
  reason.value = ''
  error.value = ''
  await nextTick()
  if (!dialog.value || projectId.value !== id) return
  if (!dialog.value.open) dialog.value.showModal()
  reasonInput.value?.focus()
})

function cancel() {
  if (!busy.value) closeRejection()
}

function onClose() {
  if (projectId.value && !dialog.value?.open) cancel()
}

async function submit() {
  const id = projectId.value
  const explanation = reason.value.trim()
  if (!id || !explanation || busy.value) return
  error.value = ''
  busy.value = true
  try {
    const service = api()?.phase0?.phase0Service
    if (!service?.archiveProject) throw new Error('Не удалось открыть архив. Обновите страницу и повторите попытку.')
    await service.archiveProject(id, explanation)
    if (propertyModal.value.open && propertyModal.value.projectId === id) closeProperty()
    closeRejection()
    show('Отказ сохранён. Помещение перемещено в архив.')
  } catch (failure) {
    error.value = failure instanceof Error ? failure.message : 'Не удалось сохранить отказ.'
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <dialog ref="dialog" class="rejection-dialog" aria-labelledby="property-rejection-title" aria-describedby="property-rejection-address" @cancel.prevent="cancel" @close="onClose">
    <form v-if="projectId" class="rejection-form" @submit.prevent="submit">
      <header>
        <h2 id="property-rejection-title">Отказ от помещения</h2>
        <p id="property-rejection-address">{{ address }}</p>
      </header>
      <label class="stacked-field">
        <span>Причина отказа</span>
        <textarea ref="reasonInput" v-model="reason" rows="4" required :disabled="busy" @input="error = ''" />
      </label>
      <p v-if="error" class="rejection-error" role="alert">{{ error }}</p>
      <footer>
        <button class="button" type="button" :disabled="busy" @click="cancel">Отменить</button>
        <button class="button danger" type="submit" :disabled="busy || !reason.trim()">{{ busy ? 'Сохраняем…' : 'Подтвердить отказ' }}</button>
      </footer>
    </form>
  </dialog>
</template>

<style scoped>
.rejection-dialog {
  box-sizing: border-box;
  width: min(460px, calc(100vw - 24px));
  max-height: calc(100dvh - 24px);
  padding: 16px;
  border: 1px solid var(--line);
  border-radius: 18px;
  background: var(--surface);
  color: var(--ink);
  box-shadow: var(--shadow);
}
.rejection-dialog::backdrop { background: rgba(30, 53, 57, .64); }
.rejection-form { display: grid; gap: 12px; }
.rejection-form h2 { margin: 0 0 4px; font-size: 20px; font-weight: 400; }
.rejection-form p { margin: 0; overflow-wrap: anywhere; }
.rejection-form header p { color: var(--muted); font-size: 14px; }
.rejection-form label { margin: 0; }
.rejection-form label span { font-size: 14px; }
.rejection-form textarea { font: inherit; font-size: 16px; }
.rejection-error { color: var(--red); }
.rejection-form footer { display: flex; justify-content: flex-end; flex-wrap: wrap; gap: 6px; }
</style>
