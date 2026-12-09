import test from 'node:test'
import assert from 'node:assert/strict'
import api from '../repair-estimate.js'
import { refreshRepairDraft } from '../frontend/app/utils/refreshRepairDraft.js'

const row = (id, price, attributes = {}) => ({ id, name: id, price, quantity: 1, ...attributes })
const subsection = (kind, items) => ({ kind, items })
const catalog = {
  catalogVersion: 'matrix-1',
  sections: [
    { id: 'cabinet', name: 'Кабинет {n}', scope: 'cabinet', subsections: [
      subsection('furniture', [row('desk', 500, { customMade: true })])
    ] },
    { id: 'restroom', name: 'Санузел {n}', scope: 'restroom', subsections: [
      subsection('finishing', [row('tiles', 100, { quantity: 2, quantityRule: 'restroomArea' })])
    ] },
    { id: 'office-four', name: 'Дополнительная оснастка {n}', scope: 'cabinet', roomIndex: 4, subsections: [
      subsection('equipment', [row('shelf', 400)])
    ] },
    { id: 'opening', name: 'Общие затраты', scope: 'fixed', subsections: [
      subsection('work', [
        row('rent', null, { procurement: false, priceRule: 'monthlyRent' }),
        row('cover', 100, { quantityRule: 'areaMinusRestroom' }),
        row('supplier-quote', null, { quantity: null, notes: 'Уточнить у поставщика' })
      ])
    ] }
  ]
}

function project(signedAt = '2026-10-10') {
  return {
    id: 'estimate-regression',
    phase0: { spaceCard: {
      area: 30,
      ceilingHeight: 3,
      rentMonthly: 700,
      work: {
        approval: { status: 'agreed', documents: { signedLease: { signedAt } } },
        repair: { stage: 'documents' }
      }
    } }
  }
}

const settings = () => api.importCatalog(api.defaultSettings(), catalog)
const document = (source, kind) => api.documentsOf(source).documents[kind]
const fieldByName = (source, kind, name) => document(source, kind).rows.find(item => item.name === name)

test('workbook import merges by identity, keeps user changes and never reinstates deleted rows on re-import', () => {
  let template = settings()
  template = api.updateTemplateItem(template, { sectionId: 'cabinet', kind: 'furniture', id: 'desk', patch: { name: 'Стол с настройками' } })
  template = api.removeTemplateItem(template, { sectionId: 'restroom', kind: 'finishing', id: 'tiles' })
  template = api.addSection(template, { id: 'user-defined', name: 'Ручной раздел' })
  assert.deepEqual(api.importCatalog(template, catalog), template)

  const updated = structuredClone(catalog)
  updated.catalogVersion = 'matrix-2'
  updated.sections[1].subsections[0].items.push(row('mirror', 40))
  const merged = api.importCatalog(template, updated)
  assert.equal(merged.catalogVersion, 'matrix-2')
  assert.equal(merged.sections.find(section => section.id === 'cabinet').subsections[0].items[0].name, 'Стол с настройками')
  assert.deepEqual(merged.sections.find(section => section.id === 'restroom').subsections.find(group => group.kind === 'finishing').items.map(item => item.id), ['mirror'])
  assert.ok(merged.sections.some(section => section.id === 'user-defined'))
})

test('rooms, worksheet formulas, missing values and procurement exclusions generate consistent documents', () => {
  const source = refreshRepairDraft(api, project(''), settings(), { cabinetsCount: 5, restroomsCount: 2, restroomArea: 3 })
  assert.equal(api.documentsOf(source).startDate, '')
  assert.equal(api.canAgreeDocuments(source), false)
  assert.equal(fieldByName(source, 'customOrders', 'desk').quantity, 5)
  assert.equal(fieldByName(source, 'purchaseSpecification', 'tiles').quantity, 12)
  assert.equal(fieldByName(source, 'purchaseSpecification', 'shelf').quantity, 1)
  assert.equal(fieldByName(source, 'fullEstimate', 'cover').quantity, 24)
  assert.equal(fieldByName(source, 'fullEstimate', 'rent').price, 700)
  assert.equal(fieldByName(source, 'purchaseSpecification', 'rent'), undefined)
  assert.equal(fieldByName(source, 'fullEstimate', 'supplier-quote').amount, null)
  assert.equal(fieldByName(source, 'fullEstimate', 'supplier-quote').notes, 'Уточнить у поставщика')
  assert.ok(document(source, 'fullEstimate').meta.total > document(source, 'purchaseSpecification').meta.total)
})

test('draft setup resizes derived rows without losing room overrides, manual groups or deleted subgroups', () => {
  let source = refreshRepairDraft(api, project(), settings(), { restroomsCount: 2, restroomArea: 3 })
  let estimate = api.estimateOf(source)
  const secondRoom = estimate.sections.find(section => section.id === 'restroom-2')
  const tiles = secondRoom.subsections.find(group => group.kind === 'finishing')
  source = api.updateEstimateSection(source, { sectionId: 'restroom-2', patch: { name: 'Гостевой санузел' } })
  source = api.updateEstimateRow(source, { sectionId: 'restroom-2', subsectionId: tiles.id, itemId: tiles.items[0].id, patch: { quantity: 6, price: 250 } })
  source = api.removeEstimateSubsection(source, { sectionId: 'restroom-2', kind: 'equipment' })
  source = api.addEstimateSection(source, { name: 'Балкон', kinds: [] })
  estimate = api.estimateOf(source)
  const balconyId = estimate.sections.find(section => section.name === 'Балкон').id
  source = api.addEstimateSubsection(source, { sectionId: balconyId, kind: 'work', name: 'Ручная работа' })
  source = api.addEstimateRow(source, { sectionId: balconyId, kind: 'work', row: row('new-work', 510) })

  const reduced = refreshRepairDraft(api, source, settings(), { restroomsCount: 1 })
  const restored = refreshRepairDraft(api, reduced, settings(), { restroomsCount: 2, restroomArea: 4, monthlyRent: 1000 })
  estimate = api.estimateOf(restored)
  const restoredRoom = estimate.sections.find(section => section.id === 'restroom-2')
  assert.equal(restoredRoom.name, 'Гостевой санузел')
  assert.equal(restoredRoom.subsections.some(group => group.kind === 'equipment'), false)
  assert.equal(restoredRoom.subsections.find(group => group.kind === 'finishing').items[0].quantity, 6)
  assert.equal(estimate.sections.find(section => section.id === balconyId).subsections[0].items[0].name, 'new-work')
  assert.deepEqual(document(restored, 'purchaseSpecification').rows.filter(item => item.name === 'tiles').map(item => [item.price, item.quantity]), [[100, 8], [250, 6]])
  assert.equal(fieldByName(restored, 'fullEstimate', 'rent').price, 1000)
})

test('edits to setup dates and payment forms preserve manual schedule overrides and feed the calendar', () => {
  let source = refreshRepairDraft(api, project(), settings(), { repairDurationDays: 40 })
  source = api.updateDocumentRow(source, { kind: 'repairRoadmap', rowId: 'milestone-3', patch: { offsetDays: 20 } })
  source = api.updateDocumentRow(source, { kind: 'paymentSchedule', rowId: 'payment-2', patch: { paymentForm: 'Аккредитив' } })
  source = api.updateDocumentRow(source, { kind: 'paymentSchedule', rowId: 'payment-1', patch: { milestoneId: 'milestone-2' } })
  assert.equal(document(source, 'paymentSchedule').rows[0].date, '2026-10-14')

  const changed = refreshRepairDraft(api, source, settings(), { startDate: '2026-11-05', repairDurationDays: 60, paymentForm: 'Оплата по счёту' })
  const plan = document(changed, 'repairRoadmap').rows
  assert.equal(plan[0].date, '2026-11-05')
  assert.equal(plan.find(item => item.id === 'milestone-3').date, '2026-11-25')
  assert.equal(plan.at(-1).date, '2027-01-04')
  const payments = document(changed, 'paymentSchedule').rows
  assert.equal(payments[0].date, '2026-11-11')
  assert.equal(payments[0].paymentForm, 'Оплата по счёту')
  assert.equal(payments[1].date, '2026-11-25')
  assert.equal(payments[1].paymentForm, 'Аккредитив')
  assert.equal(api.canAgreeDocuments(changed), true)
  const agreed = api.agreeDocuments(changed)
  assert.equal(agreed.phase0.spaceCard.work.repair.stage, 'repair')
  assert.equal(agreed.phase0.spaceCard.work.repair.calendarEvents.length, plan.length)
  assert.equal(agreed.phase0.spaceCard.work.repair.calendarEvents[0].date, '2026-11-05')
  assert.throws(() => api.agreeDocuments(agreed), /актуальный комплект/)

  const cleared = refreshRepairDraft(api, changed, settings(), { startDate: '' })
  assert.equal(api.documentsOf(refreshRepairDraft(api, cleared, settings())).startDate, '')
})
