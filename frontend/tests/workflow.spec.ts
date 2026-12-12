import { test, expect } from '@playwright/test'

test('应用名仅替换首页的使用中提示，保留未使用提示和同名自定义字段', async ({ page }) => {
  await page.route('**/api/status/events', (route) => route.abort())
  await page.route('**/api/status', async (route) => {
    const snapshot = await (await route.fetch()).json()
    snapshot.site.display.background_url = ''
    const device = { kind: 'desktop', os: 'windows', online: 'online', custom_fields: [] }
    snapshot.devices = [
      { name: '未公开应用', state: { using: true } },
      { name: '仅公开应用', state: { app_name: 'QQ' } },
      { name: '未在使用', state: { using: false, app_name: '上次的应用' } },
      {
        name: '空应用名',
        state: { using: true, app_name: '  ' },
        hints: { ...snapshot.site.display, in_use: '在线办公' },
      },
      {
        name: '旧自定义字段',
        state: { using: true, app_name: 12 },
        custom_fields: [{ key: 'app_name', name: '自定义读数', type: 'number' }],
      },
    ].map((item, id) => ({ ...device, ...item, id: String(id) }))
    await route.fulfill({ json: snapshot })
  })
  await page.goto('/')
  await expect(page.locator('.device-activity')).toHaveText([
    '使用中',
    'QQ',
    '未在使用',
    '在线办公',
    '使用中',
  ])
  await expect(page.getByText('上次的应用')).toHaveCount(0)
  await expect(page.locator('.field-readings dt')).toHaveText('自定义读数')
  await expect(page.locator('.field-readings dd')).toHaveText('12')
})

test('手机长设备列表的备案区随页面滚动', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.route('**/api/status/events', (route) => route.abort())
  await page.route('**/api/status', async (route) => {
    const snapshot = await (await route.fetch()).json()
    snapshot.site.display.background_url = ''
    snapshot.site.filings = [{ kind: 'icp', text: '测试备案', url: 'https://beian.miit.gov.cn/' }]
    snapshot.devices = Array.from({ length: 20 }, (_, i) => ({
      id: String(i),
      name: `设备 ${i + 1}`,
      kind: 'desktop',
      os: 'windows',
      online: 'online',
      state: {},
      custom_fields: [],
    }))
    await route.fulfill({ json: snapshot })
  })
  await page.goto('/')
  const footer = page.locator('.public-footer')
  const lastDevice = page.locator('.device-card').last()
  await expect(lastDevice).toContainText('设备 20')
  await expect(footer).not.toBeInViewport()
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
  await expect(footer.getByRole('link', { name: '测试备案' })).toBeInViewport()
  await expect(lastDevice).toBeInViewport({ ratio: 1 })
  const deviceBottom = await lastDevice.evaluate((el) => el.getBoundingClientRect().bottom)
  expect(await footer.evaluate((el) => el.getBoundingClientRect().top)).toBeGreaterThan(
    deviceBottom,
  )
})

test('initialize admin, create device, report, live privacy change and persistence', async ({
  page,
  browser,
  request,
}) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  const defaultBackground = 'https://t.alcy.cc/fj'
  await page.route(defaultBackground, (route) => route.abort())
  await page.goto('/')
  await expect(page.getByRole('link', { name: /管理/ })).toHaveCount(0)
  await expect(page.getByText('暂无公开设备')).toBeVisible()
  await page.goto('/admin')
  await page.getByLabel('管理员密码').fill('Initial123!')
  await page.getByRole('button', { name: '登录管理面板' }).click()
  await expect(page.getByRole('heading', { name: '设置你的密码' })).toBeVisible()
  await page.getByLabel('新密码', { exact: true }).fill('NewPassword123!')
  await page.getByLabel('确认新密码').fill('NewPassword123!')
  await page.getByRole('button', { name: '修改密码并重新登录' }).click()
  await page.getByLabel('管理员密码').fill('NewPassword123!')
  await page.getByRole('button', { name: '登录管理面板' }).click()
  await page.getByRole('button', { name: '＋ 添加设备', exact: true }).click()
  await page.getByLabel('设备名称').fill('开发笔记本')
  await page.getByLabel('设备类别').selectOption('laptop')
  await page.getByLabel('公开活动描述').check()
  await page.getByLabel('公开电池电量').check()
  await expect(page.getByLabel('接收CPU 使用率')).toHaveCount(0)
  await page.getByRole('button', { name: '添加字段', exact: true }).click()
  await page.getByLabel('启用当前应用').check()
  await page.getByLabel('启用CPU 使用率').check()
  await page.getByLabel('字段标识', { exact: true }).fill('power_cable')
  await page.getByLabel('显示名称', { exact: true }).fill('外接电源')
  await page.getByRole('combobox', { name: '字段类型', exact: true }).selectOption('boolean')
  await page.getByRole('button', { name: '创建自定义字段' }).click()
  await page.getByLabel('启用外接电源').check()
  await page.getByLabel('启用内存使用率').check()
  await page.getByLabel('字段标识', { exact: true }).fill('temperature')
  await page.getByLabel('显示名称', { exact: true }).fill('温度（℃）')
  await page.getByRole('combobox', { name: '字段类型', exact: true }).selectOption('number')
  await page.getByRole('button', { name: '创建自定义字段' }).click()
  await expect(page.getByLabel('启用温度（℃）')).not.toBeChecked()
  await page.getByLabel('启用温度（℃）').check()
  await page.getByLabel('字段标识', { exact: true }).fill('note')
  await page.getByLabel('显示名称', { exact: true }).fill('备注')
  await page.getByRole('button', { name: '创建自定义字段' }).click()
  await expect(page.getByLabel('启用备注')).not.toBeChecked()
  await page.getByRole('button', { name: '完成' }).click()
  await expect(page.getByLabel('接收备注')).toHaveCount(0)
  await expect(page.locator('.field-cards > :last-child')).toHaveAccessibleName('添加字段')
  await expect(page.getByLabel('接收当前应用')).not.toBeChecked()
  await expect(page.getByLabel('公开当前应用')).toBeDisabled()
  await page.getByLabel('接收当前应用').check()
  await page.getByLabel('公开当前应用').check()
  await expect(page.getByLabel('接收CPU 使用率')).not.toBeChecked()
  await expect(page.getByLabel('公开CPU 使用率')).toBeDisabled()
  await page.getByLabel('接收CPU 使用率').check()
  await page.getByLabel('公开CPU 使用率').check()
  await page.getByLabel('用于显示外接电源状态').check()
  await page.getByLabel('接收外接电源').check()
  await page.getByLabel('公开外接电源').check()
  await page.getByLabel('公开充电状态').check()
  await page.getByLabel('接收温度（℃）').check()
  await page.getByLabel('公开温度（℃）').check()
  await page.getByLabel('自定义设备提示').check()
  await page.getByLabel('在线但未使用时的提示').fill('合盖休眠')
  await page.getByLabel('离线提示', { exact: true }).fill('笔记本失联了喵')
  await page.getByRole('button', { name: '保存设备', exact: true }).click()
  const key = (await page.locator('.secret-key').textContent())!
  await page.getByRole('button', { name: '已保存，关闭' }).click()
  const reportHeaders = { Authorization: `Bearer ${key}` }
  const readings = {
    using: true,
    status: '工作中',
    app_name: 'QQ',
    battery_percent: 86,
    charging: true,
    cpu_percent: 23.5,
    temperature: 54,
  }
  const response = await request.post('/api/device/report', {
    headers: reportHeaders,
    data: { ...readings, power_cable: true, title: '聊天窗口标题' },
  })
  expect(response.status()).toBe(204)
  const visitor = await browser.newContext()
  const publicPage = await visitor.newPage()
  // The status page must remain usable when the image service is offline.
  await publicPage.route(defaultBackground, (route) => route.abort())
  const customBackground = 'https://example.org/background.png'
  await publicPage.route(customBackground, (route) =>
    route.fulfill({
      contentType: 'image/png',
      body: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO9W8L8AAAAASUVORK5CYII=',
        'base64',
      ),
    }),
  )
  await publicPage.goto('/')
  await expect(publicPage.locator('.public-wallpaper')).toHaveAttribute('src', defaultBackground)
  await expect(publicPage.getByRole('heading', { name: '开发笔记本' })).toBeVisible()
  await expect(publicPage.getByText('工作中')).toBeVisible()
  await expect(publicPage.getByText('温度（℃）')).toBeVisible()
  await expect(publicPage.getByText('23.5%')).toBeVisible()
  await expect(page.getByText('当前应用', { exact: true })).toBeVisible()
  await expect(publicPage.locator('.device-activity')).toHaveText('QQ')
  await expect(publicPage.getByText('当前应用', { exact: true })).toHaveCount(0)
  for (const view of [page, publicPage]) {
    await expect(view.getByText('QQ', { exact: true })).toBeVisible()
    await expect(view.getByText('聊天窗口标题')).toHaveCount(0)
    await expect(view.getByText(/已接电 · 充电中/)).toBeVisible()
  }
  const pluggedIn = await request.post('/api/device/report', {
    headers: reportHeaders,
    data: { ...readings, status: null, app_name: '哔哩哔哩', battery_percent: 100 },
  })
  expect(pluggedIn.status()).toBe(204)
  await expect(publicPage.locator('.device-activity')).toHaveText('哔哩哔哩')
  await expect(publicPage.getByText('使用中', { exact: true })).toHaveCount(0)
  for (const view of [page, publicPage]) {
    await expect(view.getByText('哔哩哔哩', { exact: true })).toBeVisible()
    await expect(view.getByText('QQ', { exact: true })).toHaveCount(0)
    await expect(view.getByText(/电量 100% · 充电中/)).toBeVisible()
  }
  await page.getByLabel('启用SMTC').click()
  const musicKey = (await page.locator('.secret-key').textContent())!
  await page.getByRole('button', { name: '已保存，关闭' }).click()
  await expect(page.getByLabel('启用SMTC')).toBeChecked()
  await expect(page.locator('.managed-devices > :first-child')).toHaveAccessibleName('SMTC 音乐')
  await expect(publicPage.locator('.device-grid > :first-child')).toHaveAccessibleName('SMTC 音乐')
  const track = { playback: 'playing', title: '测试曲目', artist: '测试歌手', album: '测试专辑' }
  const musicHeaders = { Authorization: `Bearer ${musicKey}` }
  expect(
    (await request.post('/api/smtc/report', { headers: musicHeaders, data: track })).status(),
  ).toBe(204)
  await expect(publicPage.getByRole('heading', { name: '测试曲目' })).toBeVisible()
  await request.post('/api/smtc/report', {
    headers: musicHeaders,
    data: { ...track, playback: 'paused' },
  })
  await expect(publicPage.getByText('已暂停')).toBeVisible()
  await publicPage.screenshot({ path: 'test-results/public-desktop.png', fullPage: true })
  await publicPage.setViewportSize({ width: 390, height: 844 })
  await publicPage.screenshot({ path: 'test-results/public-mobile.png', fullPage: true })
  expect(
    await publicPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  ).toBeTruthy()
  await page.getByLabel('启用SMTC').click()
  await expect(publicPage.getByRole('article', { name: 'SMTC 音乐' })).toHaveCount(0)
  await page.getByRole('button', { name: '编辑设备', exact: true }).click()
  await page.getByLabel('离线阈值（秒）').fill('10')
  await page.getByRole('button', { name: '保存设备', exact: true }).click()
  for (const view of [publicPage, page]) {
    await expect(view.getByText('笔记本失联了喵', { exact: true })).toBeVisible({ timeout: 15000 })
    await expect(view.getByText(/哔哩哔哩|电量 100%|23\.5%|温度（℃）/)).toHaveCount(0)
  }
  // Editing a Vue-reactive device must open correctly, and privacy updates propagate over SSE.
  await request.post('/api/device/report', {
    headers: { Authorization: `Bearer ${key}` },
    data: { using: false, app_name: '哔哩哔哩' },
  })
  await expect(publicPage.getByText('合盖休眠')).toBeVisible()
  await expect(publicPage.getByText('哔哩哔哩')).toHaveCount(0)
  await page.getByRole('button', { name: '编辑设备', exact: true }).click()
  await expect(page.getByLabel('接收内存使用率')).not.toBeChecked()
  await page.getByRole('button', { name: '停用内存使用率' }).click()
  await expect(page.getByLabel('接收内存使用率')).toHaveCount(0)
  await page.getByRole('button', { name: '添加字段', exact: true }).click()
  await expect(page.getByLabel('启用内存使用率')).not.toBeChecked()
  await expect(page.getByLabel('启用备注')).not.toBeChecked()
  await page.getByRole('button', { name: '删除备注' }).click()
  await expect(page.getByLabel('启用备注')).toHaveCount(0)
  await page.getByLabel('启用GPU 使用率').check()
  await page.getByRole('button', { name: '取消' }).click()
  await expect(page.getByLabel('接收GPU 使用率')).toHaveCount(0)
  await page.getByRole('button', { name: '添加字段', exact: true }).click()
  await expect(page.getByLabel('启用备注')).not.toBeChecked()
  await page.getByRole('button', { name: '删除备注' }).click()
  await page.getByRole('button', { name: '完成' }).click()
  await page.getByLabel('自定义设备提示').uncheck()
  await page.getByRole('button', { name: '保存设备', exact: true }).click()
  await expect(publicPage.getByText('未在使用', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '编辑设备', exact: true }).click()
  await page.getByRole('button', { name: '添加字段', exact: true }).click()
  await expect(page.getByLabel('启用备注')).toHaveCount(0)
  await page.getByRole('button', { name: '取消' }).click()
  await page.getByLabel('隐藏此设备').check()
  await page.getByRole('button', { name: '保存设备', exact: true }).click()
  await expect(publicPage.getByRole('heading', { name: '开发笔记本' })).toHaveCount(0)
  await expect(publicPage.getByText('暂无公开设备')).toBeVisible()
  expect((await visitor.request.get('/api/admin/devices')).status()).toBe(401)
  await page.screenshot({ path: 'test-results/admin-desktop.png', fullPage: true })
  await expect(page.getByText('默认设备提示', { exact: true })).toHaveCount(0)
  await page.getByRole('link', { name: '站点与安全' }).click()
  await page.getByLabel('Token 名称').fill('站点脚本')
  await page.getByRole('button', { name: '创建 API Token' }).click()
  const tokenDialog = page.getByRole('dialog', { name: '保存 API Token' })
  const tokenHeaders = {
    Authorization: 'Bearer ' + (await tokenDialog.locator('.secret-key').textContent()),
  }
  await tokenDialog.getByRole('button', { name: '已保存，关闭' }).click()
  expect(
    (
      await visitor.request.patch('/api/admin/settings', {
        headers: tokenHeaders,
        data: { display: { footer: '脚本同步' } },
      })
    ).status(),
  ).toBe(204)
  await expect(publicPage.getByText('脚本同步')).toBeVisible()
  await page.getByLabel('新状态标识').fill('reading')
  await page.getByLabel('新状态名称').fill('看书中')
  await page.getByRole('button', { name: '添加状态' }).click()
  await expect
    .poll(async () =>
      (await visitor.request.get('/api/admin/settings', { headers: tokenHeaders }))
        .json()
        .then((data) => data.settings.labels.reading?.name),
    )
    .toBe('看书中')
  expect(
    (
      await visitor.request.put('/api/admin/status', {
        headers: tokenHeaders,
        data: { status: 'reading' },
      })
    ).status(),
  ).toBe(204)
  await expect(publicPage.getByRole('heading', { name: '看书中' })).toBeVisible()
  expect(
    (
      await visitor.request.put('/api/admin/status', {
        headers: tokenHeaders,
        data: { status: null },
      })
    ).status(),
  ).toBe(204)
  await expect(publicPage.getByRole('heading', { name: '看书中' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '保存设置' })).toHaveCount(0)
  await page.getByLabel('站点标题').fill('')
  await expect(page.getByRole('alert')).toContainText('尚未保存')
  await expect(publicPage).toHaveTitle('似了吗？')
  await page.getByLabel('站点标题').fill('属于我的小小近况')
  await page.getByLabel('无设备提示').fill('设备暂未公开')
  await page.getByLabel('背景图片地址').fill(customBackground)
  await page.getByLabel('卡片不透明度').fill('78')
  await page.getByLabel('站点标题').fill('属于我的小小近况')
  await page.getByLabel('链接文字').fill('个人主页')
  await page.getByLabel('链接地址').fill('https://example.org/')
  await page.getByLabel('ICP备案号').fill('京ICP备00000000号')
  await page.getByLabel('公安备案号').fill('京公网安备00000000000000号')
  await expect(page.getByText('已自动保存', { exact: true })).toBeVisible()
  await expect(publicPage.getByRole('heading', { name: '属于我的小小近况' })).toBeVisible()
  await expect(publicPage.getByText('设备暂未公开')).toBeVisible()
  await expect(publicPage.getByRole('link', { name: '个人主页' })).toHaveAttribute(
    'href',
    'https://example.org/',
  )
  await expect(publicPage.locator('.public-wallpaper.loaded')).toHaveAttribute(
    'src',
    customBackground,
  )
  await expect(publicPage.locator('.glass-card').first()).toHaveCSS('--card-opacity', '78%')
  await expect(publicPage).toHaveTitle('属于我的小小近况')
  await expect(publicPage.getByText('脚本同步')).toBeVisible()
  await expect(publicPage.getByRole('link', { name: '京ICP备00000000号' })).toHaveAttribute(
    'href',
    'https://beian.miit.gov.cn/',
  )
  const noJs = await browser.newContext({ javaScriptEnabled: false })
  const fallback = await noJs.newPage()
  await fallback.goto('/')
  await expect(fallback.getByRole('link', { name: '京公网安备00000000000000号' })).toHaveAttribute(
    'href',
    'https://beian.mps.gov.cn/#/query/webSearch?code=00000000000000',
  )
  await expect(fallback).toHaveTitle('属于我的小小近况')
  page.once('dialog', (dialog) => dialog.accept())
  await page.getByRole('button', { name: '撤销 站点脚本' }).click()
  await expect(page.getByRole('button', { name: '撤销 站点脚本' })).toHaveCount(0)
  expect(
    (await visitor.request.get('/api/admin/settings', { headers: tokenHeaders })).status(),
  ).toBe(401)
  await page.reload()
  await expect(page.getByLabel('站点标题')).toHaveValue('属于我的小小近况')
  await expect(page.getByLabel('背景图片地址')).toHaveValue(customBackground)
  await expect(page.getByLabel('无设备提示')).toHaveValue('设备暂未公开')
  await page.getByLabel('背景图片地址').fill('')
  await page.getByLabel('无设备提示').fill('')
  await page.getByLabel('公安备案号').fill('')
  await expect(publicPage.getByRole('link', { name: /公网安备/ })).toHaveCount(0)
  await fallback.reload()
  await expect(fallback.getByRole('link', { name: /公网安备/ })).toHaveCount(0)
  await expect(fallback.getByRole('link', { name: /ICP备/ })).toBeVisible()
  await noJs.close()
  await expect(page.getByText('已自动保存', { exact: true })).toBeVisible()
  await expect(publicPage.locator('.public-wallpaper')).toHaveCount(0)
  await expect(publicPage.getByRole('heading', { name: '设备', exact: true })).toHaveCount(0)
  await page.getByRole('link', { name: '访问统计' }).click()
  await expect(page.getByRole('heading', { name: '请求明细' })).toBeVisible()
  await page.setViewportSize({ width: 390, height: 844 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy()
  await page.getByRole('button', { name: '退出登录' }).click()
  await expect(page.getByRole('heading', { name: '管理员登录' })).toBeVisible()
  expect(errors).toEqual([])
  await visitor.close()
})
