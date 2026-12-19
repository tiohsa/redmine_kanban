const { test, expect } = require('@playwright/test');
const {
  loginAs,
  getCsrfToken,
  apiDeleteIssue,
  createNativeIssueWithCategory,
  dragOnCanvas,
} = require('../helpers/kanban');

const projectUrlFor = (baseURL) => `${baseURL}/projects/kanban-native`;

test('category swimlanes allow same-category status moves and forbid cross-category moves', async ({ page, baseURL }) => {
  test.setTimeout(120_000);
  const root = baseURL || 'http://127.0.0.1:3002';
  const projectUrl = projectUrlFor(root);
  await loginAs(page, root);
  await page.goto(`${projectUrl}/kanban`);
  const csrfToken = await getCsrfToken(page);

  const initial = await (await page.request.get(`${projectUrl}/kanban/data?board_entity_limit=5000`)).json();
  const userId = initial.meta.current_user_id;
  const trackerId = initial.lists.trackers[0]?.id;
  const openStatus = initial.columns.find((col) => !col.is_closed) ?? initial.columns[0];
  const catA = initial.lists.categories.find((cat) => cat.name === 'Kanban Cat A');
  const catB = initial.lists.categories.find((cat) => cat.name === 'Kanban Cat B');
  expect(catA?.id).toBeGreaterThan(0);
  expect(catB?.id).toBeGreaterThan(0);

  const token = `e2ecat${Date.now()}`;
  const filterText = token.toLowerCase();
  let issueCatAId = null;
  let issueNoCatId = null;

  try {
    issueCatAId = await createNativeIssueWithCategory(page, projectUrl, {
      subject: `${token} cat A`,
      trackerId,
      statusId: openStatus.id,
      categoryId: catA.id,
    });
    issueNoCatId = await createNativeIssueWithCategory(page, projectUrl, {
      subject: `${token} no cat`,
      trackerId,
      statusId: openStatus.id,
      categoryId: null,
    });

    await page.evaluate(({ userId, filterText }) => {
      localStorage.clear();
      localStorage.setItem(`rk_filters:/projects/kanban-native/kanban:user:${userId}`, JSON.stringify({
        assigneeIds: [], q: filterText, due: 'all', dueDays: 7, priority: [],
        priorityFilterEnabled: false, projectIds: [], statusIds: [], trackerIds: [],
      }));
      localStorage.setItem(`rk_lane_type:/projects/kanban-native/kanban:user:${userId}`, 'category');
      localStorage.setItem(`rk_card_display_mode:user:${userId}`, 'single_line');
    }, { userId, filterText });

    const filteredPromise = page.waitForResponse((res) => (
      res.url().includes('/kanban/data?') &&
      new URL(res.url()).searchParams.get('filter_q') === filterText
    ));
    await page.goto(`${projectUrl}/kanban`);
    const filteredRes = await filteredPromise;
    expect(filteredRes.ok()).toBe(true);
    const filtered = await filteredRes.json();

    const issueA = filtered.entities.find((entry) => entry.id === issueCatAId);
    const issueNone = filtered.entities.find((entry) => entry.id === issueNoCatId);
    expect(issueA.category_id).toBe(catA.id);
    expect(issueNone.category_id).toBeNull();

    const lanes = filtered.lists.categories;
    const allLanes = [...lanes, { id: null, name: 'no_category' }];
    const laneIndexOf = (categoryId) => allLanes.findIndex((lane) => (
      categoryId == null ? lane.id == null : String(lane.id) === String(categoryId)
    ));
    const catALaneIdx = laneIndexOf(catA.id);
    const catBLaneIdx = laneIndexOf(catB.id);
    const noCatLaneIdx = lanes.length;
    expect(catALaneIdx).toBeGreaterThanOrEqual(0);
    expect(catBLaneIdx).toBeGreaterThanOrEqual(0);
    expect(noCatLaneIdx).toBe(lanes.length);

    const sourceColIdx = filtered.columns.findIndex((col) => col.id === issueA.status_id);
    const targetStatusId = issueA.allowed_status_ids.find(
      (id) => id !== issueA.status_id && filtered.columns.some((col) => col.id === id),
    );
    const targetColIdx = filtered.columns.findIndex((col) => col.id === targetStatusId);
    expect(targetColIdx).toBeGreaterThanOrEqual(0);

    const boardContainer = page.locator('.rk-canvas-board');
    const canvas = page.locator('canvas.rk-canvas');
    await expect(canvas).toBeVisible();
    const box = await canvas.boundingBox();
    if (!box) throw new Error('Kanban canvas has no layout box');

    // Estimate row centers for empty lanes (32px) vs populated lanes (34px card + 24px pad = 58px).
    const laneHeights = allLanes.map((lane) => (
      lane.id === catA.id || lane.id == null ? 58 : 32
    ));
    const laneTop = (idx) => 40 + laneHeights.slice(0, idx).reduce((sum, h) => sum + h, 0);
    const laneCardCenterY = (idx) => box.y + laneTop(idx) + 12 + 17;
    const laneDropCenterY = (idx) => box.y + laneTop(idx) + laneHeights[idx] / 2;

    const cardAX = box.x + 120 + sourceColIdx * 260 + 14;
    const cardAY = laneCardCenterY(catALaneIdx);
    const cardNoneX = box.x + 120 + sourceColIdx * 260 + 14;
    const cardNoneY = laneCardCenterY(noCatLaneIdx);

    // 1. Forbidden cross-category moves must show not-allowed cursor and dispatch zero mutations.
    const moveRequests = [];
    const requestListener = (request) => {
      if (request.method() === 'PATCH' && /\/kanban\/issues\/\d+\/move/.test(request.url())) {
        moveRequests.push(request.url());
      }
    };
    page.on('request', requestListener);

    // Category A -> Category B
    await page.mouse.move(cardAX, cardAY);
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await page.mouse.down();
    await page.mouse.move(cardAX + 8, cardAY + 8, { steps: 3 });
    await page.mouse.move(box.x + 120 + targetColIdx * 260 + 100, laneDropCenterY(catBLaneIdx), { steps: 15 });
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await expect(boardContainer).toHaveCSS('cursor', 'not-allowed');
    await page.mouse.up();

    // Category A -> no category
    await dragOnCanvas(
      page,
      { x: cardAX, y: cardAY },
      { x: box.x + 120 + targetColIdx * 260 + 100, y: laneDropCenterY(noCatLaneIdx) },
    );

    // no category -> Category A
    await dragOnCanvas(
      page,
      { x: cardNoneX, y: cardNoneY },
      { x: box.x + 120 + targetColIdx * 260 + 100, y: laneDropCenterY(catALaneIdx) },
    );

    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    expect(moveRequests).toEqual([]);
    page.off('request', requestListener);

    // 2. Same-category status move must succeed and preserve category_id.
    const sameCatMovePromise = page.waitForResponse((res) => (
      res.url().includes(`/kanban/issues/${issueCatAId}/move`) && res.request().method() === 'PATCH'
    ));
    await dragOnCanvas(
      page,
      { x: cardAX, y: cardAY },
      { x: box.x + 120 + targetColIdx * 260 + 120, y: cardAY },
    );
    const sameCatMoveRes = await sameCatMovePromise;
    expect(sameCatMoveRes.status()).toBe(200);

    const after = await (await page.request.get(`${projectUrl}/kanban/data?filter_q=${encodeURIComponent(filterText)}`)).json();
    const afterA = after.entities.find((entry) => entry.id === issueCatAId);
    const afterNone = after.entities.find((entry) => entry.id === issueNoCatId);
    expect(afterA.status_id).toBe(targetStatusId);
    expect(afterA.category_id).toBe(catA.id);
    expect(afterNone.status_id).toBe(openStatus.id);
    expect(afterNone.category_id).toBeNull();
  } finally {
    await apiDeleteIssue(page, projectUrl, csrfToken, issueCatAId);
    await apiDeleteIssue(page, projectUrl, csrfToken, issueNoCatId);
  }
});
