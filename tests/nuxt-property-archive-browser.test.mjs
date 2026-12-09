import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { dirname, extname, join, resolve, sep } from 'node:path'
import test from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const publicRoot = join(root, 'frontend', '.output', 'public')
const chromePath = process.env.SLOGI_LOCAL_CHROME
const nodeModules = process.env.SLOGI_NODE_MODULES
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.geojson': 'application/geo+json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml'
}

const routes = [
  { slug: 'work', path: '/in-work.html', heading: 'Помещения в работе', action: 'Открыть просмотр' },
  { slug: 'proposal', path: '/proposal.html', heading: 'Коммерческое предложение', action: 'Открыть КП' },
  { slug: 'approval', path: '/approvals.html', heading: 'Согласование', action: 'Открыть согласование' },
  { slug: 'documents', path: '/repair.html?section=documents', heading: 'Документы для ремонта' },
  { slug: 'repair', path: '/repair.html?section=repair', heading: 'Процесс ремонта' },
  { slug: 'handover', path: '/repair.html?section=handover', heading: 'Выход из ремонта' },
  { slug: 'center', path: '/slogi-objects.html', heading: 'Текущие объекты СЛОГИ', row: '.slogi-object-card' }
].map((route, index) => ({
  row: '.premises-row',
  ...route,
  id: `archive-test-${route.slug}`,
  address: `Москва, Архивная улица, ${index + 1}`,
  reason: `Свободная причина для этапа «${route.heading}».`
}))

const legacyArchive = {
  id: 'legacy-archive-test',
  address: 'Москва, Архивная улица, 100',
  phase0: {
    revision: 1,
    spaceCard: {
      work: {
        status: 'closed', stage: 'archived', pipeline: { status: 'archived' },
        approval: { status: 'rejected', rejectionReason: 'other', rejectionComment: 'Причина из прежней формы.' }
      }
    }
  }
}

function fixture(route) {
  const { id, address, slug } = route
  if (slug === 'center') return { id, address, entityType: 'slogi_center', geo: { lat: 55.8, lng: 37.6 }, isSlogiCenterOpen: true }
  const work = { status: 'closed', pipeline: {} }
  if (slug === 'work') {
    work.status = 'in_work'
    work.stage = 'viewing_scheduled'
    work.pipeline.status = 'viewing_scheduled'
    work.activeViewingId = 'archive-test-viewing'
    work.viewings = [{
      id: work.activeViewingId,
      status: 'scheduled',
      startsAt: new Date(Date.now() + 3_600_000).toISOString(),
      attachments: [{ id: 'preserved-photo', kind: 'photo', status: 'uploaded' }]
    }]
  } else if (slug === 'proposal') {
    work.stage = 'proposal_handoff'
    work.pipeline.status = 'proposal_started'
    work.proposal = { status: 'draft' }
  } else if (slug === 'approval') {
    work.stage = 'approval'
    work.pipeline.status = 'approval_pending'
    work.proposal = { status: 'sent', docxName: 'КП.docx' }
    work.approval = { status: 'pending', documents: {} }
  } else {
    work.stage = 'repair'
    work.pipeline.status = 'repair'
    work.approval = { status: 'agreed', documents: {} }
    work.repair = { stage: slug, documents: [] }
  }
  return { id, address, phase0: { source: 'manual', revision: 1, spaceCard: { id, address, work } } }
}

test('active property stages use one refusal dialog and retain the record in the archive', {
  skip: !chromePath || !nodeModules,
  timeout: 60_000
}, async () => {
  const { chromium } = await import(pathToFileURL(join(nodeModules, 'playwright', 'index.mjs')).href)
  const server = createServer(async (request, response) => {
    try {
      const path = decodeURIComponent(new URL(request.url, 'http://127.0.0.1').pathname)
      const file = resolve(publicRoot, `.${path}`)
      if (!file.startsWith(`${publicRoot}${sep}`)) return response.writeHead(404).end()
      const content = await readFile(file)
      response.writeHead(200, { 'Content-Type': mime[extname(file)] || 'application/octet-stream' }).end(content)
    } catch {
      response.writeHead(404).end()
    }
  })
  await new Promise((start, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', start)
  })
  const origin = `http://127.0.0.1:${server.address().port}`
  let browser
  try {
    browser = await chromium.launch({ executablePath: chromePath, headless: true })
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true })
    await context.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort())
    await context.route('**/legacy/shared-workspace.js', route => route.fulfill({
      contentType: 'application/javascript',
      body: `
        document.documentElement.setAttribute('data-slogi-access', 'granted');
        window.SlogiCloud = {
          ready: true,
          user: { id: 'archive-test', user_metadata: { role: 'Администратор' } },
          workspaceId: 'archive-test',
          sync: async () => ({}),
          schedulePush() {}
        };
        window.dispatchEvent(new CustomEvent('slogi:workspace-ready'));
      `
    }))
    await context.addInitScript(projects => {
      const key = 'slogi_locations_v1'
      if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(projects))
    }, [...routes.map(fixture), legacyArchive])

    const page = await context.newPage()
    page.setDefaultTimeout(5000)
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    const findStored = id => page.evaluate(projectId => {
      const projects = JSON.parse(localStorage.getItem('slogi_locations_v1'))
      return projects.filter(project => project.id === projectId)
    }, id)

    for (const route of routes) {
      await page.goto(`${origin}${route.path}`, { waitUntil: 'domcontentloaded' })
      await page.getByRole('heading', { name: route.heading, exact: true }).waitFor()
      const row = page.locator(route.row).filter({ hasText: route.address })
      const refuse = item => item.getByRole('button', { name: 'Отказ', exact: true })
      await row.waitFor()
      assert.equal(await refuse(row).isEnabled(), true)
      let actionTarget = row
      let propertyCard

      if (route.slug === 'work' || route.slug === 'approval') {
        await row.getByRole('button', { name: route.action, exact: true }).click()
        propertyCard = page.locator('.property-dialog')
        await propertyCard.waitFor()
        await propertyCard.getByRole('heading', { name: route.slug === 'work' ? 'Контакт арендодателя' : 'Документы согласования' }).waitFor()
        assert.equal(await propertyCard.getByRole('button', { name: /^(Зафиксировать отказ|Не согласовано)$/u }).count(), 0)
        assert.equal(await propertyCard.getByText('Причина отказа', { exact: true }).count(), 0)
        if (route.slug === 'work') {
          await refuse(propertyCard).click()
          await page.getByRole('heading', { name: 'Отказ от помещения', exact: true }).waitFor()
          await page.keyboard.press('Escape')
          await page.getByRole('heading', { name: 'Отказ от помещения', exact: true }).waitFor({ state: 'hidden' })
          await propertyCard.waitFor()
          assert.equal((await findStored(route.id))[0].archive, undefined)
          await propertyCard.getByRole('button', { name: 'Закрыть', exact: true }).click()
          await propertyCard.waitFor({ state: 'hidden' })

          await page.getByRole('button', { name: 'Календарь', exact: true }).click()
          await page.locator('.agenda-item').filter({ hasText: route.address }).click()
          const event = page.locator('.calendar-modal').filter({ hasText: route.address })
          await refuse(event).click()
          const calendarRejection = page.getByRole('dialog', { name: 'Отказ от помещения', exact: true })
          await calendarRejection.getByRole('button', { name: 'Отменить', exact: true }).click()
          await calendarRejection.waitFor({ state: 'hidden' })
          assert.equal((await findStored(route.id))[0].archive, undefined)
          await page.reload({ waitUntil: 'domcontentloaded' })
          await row.waitFor()
        } else {
          await page.evaluate(id => window.SlogiWorkflow.saveAttachment(id, 'proposal-docx', new Blob(['archived document']), 'КП.docx'), route.id)
          actionTarget = propertyCard
        }
      }

      if (route.slug === 'handover') await page.setViewportSize({ width: 390, height: 844 })
      await refuse(actionTarget).click()
      const dialog = page.getByRole('dialog', { name: 'Отказ от помещения', exact: true })
      await dialog.waitFor()
      await dialog.getByText(route.address, { exact: true }).waitFor()
      assert.equal(await dialog.evaluate(element => element.scrollWidth > element.clientWidth), false)
      const reason = dialog.getByRole('textbox', { name: 'Причина отказа', exact: true })
      const confirm = dialog.getByRole('button', { name: 'Подтвердить отказ', exact: true })
      assert.equal(await confirm.isDisabled(), true)
      await reason.fill('   ')
      assert.equal(await confirm.isDisabled(), true)
      await reason.fill(`  ${route.reason}  `)
      await confirm.click()
      await dialog.waitFor({ state: 'hidden' })
      if (propertyCard) await propertyCard.waitFor({ state: 'hidden' })
      await row.waitFor({ state: 'detached' })
      const records = await findStored(route.id)
      assert.equal(records.length, 1)
      assert.equal(records[0].archive?.reason, route.reason)
      assert.equal(records[0].deletedAt, undefined)
      if (route.slug === 'work') {
        const [viewing] = records[0].phase0.spaceCard.work.viewings
        assert.equal(viewing.status, 'cancelled')
        assert.ok(viewing.attachments.some(item => item.id === 'preserved-photo'))
        await page.getByRole('button', { name: 'Календарь', exact: true }).click()
        assert.equal(await page.locator('.agenda-item').filter({ hasText: route.address }).count(), 0)
      }
      if (route.slug === 'approval') assert.equal(records[0].phase0.spaceCard.work.proposal.docxName, 'КП.docx')
      await page.setViewportSize({ width: 1440, height: 900 })
    }

    await page.getByRole('link', { name: 'Архив', exact: true }).click()
    await page.waitForURL(url => url.pathname === '/archive.html')
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.getByRole('heading', { name: 'Архив', exact: true }).waitFor()
    const archived = page.locator('article.archived-property')
    for (const route of routes) {
      const row = archived.filter({ hasText: route.address })
      await row.locator('.archive-reason').filter({ hasText: route.reason }).waitFor()
      assert.equal(await row.getByRole('button', { name: 'Отказ', exact: true }).count(), 0)
    }
    await archived.filter({ hasText: legacyArchive.address }).locator('.archive-reason').filter({ hasText: 'Причина из прежней формы.' }).waitFor()
    assert.equal(await archived.count(), routes.length + 1)
    await page.getByRole('searchbox', { name: 'Поиск по архиву' }).fill('Согласование')
    assert.equal(await archived.count(), 1)
    const archivedApproval = archived.filter({ hasText: routes.find(route => route.slug === 'approval').address })
    await archivedApproval.locator('summary').click()
    const downloadPromise = page.waitForEvent('download')
    await archivedApproval.getByRole('button', { name: 'Скачать КП.docx', exact: true }).click()
    const download = await downloadPromise
    assert.equal(download.suggestedFilename(), 'КП.docx')
    assert.equal(await readFile(await download.path(), 'utf8'), 'archived document')
    assert.deepEqual(errors, [])
  } finally {
    await browser?.close()
    await new Promise(close => server.close(close))
  }
})
