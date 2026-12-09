import assert from 'node:assert/strict'
import test from 'node:test'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { dirname, extname, join, normalize, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = resolve(dirname(dirname(fileURLToPath(import.meta.url))))
const publicRoot = join(root, 'frontend', '.output', 'public')
const chromePath = String(process.env.SLOGI_LOCAL_CHROME || '')
const nodeModules = String(process.env.SLOGI_NODE_MODULES || '')
const repairMatrixPath = process.env.SLOGI_REPAIR_MATRIX
const hasBrowserRuntime = Boolean(chromePath && nodeModules)

async function matrixFixture(page) {
  const buffer = await page.evaluate(async () => {
    const sheets = {
      'Мебель и оснащение': {
        A5: 'Наименование', B5: 'Цена, ₽', C5: 'Кол-во',
        A30: 'КАБИНЕТЫ', A31: 'Стул кабинета (пробный)', B31: 3200, C31: { formula: 'D3', cached: 6 }, A44: 'ИТОГО КАБИНЕТЫ'
      },
      'Материлы': {
        A22: 'САНУЗЕЛ', A24: 'Унитаз (пробный)', B24: 5000, C24: { formula: "'Мебель и оснащение'!D4", cached: 2 }
      },
      'Бюджет объекта': {},
      'Работа': {},
      'Техника': {},
      'Стартовый ОК_ИиМ': {},
      'Стартовый ОК_ОР': {},
      'Стартовый ОК_МБ+Открытие': {}
    }
    const prefix = 'http://schemas.openxmlformats.org'
    const xmlns = `${prefix}/spreadsheetml/2006/main`
    const relNs = `${prefix}/officeDocument/2006/relationships`
    const xmlEscape = (value) => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    const encoder = new TextEncoder()
    const entry = (name, value) => ({ name, data: encoder.encode(value) })
    const sheetNames = Object.keys(sheets)
    const entries = [
      entry('xl/workbook.xml', `<x:workbook xmlns:x="${xmlns}" xmlns:r="${relNs}"><x:sheets>${sheetNames.map((name, i) => `<x:sheet name="${name}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</x:sheets></x:workbook>`),
      entry('xl/_rels/workbook.xml.rels', `<Relationships xmlns="${prefix}/package/2006/relationships">${sheetNames.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${relNs}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}</Relationships>`)
    ]
    for (const [index, sheet] of Object.values(sheets).entries()) {
      const worksheetRows = new Map()
      for (const [ref, value] of Object.entries(sheet)) {
        const row = Number(ref.replace(/^[A-Z]+/, ''))
        const cells = worksheetRows.get(row) ?? []
        if (typeof value === 'string') cells.push(`<x:c r="${ref}" t="inlineStr"><x:is><x:t>${xmlEscape(value)}</x:t></x:is></x:c>`)
        else if (typeof value === 'number') cells.push(`<x:c r="${ref}"><x:v>${value}</x:v></x:c>`)
        else cells.push(`<x:c r="${ref}"><x:f>${xmlEscape(value.formula)}</x:f><x:v>${value.cached}</x:v></x:c>`)
        worksheetRows.set(row, cells)
      }
      const rows = [...worksheetRows].map(([row, cells]) => `<x:row r="${row}">${cells.join('')}</x:row>`).join('')
      entries.push(entry(`xl/worksheets/sheet${index + 1}.xml`, `<x:worksheet xmlns:x="${xmlns}"><x:sheetData>${rows}</x:sheetData></x:worksheet>`))
    }
    return Array.from(new Uint8Array(await (await window.OfficeZip.zip(entries)).arrayBuffer()))
  })
  return {
    name: 'Пробный шаблон.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(buffer)
  }
}

test('settings import the matrix and update an open repair document without reopening it', { skip: !hasBrowserRuntime }, async () => {
  const { chromium } = await import(pathToFileURL(join(nodeModules, 'playwright', 'index.mjs')).href)
  const mime = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.woff2': 'font/woff2'
  }

  const server = createServer(async (request, response) => {
    const pathname = decodeURIComponent(new URL(request.url || '/', 'http://127.0.0.1').pathname)
    const relative = pathname === '/' ? 'index.html' : pathname.slice(1)
    const target = normalize(join(publicRoot, relative))
    if (!target.startsWith(normalize(publicRoot))) return response.writeHead(404).end()
    try {
      const bytes = await readFile(target)
      response.writeHead(200, {
        'Content-Type': mime[extname(target)] || 'application/octet-stream',
        'Cache-Control': 'no-store'
      })
      response.end(bytes)
    } catch {
      response.writeHead(404).end()
    }
  })

  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen))
  const origin = `http://127.0.0.1:${server.address().port}`
  const browser = await chromium.launch({ headless: true, executablePath: chromePath })
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })

  await context.addInitScript(() => {
    if (document.documentElement) document.documentElement.setAttribute('data-slogi-access', 'granted')
  })
  await context.route(/\/legacy\/shared-workspace\.js(?:\?|$)/, route => route.fulfill({
    status: 200,
    contentType: 'application/javascript',
    body: `
      document.documentElement.setAttribute('data-slogi-access','granted');
      window.SlogiCloud={ready:true,user:{id:'settings-repair-browser',user_metadata:{role:'Администратор'}},workspaceId:'settings-repair-browser',sync:async()=>{sessionStorage.setItem('testSlogiSyncCalled','yes');return true;},schedulePush(){}};
      window.dispatchEvent(new CustomEvent('slogi:workspace-ready'));
    `
  }))

  const page = await context.newPage()
  await page.clock.setFixedTime(new Date('2026-10-10T09:00:00+03:00'))
  const issues = []
  page.on('pageerror', error => issues.push(error.message))
  page.on('console', message => {
    if (message.type() === 'error') issues.push(message.text())
  })

  try {
    await page.goto(`${origin}/settings.html`, { waitUntil: 'domcontentloaded' })
    await page.getByRole('heading', { name: 'Настройки', exact: true }).waitFor()
    await page.locator('.estimate-settings').waitFor()
    await page.getByRole('heading', { name: 'Шаблон сметы ремонта', exact: true }).waitFor()

    const saveButton = page.getByRole('button', { name: 'Сохранить', exact: true })
    assert.equal(await saveButton.isEnabled(), true, 'Save must stay enabled when the form is unchanged')
    assert.equal(await page.getByRole('button', { name: 'Отменить изменения', exact: true }).isDisabled(), true)
    assert.ok(await page.locator('.estimate-section').count() >= 3)
    assert.ok(await page.getByRole('heading', { name: 'Мебель', exact: true }).count() >= 1)
    assert.equal(
      await page.locator('.settings-intro p, .estimate-section-header > p, .estimate-no-items, .settings-save-bar > span').count(),
      0,
      'Removed explanatory copy must not return'
    )
    const settingsCopy = await page.locator('.estimate-settings').innerText()
    for (const removedText of [
      'Этот шаблон используется для автоматического формирования документов ремонта',
      'Раздел будет повторён',
      'Раздел будет добавлен в смету один раз',
      'В подразделе пока нет трат',
      'Все изменения сохранены',
      'Есть несохранённые изменения'
    ]) assert.equal(settingsCopy.includes(removedText), false, `Unexpected copy: ${removedText}`)

    const layoutOverflow = () => page.evaluate(() => ({
      document: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      page: document.querySelector('.settings-page').scrollWidth - document.querySelector('.settings-page').clientWidth,
      editor: document.querySelector('.estimate-settings').scrollWidth - document.querySelector('.estimate-settings').clientWidth,
      sections: Math.max(0, ...Array.from(document.querySelectorAll('.estimate-section')).map(node => node.scrollWidth - node.clientWidth))
    }))
    const desktop = await layoutOverflow()
    for (const [area, overflow] of Object.entries(desktop)) assert.ok(overflow <= 1, `${area} overflows by ${overflow}px on desktop`)

    await page.setViewportSize({ width: 390, height: 844 })
    const mobile = await layoutOverflow()
    for (const [area, overflow] of Object.entries(mobile)) assert.ok(overflow <= 1, `${area} overflows by ${overflow}px on mobile`)
    assert.equal(await saveButton.isEnabled(), true)
    await page.setViewportSize({ width: 1440, height: 900 })

    const workbookInput = page.locator('input[accept^=".xlsx"]')
    assert.equal(await page.getByRole('button', { name: 'Загрузить шаблон Excel', exact: true }).isEnabled(), true)
    const workbook = repairMatrixPath || await matrixFixture(page)
    await workbookInput.setInputFiles(workbook)
    await page.getByText('Типовые позиции загружены в шаблон сметы.', { exact: true }).waitFor()
    assert.equal(await page.evaluate(() => sessionStorage.getItem('testSlogiSyncCalled')), 'yes')
    const imported = await page.evaluate(() => {
      const settings = window.SlogiPro.read().settings.repairEstimateTemplate
      return settings.sections.flatMap(section => section.subsections.flatMap(subsection =>
        subsection.items.map(item => ({ id: item.id, name: item.name, notes: item.notes, scope: section.scope }))))
    })
    assert.ok(imported.some(row => row.scope === 'cabinet'), 'Cabinet positions are loaded')
    assert.ok(imported.some(row => row.scope === 'restroom'), 'Restroom positions are loaded')
    if (repairMatrixPath) {
      const bySource = {}
      for (const row of imported) {
        const source = /^matrix-([a-z]+)-\d+$/.exec(row.id)?.[1]
        if (source) bySource[source] = (bySource[source] || 0) + 1
      }
      assert.deepEqual(bySource, { materials: 23, furniture: 48, technology: 6, teaching: 168, supplies: 74, work: 2, budget: 6 })
      assert.equal(imported.length, 327, 'The supplied workbook is imported in full')
      assert.equal(imported.find(row => row.id === 'matrix-furniture-43')?.scope, 'cabinet')
      assert.equal(imported.filter(row => row.notes?.includes('2-я точка')).length, 55)
    } else {
      assert.deepEqual(imported.find(row => row.name === 'Стул кабинета (пробный)')?.scope, 'cabinet')
      assert.deepEqual(imported.find(row => row.name === 'Унитаз (пробный)')?.scope, 'restroom')
    }
    await workbookInput.setInputFiles(workbook)
    await page.getByText('Этот шаблон Excel уже загружен.', { exact: true }).waitFor()
    assert.equal(await page.getByRole('button', { name: 'Отменить изменения', exact: true }).isDisabled(), true)

    await page.evaluate(() => {
      const estimate = window.SlogiRepairEstimate
      const pro = window.SlogiPro
      const settings = pro.read().settings.repairEstimateTemplate
      const project = {
        id: 'settings-repair-browser-fixture',
        address: 'Москва, улица Автосинхронизации, 1',
        area: 120,
        ceilingHeight: 3.2,
        phase0: {
          revision: 3,
          source: 'manual',
          listingUrl: 'https://example.test/listing/settings-repair-browser-fixture',
          spaceCard: {
            id: 'settings-repair-browser-fixture',
            address: 'Москва, улица Автосинхронизации, 1',
            listingUrl: 'https://example.test/listing/settings-repair-browser-fixture',
            area: 120,
            ceilingHeight: 3.2,
            work: {
              status: 'closed',
              stage: 'repair',
              pipeline: { status: 'repair' },
              approval: { status: 'agreed', signedLeaseDate: '2026-10-01', documents: {} },
              repair: { stage: 'documents', enteredAt: '2026-10-01T09:00:00.000Z', updatedAt: '2026-10-01T09:00:00.000Z' }
            }
          }
        }
      }
      const generated = estimate.generateAll(project, settings, {
        actorId: 'settings-repair-browser',
        cabinetsCount: 1,
        restroomsCount: 1,
        startDate: '2026-10-01',
        repairDurationDays: 30,
        paymentForm: 'Безналичный расчёт'
      }, { now: '2026-10-01T09:00:00.000Z' })
      const state = pro.read()
      state.settings = { ...(state.settings || {}), repairEstimateTemplate: settings }
      pro.write(state, 'browser-fixture-settings')
      pro.writeLocations([generated], 'browser-fixture-locations')
    })

    await page.goto(`${origin}/repair.html?section=documents`, { waitUntil: 'domcontentloaded' })
    await page.getByRole('heading', { name: 'Документы для ремонта', exact: true }).waitFor()
    await page.getByRole('button', { name: 'Открыть документы', exact: true }).click()
    const card = page.locator('.property-card')
    await card.getByRole('heading', { name: 'Ремонт помещения', exact: true }).waitFor()
    assert.equal(await card.getByRole('list', { name: 'Документы ремонта' }).getByRole('listitem').count(), 5)
    await card.getByRole('button', { name: 'Параметры', exact: true }).click()
    const parameters = card.getByRole('dialog', { name: 'Параметры ремонта', exact: true })
    await parameters.getByLabel('Кабинеты', { exact: true }).fill('3')
    await parameters.getByLabel('Санузлы', { exact: true }).fill('2')
    await parameters.getByRole('button', { name: 'Применить и пересчитать', exact: true }).click()
    await parameters.waitFor({ state: 'hidden' })
    const quantities = await page.evaluate(() => {
      const project = window.SlogiPro.readLocations()[0]
      const state = project.phase0.spaceCard.work.repair
      return state.estimate.sections.flatMap(section => section.subsections.flatMap(subsection =>
        subsection.items.map(item => ({ templateItemId: item.templateItemId, quantity: item.quantity }))))
    })
    assert.deepEqual(quantities.filter(row => row.templateItemId === 'matrix-furniture-31').map(row => row.quantity), [1, 1, 1])
    if (repairMatrixPath) {
      assert.deepEqual(quantities.filter(row => row.templateItemId === 'matrix-furniture-43').map(row => row.quantity), [1, 1, 1])
    }
    assert.deepEqual(quantities.filter(row => row.templateItemId === 'matrix-materials-24').map(row => row.quantity), [1, 1])
    await card.getByRole('button', { name: 'Открыть · Заказные позиции', exact: true }).click()
    const customOrders = card.getByRole('dialog', { name: 'Заказные позиции', exact: true })
    await customOrders.waitFor()

    const cardMarker = `same-card-${Date.now()}`
    await card.evaluate((node, marker) => { node.dataset.browserSyncMarker = marker }, cardMarker)
    const urlBeforeTemplateUpdate = page.url()
    const customPosition = 'Стойка ресепшен на заказ — browser sync'

    await page.evaluate(({ customPosition }) => {
      const estimate = window.SlogiRepairEstimate
      const pro = window.SlogiPro
      const state = pro.read()
      const current = state.settings?.repairEstimateTemplate || estimate.defaultSettings()
      const section = current.sections.find(item => item.scope === 'cabinet')
      const subsection = section.subsections.find(item => item.kind === 'furniture')
      const updated = estimate.addTemplateItem(current, {
        actorId: 'settings-repair-browser',
        sectionId: section.id,
        subsectionId: subsection.id,
        name: customPosition,
        price: 125000,
        quantity: 1,
        unit: 'шт.',
        link: 'https://example.test/custom-desk',
        customMade: true
      }, { now: '2026-10-31T09:00:00.000Z' })
      state.settings = { ...(state.settings || {}), repairEstimateTemplate: updated }
      pro.write(state, 'repair-estimate-template-update')
    }, { customPosition })

    await page.waitForFunction(value => Array.from(document.querySelectorAll('.property-card .repair-edit-rows input[type="text"]'))
      .some(input => input.value === value), customPosition)
    assert.equal(page.url(), urlBeforeTemplateUpdate, 'Template sync must not navigate or remount the page')
    assert.equal(await card.getAttribute('data-browser-sync-marker'), cardMarker, 'The open property card must not remount')
    assert.equal(await customOrders.isVisible(), true, 'An open document remains open')

    const synchronizedState = await page.evaluate(({ customPosition }) => {
      const project = window.SlogiPro.readLocations()[0]
      const repair = project.phase0.spaceCard.work.repair
      const estimateRows = repair.estimate.sections.flatMap(section => section.subsections.flatMap(subsection => subsection.items))
      return {
        estimateRow: estimateRows.find(row => row.name === customPosition),
        documentRow: repair.documentPack.documents.customOrders.rows.find(row => row.name === customPosition),
        templateSignature: repair.estimate.templateSignature,
        currentSignature: window.SlogiRepairEstimate.settingsSignature(window.SlogiPro.read().settings.repairEstimateTemplate)
      }
    }, { customPosition })
    assert.equal(synchronizedState.estimateRow?.customMade, true)
    assert.equal(synchronizedState.documentRow?.customMade, true)
    assert.equal(synchronizedState.documentRow?.price, 125000)
    assert.equal(synchronizedState.templateSignature, synchronizedState.currentSignature)

    await customOrders.getByRole('button', { name: 'Закрыть окно', exact: true }).click()
    const approvalButton = card.getByRole('button', { name: 'Документы согласованы', exact: true })
    await approvalButton.click()
    const approval = card.getByRole('dialog', { name: 'Согласование документов', exact: true })
    const preview = await approval.locator('.repair-calendar-points li').evaluateAll(points => points.map(point => ({
      name: point.querySelector('span').textContent,
      date: point.querySelector('time').dateTime
    })))
    assert.equal(preview.length, 6)
    assert.equal(preview[0].date, '2026-10-01')
    const currentRepair = () => page.evaluate(() => {
      const { phase0 } = window.SlogiPro.readLocations()[0]
      return phase0.spaceCard.work.repair
    })
    assert.equal((await currentRepair()).stage, 'documents')
    assert.equal((await currentRepair()).calendarEvents?.length || 0, 0)
    await approval.getByRole('button', { name: 'Отменить', exact: true }).click()
    await approval.waitFor({ state: 'hidden' })
    await approvalButton.click()
    await approval.getByRole('button', { name: 'Подтвердить согласование', exact: true }).click()
    await page.waitForURL(/repair\.html\?section=repair/)
    await page.getByRole('heading', { name: 'Процесс ремонта', exact: true }).waitFor()
    const agreedRepair = await currentRepair()
    assert.equal(agreedRepair.stage, 'repair')
    assert.equal(agreedRepair.documentPack.status, 'agreed')
    assert.deepEqual(agreedRepair.calendarEvents.map(point => ({ name: point.title, date: point.date })), preview)
    assert.equal(new Set(agreedRepair.calendarEvents.map(point => point.id)).size, preview.length)
    await page.getByRole('button', { name: 'Календарь', exact: true }).click()
    await page.getByRole('button', { name: /Контроль ремонта Начало ремонта/ }).waitFor()
    assert.equal(await page.locator('.agenda-item.is-repair-control-point').filter({ hasText: 'Начало ремонта' }).count(), 1)

    if (repairMatrixPath) {
      const bytes = await page.evaluate(() => {
        const { SlogiPro: pro } = window
        const encode = value => new TextEncoder().encode(JSON.stringify(value)).length
        const [stored] = JSON.parse(localStorage.getItem('slogi_locations_v1'))
        const [hydrated] = pro.readLocations()
        const storedRepair = stored.phase0.spaceCard.work.repair
        const hydratedRepair = hydrated.phase0.spaceCard.work.repair
        return {
          locations: encode(pro.readLocations()),
          workspace: encode(pro.read()),
          storedLocations: encode([stored]),
          estimate: encode(storedRepair.estimate),
          documents: encode(storedRepair.documentPack),
          gzip: [3, 6, 9].map(level => ['estimate', 'documentPack'].map(field => window.pako.gzip(JSON.stringify(hydratedRepair[field]), { level }).length))
        }
      })
      console.log(`Matrix fixture storage: ${bytes.locations} hydrated bytes and ${bytes.storedLocations} stored bytes for the 3/2 project, ${bytes.workspace} bytes for workspace settings`)
      console.log(`Matrix fixture payload: estimate=${bytes.estimate}, documents=${bytes.documents}, other=${bytes.storedLocations - bytes.estimate - bytes.documents}, raw gzip [3,6,9]=${JSON.stringify(bytes.gzip)}`)
      assert.ok(bytes.storedLocations < bytes.locations * .25, 'Repair documents remain compact in browser storage')
      assert.ok(bytes.storedLocations + bytes.workspace < 2 ** 19, 'The fixture with a real matrix uses less than half of the shared workspace limit')
    }
    assert.deepEqual(issues, [])
    console.log('nuxt settings/repair browser: PASS')
  } finally {
    await context.close().catch(() => {})
    await browser.close().catch(() => {})
    await new Promise(resolveClose => server.close(resolveClose))
  }
})
