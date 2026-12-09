const assert = require('node:assert/strict')
const test = require('node:test')
const { parseWorkbook } = require('../repair-estimate-catalog.js')
const estimate = require('../repair-estimate.js')

function fixture() {
  const sheets = {
    'Бюджет объекта': {},
    'Работа': {},
    'Материлы': {
      A19: 'Плинтус',
      B19: 225,
      C19: 14,
      F19: { v: 'Основная ссылка', l: { Target: 'https://example.test/primary' } },
      G19: 'Примечание исходной спецификации',
      H19: { v: 'Запасной поставщик', l: { Target: 'https://example.test/second-supplier' } },
      I19: 'Коридор',
      J19: 'Модель для другой точки',
      K19: 17,
      L19: 285
    },
    'Мебель и оснащение': {
      A30: 'КАБИНЕТЫ',
      A43: 'Рулонные шторы',
      B43: 0,
      C43: { v: 6, f: 'D3' },
      A44: 'ИТОГО КАБИНЕТЫ',
      B44: 500,
      A70: 'Заказная мебель · справочно',
      A72: 'Гарнитур',
      I72: 'Ресепшен',
      J72: 'Гарнитур',
      K72: 1,
      L72: 0
    },
    'Техника': {},
    'Стартовый ОК_ИиМ': {
      B11: 'Кабинет',
      C11: 'Учебное пособие',
      D11: 1,
      E11: 125,
      F11: 'Магазин',
      G11: { v: 'Первый магазин', l: { Target: 'https://example.test/offer' } },
      H11: { v: 'Второй магазин', l: { Target: 'https://example.test/alternative' } },
      I11: 'Дополнительная комплектация',
      J11: 'https://example.test/third-offer',
      M11: 'На кабинет'
    },
    'Стартовый ОК_ОР': {}
  }
  const isCell = value => value !== null && typeof value === 'object'
  return {
    SheetNames: Object.keys(sheets),
    Sheets: Object.fromEntries(Object.entries(sheets).map(([name, cells]) => [
      name, Object.fromEntries(Object.entries(cells).map(([address, raw]) => [
        address, isCell(raw) ? raw : { v: raw }
      ]))
    ]))
  }
}

function positions() {
  return parseWorkbook(fixture()).sections.flatMap(section => section.subsections.flatMap(subsection =>
    subsection.items.map(item => ({ ...item, scope: section.scope }))))
}

test('imports the zero-price cabinet blinds as a typical item while ignoring summaries', () => {
  const rows = positions()
  const blinds = rows.find(row => row.id === 'matrix-furniture-43')
  assert.equal(blinds.scope, 'cabinet')
  assert.equal(blinds.quantity, 1)
  assert.equal(blinds.price, 0)
  assert.equal(rows.some(row => row.name.startsWith('ИТОГО')), false)
})

test('preserves the second-site specification and alternate vendor information without duplicating quantities', () => {
  const rows = positions()
  const materials = rows.filter(row => row.id.startsWith('matrix-materials-'))
  assert.equal(materials.length, 1)
  const [trim] = materials
  assert.equal(trim.quantity, 14)
  assert.equal(trim.price, 225)
  assert.equal(trim.link, 'https://example.test/primary')
  assert.match(trim.notes, /Примечание исходной спецификации/)
  assert.match(trim.notes, /https:\/\/example\.test\/second-supplier/)
  assert.match(trim.notes, /Модель для другой точки/)
  assert.match(trim.notes, /17/)
  assert.match(trim.notes, /285/)
  assert.match(trim.notes, /Коридор/)
  const teaching = rows.find(row => row.id === 'matrix-teaching-11')
  assert.equal(teaching.link, 'https://example.test/offer')
  assert.match(teaching.notes, /https:\/\/example\.test\/alternative/)
  assert.match(teaching.notes, /Дополнительная комплектация/)
  assert.match(teaching.notes, /https:\/\/example\.test\/third-offer/)
})

test('upgrading a previously imported catalog preserves custom notes and deleted rows', () => {
  const updated = parseWorkbook(fixture())
  const legacy = structuredClone(updated)
  legacy.catalogVersion = 'slogi-matrix-v1-test'
  for (const section of legacy.sections) {
    for (const subsection of section.subsections) {
      subsection.items = subsection.items.filter(item => item.id !== 'matrix-furniture-43')
      for (const item of subsection.items) item.notes = updated.previousNotesById[item.id] || ''
    }
  }
  let settings = estimate.importCatalog(estimate.defaultSettings(), legacy)
  settings = estimate.updateTemplateItem(settings, {
    sectionId: 'cabinet', kind: 'equipment', id: 'matrix-teaching-11',
    patch: { name: 'Пособие по индивидуальной программе', notes: 'Ручное примечание команды' }
  })
  settings = estimate.removeTemplateItem(settings, {
    sectionId: 'shared-equipment', kind: 'furniture', id: 'matrix-furniture-72'
  })

  const upgraded = estimate.importCatalog(settings, updated)
  const imported = upgraded.sections.flatMap(section => section.subsections.flatMap(subsection => subsection.items))
  const teaching = imported.find(item => item.id === 'matrix-teaching-11')
  assert.equal(teaching.name, 'Пособие по индивидуальной программе')
  assert.match(teaching.notes, /^Ручное примечание команды/)
  assert.match(teaching.notes, /https:\/\/example\.test\/alternative/)
  assert.match(imported.find(item => item.id === 'matrix-materials-19').notes, /Модель для другой точки/)
  assert.equal(imported.some(item => item.id === 'matrix-furniture-43'), true)
  assert.equal(imported.some(item => item.id === 'matrix-furniture-72'), false)
  assert.deepEqual(estimate.importCatalog(upgraded, updated), upgraded)
})
