import { rebaseRepairEstimate } from './rebaseRepairEstimate.js'
import { reconcileRepairDocumentPack } from './reconcileRepairDocuments.js'

const setupFields = ['area', 'ceilingHeight', 'restroomArea', 'monthlyRent']
const has = (source, key) => Object.prototype.hasOwnProperty.call(source, key)
const defaultPaymentForm = 'Безналичный расчёт'

function refreshMilestones(api, pack, startDate, durationDays, previousDuration) {
  const rows = pack?.documents?.repairRoadmap?.rows
  if (!rows) return undefined
  const dateChanged = pack.startDate !== startDate
  const durationChanged = durationDays !== previousDuration
  if (!dateChanged && !durationChanged) return rows

  const original = new Map(api.defaultMilestones(pack.startDate, previousDuration).map(row => [row.id, row.offsetDays]))
  const resized = new Map(api.defaultMilestones(startDate, durationDays).map(row => [row.id, row.offsetDays]))
  return rows.map(row => {
    const usesDefault = !row.scheduleOverride && original.has(row.id) && row.offsetDays === original.get(row.id)
    if (!dateChanged && !usesDefault) return row
    const offsetDays = usesDefault ? resized.get(row.id) : row.offsetDays
    if (offsetDays == null) return row
    return { ...row, offsetDays, date: api.addDays(startDate, offsetDays) }
  })
}

function refreshPayments(pack, paymentForm) {
  const schedule = pack?.documents?.paymentSchedule
  const previousForm = pack?.defaultPaymentForm ?? schedule?.meta?.paymentForm
  return schedule?.rows.map(row => {
    if (row.paymentFormOverride || (row.paymentForm && row.paymentForm !== previousForm)) return row
    return { ...row, paymentForm }
  })
}

export function refreshRepairDraft(api, project, settings, setup = {}, context = {}) {
  const currentEstimate = api.estimateOf(project)
  const previousPack = api.documentsOf(project)
  const defaultMetrics = api.estimateMetrics(project)
  const metricOverrides = { ...currentEstimate?.metricOverrides }
  const command = {
    actorId: setup.actorId,
    cabinetsCount: setup.cabinetsCount ?? currentEstimate?.cabinetsCount ?? 1,
    restroomsCount: setup.restroomsCount ?? currentEstimate?.restroomsCount ?? 1
  }
  for (const field of setupFields) {
    if (has(setup, field)) metricOverrides[field] = true
    // Older estimates did not distinguish imported metrics from edits. Retain
    // any stored non-empty value that differs from the current property data.
    if (currentEstimate && !currentEstimate.metricOverrides && currentEstimate[field] != null
      && currentEstimate[field] !== defaultMetrics[field]) metricOverrides[field] = true
    command[field] = has(setup, field) ? setup[field] : metricOverrides[field] ? currentEstimate?.[field] : defaultMetrics[field]
  }

  const rebuild = currentEstimate?.templateSignature !== api.settingsSignature(settings)
    || ['cabinetsCount', 'restroomsCount', ...setupFields].some(field => currentEstimate[field] !== command[field])
  let withEstimate = project
  if (rebuild) {
    withEstimate = api.generateEstimate(project, settings, command, context)
    const estimate = api.estimateOf(withEstimate)
    withEstimate.phase0.spaceCard.work.repair.estimate = rebaseRepairEstimate(estimate, currentEstimate)
    api.refreshEstimateDerivedValues(withEstimate)
  }

  const previousDuration = previousPack?.requestedDurationDays ?? previousPack?.documents?.repairRoadmap?.meta?.durationDays ?? 60
  const durationDays = Math.max(1, Number(setup.repairDurationDays ?? previousDuration) || 60)
  const startDate = has(setup, 'startDate')
    ? String(setup.startDate || '')
    : previousPack?.startDateOverride ? previousPack.startDate : previousPack?.startDate || api.deriveLeaseStartDate(project)
  const previousForm = previousPack?.defaultPaymentForm ?? previousPack?.documents?.paymentSchedule?.meta?.paymentForm
  const paymentForm = String(setup.paymentForm ?? previousForm ?? defaultPaymentForm).trim() || defaultPaymentForm

  const refreshed = api.generateDocuments(withEstimate, {
    actorId: setup.actorId,
    startDate,
    startDateOverride: has(setup, 'startDate') || previousPack?.startDateOverride,
    repairDurationDays: durationDays,
    paymentForm,
    milestones: refreshMilestones(api, previousPack, startDate, durationDays, previousDuration),
    paymentTerms: refreshPayments(previousPack, paymentForm),
    preview: true
  }, context)
  const generatedPack = api.documentsOf(refreshed)
  const repair = refreshed.phase0.spaceCard.work.repair
  repair.estimate.metricOverrides = metricOverrides
  if (previousPack) repair.documentPack = api.normalizeDocumentPack(reconcileRepairDocumentPack(generatedPack, previousPack))
  return refreshed
}
