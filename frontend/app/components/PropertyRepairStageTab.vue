<script setup lang="ts">
import { formatDate, projectCard, projectWork } from '~/utils/format'
import { refreshRepairDraft } from '~/utils/refreshRepairDraft.js'

const props = defineProps<{ project: any; section: 'documents' | 'repair' | 'handover' }>()
const emit = defineEmits<{ changed: [project: any]; ready: [ready: boolean]; agreed: [project: any] }>()
const { ready: runtimeReady, api } = useSlogiRuntime()
const { show } = useToast()

const currentProject = ref<any>(props.project)
const busy = ref(false)
const exporting = ref('')
type Popup = 'parameters' | 'document' | 'approval'
type DocumentKind = 'customOrders' | 'repairRoadmap' | 'purchaseSpecification' | 'paymentSchedule' | 'fullEstimate'
const activeDocumentKind = ref<DocumentKind>('customOrders')
const popup = ref<Popup | ''>('')
const popupElement = ref<HTMLDialogElement | null>(null)
const popupError = ref('')
let returnFocus: HTMLElement | null = null
const autoGeneratingFor = ref('')
const actor = computed(() => api()?.pro?.actor?.() || { id: 'workspace-member', name: 'Специалист' })
const setup = reactive({
  cabinetsCount: 1,
  restroomsCount: 1,
  area: '' as number | string,
  restroomArea: '' as number | string,
  ceilingHeight: '' as number | string,
  monthlyRent: '' as number | string,
  startDate: '',
  repairDurationDays: 60,
  paymentForm: 'Безналичный расчёт'
})
const parametersDraft = reactive({ ...setup })
const newSectionName = ref('')
const newSubsectionKinds = reactive<Record<string, string>>({})
const openEstimateGroups = reactive(new Set<string>())
const pluralRules = new Intl.PluralRules('ru')
const subsectionKinds = [
  { value: 'furniture', label: 'Мебель' },
  { value: 'equipment', label: 'Оснащение' },
  { value: 'finishing', label: 'Отделка' },
  { value: 'work', label: 'Работа' }
]

const documentDefinitions = [
  { kind: 'customOrders', label: 'Заказные позиции', description: 'Мебель и другие позиции на заказ' },
  { kind: 'repairRoadmap', label: 'Дорожная карта ремонта', description: 'Этапы, сроки и контрольные точки' },
  { kind: 'purchaseSpecification', label: 'Спецификация для закупок', description: 'Позиции, количество, цены и ссылки' },
  { kind: 'paymentSchedule', label: 'График и форма платежей', description: 'Суммы, даты и привязка к этапам' },
  { kind: 'fullEstimate', label: 'Полная смета', description: 'Ремонт, оснащение и остальные расходы' }
] as const

const work = computed(() => projectWork(currentProject.value))
const repair = computed(() => work.value?.repair || {})
const repairEstimateApi = computed(() => api()?.repairEstimate || null)
const estimate = computed(() => repairEstimateApi.value?.estimateOf?.(currentProject.value) || null)
const documentPack = computed(() => repairEstimateApi.value?.documentsOf?.(currentProject.value) || null)
const selectedDocument = computed(() => documentPack.value?.documents?.[activeDocumentKind.value] || null)
const selectedDocumentLabel = computed(() => documentDefinitions.find(item => item.kind === activeDocumentKind.value)?.label)
const completedDocuments = computed(() => documentDefinitions.filter(item => documentPack.value?.documents?.[item.kind]).length)
const documentsAgreed = computed(() => documentPack.value?.status === 'agreed')
const canEditDocuments = computed(() => !documentsAgreed.value && repair.value?.stage === 'documents')
const canAgree = computed(() => Boolean(repairEstimateApi.value?.canAgreeDocuments?.(currentProject.value)))
const estimateSummary = computed(() => estimate.value && repairEstimateApi.value?.calculateEstimate
  ? repairEstimateApi.value.calculateEstimate(estimate.value)
  : { total: 0, sections: [], subsections: {} })
const incompleteEstimateCount = computed(() => estimateSummary.value.sections
  .flatMap((group: any) => group.subsections)
  .flatMap((group: any) => group.items)
  .filter((row: any) => row.amount == null).length)
const milestones = computed(() => (documentPack.value?.documents?.repairRoadmap?.rows ?? []) as any[])
const calendarPoints = computed(() => milestones.value.filter(point => point.controlPoint !== false && point.date))
const milestoneOptions = computed(() => [
  { value: '', label: 'Свободная дата' },
  ...milestones.value.map(point => ({ value: point.id, label: point.name }))
])
const unableToAgree = computed(() => {
  if (documentsAgreed.value || canAgree.value) return ''
  if (!setup.startDate) return 'Укажите дату подписания договора аренды в параметрах.'
  if (!calendarPoints.value.length) return 'Отметьте контрольные точки для календаря в дорожной карте.'
  return 'Проверьте строки сметы, дорожной карты и графика платежей перед согласованием.'
})

const sectionMeta = computed(() => ({
  documents: {
    title: 'Документы для ремонта',
    badge: documentsAgreed.value
      ? 'Согласовано'
      : completedDocuments.value ? `${completedDocuments.value} из ${documentDefinitions.length} сформировано` : 'Формирование'
  },
  repair: {
    title: 'Процесс ремонта',
    badge: repair.value.status === 'in_progress' ? 'В работе' : 'Не начат'
  },
  handover: {
    title: 'Выход из ремонта',
    badge: repair.value.handover?.status === 'completed' ? 'Завершён' : 'Ожидает ремонта'
  }
}[props.section]))

const estimateFields = [
  { key: 'name', label: 'Название', type: 'text' },
  { key: 'price', label: 'Цена, ₽', type: 'number' },
  { key: 'quantity', label: 'Количество', type: 'number' },
  { key: 'unit', label: 'Ед.', type: 'text' },
  { key: 'link', label: 'Ссылка', type: 'url' }
]
const estimateCalculationFields = [
  { key: 'notes', label: 'Примечание', type: 'text' },
  { key: 'quantityRule', label: 'Расчёт количества', type: 'select', options: [
    { value: '', label: 'Вручную' },
    { value: 'area', label: 'По площади помещения' },
    { value: 'restroomArea', label: 'По площади санузлов' },
    { value: 'areaMinusRestroom', label: 'По площади без санузлов' },
    { value: 'monthlyRent', label: 'По месячной аренде' }
  ] },
  { key: 'quantityFactor', label: 'Коэффициент', type: 'number', step: 'any' },
  { key: 'priceRule', label: 'Расчёт цены', type: 'select', options: [
    { value: '', label: 'Вручную' },
    { value: 'monthlyRent', label: 'По месячной аренде' }
  ] },
  { key: 'procurement', label: 'Включить в закупки', type: 'checkbox' }
]
const customMadeField = { key: 'customMade', label: 'На заказ', type: 'checkbox' }
const selectedDocumentFields = computed(() => {
  if (activeDocumentKind.value === 'repairRoadmap') return [
    { key: 'name', label: 'Контрольная точка', type: 'text' },
    { key: 'date', label: 'Дата', type: 'date' },
    { key: 'offsetDays', label: 'День от начала', type: 'number', step: '1' },
    { key: 'status', label: 'Статус', type: 'text' },
    { key: 'controlPoint', label: 'В календарь', type: 'checkbox' }
  ]
  if (activeDocumentKind.value === 'paymentSchedule') return [
    { key: 'name', label: 'Платёж', type: 'text' },
    { key: 'percent', label: 'Доля, %', type: 'number' },
    { key: 'amount', label: 'Сумма, ₽', type: 'number' },
    { key: 'milestoneId', label: 'Этап ДК', type: 'select', options: milestoneOptions.value },
    { key: 'date', label: 'Дата', type: 'date' },
    { key: 'paymentForm', label: 'Форма оплаты', type: 'text' },
    { key: 'status', label: 'Статус', type: 'text' }
  ]
  const common = [
    { key: 'sectionName', label: 'Раздел', type: 'text' },
    { key: 'subsectionName', label: 'Подраздел', type: 'text' },
    ...estimateFields,
    { key: 'amount', label: 'Сумма, ₽', type: 'number' },
    { key: 'notes', label: 'Примечание', type: 'text' }
  ]
  return activeDocumentKind.value === 'customOrders' ? [...common, customMadeField] : common
})

function runtime() {
  const value = api()
  if (!value?.phase0?.projectRepository || !value?.repairEstimate) throw new Error('Модуль документов ремонта ещё загружается.')
  return value
}

function fail(reason: unknown) {
  const message = reason instanceof Error ? reason.message : String(reason || 'Не удалось выполнить действие.')
  if (popup.value) popupError.value = message
  else show(message, 'error')
}

async function openPopup(kind: Popup, documentKind?: DocumentKind) {
  if (popup.value || busy.value) return
  if (kind === 'parameters') Object.assign(parametersDraft, setup)
  if (documentKind) activeDocumentKind.value = documentKind
  returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
  popupError.value = ''
  popup.value = kind
  await nextTick()
  popupElement.value?.showModal()
}

function closePopup() {
  popupElement.value?.close()
  popup.value = ''
  popupError.value = ''
  openEstimateGroups.clear()
  const previous = returnFocus
  returnFocus = null
  if (previous?.isConnected) previous.focus()
}

function numeric(value: unknown, fallback = 0) {
  const result = Number(String(value ?? '').replace(',', '.'))
  return Number.isFinite(result) ? result : fallback
}

function sourceSettings(value = runtime()) {
  const state = value.pro?.read?.() || {}
  return state?.settings?.repairEstimateTemplate ?? value.repairEstimate.defaultSettings()
}

function sourceSettingsSignature(value = runtime()) {
  const settings = sourceSettings(value)
  if (typeof value.repairEstimate.settingsSignature === 'function') return value.repairEstimate.settingsSignature(settings)
  const normalized = value.repairEstimate.normalizeSettings(settings)
  return JSON.stringify({ schemaVersion: normalized.schemaVersion, sections: normalized.sections })
}

function estimateUsesCurrentSettings(project: any, value = runtime()) {
  const currentEstimate = value.repairEstimate.estimateOf(project)
  return Boolean(currentEstimate?.templateSignature && currentEstimate.templateSignature === sourceSettingsSignature(value))
}

function mutateProject(reason: string, transform: (project: any, value: any) => any) {
  const value = runtime()
  const latest = value.phase0.projectRepository.get(props.project.id)
  const saved = value.phase0.projectRepository.mutate(props.project.id, (project: any) => transform(project, value), latest.phase0.revision, reason)
  currentProject.value = saved
  emit('changed', saved)
  return saved
}

function syncSetup(project: any) {
  const value = api()
  if (!value?.repairEstimate || !project) return
  const currentEstimate = value.repairEstimate.estimateOf(project)
  const pack = value.repairEstimate.documentsOf(project)
  const card = projectCard(project)
  const technical = card?.technical || {}
  setup.cabinetsCount = Number(currentEstimate?.cabinetsCount ?? 1)
  setup.restroomsCount = Number(currentEstimate?.restroomsCount ?? 1)
  setup.area = currentEstimate ? currentEstimate.area ?? '' : card?.area ?? project?.area ?? ''
  setup.restroomArea = currentEstimate?.restroomArea ?? ''
  setup.ceilingHeight = currentEstimate ? currentEstimate.ceilingHeight ?? '' : card?.ceilingHeight ?? technical?.ceilingHeight ?? project?.ceilingHeight ?? ''
  setup.monthlyRent = currentEstimate ? currentEstimate.monthlyRent ?? '' : card?.rentMonthly ?? project?.rentMonthly ?? project?.phase0?.rent?.amount ?? ''
  setup.startDate = pack?.startDate ?? value.repairEstimate.deriveLeaseStartDate(project, {}) ?? ''
  setup.repairDurationDays = Number(pack?.requestedDurationDays ?? pack?.documents?.repairRoadmap?.meta?.durationDays ?? 60)
  setup.paymentForm = String(pack?.defaultPaymentForm ?? pack?.documents?.paymentSchedule?.meta?.paymentForm ?? 'Безналичный расчёт')
}

function generationCommand() {
  const command = {
    actorId: actor.value.id,
    cabinetsCount: Math.max(0, Math.trunc(numeric(parametersDraft.cabinetsCount))),
    restroomsCount: Math.max(0, Math.trunc(numeric(parametersDraft.restroomsCount))),
    area: parametersDraft.area === '' ? null : numeric(parametersDraft.area),
    restroomArea: parametersDraft.restroomArea === '' ? null : numeric(parametersDraft.restroomArea),
    ceilingHeight: parametersDraft.ceilingHeight === '' ? null : numeric(parametersDraft.ceilingHeight),
    monthlyRent: parametersDraft.monthlyRent === '' ? null : numeric(parametersDraft.monthlyRent),
    startDate: parametersDraft.startDate,
    repairDurationDays: Math.max(1, Math.trunc(numeric(parametersDraft.repairDurationDays, 60))),
    paymentForm: parametersDraft.paymentForm.trim()
  }
  const previous = (field: keyof typeof setup) => {
    const value = setup[field]
    return value === '' && ['area', 'restroomArea', 'ceilingHeight', 'monthlyRent'].includes(field) ? null : value
  }
  return {
    actorId: actor.value.id,
    ...Object.fromEntries((Object.keys(setup) as (keyof typeof setup)[])
      .filter(field => command[field] !== previous(field))
      .map(field => [field, command[field]]))
  }
}

function regenerateDocuments(silent = false, bubbleError = false, applyParameters = false) {
  if (busy.value || !canEditDocuments.value) return null
  busy.value = true
  try {
    const command = applyParameters ? generationCommand() : { actorId: actor.value.id }
    const saved = mutateProject('repair-documents-generate', (project, value) => refreshRepairDraft(value.repairEstimate, project, sourceSettings(value), command))
    syncSetup(saved)
    if (!silent) show('Комплект документов обновлён.')
    return saved
  } catch (reason) {
    fail(reason)
    if (bubbleError) throw reason instanceof Error ? reason : new Error(String(reason || 'Не удалось сохранить документы ремонта.'))
    return null
  } finally { busy.value = false }
}

function applySetup() {
  popupError.value = ''
  if (regenerateDocuments(false, false, true)) closePopup()
}

function saveDocuments() {
  return regenerateDocuments(true, true)
}

function ensureDocuments() {
  if (!runtimeReady.value || props.section !== 'documents' || busy.value) return
  const value = api()
  if (!value?.repairEstimate || !props.project?.id) return
  let latest: any
  try { latest = value.phase0.projectRepository.get(props.project.id) } catch { latest = currentProject.value }
  currentProject.value = latest || currentProject.value
  syncSetup(currentProject.value)
  const existingEstimate = value.repairEstimate.estimateOf(currentProject.value)
  const pack = value.repairEstimate.documentsOf(currentProject.value)
  if (pack?.status === 'agreed' || projectWork(currentProject.value)?.repair?.stage !== 'documents') return
  const documentsComplete = documentDefinitions.every(item => pack?.documents?.[item.kind])
  if (existingEstimate && documentsComplete && estimateUsesCurrentSettings(currentProject.value, value)) return
  if (autoGeneratingFor.value === props.project.id) return
  autoGeneratingFor.value = props.project.id
  regenerateDocuments(true)
}

function handleWorkspaceStorageChange() {
  autoGeneratingFor.value = ''
  ensureDocuments()
}

function handleProfessionalStateChange(event: Event) {
  const reason = String((event as CustomEvent)?.detail?.reason || '')
  if (reason && reason !== 'repair-estimate-template-update') return
  handleWorkspaceStorageChange()
}

function editEstimate(method: string, command: Record<string, any>) {
  return editDraft(`repair-estimate-${method}`, (project, value) => {
    const next = value.repairEstimate[method](project, { ...command, actorId: actor.value.id })
    return refreshRepairDraft(value.repairEstimate, next, sourceSettings(value), { actorId: actor.value.id })
  })
}

function editDraft(reason: string, transform: (project: any, value: any) => any) {
  if (!canEditDocuments.value || busy.value) return null
  busy.value = true
  popupError.value = ''
  try { return mutateProject(reason, transform) }
  catch (reason) { fail(reason); return null }
  finally { busy.value = false }
}

function addSection() {
  const name = newSectionName.value.trim()
  if (!name) return fail('Укажите название раздела.')
  if (editEstimate('addEstimateSection', { name })) newSectionName.value = ''
}

function addSubsection(section: any) {
  const kind = newSubsectionKinds[section.id] || availableSubsections(section)[0]?.value
  if (!kind) return
  editEstimate('addEstimateSubsection', { sectionId: section.id, kind })
  delete newSubsectionKinds[section.id]
}

function toggleEstimateGroup(id: string, event: Event) {
  if ((event.target as HTMLDetailsElement).open) openEstimateGroups.add(id)
  else openEstimateGroups.delete(id)
}

function availableSubsections(section: any) {
  return subsectionKinds.filter(kind => !section.subsections?.some((item: any) => item.kind === kind.value))
}

function renameEstimateGroup(section: any, event: Event, subsection?: any) {
  const input = event.target as HTMLInputElement
  const name = input.value.trim()
  const priorName = subsection?.name ?? section.name
  if (name === priorName) return
  if (!name) {
    input.value = priorName
    fail('Укажите название.')
    return
  }
  const method = subsection ? 'updateEstimateSubsection' : 'updateEstimateSection'
  if (!editEstimate(method, { sectionId: section.id, subsectionId: subsection?.id, patch: { name } })) input.value = priorName
}

function removeEstimateGroup(section: any, subsection?: any) {
  const name = subsection?.name ?? section.name
  if (!confirm(`Удалить «${name}» со всеми строками?`)) return
  const method = subsection ? 'removeEstimateSubsection' : 'removeEstimateSection'
  editEstimate(method, { sectionId: section.id, subsectionId: subsection?.id })
}

function updateEstimateRow(section: any, subsection: any, row: any, patch: Record<string, any>) {
  editEstimate('updateEstimateRow', { sectionId: section.id, subsectionId: subsection.id, itemId: row.id, patch })
}

function addEstimateRow(section: any, subsection: any) {
  editEstimate('addEstimateRow', {
    sectionId: section.id, subsectionId: subsection.id,
    row: { name: 'Новая позиция', price: null, quantity: 1, unit: 'шт.', link: '' }
  })
}

function removeEstimateRow(section: any, subsection: any, row: any) {
  if (!confirm(`Удалить строку «${row.name || 'Без названия'}»?`)) return
  editEstimate('removeEstimateRow', { sectionId: section.id, subsectionId: subsection.id, itemId: row.id })
}

function defaultDocumentRow(kind: string) {
  if (kind === 'repairRoadmap') return { name: 'Новая контрольная точка', date: setup.startDate, status: 'planned', controlPoint: true }
  if (kind === 'paymentSchedule') return { name: 'Новый платёж', percent: 0, amount: 0, date: setup.startDate, paymentForm: setup.paymentForm, status: 'planned' }
  return { name: 'Новая позиция', price: 0, quantity: 1, unit: 'шт.', amount: 0, link: '', customMade: kind === 'customOrders' }
}

function editDocument(method: string, command: Record<string, any>) {
  return editDraft(`repair-${activeDocumentKind.value}-${method}`, (project, value) => value.repairEstimate[method](project, {
    ...command, actorId: actor.value.id, kind: activeDocumentKind.value
  }))
}

function addDocumentRow() {
  editDocument('addDocumentRow', { row: defaultDocumentRow(activeDocumentKind.value) })
}

function updateDocumentRow(row: any, patch: Record<string, any>) {
  if (Array.isArray(row.sections) && typeof patch.sectionName === 'string') {
    patch.sections = patch.sectionName.split(',').map((section: string) => section.trim()).filter(Boolean)
  }
  editDocument('updateDocumentRow', { rowId: row.id, patch })
}

function removeDocumentRow(row: any) {
  if (!confirm(`Удалить строку «${row.name || 'Без названия'}»?`)) return
  editDocument('removeDocumentRow', { rowId: row.id })
}

function updateDocumentTitle(event: Event) {
  const input = event.target as HTMLInputElement
  const currentTitle = selectedDocument.value?.title
  const title = input.value.trim()
  if (title === currentTitle) return
  if (!title) {
    input.value = currentTitle || ''
    fail('Укажите название документа.')
    return
  }
  if (!editDocument('updateDocument', { patch: { title } })) input.value = currentTitle || ''
}

function inputPatch(field: any, event: Event) {
  const input = event.target as HTMLInputElement
  if (field.type === 'checkbox') return { [field.key]: input.checked }
  if (field.type === 'number') return { [field.key]: ['price', 'quantity', 'amount'].includes(field.key) && input.value === '' ? null : numeric(input.value) }
  return { [field.key]: input.value }
}
function fieldValue(row: any, key: string) {
  if (key === 'controlPoint' || key === 'procurement') return row[key] !== false
  if (key === 'sectionName' && Array.isArray(row.sections)) return row.sections.join(', ')
  return row[key]
}
function rowAmount(row: any) { return row?.price == null || row?.quantity == null ? '—' : money(numeric(row.price) * numeric(row.quantity)) }
function money(value: unknown) { return `${numeric(value).toLocaleString('ru-RU', { maximumFractionDigits: 2 })} ₽` }
function metric(value: unknown, unit: string) { return value === '' || value == null ? '—' : `${value} ${unit}` }
function projectAddress() { return String(currentProject.value?.address || projectCard(currentProject.value)?.address || 'Помещение') }
function documentSummary(kind: DocumentKind) {
  const count = documentPack.value?.documents?.[kind]?.rows?.length
  if (count == null) return '—'
  if (kind === 'fullEstimate') return money(estimateSummary.value.total)
  const labels = kind === 'repairRoadmap' ? ['этап', 'этапа', 'этапов']
    : kind === 'paymentSchedule' ? ['платёж', 'платежа', 'платежей']
      : ['позиция', 'позиции', 'позиций']
  const plural = pluralRules.select(count)
  return `${count} ${labels[plural === 'one' ? 0 : plural === 'few' ? 1 : 2]}`
}

function documentStatus(kind: DocumentKind) {
  if (!documentPack.value?.documents?.[kind]) return { label: 'Ожидает', ready: false }
  if (documentsAgreed.value) return { label: 'Согласован', ready: true }
  if (kind === 'repairRoadmap' && !setup.startDate) return { label: 'Нужна дата', ready: false }
  if (kind === 'paymentSchedule' && !setup.startDate) return { label: 'Черновик', ready: false }
  if (kind === 'fullEstimate' && incompleteEstimateCount.value) return { label: 'Есть пропуски', ready: false }
  return { label: 'Сформирован', ready: true }
}
async function exportExcel(kind: DocumentKind | 'customFurniture') {
  if (exporting.value) return
  exporting.value = kind
  try {
    const value = runtime()
    const exporter = value.repairDocumentsXlsx
    if (!exporter) throw new Error('Модуль выгрузки Excel недоступен.')
    const options = { address: projectAddress() }
    const result = kind === 'fullEstimate'
        ? await exporter.exportFullEstimate(currentProject.value, options)
        : kind === 'customFurniture'
          ? await exporter.exportCustomFurniture(currentProject.value, options)
          : await exporter.exportDocument(currentProject.value, kind, options)
    if (!result?.blob) throw new Error('Файл Excel не был сформирован.')
    value.workflow.download(result.blob, result.fileName || result.name || 'Документ ремонта.xlsx')
  } catch (reason) { fail(reason) } finally { exporting.value = '' }
}

async function agreeDocuments() {
  if (canAgree.value) await openPopup('approval')
}

function confirmAgreement() {
  if (!canAgree.value || busy.value) return
  busy.value = true
  popupError.value = ''
  try {
    const saved = mutateProject('repair-documents-agreed', (project, value) => value.repairEstimate.agreeDocuments(project, { actorId: actor.value.id }))
    closePopup()
    show('Документы согласованы. Контрольные точки добавлены в календарь.')
    emit('agreed', saved)
    return saved
  } catch (reason) { fail(reason); return null } finally { busy.value = false }
}

watch(() => props.project, project => { currentProject.value = project; syncSetup(project) }, { immediate: true })
watch([runtimeReady, () => props.section, () => props.project?.id], ensureDocuments, { immediate: true, flush: 'post' })
watch(canAgree, value => emit('ready', value), { immediate: true })

onMounted(() => {
  window.addEventListener('storage', handleWorkspaceStorageChange)
  window.addEventListener('slogi:workspace-updated', handleWorkspaceStorageChange)
  window.addEventListener('slogi:professional-state', handleProfessionalStateChange)
})
onBeforeUnmount(() => {
  window.removeEventListener('storage', handleWorkspaceStorageChange)
  window.removeEventListener('slogi:workspace-updated', handleWorkspaceStorageChange)
  window.removeEventListener('slogi:professional-state', handleProfessionalStateChange)
})

defineExpose({ agreeDocuments, saveDocuments, canAgree })
</script>

<template>
  <div class="repair-stage-tab" :class="{ 'repair-stage-tab--documents': section === 'documents' }">
    <section class="form-card repair-stage-main">
      <div class="card-heading">
        <h3>{{ sectionMeta.title }}</h3>
        <span class="badge status">{{ sectionMeta.badge }}</span>
      </div>

      <div v-if="section === 'documents'" class="repair-documents">
        <div class="repair-parameters">
          <dl>
            <div><dt>Кабинеты</dt><dd>{{ setup.cabinetsCount }}</dd></div>
            <div><dt>Санузлы</dt><dd>{{ setup.restroomsCount }}</dd></div>
            <div><dt>Площадь</dt><dd>{{ metric(setup.area, 'м²') }}</dd></div>
            <div><dt>Потолки</dt><dd>{{ metric(setup.ceilingHeight, 'м') }}</dd></div>
            <div class="repair-parameters__date"><dt>Подписание ДА / начало ремонта</dt><dd>{{ formatDate(setup.startDate) }}</dd></div>
          </dl>
          <button class="button compact" type="button" :disabled="busy" @click="openPopup('parameters')">Параметры</button>
        </div>

        <ul class="repair-file-list" aria-label="Документы ремонта">
          <li v-for="item in documentDefinitions" :key="item.kind" class="repair-file">
            <div class="repair-file__name">
              <span>{{ item.label }}</span>
              <small>{{ item.description }}</small>
            </div>
            <span class="repair-file__status" :class="{ 'is-ready': documentStatus(item.kind).ready }">
              {{ documentStatus(item.kind).label }}
            </span>
            <span class="repair-file__metric">{{ documentSummary(item.kind) }}</span>
            <div class="repair-file__actions">
              <button
                class="button compact"
                type="button"
                :aria-label="'Открыть · ' + item.label"
                :disabled="!documentPack?.documents?.[item.kind] || busy"
                @click="openPopup('document', item.kind)"
              >Открыть</button>
              <button
                class="button compact"
                type="button"
                :aria-label="'Скачать XLSX · ' + item.label"
                :disabled="!documentPack?.documents?.[item.kind] || Boolean(exporting)"
                @click="exportExcel(item.kind)"
              >{{ exporting === item.kind ? 'Готовим…' : 'XLSX' }}</button>
            </div>
          </li>
        </ul>

        <div class="repair-document-total">
          <div class="repair-document-total__value">
            <span>{{ incompleteEstimateCount ? 'Итого по заполненным строкам' : 'Итого по смете' }}</span>
            <strong>{{ estimate ? money(estimateSummary.total) : '—' }}</strong>
            <span v-if="incompleteEstimateCount">Без цены или количества — {{ incompleteEstimateCount }}</span>
          </div>
          <p v-if="unableToAgree" role="status">{{ unableToAgree }}</p>
          <button
            v-if="canEditDocuments && !completedDocuments"
            class="button compact"
            type="button"
            :disabled="busy"
            @click="regenerateDocuments()"
          >Сформировать комплект</button>
        </div>

        <dialog
          v-if="popup"
          ref="popupElement"
          class="repair-popup"
          :class="{ 'repair-popup--wide': popup === 'document' }"
          aria-labelledby="repair-popup-title"
          @cancel.prevent="closePopup"
        >
          <header class="repair-popup__header">
            <h4 id="repair-popup-title">{{ popup === 'parameters' ? 'Параметры ремонта' : popup === 'approval' ? 'Согласование документов' : selectedDocumentLabel }}</h4>
            <button type="button" class="close-button" aria-label="Закрыть окно" @click="closePopup">×</button>
          </header>

          <p v-if="popupError" class="repair-popup__error" role="alert">{{ popupError }}</p>

          <form v-if="popup === 'parameters'" class="repair-popup__content" @submit.prevent="applySetup">
            <div class="repair-parameter-editor">
              <label><span>Кабинеты</span><input v-model.number="parametersDraft.cabinetsCount" required type="number" min="0" step="1" :disabled="!canEditDocuments || busy" /></label>
              <label><span>Санузлы</span><input v-model.number="parametersDraft.restroomsCount" required type="number" min="0" step="1" :disabled="!canEditDocuments || busy" /></label>
              <label><span>Площадь помещения, м²</span><input v-model.number="parametersDraft.area" type="number" min="0" step="any" :disabled="!canEditDocuments || busy" /></label>
              <label><span>Площадь одного санузла, м²</span><input v-model.number="parametersDraft.restroomArea" type="number" min="0" step="any" :disabled="!canEditDocuments || busy" /></label>
              <label><span>Высота потолков, м</span><input v-model.number="parametersDraft.ceilingHeight" type="number" min="0" step="any" :disabled="!canEditDocuments || busy" /></label>
              <label><span>Аренда в месяц, ₽</span><input v-model.number="parametersDraft.monthlyRent" type="number" min="0" step="any" :disabled="!canEditDocuments || busy" /></label>
              <label><span>Подписание договора / начало ремонта</span><input v-model="parametersDraft.startDate" type="date" :disabled="!canEditDocuments || busy" /></label>
              <label><span>Срок ремонта, дней</span><input v-model.number="parametersDraft.repairDurationDays" required type="number" min="1" step="1" :disabled="!canEditDocuments || busy" /></label>
              <label class="repair-parameter-editor__payment"><span>Форма оплаты</span><input v-model="parametersDraft.paymentForm" required type="text" :disabled="!canEditDocuments || busy" /></label>
            </div>
            <footer class="repair-popup__actions">
              <button class="button compact" type="button" @click="closePopup">{{ canEditDocuments ? 'Отменить' : 'Закрыть' }}</button>
              <button v-if="canEditDocuments" class="button compact primary" type="submit" :disabled="busy">Применить и пересчитать</button>
            </footer>
          </form>

          <div v-else-if="popup === 'approval'" class="repair-popup__content">
            <p class="repair-popup__intro">Помещение перейдёт в «Процесс ремонта». В календарь добавятся следующие контрольные точки.</p>
            <ul class="repair-calendar-points">
              <li v-for="point in calendarPoints" :key="point.id">
                <span>{{ point.name }}</span><time :datetime="point.date">{{ formatDate(point.date) }}</time>
              </li>
            </ul>
            <footer class="repair-popup__actions">
              <button class="button compact" type="button" @click="closePopup">Отменить</button>
              <button class="button compact accent" type="button" :disabled="!canAgree || busy" @click="confirmAgreement">Подтвердить согласование</button>
            </footer>
          </div>

          <div v-else-if="selectedDocument" class="repair-popup__content">
            <div class="repair-document-controls">
              <label><span>Название документа</span><input :value="selectedDocument.title" :disabled="!canEditDocuments || busy" @change="updateDocumentTitle" /></label>
              <button class="button compact" type="button" :disabled="Boolean(exporting)" @click="exportExcel(activeDocumentKind)">Скачать XLSX</button>
              <button
                v-if="activeDocumentKind === 'customOrders'"
                class="button compact"
                type="button"
                :disabled="Boolean(exporting)"
                @click="exportExcel('customFurniture')"
              >Заказная мебель XLSX</button>
              <button
                v-if="canEditDocuments && activeDocumentKind !== 'fullEstimate'"
                class="button compact primary"
                type="button"
                :disabled="busy"
                @click="addDocumentRow"
              >Добавить строку</button>
            </div>

            <div v-if="activeDocumentKind === 'fullEstimate'" class="repair-estimate-groups">
              <form v-if="canEditDocuments" class="repair-edit-group__actions" @submit.prevent="addSection">
                <input v-model.trim="newSectionName" aria-label="Название нового раздела" placeholder="Новый раздел" required />
                <button class="button compact primary" type="submit" :disabled="busy">Добавить раздел</button>
              </form>
              <details v-for="group in estimate?.sections || []" :key="group.id" class="repair-edit-group" @toggle="toggleEstimateGroup(group.id, $event)">
                <summary>
                  <span>{{ group.name }}</span>
                  <span>{{ money((estimateSummary.sections || []).find((item: any) => item.id === group.id)?.total) }}</span>
                </summary>
                <div v-if="openEstimateGroups.has(group.id)" class="repair-edit-group__body">
                  <div v-if="canEditDocuments" class="repair-edit-group__actions">
                    <label><span>Название раздела</span><input :value="group.name" :disabled="busy" @change="renameEstimateGroup(group, $event)" /></label>
                    <button class="button compact danger" type="button" :disabled="busy" @click="removeEstimateGroup(group)">Удалить раздел</button>
                  </div>
                  <details
                    v-for="subsection in group.subsections || []"
                    :key="subsection.id"
                    class="repair-edit-subgroup"
                    :open="openEstimateGroups.has(subsection.id)"
                    @toggle="toggleEstimateGroup(subsection.id, $event)"
                  >
                    <summary><span>{{ subsection.name }}</span><span>{{ subsection.items?.length || 0 }}</span></summary>
                    <div v-if="openEstimateGroups.has(subsection.id)" class="repair-edit-group__body">
                      <div v-if="canEditDocuments" class="repair-edit-group__actions">
                        <label><span>Название подраздела</span><input :value="subsection.name" :disabled="busy" @change="renameEstimateGroup(group, $event, subsection)" /></label>
                        <button class="button compact danger" type="button" :disabled="busy" @click="removeEstimateGroup(group, subsection)">Удалить подраздел</button>
                      </div>
                      <div v-for="row in subsection.items || []" :key="row.id" class="repair-editor-row">
                        <RepairDocumentField
                          v-for="field in estimateFields"
                          :key="field.key"
                          :field="field"
                          :value="row[field.key]"
                          :disabled="!canEditDocuments || busy"
                          @change="updateEstimateRow(group, subsection, row, inputPatch(field, $event))"
                        />
                        <RepairDocumentField
                          v-if="subsection.kind === 'furniture'"
                          :field="customMadeField"
                          :value="row.customMade"
                          :disabled="!canEditDocuments || busy"
                          @change="updateEstimateRow(group, subsection, row, inputPatch(customMadeField, $event))"
                        />
                        <div class="repair-editor-row__total"><small>Сумма, ₽</small><span>{{ rowAmount(row) }}</span></div>
                        <button v-if="canEditDocuments" class="button compact danger" type="button" :disabled="busy" @click="removeEstimateRow(group, subsection, row)">Удалить</button>
                        <details class="repair-editor-row__extra">
                          <summary>Примечание, формулы и закупки</summary>
                          <div class="repair-editor-row">
                            <RepairDocumentField
                              v-for="field in estimateCalculationFields"
                              :key="field.key"
                              :field="field"
                              :value="fieldValue(row, field.key)"
                              :disabled="!canEditDocuments || busy || (field.key === 'quantityFactor' && !row.quantityRule)"
                              @change="updateEstimateRow(group, subsection, row, inputPatch(field, $event))"
                            />
                          </div>
                        </details>
                      </div>
                      <button v-if="canEditDocuments" class="button compact repair-edit-group__add" type="button" :disabled="busy" @click="addEstimateRow(group, subsection)">Добавить строку</button>
                    </div>
                  </details>
                  <form v-if="canEditDocuments && availableSubsections(group).length" class="repair-edit-group__actions" @submit.prevent="addSubsection(group)">
                    <select :value="newSubsectionKinds[group.id] || availableSubsections(group)[0]?.value" :disabled="busy" :aria-label="'Тип подраздела · ' + group.name" @change="newSubsectionKinds[group.id] = ($event.target as HTMLSelectElement).value">
                      <option v-for="kind in availableSubsections(group)" :key="kind.value" :value="kind.value">{{ kind.label }}</option>
                    </select>
                    <button class="button compact" type="submit" :disabled="busy">Добавить подраздел</button>
                  </form>
                </div>
              </details>
              <p v-if="!estimate?.sections?.length" class="repair-popup__intro">В смете пока нет разделов.</p>
            </div>

            <div v-else class="repair-edit-rows">
              <div v-for="row in selectedDocument.rows || []" :key="row.id" class="repair-editor-row">
                <RepairDocumentField
                  v-for="field in selectedDocumentFields"
                  :key="field.key"
                  :field="field"
                  :value="fieldValue(row, field.key)"
                  :disabled="!canEditDocuments || busy"
                  @change="updateDocumentRow(row, inputPatch(field, $event))"
                />
                <button v-if="canEditDocuments" class="button compact danger" type="button" :disabled="busy" @click="removeDocumentRow(row)">Удалить</button>
              </div>
              <p v-if="!selectedDocument.rows?.length" class="repair-popup__intro">В документе пока нет строк.</p>
            </div>

            <footer class="repair-popup__actions">
              <button class="button compact" type="button" @click="closePopup">Готово</button>
            </footer>
          </div>
        </dialog>
      </div>

      <div v-else-if="section === 'repair'" class="repair-facts">
        <div><span>Статус</span><strong>{{ repair.status === 'in_progress' ? 'Ремонт выполняется' : 'Ожидает запуска' }}</strong></div>
        <div><span>Начало работ</span><strong>{{ repair.startedAt ? formatDate(repair.startedAt) : 'Не указано' }}</strong></div>
        <div><span>Плановое завершение</span><strong>{{ repair.plannedCompletionAt ? formatDate(repair.plannedCompletionAt) : 'Не указано' }}</strong></div>
      </div>

      <div v-else class="repair-checklist">
        <div class="repair-checklist__row"><span class="repair-checklist__mark">○</span><span>Акт приёмки</span><small>Ожидает добавления</small></div>
        <div class="repair-checklist__row"><span class="repair-checklist__mark">○</span><span>Устранение замечаний</span><small>Не начато</small></div>
        <div class="repair-checklist__row"><span class="repair-checklist__mark">○</span><span>Передача помещения</span><small>Не выполнено</small></div>
      </div>
    </section>

  </div>
</template>

<style scoped>
.repair-stage-tab--documents .repair-stage-main { overflow: auto; }
.repair-documents { display: flex; flex: 1; flex-direction: column; gap: 9px; min-width: 0; padding-top: 8px; }
.repair-parameters {
  display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 12px;
  padding: 9px 12px; border: 1px solid var(--line); border-radius: 12px; background: var(--surface-soft);
}
.repair-parameters dl { display: grid; grid-template-columns: repeat(4, minmax(66px, 1fr)) minmax(180px, 1.65fr); gap: 5px 12px; margin: 0; }
.repair-parameters dt, .repair-document-total__value span { color: var(--muted); font-size: 13px; }
.repair-parameters dd { margin: 1px 0 0; color: var(--ink); font-size: 16px; }
.repair-parameters .button, .repair-file__actions .button, .repair-document-total .button { min-height: 36px; padding: 5px 12px; }
.repair-file-list {
  display: grid; grid-template-rows: repeat(5, minmax(56px, 1fr)); flex: 1; margin: 0; padding: 0;
  list-style: none; border: 1px solid var(--line); border-radius: 12px;
}
.repair-file { display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(90px, 130px) auto; align-items: center; gap: 12px; padding: 7px 12px; }
.repair-file + .repair-file { border-top: 1px solid var(--line); }
.repair-file__name { display: grid; gap: 2px; min-width: 0; color: var(--ink); font-size: 17px; }
.repair-file__name small { color: var(--muted); font-size: 13px; line-height: 1.25; }
.repair-file__status {
  justify-self: start; padding: 3px 8px; border-radius: 999px;
  background: #efede7; color: #647779; font-size: 13px; white-space: nowrap;
}
.repair-file__status.is-ready { background: #e7f2ef; color: #32615b; }
.repair-file__metric { font-size: 15px; text-align: right; white-space: nowrap; }
.repair-file__actions { display: flex; gap: 6px; justify-content: flex-end; }
.repair-file__actions .button:last-child { min-width: 66px; }
.repair-document-total {
  display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
  gap: 4px 14px; padding: 7px 12px; border-radius: 10px; background: #e7f2ef;
}
.repair-document-total__value { display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px 9px; }
.repair-document-total__value strong { font-size: 20px; font-weight: 400; }
.repair-document-total p { margin: 0; color: #466767; font-size: 13px; }
.repair-popup {
  width: min(660px, calc(100vw - 28px)); max-width: none; max-height: calc(100dvh - 28px);
  margin: auto; padding: 0; overflow: auto; overscroll-behavior: contain;
  border: 1px solid var(--line); border-radius: 17px; background: #fdfcf9; color: var(--ink);
  box-shadow: 0 12px 45px rgb(22 57 59 / .2);
}
.repair-popup--wide { width: min(1110px, calc(100vw - 28px)); }
.repair-popup::backdrop { background: rgb(26 52 54 / .27); }
.repair-popup__header {
  display: flex; justify-content: space-between; align-items: center; gap: 9px; padding: 10px 15px;
  border-bottom: 1px solid var(--line);
}
.repair-popup__header h4 { margin: 0; font-size: 22px; font-weight: 400; }
.repair-popup__header .close-button { flex: 0 0 38px; width: 38px; height: 38px; }
.repair-popup__content { display: grid; gap: 10px; padding: 12px 15px; }
.repair-popup__actions { display: flex; justify-content: flex-end; flex-wrap: wrap; gap: 7px; padding-top: 9px; border-top: 1px solid var(--line); }
.repair-popup .button { min-height: 38px; white-space: normal; }
.repair-popup__error { margin: 10px 15px 0; padding: 7px 10px; border-radius: 8px; background: #f8e9e5; color: #853b33; }
.repair-popup__intro { margin: 0; line-height: 1.4; }
.repair-parameter-editor { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; align-items: end; }
.repair-parameter-editor__payment { grid-column: 1 / -1; }
.repair-parameter-editor label, .repair-document-controls label, .repair-edit-group__actions label { display: grid; gap: 4px; min-width: 0; }
.repair-parameter-editor label > span, .repair-document-controls label > span, .repair-edit-group__actions label > span { color: var(--muted); font-size: 13px; }
.repair-parameter-editor input, .repair-document-controls input,
.repair-edit-group__actions input, .repair-edit-group__actions select {
  width: 100%; min-width: 0; min-height: 38px; padding: 6px 9px;
  border: 1px solid var(--line); border-radius: 8px; background: #fff; color: var(--ink); font: inherit;
}
.repair-calendar-points { display: grid; gap: 3px; margin: 0; padding: 0; list-style: none; }
.repair-calendar-points li {
  display: flex; flex-wrap: wrap; justify-content: space-between; gap: 3px 12px;
  padding: 7px 9px; border-radius: 7px; background: #eef4f1;
}
.repair-calendar-points time { color: #32615b; }
.repair-document-controls, .repair-edit-group__actions {
  display: grid; grid-template-columns: minmax(0, 1fr) repeat(3, auto); align-items: end; gap: 6px;
}
.repair-edit-group__actions { grid-template-columns: minmax(0, 1fr) auto; }
.repair-estimate-groups, .repair-edit-rows, .repair-edit-group__body { display: grid; gap: 6px; }
.repair-edit-group, .repair-edit-subgroup { min-width: 0; border: 1px solid var(--line); border-radius: 9px; background: #fff; }
.repair-edit-group > summary, .repair-edit-subgroup > summary {
  display: grid; grid-template-columns: auto minmax(0,1fr) auto; align-items: center; gap: 7px; padding: 7px 9px;
  border-radius: 8px; background: #edf4f2; list-style: none; cursor: pointer;
}
.repair-edit-subgroup > summary { background: var(--surface-soft); }
.repair-edit-group > summary::-webkit-details-marker, .repair-edit-subgroup > summary::-webkit-details-marker { display: none; }
.repair-edit-group > summary::before, .repair-edit-subgroup > summary::before { content: '›'; color: #3a6d65; }
.repair-edit-group[open] > summary::before, .repair-edit-subgroup[open] > summary::before { transform: rotate(90deg); }
.repair-edit-group__body { padding: 7px; }
.repair-edit-group__add { justify-self: start; }
.repair-editor-row {
  display: grid; grid-template-columns: repeat(auto-fit, minmax(80px, 1fr)); align-items: end; gap: 6px;
  padding: 6px; border: 1px solid var(--line); border-radius: 8px; background: #fff;
}
.repair-editor-row > :first-child { grid-column: span 2; }
.repair-editor-row__total { display: grid; gap: 4px; }
.repair-editor-row__total small { color: var(--muted); font-size: 13px; }
.repair-editor-row__total > span { display: flex; align-items: center; min-height: 38px; }
.repair-editor-row__extra { grid-column: 1 / -1; }
.repair-editor-row__extra > summary { padding: 3px 0; color: var(--muted); cursor: pointer; font-size: 13px; }
.repair-editor-row__extra .repair-editor-row { border: 0; padding: 0; }

@media (max-width: 700px) {
  .repair-parameters { align-items: end; gap: 7px; padding: 7px 8px; }
  .repair-parameters dl { grid-template-columns: repeat(4, minmax(0, 1fr)); }
  .repair-parameters__date { grid-column: 1 / -1; }
  .repair-file { grid-template-columns: minmax(0, 1fr) auto; gap: 4px 7px; padding: 7px 8px; }
  .repair-file__name { font-size: 15px; }
  .repair-file__status { justify-self: end; font-size: 12px; }
  .repair-file__metric { justify-self: start; font-size: 13px; }
  .repair-file__actions .button { min-height: 33px; padding: 4px 8px; font-size: 13px; }
  .repair-file__actions .button:last-child { min-width: 52px; }
  .repair-document-controls { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .repair-document-controls label { grid-column: 1 / -1; }
}

@media (max-width: 420px) {
  .repair-parameters { grid-template-columns: 1fr; }
  .repair-parameters > button { justify-self: start; }
  .repair-popup__header, .repair-popup__content { padding-inline: 9px; }
  .repair-popup__header h4 { font-size: 19px; }
  .repair-editor-row { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
</style>
