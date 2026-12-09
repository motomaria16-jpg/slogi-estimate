<script setup lang="ts">
import { formatDate, listingUrlOf, projectCard, projectWork } from '~/utils/format'

useHead({ title: 'Архив' })
const { ready, api } = useSlogiRuntime()
const { archivedProjects } = useProjects()
const { show } = useToast()
const query = ref('')
const downloading = ref('')
const stages: Record<string, string> = {
  search: 'Поиск помещений',
  in_work: 'Помещения в работе',
  contact_pending: 'Помещения в работе',
  contacted: 'Помещения в работе',
  viewing_scheduled: 'Помещения в работе',
  viewing_completed: 'Помещения в работе',
  proposal: 'Коммерческое предложение',
  proposal_handoff: 'Коммерческое предложение',
  proposal_started: 'Коммерческое предложение',
  approval: 'Согласование',
  approval_pending: 'Согласование',
  documents: 'Документы для ремонта',
  repair_documents: 'Документы для ремонта',
  repair: 'Процесс ремонта',
  repair_process: 'Процесс ремонта',
  handover: 'Выход из ремонта',
  repair_handover: 'Выход из ремонта',
  slogi_center: 'Текущие объекты СЛОГИ'
}

function archivedFiles(project: any) {
  const work = projectWork(project)
  const approval = work.approval?.documents || {}
  const proposal = work.proposal || {}
  const files = new Map<string, string>()
  const add = (file: any, fallbackType = '') => {
    const type = String(file?.attachmentType || file?.type || fallbackType)
    if (type && file?.name) files.set(type, String(file.name))
  }
  add(approval.protocol, 'approval-protocol')
  add(approval.signedLease, 'approval-signedLease')
  for (const file of approval.ownershipProofs || []) add(file)
  add(approval.ownershipProof, 'approval-ownershipProof')
  for (const file of work.repair?.documents || []) add(file)
  add({ name: proposal.docxName, attachmentType: proposal.docxAttachmentType }, 'proposal-docx')
  add({ name: proposal.pdfName, attachmentType: proposal.pdfAttachmentType }, 'proposal-pdf')
  for (const viewing of work.viewings || []) {
    for (const file of viewing.attachments || []) {
      if (file.status === 'uploaded') add(file)
    }
  }
  return Array.from(files, ([type, name]) => ({ type, name }))
}

const records = computed(() => archivedProjects.value.map(project => {
  const info = api()?.phase0?.spaceLifecycle?.archiveInfo?.(project)
  const address = String(project.address || projectCard(project).address || 'Адрес не указан')
    .replace(/^Россия\s*,\s*/iu, '')
  return {
    id: project.id,
    address,
    listingUrl: listingUrlOf(project),
    cluster: String(project.clusterName || projectCard(project).cluster?.name || ''),
    reason: String(info?.reason || ''),
    at: String(info?.at || ''),
    stage: stages[String(info?.previousStage || '')] || '',
    files: archivedFiles(project),
    documents: Object.values(api()?.repairEstimate?.documentsOf(project)?.documents || {}) as { kind: string; title: string }[]
  }
}).sort((left, right) => right.at.localeCompare(left.at)))
const visible = computed(() => {
  const needle = query.value.trim().toLocaleLowerCase('ru')
  return records.value.filter(record => [record.address, record.cluster, record.reason].join(' ').toLocaleLowerCase('ru').includes(needle))
})

async function downloadFile(projectId: string, type: string, name: string) {
  if (downloading.value) return
  downloading.value = `${projectId}:${type}`
  try {
    const workflow = api()?.workflow
    const file = await workflow?.getAttachment(projectId, type)
    if (!file?.blob) throw new Error('Файл недоступен.')
    workflow.download(file.blob, file.name || name)
  } catch (reason) {
    show(reason instanceof Error ? reason.message : 'Не удалось скачать файл.', 'error')
  } finally { downloading.value = '' }
}

async function downloadRepairDocument(projectId: string, kind: string) {
  if (downloading.value) return
  downloading.value = `${projectId}:${kind}`
  try {
    const runtime = api()
    const project = archivedProjects.value.find(item => String(item.id) === projectId)
    const document = await runtime?.repairDocumentsXlsx?.exportDocument(project, kind, { address: project?.address })
    if (!document?.blob) throw new Error('Документ недоступен.')
    runtime?.workflow.download(document.blob, document.fileName || 'Документ ремонта.xlsx')
  } catch (reason) {
    show(reason instanceof Error ? reason.message : 'Не удалось скачать документ.', 'error')
  } finally { downloading.value = '' }
}
</script>

<template>
  <div class="page">
    <header class="page-header">
      <div class="page-title-line"><h1>Архив</h1><span class="count-chip">{{ records.length }}</span></div>
    </header>
    <section v-if="records.length" class="filter-bar">
      <label class="search-field">
        <span aria-hidden="true">⌕</span>
        <input v-model="query" type="search" aria-label="Поиск по архиву" placeholder="Поиск по адресу, кластеру или причине отказа" />
      </label>
    </section>
    <section class="list-panel archives" aria-label="Помещения в архиве">
      <AppLoading v-if="!ready" />
      <div v-else-if="!visible.length" class="empty-state compact">
        <h2>{{ query.trim() ? 'Ничего не найдено' : 'В архиве пока нет помещений' }}</h2>
      </div>
      <template v-else>
        <article v-for="record in visible" :key="record.id" class="archived-property">
          <header>
            <div>
              <h2>{{ record.address }}</h2>
              <p v-if="record.stage || record.cluster" class="archive-meta">{{ [record.stage, record.cluster].filter(Boolean).join(' · ') }}</p>
            </div>
            <time v-if="record.at" :datetime="record.at">{{ formatDate(record.at, true) }}</time>
          </header>
          <p class="archive-reason"><span>Причина отказа</span>{{ record.reason || 'Не указана' }}</p>
          <a v-if="record.listingUrl" class="property-listing-link" :href="record.listingUrl" target="_blank" rel="noopener">Открыть объявление</a>
          <details v-if="record.files.length || record.documents.length" class="archive-files">
            <summary>Файлы помещения</summary>
            <ul>
              <li v-for="file in record.files" :key="file.type">
                <button class="button compact" type="button" :disabled="Boolean(downloading)" @click="downloadFile(String(record.id), file.type, file.name)">
                  Скачать {{ file.name }}
                </button>
              </li>
              <li v-for="document in record.documents" :key="document.kind">
                <button class="button compact" type="button" :disabled="Boolean(downloading)" @click="downloadRepairDocument(String(record.id), document.kind)">
                  Скачать {{ document.title }}
                </button>
              </li>
            </ul>
          </details>
        </article>
      </template>
    </section>
  </div>
</template>

<style scoped>
.archives { display: grid; gap: 8px; }
.archived-property { display: grid; gap: 8px; min-width: 0; padding: 10px 12px; border: 1px solid var(--line); border-radius: 12px; background: white; }
.archived-property header { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 4px 12px; }
.archived-property h2 { margin: 0; color: var(--ink); font-size: 17px; font-weight: 400; overflow-wrap: anywhere; }
.archive-meta, .archived-property time { margin: 2px 0 0; color: var(--muted); font-size: 13px; }
.archive-reason { display: grid; gap: 2px; margin: 0; color: var(--ink); white-space: pre-wrap; overflow-wrap: anywhere; }
.archive-reason span { color: var(--muted); font-size: 13px; }
.archived-property a { width: fit-content; }
.archive-files summary { width: fit-content; cursor: pointer; color: var(--ink); }
.archive-files ul { display: flex; flex-wrap: wrap; gap: 6px; margin: 6px 0 0; padding: 0; list-style: none; }
.archive-files li { min-width: 0; max-width: 100%; }
.archive-files button { max-width: 100%; white-space: normal; overflow-wrap: anywhere; }
</style>
