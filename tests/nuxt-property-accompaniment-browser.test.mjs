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

test('a saved work card opens accompaniment with a confirmed ceiling and no exact measurement', {
  skip: !chromePath || !nodeModules,
  timeout: 30_000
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
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    await context.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort())
    await context.route('**/legacy/shared-workspace.js', route => route.fulfill({
      contentType: 'application/javascript',
      body: `
        document.documentElement.setAttribute('data-slogi-access', 'granted');
        window.SlogiCloud = {
          ready: true,
          user: { id: 'accompaniment-test', user_metadata: { role: 'Администратор' } },
          workspaceId: 'accompaniment-test',
          sync: async () => ({}),
          schedulePush() {},
          async saveAttachment(_id, _type, _blob, _name, options) { options?.onProgress?.(100) }
        };
        window.dispatchEvent(new CustomEvent('slogi:workspace-ready'));
      `
    }))
    await context.addInitScript(() => {
      const storageKey = 'slogi_locations_v1'
      if (localStorage.getItem(storageKey)) return
      const id = 'accompaniment-browser-fixture'
      const address = 'Россия, Москва, Полярная улица, 12'
      localStorage.setItem(storageKey, JSON.stringify([{
        id,
        address,
        status: 'В работе',
        phase0: { source: 'manual', revision: 1, spaceCard: {
          id, address, source: 'manual', work: {
            status: 'in_work', stage: 'contact_pending', takenAt: '2026-10-31T08:00:00Z',
            pipeline: { status: 'contact_pending' }, viewings: []
          }
        } }
      }]))
    })

    const page = await context.newPage()
    page.setDefaultTimeout(5000)
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.goto(`${origin}/in-work.html`, { waitUntil: 'domcontentloaded' })
    const item = page.locator('.premises-row').filter({ hasText: 'Москва, Полярная улица, 12' })
    await item.getByRole('button', { name: 'Заполнить данные', exact: true }).click()
    const card = page.getByRole('dialog')
    const accompaniment = card.getByRole('button', { name: 'Сопровождение', exact: true })
    const proposal = card.getByRole('button', { name: 'КП', exact: true })
    assert.equal(await accompaniment.isDisabled(), true)
    await card.locator('.property-workflow-hint').filter({ hasText: /для сопровождения заполните.*аренда в месяц/iu }).waitFor()

    const row = label => card.locator('.form-row').filter({ has: page.getByText(label, { exact: true }) })
    const choose = (label, text) => row(label).locator('.choice-pills button').filter({ hasText: new RegExp(`^${text}$`) }).click()
    await row('Название кластера').locator('input').fill('Медведково')
    await choose('Входит в кластер', 'Да')
    await choose('Объект СЛОГИ в кластере', 'Нет')
    await row('Место в ТОП-35').locator('input').fill('27')
    await row('Аренда в месяц').locator('input').fill('330000')
    await row('Площадь, м²').locator('input').fill('120')
    await choose('Площадь, м²', 'Да')
    await row('Средняя в кластере').locator('input').fill('1397')
    for (const label of ['Входная группа', 'Окна есть', 'Окна открываются', 'Высота потолков, м']) {
      await choose(label, 'Да')
    }
    await row('Ремонт').locator('select').selectOption({ label: 'Бетон' })
    assert.equal(await row('Высота потолков, м').locator('input').inputValue(), '')
    assert.equal(await card.getByLabel(/^Объявление/u).inputValue(), '')
    await card.getByRole('button', { name: 'Сохранить', exact: true }).click()
    await card.waitFor({ state: 'hidden' })

    await page.reload({ waitUntil: 'domcontentloaded' })
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('slogi_locations_v1'))[0])
    assert.equal(stored.id, 'accompaniment-browser-fixture')
    assert.equal(stored.phase0.spaceCard.rentMonthly, 330000)
    assert.equal(stored.phase0.spaceCard.area, 120)
    assert.equal(stored.phase0.spaceCard.ceilingHeight ?? null, null)
    assert.equal(stored.phase0.spaceCard.ceilingHeightConfirmed, 'yes')
    assert.equal(stored.phase0.spaceCard.listingUrl, '')
    assert.equal(stored.phase0.spaceCard.repair, 'none')
    assert.equal(stored.phase0.spaceCard.work.status, 'in_work')

    await page.setViewportSize({ width: 390, height: 844 })
    await item.getByRole('button', { name: 'Назначить просмотр', exact: true }).click()
    await card.getByRole('heading', { name: 'Контакт арендодателя' }).waitFor()
    await card.getByRole('heading', { name: 'Фото и видео помещения' }).waitFor()
    assert.equal(await accompaniment.isEnabled(), true)
    assert.equal(await proposal.isDisabled(), true)
    assert.equal(await card.getByRole('button', { name: 'Согласование', exact: true }).isDisabled(), true)
    await page.setViewportSize({ width: 1440, height: 900 })
    await card.getByRole('button', { name: 'Объект', exact: true }).click()
    assert.equal(await row('Ремонт').locator('option:checked').innerText(), 'Бетон')
    assert.equal(await row('Высота потолков, м').locator('input').inputValue(), '')
    await accompaniment.click()

    const past = new Intl.DateTimeFormat('sv-SE', {
      timeZone: 'Europe/Moscow', dateStyle: 'short', timeStyle: 'short'
    }).format(new Date(Date.now() - 3_600_000)).replace(' ', 'T')
    await card.getByLabel('Дата и время').fill(past)
    await card.getByLabel('Имя / организация').fill('Арендодатель')
    await card.getByLabel('Ответственный', { exact: true }).fill('Ответственный сотрудник')
    await card.getByRole('button', { name: 'Назначить', exact: true }).click()
    const complete = card.getByRole('button', { name: 'Завершить просмотр', exact: true })
    await complete.waitFor()
    assert.equal(await complete.isDisabled(), true)

    await card.locator('input[accept="image/*"]').setInputFiles({
      name: 'fixture-photo.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('photo')
    })
    await card.getByText('fixture-photo.jpg').waitFor()
    assert.equal(await complete.isDisabled(), true)
    assert.equal(await proposal.isDisabled(), true)

    await card.locator('input[accept="video/*"]').setInputFiles({
      name: 'fixture-video.mp4', mimeType: 'video/mp4', buffer: Buffer.from('video')
    })
    await card.getByText('fixture-video.mp4').waitFor()
    assert.equal(await proposal.isDisabled(), true)
    await complete.click()
    await card.getByText('Просмотр завершён', { exact: true }).waitFor()
    const formProposal = card.getByRole('button', { name: 'Сформировать КП', exact: true })
    assert.equal(await formProposal.isEnabled(), true)

    await card.locator('.attachment-list li').filter({ hasText: 'fixture-video.mp4' })
      .getByRole('button', { name: 'Удалить', exact: true }).click()
    await card.getByText('fixture-video.mp4').waitFor({ state: 'detached' })
    assert.equal(await formProposal.isDisabled(), true)
    assert.equal(await proposal.isDisabled(), true)
    await card.locator('input[accept="video/*"]').setInputFiles({
      name: 'fixture-video.mp4', mimeType: 'video/mp4', buffer: Buffer.from('video')
    })
    await card.getByText('fixture-video.mp4').waitFor()

    await proposal.click()
    await card.getByRole('heading', { name: 'Коммерческие условия' }).waitFor()
    await card.getByLabel('Арендные каникулы, дней').fill('45')
    await card.getByLabel(/базовая арендная ставка/iu).fill('2750')
    await card.getByLabel(/ставка на льготный период/iu).fill('2000')
    await card.getByLabel('Срок льготного периода, дней').fill('30')
    await card.getByRole('button', { name: 'Подготовить КП', exact: true }).click()
    await page.waitForURL(url => url.pathname === '/proposal.html')
    await page.getByRole('heading', { name: 'Коммерческое предложение', exact: true }).waitFor()
    const storedProjects = await page.evaluate(() => JSON.parse(localStorage.getItem('slogi_locations_v1')))
    assert.equal(storedProjects.length, 1)
    assert.equal(storedProjects[0].id, stored.id)
    const work = storedProjects[0].phase0.spaceCard.work
    assert.equal(work.pipeline.status, 'proposal_started')
    assert.equal(work.proposal.status, 'prepared')
    assert.equal(work.proposal.baseRentRate, 2750)
    assert.match(work.proposal.docxName, /\.docx$/u)
    assert.deepEqual(errors, [])
  } finally {
    await browser?.close()
    await new Promise(close => server.close(close))
  }
})
