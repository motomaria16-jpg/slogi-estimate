'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { resolve } = require('node:path')
const { createContext, runInContext } = require('node:vm')
const { gzipSync } = require('node:zlib')
const codec = require('../repair-workspace-codec.js')
const json = value => JSON.parse(JSON.stringify(value))

function location(id, rowCount = 0) {
  const rows = Array.from({ length: rowCount }, (_, index) => ({
    id: `matrix-row-${index}`,
    name: 'Позиция ремонта 🎨',
    price: null,
    quantity: 0,
    link: `https://supplier.example/project/repair/${index}`,
    notes: 'Ручные примечания, включая ₽ и букву ё'
  }))
  return {
    id,
    address: 'Москва',
    phase0: { spaceCard: { work: { repair: {
      stage: 'documents',
      estimate: { sections: [{ subsections: [{ items: rows }] }] },
      documentPack: { status: 'draft', documents: { fullEstimate: { rows } } },
      calendarEvents: [{ date: '2026-12-01', title: 'Выезд на объект' }]
    } } } }
  }
}

function browser() {
  const raw = new Map()
  const localStorage = { getItem: key => raw.get(key), setItem: (key, value) => raw.set(key, value) }
  const window = { dispatchEvent() {}, SlogiRepairWorkspaceCodec: codec }
  const context = createContext({ localStorage, window, CustomEvent: class CustomEvent {} })
  for (const script of ['professional-core.js', 'workflow-storage.js']) {
    runInContext(readFileSync(resolve(__dirname, '..', script), 'utf8'), context)
  }
  return { raw, ...window }
}

test('repair codec preserves unicode, missing and zero values and makes repeated projects fit workspace limits', () => {
  const locations = Array.from({ length: 5 }, (_, index) => location(String(index), 1240))
  const packed = codec.packLocations(locations)
  const uncompressedSize = Buffer.byteLength(JSON.stringify(locations))
  const compressedSize = Buffer.byteLength(JSON.stringify(packed))
  assert.ok(uncompressedSize > 1048576)
  assert.ok(compressedSize < 256 * 1024)
  assert.deepEqual(codec.unpackLocations(packed), locations)
  assert.deepEqual(codec.packLocations(packed), packed)
  assert.equal(packed[0].phase0.spaceCard.work.repair.calendarEvents[0].date, '2026-12-01')
})

test('codec leaves small and pre-existing uncompressed repair entries readable', () => {
  const existing = [location('old', 2), { id: 'existing', address: 'Москва' }]
  assert.deepEqual(codec.unpackLocations(existing), existing)
  assert.deepEqual(codec.packLocations(existing), existing)
  const invalid = location('invalid')
  invalid.phase0.spaceCard.work.repair.estimate = 'slogi-repair-gzip-v1:invalid'
  assert.throws(() => codec.unpackLocations([invalid]), /Не удалось прочитать сохранённые документы ремонта/)
  const compressed = gzipSync(JSON.stringify({ value: 'Сохранено в прежней сессии' }))
  invalid.phase0.spaceCard.work.repair.estimate = `slogi-repair-gzip-v1:${compressed.toString('base64')}`
  assert.deepEqual(codec.unpackLocations([invalid])[0].phase0.spaceCard.work.repair.estimate, { value: 'Сохранено в прежней сессии' })
  compressed.writeUInt32LE(1, compressed.length - 4)
  invalid.phase0.spaceCard.work.repair.estimate = `slogi-repair-gzip-v1:${compressed.toString('base64')}`
  assert.throws(() => codec.unpackLocations([invalid]), /Не удалось прочитать сохранённые документы ремонта/)
})

test('legacy storage adapters share compact locations and preserve repair documents on archive and restore', () => {
  const { raw, SlogiPro: pro, SlogiWorkflow: workflow } = browser()
  const fixture = location('stored', 525)
  pro.writeLocations([fixture])
  assert.match(raw.get('slogi_locations_v1'), /slogi-repair-gzip-v1:/)
  assert.deepEqual(json(workflow.getProject(fixture.id)), json(fixture))

  workflow.updateProject(fixture.id, { address: 'Москва, Тестовая улица' })
  const saved = pro.readLocations()[0]
  assert.equal(saved.address, 'Москва, Тестовая улица')
  assert.deepEqual(json(saved.phase0), json(fixture.phase0))
  pro.softDeleteProject(saved)
  assert.match(raw.get('slogi_professional_state_v2'), /slogi-repair-gzip-v1:/)
  assert.deepEqual(json(pro.read().trash.projects[0].phase0), json(fixture.phase0))
  pro.writeLocations([])
  assert.equal(pro.restoreProject(fixture.id), true)
  assert.deepEqual(json(workflow.getProject(fixture.id).phase0), json(fixture.phase0))
})
