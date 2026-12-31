const { test, expect } = require('@playwright/test');
const {
  loginAs,
  getLabels,
  getCsrfToken,
  apiCreateIssue,
  apiDeleteIssue,
  dragOnCanvas,
} = require('../helpers/kanban');

const projectUrlFor = (baseURL) => `${baseURL}/projects/kanban-native`;

async function installHeaderDividerObserver(page) {
  // Observe public Canvas drawing calls to read vertical header divider lines
  // (y: 0 -> 40) in canvas-local CSS pixels, since columns have no DOM nodes.
  await page.addInitScript(() => {
    window.__rkHeaderDividers = [];
    let lastMove = null;
    const clearRect = CanvasRenderingContext2D.prototype.clearRect;
    const moveTo = CanvasRenderingContext2D.prototype.moveTo;
    const lineTo = CanvasRenderingContext2D.prototype.lineTo;

    CanvasRenderingContext2D.prototype.clearRect = function (...args) {
      if (this.canvas.classList.contains('rk-canvas')) {
        window.__rkHeaderDividers = [];
        lastMove = null;
      }
      return clearRect.apply(this, args);
    };

    CanvasRenderingContext2D.prototype.moveTo = function (x, y, ...rest) {
      if (this.canvas.classList.contains('rk-canvas')) {
        lastMove = { x, y };
      }
      return moveTo.call(this, x, y, ...rest);
    };

    CanvasRenderingContext2D.prototype.lineTo = function (x, y, ...rest) {
      if (
        this.canvas.classList.contains('rk-canvas') &&
        lastMove &&
        Math.abs(lastMove.x - x) < 0.01 &&
        Math.abs(lastMove.y - 0) < 0.01 &&
        Math.abs(y - 40) < 0.01
      ) {
        const matrix = this.getTransform();
        const ratioX = this.canvas.width > 0
          ? this.canvas.getBoundingClientRect().width / this.canvas.width
          : 1;
        const cssX = (matrix.a * x + matrix.c * y + matrix.e) * ratioX;
        window.__rkHeaderDividers.push(cssX);
      }
      return lineTo.call(this, x, y, ...rest);
    };
  });
}

async function readHeaderDividers(page) {
  return page.evaluate(() => (window.__rkHeaderDividers || []).slice());
}

async function selectStatusFilter(page, l, statusNames, expectedStatusIds) {
  const trigger = page.locator('.rk-toolbar').getByRole('button', { name: l.status, exact: true });
  await trigger.click();
  const dialog = page.getByRole('dialog', { name: l.status });
  await expect(dialog).toBeVisible();

  const sortedExpected = [...expectedStatusIds].map(String).sort();
  const filteredPromise = page.waitForResponse((res) => {
    if (!res.url().includes('/kanban/data?')) return false;
    const actual = new URL(res.url()).searchParams.getAll('issue_status_ids[]').sort();
    return actual.length === sortedExpected.length &&
      actual.every((id, idx) => id === sortedExpected[idx]);
  });

  for (const name of statusNames) {
    await dialog.getByRole('button', { name, exact: true }).click();
  }
  const response = await filteredPromise;
  expect(response.ok()).toBe(true);
  await page.keyboard.press('Escape');
}

test('dynamic column width expands in 100% mode, clamps horizontal scroll, and supports D&D across expanded columns', async ({ page, baseURL }) => {
  const root = baseURL || 'http://127.0.0.1:3002';
  const projectUrl = projectUrlFor(root);
  await page.setViewportSize({ width: 1280, height: 800 });
  await installHeaderDividerObserver(page);
  await loginAs(page, root);
  await page.goto(`${projectUrl}/kanban`);
  const csrfToken = await getCsrfToken(page);

  const initial = await (await page.request.get(`${projectUrl}/kanban/data?board_entity_limit=5000`)).json();
  const userId = initial.meta.current_user_id;
  const trackerId = initial.lists.trackers[0]?.id;
  const openStatus = initial.columns.find((col) => !col.is_closed) ?? initial.columns[0];
  expect(initial.columns.length * 260).toBeGreaterThan(1280);

  const token = `e2ecolfit${Date.now()}`;
  const filterText = token.toLowerCase();
  let issueId = null;

  try {
    const created = await apiCreateIssue(page, projectUrl, csrfToken, {
      subject: `${token} expand`,
      tracker_id: trackerId,
      status_id: openStatus.id,
    });
    expect(created.ok).toBe(true);
    issueId = created.body.issue?.id ?? created.body.created_issues?.[0]?.id;
    expect(issueId).toBeGreaterThan(0);

    const checkData = await (await page.request.get(`${projectUrl}/kanban/data?filter_q=${encodeURIComponent(filterText)}`)).json();
    const issue = checkData.entities.find((entry) => entry.id === issueId);
    const targetStatusId = issue.allowed_status_ids.find(
      (id) => id !== issue.status_id && checkData.columns.some((col) => col.id === id),
    );
    expect(targetStatusId).toBeGreaterThan(0);

    const pairColumns = checkData.columns
      .filter((col) => col.id === issue.status_id || col.id === targetStatusId);
    expect(pairColumns).toHaveLength(2);
    const sourceIsFirst = pairColumns[0].id === issue.status_id;

    await page.evaluate(({ userId, filterText }) => {
      localStorage.clear();
      localStorage.setItem(`rk_filters:/projects/kanban-native/kanban:user:${userId}`, JSON.stringify({
        assigneeIds: [], q: filterText, due: 'all', dueDays: 7, priority: [],
        priorityFilterEnabled: false, projectIds: [], statusIds: [], trackerIds: [],
      }));
      localStorage.setItem(`rk_lane_type:/projects/kanban-native/kanban:user:${userId}`, 'none');
      localStorage.setItem(`rk_fit_mode:user:${userId}`, 'none');
      localStorage.setItem(`rk_card_display_mode:user:${userId}`, 'single_line');
    }, { userId, filterText });

    const initialLoadPromise = page.waitForResponse((res) => (
      res.url().includes('/kanban/data?') &&
      new URL(res.url()).searchParams.get('filter_q') === filterText
    ));
    await page.goto(`${projectUrl}/kanban`);
    const initialLoadRes = await initialLoadPromise;
    expect(initialLoadRes.ok()).toBe(true);

    const board = page.locator('.rk-canvas-board');
    const canvas = page.locator('canvas.rk-canvas');
    await expect(canvas).toBeVisible();
    const box = await canvas.boundingBox();
    if (!box) throw new Error('Kanban canvas has no layout box');
    const l = await getLabels(page);

    // 1. With overflowing status columns in 100% mode, baseline 260px width and horizontal scroll remain active.
    await expect.poll(async () => {
      const dividers = await readHeaderDividers(page);
      return dividers.length >= 2 ? Math.round(dividers[1] - dividers[0]) : 0;
    }).toBe(260);
    const dividersBeforeScroll = await readHeaderDividers(page);
    expect(Math.round(dividersBeforeScroll[0])).toBe(260);

    await board.dispatchEvent('wheel', { deltaX: 240, deltaY: 0, bubbles: true, cancelable: true });
    await expect.poll(async () => {
      const dividers = await readHeaderDividers(page);
      return dividers[0] ?? 999;
    }).toBeLessThan(260);

    // 2. Narrowing to 2 displayed statuses expands columns equally and clamps horizontal scroll to 0.
    await selectStatusFilter(
      page,
      l,
      pairColumns.map((col) => col.name),
      pairColumns.map((col) => col.id),
    );
    const expectedColumnWidth = Math.floor(box.width / 2);
    expect(expectedColumnWidth).toBeGreaterThan(260);

    await expect.poll(async () => {
      const dividers = await readHeaderDividers(page);
      if (dividers.length !== 2) return null;
      return dividers.map((value) => Math.round(value));
    }).toEqual([expectedColumnWidth, expectedColumnWidth * 2]);

    // 3. Drag from the expanded right side (> 260px from column start, left of hover action icons) into the adjacent expanded column.
    // Re-measure after Status filter interaction, which may scroll the page.
    const dragBox = await canvas.boundingBox();
    if (!dragBox) throw new Error('Kanban canvas has no layout box');
    const sourceColIdx = sourceIsFirst ? 0 : 1;
    const targetColIdx = sourceIsFirst ? 1 : 0;
    const fromOffsetX = expectedColumnWidth - 140;
    expect(fromOffsetX).toBeGreaterThan(260);
    const fromX = dragBox.x + sourceColIdx * expectedColumnWidth + fromOffsetX;
    const fromY = dragBox.y + 40 + 12 + 17;
    const toX = dragBox.x + targetColIdx * expectedColumnWidth + 80;
    const toY = fromY;

    const movePromise = page.waitForResponse((res) => (
      res.url().includes(`/kanban/issues/${issueId}/move`) && res.request().method() === 'PATCH'
    ), { timeout: 15_000 });
    await dragOnCanvas(page, { x: fromX, y: fromY }, { x: toX, y: toY });
    const moveRes = await movePromise;
    expect(moveRes.status()).toBe(200);

    const after = await (await page.request.get(`${projectUrl}/kanban/data?filter_q=${encodeURIComponent(filterText)}`)).json();
    const moved = after.entities.find((entry) => entry.id === issueId);
    expect(moved.status_id).toBe(targetStatusId);
  } finally {
    await apiDeleteIssue(page, projectUrl, csrfToken, issueId);
  }
});

test('category swimlanes keep 120px lane header while expanding status columns, and fitMode width preserves fit-to-screen behavior', async ({ page, baseURL }) => {
  const root = baseURL || 'http://127.0.0.1:3002';
  const projectUrl = projectUrlFor(root);
  await page.setViewportSize({ width: 1280, height: 800 });
  await installHeaderDividerObserver(page);
  await loginAs(page, root);
  await page.goto(`${projectUrl}/kanban`);

  const initial = await (await page.request.get(`${projectUrl}/kanban/data?board_entity_limit=5000`)).json();
  const userId = initial.meta.current_user_id;
  const pairColumns = initial.columns.slice(0, 2);
  expect(pairColumns).toHaveLength(2);
  expect(initial.columns.length * 260 + 120).toBeGreaterThan(1280);

  await page.evaluate(({ userId, statusIds }) => {
    localStorage.clear();
    localStorage.setItem(`rk_filters:/projects/kanban-native/kanban:user:${userId}`, JSON.stringify({
      assigneeIds: [], q: '', due: 'all', dueDays: 7, priority: [],
      priorityFilterEnabled: false, projectIds: [], statusIds, trackerIds: [],
    }));
    localStorage.setItem(`rk_lane_type:/projects/kanban-native/kanban:user:${userId}`, 'category');
    localStorage.setItem(`rk_fit_mode:user:${userId}`, 'none');
    localStorage.setItem(`rk_card_display_mode:user:${userId}`, 'single_line');
  }, { userId, statusIds: pairColumns.map((col) => col.id) });

  const initialLoadPromise = page.waitForResponse((res) => (
    res.url().includes('/kanban/data?') &&
    new URL(res.url()).searchParams.getAll('issue_status_ids[]').length === 2
  ));
  await page.goto(`${projectUrl}/kanban`);
  const initialLoadRes = await initialLoadPromise;
  expect(initialLoadRes.ok()).toBe(true);

  const canvas = page.locator('canvas.rk-canvas');
  await expect(canvas).toBeVisible();
  const box = await canvas.boundingBox();
  if (!box) throw new Error('Kanban canvas has no layout box');
  const l = await getLabels(page);

  const expectedColumnWidth = Math.floor((box.width - 120) / 2);
  expect(expectedColumnWidth).toBeGreaterThan(260);
  await expect.poll(async () => {
    const dividers = await readHeaderDividers(page);
    if (dividers.length !== 3) return null;
    return dividers.map((value) => Math.round(value));
  }).toEqual([120, 120 + expectedColumnWidth, 120 + expectedColumnWidth * 2]);

  // Switching to fitMode: 'width' and clearing status filter scales all columns to fit inside the viewport.
  await page.locator('.rk-toolbar').getByRole('button', { name: l.display_settings, exact: true }).click();
  const settings = page.getByRole('dialog', { name: l.display_settings });
  await expect(settings).toBeVisible();
  await settings.getByRole('combobox', { name: l.display_width }).selectOption('width');
  await page.keyboard.press('Escape');

  await page.locator('.rk-toolbar').getByRole('button', { name: l.status, exact: true }).click();
  const statusDialog = page.getByRole('dialog', { name: l.status });
  await expect(statusDialog).toBeVisible();
  const clearFilterPromise = page.waitForResponse((res) => (
    res.url().includes('/kanban/data?') &&
    new URL(res.url()).searchParams.getAll('issue_status_ids[]').length === 0
  ));
  await statusDialog.getByRole('button', { name: l.all, exact: true }).click();
  await statusDialog.getByRole('button', { name: l.all, exact: true }).click();
  const clearRes = await clearFilterPromise;
  expect(clearRes.ok()).toBe(true);
  await page.keyboard.press('Escape');

  await expect.poll(async () => {
    const dividers = await readHeaderDividers(page);
    if (dividers.length !== initial.columns.length + 1) return false;
    const rightmost = dividers[dividers.length - 1];
    return rightmost <= box.width + 1;
  }).toBe(true);
});
