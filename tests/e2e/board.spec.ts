import { test as base, expect, type Page } from '@playwright/test'
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { cpSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'

function gitFor(project: string) {
  return (...args: string[]) =>
    execFileSync(
      'git',
      [
        '-C',
        project,
        '-c',
        'commit.gpgsign=false',
        '-c',
        'user.name=test',
        '-c',
        'user.email=test@example.invalid',
        '-c',
        'core.autocrlf=false',
        ...args,
      ],
      { windowsHide: true },
    )
}
async function draft(page: Page, scope = 'context.mmd', id = 'inspect') {
  await page.getByTitle('新建方案').click()
  await page.getByPlaceholder('统一行动执行入口').fill('核验测试')
  await page.getByPlaceholder('battle-kernel').fill(id)
  await page.getByLabel(/图谱范围/).fill(scope)
  await page.getByText('创建草案', { exact: true }).click()
  await expect(page.locator('.phase')).toHaveText('草案')
}
const test = base.extend<{ project: string; withGit: boolean | 'unborn'; sessionLoss: boolean }>({
  withGit: [false, { option: true }],
  sessionLoss: [false, { option: true }],
  project: async ({ page, withGit, sessionLoss }, use) => {
    const root = mkdtempSync(join(tmpdir(), 'arch-e2e-')),
      project = join(root, '战斗样例')
    cpSync(resolve(process.env.ARCH_MODEL_SAMPLE ?? 'examples/battle-game'), project, { recursive: true })
    if (withGit) {
      const git = gitFor(project)
      git('init', '-q', '-b', 'main')
      git('add', '-f', '.arch')
      // Precompute the tree so the first commit need not rewrite the index.
      if (withGit === 'unborn') git('write-tree')
      else git('commit', '-qm', 'initial')
    }
    const child = spawn(
      process.execPath,
      [resolve(process.env.ARCH_MODEL_CLI ?? 'dist/cli.js'), 'serve', '--workspace', project, '--json'],
      {
        env: { ...process.env, ARCH_MODEL_STATE_DIR: join(root, 'state') },
        windowsHide: true,
      },
    )
    child.stderr.on('data', (b) => console.error(String(b)))
    const lines = createInterface(child.stdout)
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('response', (res) => {
      if (sessionLoss && res.status() === 401) return
      if (res.status() >= 400)
        errors.push(res.status() + ' ' + new URL(res.url()).pathname + new URL(res.url()).search)
    })
    page.on('console', (msg) => {
      if (msg.type() === 'error') console.error(msg.text().slice(0, 300))
    })
    try {
      const [line] = await Promise.race([
        once(lines, 'line'),
        once(child, 'exit').then(() => {
          throw Error('Board stopped')
        }),
      ])
      const { url } = JSON.parse(line).value
      await page.goto(url)
      await expect(page.locator('.picture svg').first()).toBeVisible()
      await use(project)
      expect(errors).toEqual([])
    } finally {
      await page.close()
      if (child.exitCode === null && child.signalCode === null) {
        const end = once(child, 'exit')
        child.kill()
        await end
      }
      rmSync(root, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 })
    }
  },
})
test('A01, A03, A40: selection, feedback, navigation, live changes and responsive layout', async ({
  project,
  page,
}, info) => {
  await page.screenshot({ path: info.outputPath('desktop.png') })
  await expect(page.locator('.file[aria-current=page]')).toContainText('context.mmd')
  await page.locator('[data-arch-node-id="Attack"]').first().click()
  await page
    .locator('[data-arch-node-id="Skill"]')
    .first()
    .click({ modifiers: ['Control'] })
  await expect(page.locator('.targeting')).toContainText('Attack、Skill')
  await page.getByLabel('新增批注内容').fill('浏览器多选验证')
  await page.getByRole('button', { name: '发布', exact: true }).click()
  const thread = page.locator('article').filter({ hasText: '浏览器多选验证' })
  await expect(thread).toBeVisible()
  await thread.getByText('回复').click()
  await page.getByLabel('回复内容').fill('已核验')
  await page.getByTitle('发送回复').click()
  await expect(thread).toContainText('已核验')
  await thread.getByText('解决').click()
  await expect(thread).toHaveCount(0)
  await page.reload()
  await page.getByLabel('显示已解决').check()
  await expect(thread).toBeVisible()
  const file = join(project, '.arch', 'context.mmd')
  expect(readFileSync(file, 'utf8')).toContain('targets=Attack,Skill')
  writeFileSync(file, readFileSync(file, 'utf8').replace('战斗控制器', '新战斗控制器'))
  await expect(page.locator('.picture')).toContainText('新战斗控制器')
  await page.getByRole('link', { name: '下钻 伤害时序' }).click()
  await expect(page.locator('.crumb')).toContainText('seq-damage')
  const badge = page.getByRole('link', { name: '下钻 状态变化' })
  await badge.focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('.crumb')).toContainText('state-battle')
  await page.getByRole('link', { name: '下钻 战斗领域' }).click()
  await expect(page.locator('.crumb')).toContainText('domain.mmd')
  await page.getByTitle('后退').click()
  await expect(page.locator('.crumb')).toContainText('state-battle')
  await page.getByTitle('class-combatants.mmd', { exact: false }).click()
  await page.getByRole('link', { name: '下钻 玩家所在领域' }).click()
  await expect(page.locator('.crumb')).toContainText('domain.mmd')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.reload()
  await expect(page.locator('.picture svg').first()).toBeVisible()
  await page.screenshot({ path: info.outputPath('mobile.png') })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
  await expect(page.getByTitle('交接给 Agent')).toBeInViewport({ ratio: 0.98 })
  await page.getByTitle('归档与恢复').click()
  await expect(page.getByRole('dialog').getByText('导入共享包', { exact: true })).toBeVisible()
})
test('A34, A42: standard UI can converge and archive with no batch or handoff', async ({
  project,
  page,
}, info) => {
  await page.locator('nav').getByTitle('battle/flow-skill.mmd', { exact: true }).click()
  await expect(page.locator('.crumb')).toContainText('flow-skill')
  await page.getByTitle('新建方案').click()
  await page.getByPlaceholder('统一行动执行入口').fill('调整技能说明')
  await page.getByPlaceholder('battle-kernel').fill('skill-edit')
  await page.getByLabel(/图谱范围/).fill('battle/flow-skill.mmd')
  await page.getByRole('button', { name: '创建草案' }).click()
  await expect(page.locator('.evolution h2')).toHaveText('调整技能说明')
  await page.getByTitle('编辑图谱').click()
  const body = page.getByLabel('Mermaid 正文')
  const updated = (await body.inputValue()).replace('释放技能', '选择释放技能')
  await body.fill(updated)
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.locator('.picture')).toContainText('选择释放技能')
  await page.getByRole('button', { name: '批准方案', exact: true }).click()
  await page.getByRole('button', { name: '确认批准方案' }).click()
  await expect(page.locator('.phase')).toHaveText('实施中')
  await page.screenshot({ path: info.outputPath('evolution.png') })
  await page.getByRole('button', { name: '更新正式图' }).click()
  await expect(body).not.toHaveValue(updated)
  await body.fill(updated)
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.locator('.phase')).toHaveText('待验收')
  await page.getByRole('button', { name: '验收归档', exact: true }).click()
  await page.getByRole('button', { name: '确认验收归档' }).click()
  await expect(page.getByLabel('当前视图')).toHaveValue('')
  expect(existsSync(join(project, '.arch', '.evolve', 'skill-edit'))).toBe(false)
})

test('A11 A12 A33: handoff, scoped comparisons and recovery without inherited authorizations', async ({
  project,
  page,
}) => {
  const file = join(project, '.arch/battle/flow-skill.mmd')
  await page.getByTitle('交接给 Agent').click()
  await page.getByText(/附加图谱/).click()
  await page.getByLabel('battle/flow-skill.mmd').check()
  await page.getByText('生成交接预览').click()
  await expect(page.getByLabel('交接内容')).toHaveValue(/battle\/flow-skill.mmd/)
  await expect(page.getByLabel('交接目标')).toHaveValue('generic')
  await page.getByLabel('交接目标').selectOption('codex')
  await page.getByText(/宿主已识别技能/).click()
  await expect(page.getByLabel('交接内容')).toHaveValue(/^\$arch-review/)
  await page.getByRole('button', { name: '撤销', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.locator('nav').getByTitle('battle/flow-skill.mmd', { exact: true }).click()
  await expect(page.locator('.crumb')).toContainText('flow-skill')
  await page.getByTitle('新建方案').click()
  await page.getByPlaceholder('统一行动执行入口').fill('并行变更')
  await page.getByPlaceholder('battle-kernel').fill('demo')
  await page.getByLabel(/图谱范围/).fill('battle/flow-skill.mmd')
  await page.getByText('创建草案', { exact: true }).click()
  await expect(page.locator('.evolution h2')).toHaveText('并行变更')
  await page.getByTitle('编辑图谱').click()
  const editor = page.getByLabel('Mermaid 正文')
  await editor.fill((await editor.inputValue()).replace('释放技能', '候选技能'))
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.locator('.picture')).toContainText('候选技能')
  writeFileSync(file, readFileSync(file, 'utf8').replace('释放技能', '正式变更'))
  await expect(page.locator('.blockers')).toContainText('基线存在冲突')
  await page.getByText('调整方案', { exact: true }).click()
  await page.getByText('三方比较与重建基线', { exact: true }).click()
  await expect(page.locator('.three-way')).toContainText('正式变更')
  await page.getByLabel('处理 battle/flow-skill.mmd').selectOption('keep')
  await page.getByText('确认重建基线', { exact: true }).click()
  await page.getByRole('button', { name: '批准方案', exact: true }).click()
  await page.getByRole('button', { name: '确认批准方案' }).click()
  await expect(page.locator('.phase')).toHaveText('实施中')
  await page.getByRole('button', { name: '中止方案', exact: true }).click()
  // The write is durable but the tab is still waiting for its response.
  // Simulate bringing the tab to the foreground in that interval.
  await page.route(
    '**/api/v1/proposals/demo/actions',
    async (route) => {
      const response = await route.fetch()
      await page.evaluate(async () => {
        window.dispatchEvent(new Event('focus'))
        await new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())))
      })
      await route.fulfill({ response })
    },
    { times: 1 },
  )
  await page.getByRole('button', { name: '确认中止方案' }).click()
  await expect(page.getByLabel('当前视图')).toHaveValue('')
  await page.getByTitle('后退', { exact: true }).click()
  await expect(page.getByLabel('当前视图')).toHaveValue('')
  await expect(page.locator('.picture')).toContainText('正式变更')
  await page.getByTitle('归档与恢复').click()
  await page.getByText('恢复为新草案').click()
  await page.getByLabel('新草案 ID').fill('demo-restored')
  await page.getByRole('button', { name: '预览恢复' }).click()
  await page.getByRole('button', { name: '确认恢复' }).click()
  await expect(page.getByLabel('当前视图')).toHaveValue('demo-restored')
  await expect(page.locator('.phase')).toHaveText('草案')
  await expect(page.locator('.picture')).toContainText('候选技能')
  expect(readFileSync(file, 'utf8')).toContain('正式变更')
  let resolve!: () => void
  const release = new Promise<void>((done) => {
    resolve = done
  })
  await page.route('**/api/v1/diagram?**', async (route) => {
    const url = new URL(route.request().url())
    if (
      url.searchParams.get('proposalId') === 'demo-restored' &&
      url.searchParams.get('path') === 'context.mmd'
    )
      await release
    await route.continue()
  })
  const loading = page.waitForRequest(
    (req) => req.url().includes('/diagram?') && req.url().includes('context.mmd'),
  )
  await page.locator('nav').getByTitle('context.mmd', { exact: true }).click()
  await loading
  await page.getByLabel('当前视图').selectOption('')
  await expect(page.locator('.picture')).toContainText('正式变更')
  resolve()
  await expect(page.getByLabel('当前视图')).toHaveValue('')
  await expect(page.locator('.picture')).toContainText('正式变更')
})
test('A03 A34 A39: move a discussion and close a failure with a rerun response', async ({
  project,
  page,
}) => {
  const thread = page.locator('article').filter({ hasText: '击败目标' })
  await thread.getByText('管理').click()
  await page.getByLabel('目标图').selectOption('battle/flow-skill.mmd')
  await page.getByPlaceholder('diagram').fill('Ready')
  await page.getByText('确认迁移并保留回复').click()
  await expect(thread).toHaveCount(0)
  await page.locator('nav').getByTitle('battle/flow-skill.mmd', { exact: true }).click()
  await expect(thread).toContainText('Ready')
  await page.getByLabel('批注类型').selectOption('drift')
  await page.getByLabel(/记录测试失败/).check()
  await page.getByLabel('新增批注内容').fill('失败用例单测 1')
  await page.getByRole('button', { name: '发布', exact: true }).click()
  const failed = page.locator('article').filter({ hasText: '失败用例单测 1' })
  await expect(failed.getByText('已复跑通过')).toBeDisabled()
  await failed.getByText('回复').click()
  await page.getByLabel('回复内容').fill('单测 1 复跑通过')
  await page.getByTitle('发送回复').click()
  await failed.getByText('已复跑通过').click()
  await expect(failed).toHaveCount(0)
  expect(readFileSync(join(project, '.arch/battle/flow-skill.mmd'), 'utf8')).toContain(
    'failure=test rerun=passed',
  )
})
test('C20: continue a partially implemented new diagram in standard', async ({ project, page }) => {
  const path = 'new-flow.mmd'
  await page.getByTitle('新建方案').click()
  await page.getByPlaceholder('统一行动执行入口').fill('新增流程')
  await page.getByPlaceholder('battle-kernel').fill('new-flow')
  await page.getByLabel(/图谱范围/).fill(path)
  await page.getByText('创建草案', { exact: true }).click()
  await expect(page.locator('.phase')).toHaveText('草案')
  await page.getByTitle('新建图', { exact: true }).click()
  await page.getByLabel('图谱相对路径').fill(path)
  const body = page.getByLabel('Mermaid 正文')
  const desired = 'flowchart TD\nX[完成]-->Y'
  const intermediate = 'flowchart TD\nX[进行中]-->Y'
  const save = page.getByRole('button', { name: '保存', exact: true })
  await body.fill(desired)
  await save.click()
  await expect(page.locator('.picture')).toContainText('完成')
  await page.getByRole('button', { name: '批准方案', exact: true }).click()
  await page.getByRole('button', { name: '确认批准方案' }).click()
  const work = page.getByRole('button', { name: '更新正式图' })
  await work.click()
  await body.fill(intermediate)
  let release!: () => void
  const pendingSnapshot = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route('**/api/v1/status', async (route) => {
    await pendingSnapshot
    await route.continue()
  })
  try {
    await save.click()
    await expect(body).toHaveCount(0)
    await expect.poll(() => existsSync(join(project, '.arch', path))).toBe(true)
    await expect(work).toBeDisabled()
  } finally {
    release()
  }
  await work.click()
  await expect(body).toHaveValue(intermediate)
  await body.fill(desired)
  await save.click()
  await expect(page.locator('.phase')).toHaveText('待验收')
  expect(readFileSync(join(project, '.arch', path), 'utf8').trim()).toBe(desired)
})
test('C21: navigation restores selection and zoom, displaced steps require explicit reattachment', async ({
  project,
  page,
}) => {
  await page.locator('[data-arch-node-id="Attack"]').first().click()
  await page.getByTitle('放大').click()
  const scale = await page.locator('.percent').textContent()
  await page.getByRole('link', { name: '下钻 伤害时序' }).click()
  await expect(page.locator('.crumb')).toContainText('seq-damage')
  await page.getByTitle('后退').click()
  await expect(page.locator('.targeting')).toContainText('选中 Attack')
  await expect(page.locator('.percent')).toHaveText(scale!)
  await page.getByTitle('前进').click()
  const step = page.locator('[data-arch-seq-step="1"]').first()
  await step.click()
  await expect(page.locator('.targeting')).toContainText('选中 #1')
  await page.getByLabel('新增批注内容').fill('复核消息顺序')
  await page.getByText('发布', { exact: true }).click()
  const article = page.locator('article').filter({ hasText: '复核消息顺序' })
  await expect(article).toBeVisible()
  await article.locator('p').first().click()
  await expect(page.locator('[data-arch-annotation-id]').first()).toBeVisible()
  const file = join(project, '.arch/battle/impl/seq-damage.mmd')
  writeFileSync(file, readFileSync(file, 'utf8').replace('选择行动', '切换目标'))
  await expect(article).toContainText('待重新定位')
  await expect(page.locator('[data-arch-annotation-id]')).toHaveCount(0)
  await expect(page.locator('.targeting')).toContainText('批注整张图')
  await article.locator('p').first().click()
  await expect(page.locator('.targeting')).not.toContainText('#1')
  await article.getByText('管理').click()
  await page.getByPlaceholder('diagram').fill('#1')
  await page.getByText('确认迁移并保留回复').click()
  await expect(article).not.toContainText('待重新定位')
  await expect(page.locator('[data-arch-annotation-id]').first()).toBeVisible()
})
test('C23 C24: refresh a changed Git baseline and recover the receipt for a lost response', async ({
  project,
  page,
}) => {
  const git = gitFor(project)
  git('init', '-q', '-b', 'main')
  git('add', '-f', '.arch')
  git('commit', '-qm', 'first')
  const file = join(project, '.arch/context.mmd')
  writeFileSync(file, readFileSync(file, 'utf8').replace('战斗控制器', '改名控制器'))
  await expect(page.locator('.picture')).toContainText('改名控制器')
  await page.getByRole('button', { name: '差异', exact: true }).click()
  await expect(page.locator('.diff-title')).toContainText('modified')
  git('add', '.arch')
  git('commit', '-qm', 'second')
  await page.getByTitle('重新读取').click()
  await expect(page.locator('.diff-title')).toContainText('unchanged')
  let posts = 0
  let operationId = ''
  await page.route('**/api/v1/reviews', async (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    posts++
    operationId = route.request().postDataJSON().operationId
    expect((await route.fetch()).ok()).toBe(true)
    await route.abort('connectionclosed')
  })
  const lookup = page.waitForResponse((res) => res.url().endsWith('/operations/' + operationId) && res.ok())
  await page.getByLabel('新增批注内容').fill('仅发布一次')
  await page.getByText('发布', { exact: true }).click()
  await lookup
  await expect(page.locator('article').filter({ hasText: '仅发布一次' })).toHaveCount(1)
  await expect(page.getByLabel('新增批注内容')).toHaveValue('')
  expect(readFileSync(file, 'utf8').match(/仅发布一次/g)).toHaveLength(1)
  expect(posts).toBe(1)

  // Also lose the first lookup. The next click should only look up the
  // original operation, even though SSE already refreshed the revision.
  await page.route('**/api/v1/operations/*', (route) => route.abort('connectionclosed'), { times: 1 })
  const text = '回执暂不可用'
  await page.getByLabel('新增批注内容').fill(text)
  await page.getByText('发布', { exact: true }).click()
  await expect(page.locator('.banner')).toContainText('写入结果尚未确认')
  await expect(page.locator('article').filter({ hasText: text })).toHaveCount(1)
  const retryId = operationId
  const receipt = page.waitForResponse((res) => res.url().endsWith('/operations/' + retryId) && res.ok())
  await page.getByRole('button', { name: '重试并核对回执' }).click()
  await receipt
  await expect(page.getByLabel('新增批注内容')).toHaveValue('')
  expect(posts).toBe(2)
  expect(readFileSync(file, 'utf8').split(text)).toHaveLength(2)
})
test('C21 C28: deletion review counts, previewing a damaged proposal and restoring a new draft', async ({
  project,
  page,
}) => {
  const original = join(project, '.arch/context.mmd')
  const before = readFileSync(original, 'utf8')
  await page.getByTitle('新建方案').click()
  await page.getByPlaceholder('统一行动执行入口').fill('恢复测试')
  await page.getByPlaceholder('battle-kernel').fill('damaged')
  await page.getByLabel(/图谱范围/).fill('context.mmd')
  await page.getByText('创建草案', { exact: true }).click()
  await expect(page.locator('.phase')).toHaveText('草案')
  await page.getByTitle('编辑图谱').click()
  await page.getByLabel(/计划删除此图/).check()
  await page.getByLabel(/删除范围内最后一张图/).check()
  await page.getByText('记录删除意图', { exact: true }).click()
  await page.getByLabel('筛选', { exact: true }).selectOption('open')
  const deleted = page.locator('nav .file.delete').filter({ hasText: 'context.mmd' })
  await expect(deleted.locator('b')).toHaveText('2')
  await page.getByLabel('当前视图').selectOption('')
  await expect(page.locator('.picture svg').first()).toBeVisible()
  const dir = join(project, '.arch/.evolve/damaged')
  writeFileSync(join(dir, '.lifecycle.json'), '{incomplete')
  await expect(page.locator('.banner')).toContainText('需要恢复')
  await page.getByTitle('归档与恢复').click()
  await page.getByRole('button', { name: '预览隔离 damaged' }).click()
  await expect(page.getByText(/备份可恢复为新草案/)).toBeVisible()
  expect(existsSync(dir)).toBe(true)
  await page.getByRole('button', { name: '确认备份并隔离 damaged' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(existsSync(dir)).toBe(false)
  await page.getByTitle('归档与恢复').click()
  await page.getByText('恢复为新草案').click()
  await page.getByLabel('新草案 ID').fill('restored')
  await page.getByRole('button', { name: '预览恢复' }).click()
  await expect(page.getByRole('button', { name: '确认恢复' })).toBeDisabled()
  await expect(page.getByRole('dialog')).toContainText('battle/domain.mmd 第')
  await expect(page.getByRole('dialog')).toContainText('../context.mmd')
  // The sample has a reverse link into the deleted view. Remove it in the
  // temporary project, then re-preview against the new formal revision.
  const domain = join(project, '.arch/battle/domain.mmd')
  writeFileSync(domain, readFileSync(domain, 'utf8').replace(/^.*click Battle href.*context\.mmd.*$/m, ''))
  await page.reload()
  await expect(page.locator('.picture svg').first()).toBeVisible()
  await page.getByTitle('归档与恢复').click()
  await page.getByText('恢复为新草案').click()
  await page.getByLabel('新草案 ID').fill('restored')
  await page.getByRole('button', { name: '预览恢复' }).click()
  await expect(page.getByRole('button', { name: '确认恢复' })).toBeEnabled()
  await page.getByRole('button', { name: '确认恢复' }).click()
  await expect(page.getByLabel('当前视图')).toHaveValue('restored')
  await expect(page.locator('.phase')).toHaveText('草案')
  expect(readFileSync(original, 'utf8')).toBe(before)
})
test('R-01: draft checks use the acceptance scope and show separate archive eligibility', async ({
  page,
  project,
}) => {
  mkdirSync(join(project, '.arch/legacy'))
  writeFileSync(join(project, '.arch/legacy/broken.mmd'), 'not a diagram')
  await page.locator('nav').getByTitle('battle/flow-skill.mmd', { exact: true }).click()
  await expect(page.locator('.crumb')).toContainText('flow-skill')
  await draft(page, 'battle/flow-skill.mmd')
  await page.getByTitle('编辑图谱').click()
  const body = page.getByLabel('Mermaid 正文')
  await body.fill((await body.inputValue()).replace('释放技能', '开始释放技能'))
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.locator('.picture')).toContainText('开始释放技能')
  await expect(page.getByRole('button', { name: '批准方案', exact: true })).toBeEnabled()
  await page.getByTitle('校验图谱').click()
  const report = page.getByRole('dialog')
  await expect(report).toContainText('验收范围校验通过')
  await expect(report).toContainText('尚不可归档')
  await expect(report).not.toContainText('legacy/broken.mmd')
})
test('R-06: external addresses are separate from keyboard accessible sidebar navigation', async ({
  page,
  project,
}) => {
  const file = join(project, '.arch/context.mmd')
  writeFileSync(
    file,
    'flowchart LR\nA[EXTERNAL] & B --> C & D\nclick A href "https://example.com" "网站"\nclick B href "./battle/domain.mmd" "领域" _top\nclick D "mailto:user@example.com" "联系"\n',
  )
  await expect(page.locator('.picture')).toContainText('EXTERNAL')
  await expect(page.locator('.picture svg a:is([href], [xlink\\:href], [target])')).toHaveCount(0)
  const node = page.locator('.picture [data-arch-node-id="B"]').first()
  const canceled = await node.evaluate((el) => {
    const text = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode()!
    return !text.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
  })
  expect(canceled).toBe(true)
  await expect(page.locator('.targeting')).toContainText('B')
  await expect(page.locator('.crumb')).toContainText('context.mmd')
  const list = page.locator('.inspector .links')
  await list.locator('summary').focus()
  await page.keyboard.press('Enter')
  const website = list.getByRole('link', { name: /网站/ })
  await expect(website).toHaveAttribute('href', 'https://example.com/')
  await expect(website).toHaveAttribute('rel', 'noopener noreferrer')
  await expect(list.getByRole('link', { name: /联系/ })).toHaveAttribute('href', 'mailto:user@example.com')
  await page.keyboard.press('Tab')
  await expect(website).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(list.getByRole('button', { name: /L4.*领域/ })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.locator('.crumb')).toContainText('domain.mmd')
})
test('R-08: damaged and cleared candidates show a read-only formal preview until an explicit switch', async ({
  page,
  project,
  context,
}) => {
  const formal = join(project, '.arch/context.mmd'),
    before = readFileSync(formal, 'utf8')
  await draft(page)
  await page.getByTitle('编辑图谱').click()
  await page.getByLabel('Mermaid 正文').fill('flowchart LR\nA[仅候选]-->B')
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.locator('.picture')).toContainText('仅候选')
  const filename = join(project, '.arch/.evolve/inspect/.lifecycle.json')
  const original = readFileSync(filename)
  writeFileSync(filename, '{invalid')
  await expect(page.locator('.banner')).toContainText('已损坏')
  await expect(page.locator('.picture')).toContainText('战斗控制器')
  await expect(page.getByLabel('当前视图')).toHaveValue('inspect')
  await expect(page.getByTitle('编辑图谱')).toBeDisabled()
  await expect(page.getByTitle('交接给 Agent')).toBeDisabled()
  writeFileSync(filename, original)
  await expect(page.locator('.picture')).toContainText('仅候选')
  await expect(page.getByTitle('编辑图谱')).toBeEnabled()
  const other = await context.newPage()
  try {
    await other.goto(page.url())
    await other.getByLabel('当前视图').selectOption('inspect')
    await other.getByRole('button', { name: '放弃草案', exact: true }).click()
    await other.getByRole('button', { name: '确认放弃草案' }).click()
    await expect(other.getByLabel('当前视图')).toHaveValue('')
    await expect(page.locator('.banner')).toContainText('已移除')
    await expect(page.locator('.picture')).toContainText('战斗控制器')
    await expect(page.getByTitle('编辑图谱')).toBeDisabled()
    await page.getByRole('button', { name: '返回正式图' }).click()
    await expect(page.getByLabel('当前视图')).toHaveValue('')
    await expect(page.getByTitle('编辑图谱')).toBeEnabled()
    expect(readFileSync(formal, 'utf8')).toBe(before)
  } finally {
    await other.close()
  }
})
test.describe('R-08 session expiry', () => {
  test.use({ sessionLoss: true })
  test('ordinary requests mark stale sessions read only', async ({ page, project, context }) => {
    expect(project).toBeTruthy()
    await context.clearCookies()
    await page.getByTitle('重新读取').click()
    await expect(page.locator('.banner')).toContainText('arch-model open')
    await expect(page.getByTitle('编辑图谱')).toBeDisabled()
    await expect(page.getByTitle('归档与恢复')).toBeDisabled()
    await page.reload()
    await expect(page.locator('code')).toContainText('arch-model open')
  })
  test('an SSE reconnect with an expired cookie surfaces 401 without a manual reload', async ({
    page,
    project,
    context,
  }) => {
    expect(project).toBeTruthy()
    let calls = 0
    await page.route('**/api/v1/events?proposalId=inspect', async (route) => {
      if (++calls === 1)
        return route.fulfill({ status: 200, contentType: 'text/event-stream', body: ': disconnected\n\n' })
      await context.clearCookies()
      await route.continue()
    })
    await draft(page)
    await expect(page.locator('.banner')).toContainText('arch-model open')
    await expect(page.getByTitle('编辑图谱')).toBeDisabled()
    expect(calls).toBeGreaterThanOrEqual(2)
  })
})
test('R-08: recover from an interrupted event stream after a fresh snapshot', async ({ page, project }) => {
  expect(project).toBeTruthy()
  let count = 0
  // Keep the retry pending until the offline UI has been observed, even on a slow draft load.
  let reconnect!: () => void
  const offline = new Promise<void>((resolve) => {
    reconnect = resolve
  })
  await page.route('**/api/v1/events?proposalId=inspect', async (route) => {
    if (++count === 1)
      return route.fulfill({ status: 200, contentType: 'text/event-stream', body: ': now disconnected\n\n' })
    await offline
    await route.continue()
  })
  try {
    await draft(page)
    await expect(page.locator('.live.off')).toBeVisible()
    await expect(page.getByTitle('编辑图谱')).toBeDisabled()
  } finally {
    reconnect()
  }
  await expect(page.locator('.statusbar')).toContainText('已连接')
  await expect(page.getByTitle('编辑图谱')).toBeEnabled()
  expect(count).toBeGreaterThanOrEqual(2)
})
test.describe('R2-03 Git watcher before the first commit', () => {
  test.use({ withGit: 'unborn' })
  test('refresh the focused board when the first branch reference appears', async ({ page, project }) => {
    const bar = page.locator('.statusbar')
    await expect(bar).toContainText('尚无提交')
    expect(existsSync(join(project, '.git/logs/HEAD'))).toBe(false)
    gitFor(project)('commit', '-qm', 'first')
    await expect(bar).toContainText('Git 变更 0')
  })
})
test.describe('R-08 Git watcher', () => {
  test.use({ withGit: true })
  test('watch staging and commits on the current branch while the board stays focused', async ({
    page,
    project,
  }) => {
    const git = gitFor(project)
    const file = join(project, '.arch/context.mmd')
    await expect(page.locator('.statusbar')).toContainText('Git 变更 0')
    writeFileSync(file, readFileSync(file, 'utf8').replace('战斗控制器', '核验控制器'))
    await expect(page.locator('.picture')).toContainText('核验控制器')
    await page.getByRole('button', { name: '差异', exact: true }).click()
    const title = page.locator('.diff-title')
    await expect(title).toContainText('暂存 . / 工作区 M')
    git('add', '.arch')
    await expect(title).toContainText('暂存 M / 工作区 .')
    git('commit', '-qm', 'changed')
    await expect(title).toContainText('unchanged')
    await expect(page.locator('.statusbar')).toContainText('Git 变更 0')
  })
})
test('R-09: show both parties before confirming an unverified CLI review', async ({ page, project }) => {
  const cli = (args: string[], input?: object) =>
    JSON.parse(
      execFileSync(
        process.execPath,
        [
          resolve(process.env.ARCH_MODEL_CLI ?? 'dist/cli.js'),
          ...args,
          '--json',
          '--session-tag',
          'same-label',
        ],
        {
          cwd: project,
          env: { ...process.env, ARCH_MODEL_STATE_DIR: resolve(project, '../state') },
          input: JSON.stringify(input),
          encoding: 'utf8',
          windowsHide: true,
        },
      ),
    ).value
  const proposalId = 'strict-demo'
  const path = 'strict.mmd'
  const { next } = cli(['proposal', 'write', proposalId], {
    proposalRevision: null,
    meta: { title: '严格档对照', scope: [path], governance: 'strict', documentationOnly: '补充图示' },
  })
  cli(['diagram', 'write'], {
    proposalId,
    path,
    proposalRevision: next.proposalRevision,
    stateRevision: next.stateRevision,
    body: 'flowchart LR\nA-->B\n',
    intent: 'candidate',
    mode: 'create',
    expectedRevision: null,
  })
  const status = cli(['proposal', 'status', proposalId])
  cli(['evidence', 'submit', proposalId], {
    proposalRevision: status.proposalRevision,
    stateRevision: status.stateRevision,
    stage: 'design',
    implIds: [],
    verdict: 'passed',
    reviewerId: 'reviewer-1',
    summary: '已核对',
    targetDigest: status.targetDigest,
    sourceSnapshotId: status.strict.input.sourceSnapshotId,
  })
  await page.getByLabel('当前视图').selectOption(proposalId)
  await page.getByRole('button', { name: '演进', exact: true }).click()
  await page.getByText('核实独立性', { exact: true }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('复核人 reviewer-1')
  await expect(dialog).toContainText('当前设计参与者')
  await expect(dialog.getByText(/自报标签 same-label/)).toHaveCount(2)
  await expect(dialog).toContainText('自报标签相同')
  await dialog.getByText('取消', { exact: true }).click()
  await expect(page.getByRole('button', { name: '批准方案', exact: true })).toHaveCount(0)
  const pending = cli(['proposal', 'status', proposalId])
  expect(pending.available).not.toContain('approve')
  expect(pending.strict.records.reports[0]).toMatchObject({ independence: 'unknown', confirmable: true })
})
test('R-11: preserve empty-target intent when recording subsequent deletions', async ({ page, project }) => {
  const file = join(project, '.arch/.evolve/inspect/proposal.yml')
  await draft(page, 'context.mmd,battle/domain.mmd')
  await page.getByTitle('编辑图谱').click()
  await page.getByLabel(/计划删除此图/).check()
  await page.getByLabel(/删除范围内最后一张图/).check()
  await page.getByText('记录删除意图', { exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.locator('nav').getByTitle('battle/domain.mmd', { exact: true }).click()
  await page.getByTitle('编辑图谱').click()
  await page.getByLabel(/计划删除此图/).check()
  await expect(page.getByLabel(/删除范围内最后一张图/)).toBeChecked()
  await page.getByText('记录删除意图', { exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(readFileSync(file, 'utf8')).toContain('emptyTarget: true')
})
test('R-11: preview and download an active or archived draft, import as new and purge only the archive', async ({
  page,
  project,
}) => {
  const formal = join(project, '.arch/context.mmd')
  const before = readFileSync(formal)
  await draft(page)
  await page.getByTitle('编辑图谱').click()
  await page.getByLabel('Mermaid 正文').fill('flowchart LR\nA[导入验证] --> B')
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.locator('.picture')).toContainText('导入验证')
  const open = page.getByTitle('归档与恢复')
  const dialog = page.getByRole('dialog')
  const download = async () => {
    const result = page.waitForEvent('download')
    await dialog.getByRole('button', { name: '确认导出并下载' }).click()
    const file = await result
    expect(file.suggestedFilename()).toBe('inspect.arch-model.json')
    return await file.path()
  }
  await open.click()
  await dialog.getByText('导出活动方案').click()
  await dialog.getByLabel('要导出的方案').selectOption('inspect')
  await dialog.getByText('预览导出方案').click()
  await expect(dialog).toContainText('overrides/context.mmd')
  const exported = await download()
  await dialog.getByTitle('关闭').click()
  await page.getByRole('button', { name: '放弃草案', exact: true }).click()
  await page.getByRole('button', { name: '确认放弃草案' }).click()
  await expect(page.getByLabel('当前视图')).toHaveValue('')
  await open.click()
  await dialog.getByText('预览导出归档').click()
  const archived = await download()
  expect(JSON.parse(readFileSync(archived, 'utf8')).overrides).toEqual(
    JSON.parse(readFileSync(exported, 'utf8')).overrides,
  )
  await dialog.getByText('导入共享包').click()
  await dialog.getByLabel('共享包文件').setInputFiles(exported)
  await dialog.getByLabel('导入草案 ID').fill('copy')
  await dialog.getByRole('button', { name: '预览导入' }).click()
  await expect(dialog).toContainText('历史授权和复核不生效')
  await dialog.locator('summary').filter({ hasText: 'context.mmd' }).click()
  await expect(dialog.locator('.three-way')).toContainText('导入验证')
  expect(existsSync(join(project, '.arch/.evolve/copy'))).toBe(false)
  await dialog.getByRole('button', { name: '确认导入' }).click()
  await expect(page.getByLabel('当前视图')).toHaveValue('copy')
  await expect(page.locator('.phase')).toHaveText('草案')
  await open.click()
  await dialog.getByText('清理此归档').click()
  await expect(dialog).toContainText('无法撤销')
  await dialog.getByText('取消清理').click()
  await expect(dialog.getByText('恢复为新草案')).toBeVisible()
  await dialog.getByText('清理此归档').click()
  await dialog.getByText('确认永久清理').click()
  await expect(dialog).toHaveCount(0)
  await open.click()
  await expect(dialog).toContainText('尚无归档')
  expect(existsSync(join(project, '.arch/.evolve/copy/proposal.yml'))).toBe(true)
  expect(readFileSync(formal)).toEqual(before)
})
test('R-11: migrate only after explicit per-file choices and baseline confirmation', async ({
  page,
  project,
}) => {
  const old = join(project, '.arch/.evolve/old')
  const formal = join(project, '.arch/context.mmd')
  const before = readFileSync(formal)
  mkdirSync(old, { recursive: true })
  writeFileSync(join(old, 'proposal.yml'), 'title: Historic\nstatus: approved\n')
  writeFileSync(join(old, '.lifecycle.json'), JSON.stringify({ phase: 'converging' }))
  writeFileSync(join(old, 'context.mmd'), 'flowchart LR\nA[旧方案目标] --> B')
  await expect(page.locator('.banner')).toContainText('需要恢复')
  await page.getByTitle('归档与恢复').click()
  const dialog = page.getByRole('dialog')
  await dialog.getByText('预览迁移 old').click()
  await expect(dialog).toContainText('converging')
  const confirm = dialog.getByRole('button', { name: '确认备份并迁移' })
  await expect(confirm).toBeDisabled()
  await dialog.getByLabel(/迁移范围/).fill('context.mmd')
  await dialog.getByText('比较 context.mmd').click()
  await expect(dialog).toContainText('旧方案目标')
  await expect(dialog).toContainText('战斗控制器')
  await dialog.getByLabel(/迁移意图/).selectOption('replace')
  expect(existsSync(old)).toBe(true)
  await expect(confirm).toBeDisabled()
  await dialog.getByLabel(/已核实当前正式图/).check()
  await confirm.click()
  await expect(page.getByLabel('当前视图')).toHaveValue(/^old-migrated-/)
  await expect(page.locator('.phase')).toHaveText('草案')
  await expect(page.locator('.picture')).toContainText('旧方案目标')
  await page.getByTitle('归档与恢复').click()
  await expect(dialog).toContainText('旧版备份')
  expect(existsSync(old)).toBe(false)
  expect(readFileSync(formal)).toEqual(before)
})
