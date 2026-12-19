const { test, expect } = require('@playwright/test');
const { loginAs, getCsrfToken } = require('../helpers/kanban');

const PRIVATE_PROJECT = 'kanban-private';

test('read-only viewer can read board data, metadata, and render Kanban UI', async ({ page, baseURL }) => {
  const root = baseURL || 'http://127.0.0.1:3002';
  const projectUrl = `${root}/projects/${PRIVATE_PROJECT}`;

  await loginAs(page, root, 'kanban_viewer');

  const dataRes = await page.request.get(`${projectUrl}/kanban/data`);
  expect(dataRes.status()).toBe(200);
  const snapshot = await dataRes.json();
  expect(snapshot.meta.complete).toBe(true);
  expect(snapshot.entities.some((entity) => entity.subject === 'Kanban Private E2E issue')).toBe(true);

  const metadataRes = await page.request.get(`${projectUrl}/kanban/metadata`);
  expect(metadataRes.status()).toBe(200);
  const metadata = await metadataRes.json();
  expect(metadata.ok).toBe(true);

  await page.goto(`${projectUrl}/kanban`);
  await expect(page.locator('#redmine-kanban-root')).toBeVisible();
  await expect(page.locator('.rk-canvas-board')).toBeVisible();
});

test('read-only viewer is denied every mutation endpoint without changing persisted state', async ({ page, baseURL }) => {
  const root = baseURL || 'http://127.0.0.1:3002';
  const projectUrl = `${root}/projects/${PRIVATE_PROJECT}`;

  await loginAs(page, root, 'kanban_viewer');
  await page.goto(`${projectUrl}/kanban`);
  const csrfToken = await getCsrfToken(page);

  const beforeRes = await page.request.get(`${projectUrl}/kanban/data`);
  expect(beforeRes.status()).toBe(200);
  const before = await beforeRes.json();
  const target = before.entities.find((entity) => entity.subject === 'Kanban Private E2E issue');
  const trackerId = before.lists.trackers[0]?.id;
  expect(target.id).toBeGreaterThan(0);

  const headers = { 'X-CSRF-Token': csrfToken, 'Content-Type': 'application/json' };

  const createRes = await page.request.post(`${projectUrl}/kanban/issues`, {
    headers,
    data: { issue: { subject: 'Unauthorized create', tracker_id: trackerId, status_id: target.status_id } },
  });
  expect(createRes.status()).toBe(403);
  expect((await createRes.json()).ok).toBe(false);

  const bulkRes = await page.request.post(`${projectUrl}/kanban/issues/bulk`, {
    headers: { ...headers, 'Idempotency-Key': `perm-${Date.now()}` },
    data: {
      bulk: {
        parent: { subject: 'Unauthorized parent', tracker_id: trackerId, status_id: target.status_id },
        subtasks: [{ subject: 'Unauthorized child', tracker_id: trackerId }],
      },
    },
  });
  expect(bulkRes.status()).toBe(403);
  expect((await bulkRes.json()).ok).toBe(false);

  const updateRes = await page.request.patch(`${projectUrl}/kanban/issues/${target.id}`, {
    headers,
    data: { issue: { subject: 'Mutated by viewer', lock_version: target.lock_version } },
  });
  expect(updateRes.status()).toBe(403);
  expect((await updateRes.json()).ok).toBe(false);

  const moveRes = await page.request.patch(`${projectUrl}/kanban/issues/${target.id}/move`, {
    headers,
    data: { issue: { status_id: target.status_id, lock_version: target.lock_version } },
  });
  expect(moveRes.status()).toBe(403);
  expect((await moveRes.json()).ok).toBe(false);

  const deleteRes = await page.request.delete(`${projectUrl}/kanban/issues/${target.id}`, {
    headers,
    data: { issue: { lock_version: target.lock_version } },
  });
  expect(deleteRes.status()).toBe(403);
  expect((await deleteRes.json()).ok).toBe(false);

  const afterRes = await page.request.get(`${projectUrl}/kanban/data`);
  expect(afterRes.status()).toBe(200);
  const after = await afterRes.json();
  const unchanged = after.entities.find((entity) => entity.id === target.id);
  expect(unchanged.subject).toBe('Kanban Private E2E issue');
  expect(unchanged.status_id).toBe(target.status_id);
  expect(unchanged.lock_version).toBe(target.lock_version);
});

test('member without view_redmine_kanban receives 403 on board read endpoints', async ({ page, baseURL }) => {
  const root = baseURL || 'http://127.0.0.1:3002';
  const projectUrl = `${root}/projects/${PRIVATE_PROJECT}`;

  await loginAs(page, root, 'kanban_noboard');

  const dataRes = await page.request.get(`${projectUrl}/kanban/data`);
  expect(dataRes.status()).toBe(403);

  const metadataRes = await page.request.get(`${projectUrl}/kanban/metadata`);
  expect(metadataRes.status()).toBe(403);
  expect(metadataRes.headers()['content-type']).toContain('application/json');
  expect((await metadataRes.json()).ok).toBe(false);
});

test('outsider cannot access private project board data or leak metadata project name', async ({ page, baseURL }) => {
  const root = baseURL || 'http://127.0.0.1:3002';
  const projectUrl = `${root}/projects/${PRIVATE_PROJECT}`;

  await loginAs(page, root, 'kanban_outsider');

  const metadataRes = await page.request.get(`${projectUrl}/kanban/metadata`);
  expect(metadataRes.status()).toBe(404);
  expect(metadataRes.headers()['content-type']).toContain('application/json');
  const metadataText = await metadataRes.text();
  expect(JSON.parse(metadataText)).toEqual({ ok: false });
  expect(metadataText).not.toContain('Kanban Private E2E');

  const dataRes = await page.request.get(`${projectUrl}/kanban/data`);
  expect(dataRes.status()).toBe(403);
});
