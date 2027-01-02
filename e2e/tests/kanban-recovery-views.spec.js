const { test, expect } = require('@playwright/test');
const { loginAs } = require('../helpers/kanban');

async function loginAndClearStorage(page, baseURL) {
  await loginAs(page, baseURL);
  await page.evaluate(() => localStorage.clear());
}
async function labels(page) {
  return JSON.parse(await page.locator('#redmine-kanban-root').getAttribute('data-labels'));
}
const isSnapshot = (response) => /\/kanban\/data\?/.test(response.url());
const isMetadata = (response) => /\/kanban\/metadata(?:\?|$)/.test(response.url());

async function chooseProject(page, l, projectName) {
  await page.getByRole('button', { name: l.project, exact: true }).click();
  const menu = page.getByRole('dialog', { name: l.project });
  await menu.getByRole('switch', { name: l.viewable_projects_short }).click();
  await menu.getByRole('button', { name: projectName, exact: true }).click();
}

function incompleteMetadata(body) {
  return {
    ...body,
    filter_options: { assignees: [], trackers: [], priorities: [] },
    filter_options_complete: false,
    filter_options_error: { code: 'BOARD_FILTER_OPTIONS_TOO_LARGE', resource: 'assignees', limit: 10_000 },
  };
}

// Run with a real server cap of 2 and the standard e2e/setup_redmine.rb fixture.
// The dedicated recovery server can be selected via REDMINE_BASE_URL.
test('first visit recovers from the server cap using project choices without raising the limit', async ({ page, baseURL }) => {
  test.skip(process.env.REDMINE_KANBAN_RECOVERY_TEST !== '1', 'Requires the dedicated server with entity cap 2');
  await loginAndClearStorage(page, baseURL);
  const failed = page.waitForResponse(isSnapshot);
  await page.goto(`${baseURL}/projects/ecookbook/kanban`);
  const response = await failed;
  expect(response.status()).toBe(422);
  const error = await response.json();
  expect(error.error.code).toBe('BOARD_SCOPE_TOO_LARGE');
  expect(error.error.server_entity_limit).toBe(2);
  expect(error).not.toHaveProperty('entities');
  const l = await labels(page);
  await expect(page.getByRole('region', { name: l.board_recovery })).toBeVisible();
  await expect(page.getByRole('button', { name: l.create, exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: l.project, exact: true }).click();
  const menu = page.getByRole('dialog', { name: l.project });
  await menu.getByRole('switch', { name: l.viewable_projects_short }).click();
  const recovered = page.waitForResponse((r) => isSnapshot(r) && r.ok());
  await menu.getByRole('button', { name: 'Kanban Native E2E', exact: true }).click();
  const complete = await (await recovered).json();
  expect(complete.meta.complete).toBe(true);
  expect(complete.entities).toHaveLength(2);
  expect(new URL((await recovered).url()).searchParams.has('board_entity_limit')).toBe(false);
  expect(complete.meta.server_entity_limit).toBe(2);
  await expect(page.getByRole('region', { name: l.board_recovery })).toHaveCount(0);
  await expect(page.getByText(l.board_scope_too_large.replace('%{limit}', '2'), { exact: false })).toHaveCount(0);
});

test('tracker filter recovers from the server cap using metadata candidates', async ({ page, baseURL }) => {
  test.skip(process.env.REDMINE_KANBAN_RECOVERY_TEST !== '1', 'Requires the dedicated server with entity cap 2');
  await loginAndClearStorage(page, baseURL);
  const metadataRequests = [];
  page.on('request', (request) => {
    if (/\/kanban\/metadata(?:\?|$)/.test(request.url())) metadataRequests.push(request.url());
  });
  const metadataResponse = page.waitForResponse((response) => /\/kanban\/metadata(?:\?|$)/.test(response.url()));
  const failed = page.waitForResponse(isSnapshot);
  await page.goto(`${baseURL}/projects/ecookbook/kanban`);
  const initial = await failed;
  expect(initial.status()).toBe(422);
  expect((await initial.json()).error.server_entity_limit).toBe(2);
  const metadataHttp = await metadataResponse;
  expect(metadataHttp.ok()).toBe(true);
  const metadata = await metadataHttp.json();
  const tracker = metadata.filter_options.trackers.find((option) => option.name === 'Kanban Recovery Tracker');
  expect(tracker).toBeTruthy();
  expect(metadata.filter_options.priorities.length).toBeGreaterThan(0);
  const l = await labels(page);
  await expect(page.getByRole('region', { name: l.board_recovery })).toBeVisible();
  await page.getByRole('button', { name: l.issue_tracker, exact: true }).click();
  const recovered = page.waitForResponse((response) => isSnapshot(response) && response.ok() &&
    new URL(response.url()).searchParams.getAll('filter_tracker_ids[]').includes(String(tracker.id)));
  await page.getByRole('dialog', { name: l.issue_tracker }).getByRole('button', { name: tracker.name, exact: true }).click();
  const completeHttp = await recovered;
  const complete = await completeHttp.json();
  expect(complete.meta.complete).toBe(true);
  expect(complete.meta.server_entity_limit).toBe(2);
  expect(complete.entities).toHaveLength(1);
  expect(complete.entities[0].tracker_id).toBe(tracker.id);
  expect(new URL(completeHttp.url()).searchParams.has('board_entity_limit')).toBe(false);
  await expect(page.getByRole('region', { name: l.board_recovery })).toHaveCount(0);
  expect(metadataRequests).toHaveLength(1);
});

test('project narrowing reloads filter candidates after metadata overflow', async ({ page, baseURL }) => {
  test.skip(process.env.REDMINE_KANBAN_RECOVERY_TEST !== '1', 'Requires the dedicated server with entity cap 2');
  await loginAndClearStorage(page, baseURL);
  let metadataCalls = 0;
  const metadataProjectScopes = [];
  let initialMetadata;
  let signalScopedMetadata;
  let releaseScopedMetadata;
  const scopedMetadataStarted = new Promise((resolve) => { signalScopedMetadata = resolve; });
  const scopedMetadataRelease = new Promise((resolve) => { releaseScopedMetadata = resolve; });
  await page.route(/\/kanban\/metadata(?:\?|$)/, async (route) => {
    const response = await route.fetch();
    metadataCalls += 1;
    metadataProjectScopes.push(new URL(route.request().url()).searchParams.getAll('project_ids[]').map(Number));
    if (metadataCalls === 1) {
      initialMetadata = await response.json();
      await route.fulfill({
        response,
        body: JSON.stringify({
          ...initialMetadata,
          filter_options: { assignees: [], trackers: [], priorities: [] },
          filter_options_complete: false,
          filter_options_error: {
            code: 'BOARD_FILTER_OPTIONS_TOO_LARGE',
            resource: 'assignees',
            limit: 10_000,
          },
        }),
      });
      return;
    }
    if (new URL(route.request().url()).searchParams.has('project_ids[]')) {
      signalScopedMetadata();
      await scopedMetadataRelease;
    }
    await route.fulfill({ response });
  });

  const metadataResponse = page.waitForResponse((response) => /\/kanban\/metadata(?:\?|$)/.test(response.url()));
  const failed = page.waitForResponse(isSnapshot);
  await page.goto(`${baseURL}/projects/ecookbook/kanban`);
  expect((await failed).status()).toBe(422);
  const incompleteMetadata = await (await metadataResponse).json();
  expect(incompleteMetadata.filter_options_complete).toBe(false);
  expect(incompleteMetadata.filter_options_error.code).toBe('BOARD_FILTER_OPTIONS_TOO_LARGE');

  const l = await labels(page);
  const nativeProject = initialMetadata.viewable_projects.find((project) => project.name === 'Kanban Native E2E');
  expect(nativeProject).toBeTruthy();
  await expect(page.getByRole('region', { name: l.board_recovery })).toBeVisible();
  await expect(page.getByRole('status')).toContainText(l.board_filter_options_incomplete);

  await page.getByRole('button', { name: l.status, exact: true }).click();
  const statusName = initialMetadata.statuses[0].name;
  await expect(page.getByRole('dialog', { name: l.status }).getByRole('button', { name: statusName, exact: true })).toBeVisible();
  await page.getByRole('button', { name: l.filter, exact: true }).click();
  const subject = page.getByRole('dialog', { name: l.filter }).getByPlaceholder(l.filter_subject);
  await expect(subject).toBeEnabled();
  const subjectResponse = page.waitForResponse((response) => isSnapshot(response) &&
    new URL(response.url()).searchParams.get('filter_q') === 'calendar issue');
  await subject.fill('calendar issue');
  expect((await subjectResponse).ok()).toBe(true);
  await expect(page.getByRole('region', { name: l.board_recovery })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Kanban Board' })).toBeVisible();
  await expect(page.getByRole('status')).toContainText(l.board_filter_options_incomplete);

  await page.getByRole('button', { name: l.project, exact: true }).click();
  const projectDialog = page.getByRole('dialog', { name: l.project });
  await projectDialog.getByRole('switch', { name: l.viewable_projects_short }).click();
  const scopedMetadataResponse = page.waitForResponse((response) => {
    if (!/\/kanban\/metadata(?:\?|$)/.test(response.url())) return false;
    return new URL(response.url()).searchParams.getAll('project_ids[]').join() === String(nativeProject.id);
  });
  const finalSnapshotResponse = page.waitForResponse((response) => {
    if (!isSnapshot(response) || !response.ok()) return false;
    return new URL(response.url()).searchParams.getAll('project_ids[]').join() === String(nativeProject.id);
  });
  await projectDialog.getByRole('button', { name: nativeProject.name, exact: true }).click();

  try {
  await scopedMetadataStarted;
  await expect(projectDialog).toBeVisible();
  const nativeProjectChoice = projectDialog.getByRole('button', { name: nativeProject.name, exact: true });
  await expect(nativeProjectChoice).toBeVisible();
  // The selected project and core choices remain available while candidates load.
  await expect(page.getByRole('status')).toHaveCount(0);
  await page.getByRole('button', { name: l.issue_tracker, exact: true }).click();
  const pendingTrackerDialog = page.getByRole('dialog', { name: l.issue_tracker });
  await expect(pendingTrackerDialog.getByRole('button', { name: 'Kanban Recovery Tracker', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: l.status, exact: true }).click();
  await expect(page.getByRole('dialog', { name: l.status }).getByRole('button', { name: statusName, exact: true })).toBeVisible();
  await page.getByRole('button', { name: l.project, exact: true }).click();
  await expect(page.getByRole('dialog', { name: l.project }).getByRole('button', { name: nativeProject.name, exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Kanban Board' })).toBeVisible();
  releaseScopedMetadata();

  const scopedMetadata = await (await scopedMetadataResponse).json();
  expect(scopedMetadata.filter_options_complete).toBe(true);
  expect(scopedMetadata.filter_options_error).toBeUndefined();
  const nativeTracker = initialMetadata.filter_options.trackers.find((tracker) =>
    tracker.available_project_ids.includes(nativeProject.id));
  expect(nativeTracker).toBeTruthy();
  const scopedTrackers = scopedMetadata.filter_options.trackers;
  expect(scopedTrackers.map((tracker) => tracker.id)).toContain(nativeTracker.id);
  expect(scopedTrackers.every((tracker) => tracker.available_project_ids.every((id) => id === nativeProject.id))).toBe(true);
  const recoveryTracker = initialMetadata.filter_options.trackers.find((tracker) => tracker.name === 'Kanban Recovery Tracker');
  expect(recoveryTracker).toBeTruthy();
  expect(scopedTrackers.map((tracker) => tracker.id)).not.toContain(recoveryTracker.id);
  const finalSnapshot = await (await finalSnapshotResponse).json();
  expect(finalSnapshot.meta.complete).toBe(true);
  expect(finalSnapshot.meta.project_ids).toEqual([nativeProject.id]);
  await expect(page.getByRole('status')).toHaveCount(0);

  await page.getByRole('button', { name: l.issue_tracker, exact: true }).click();
  const trackerDialog = page.getByRole('dialog', { name: l.issue_tracker });
  await expect(trackerDialog.getByRole('button', { name: nativeTracker.name, exact: true })).toBeVisible();
  await expect(trackerDialog.getByRole('button', { name: 'Kanban Recovery Tracker', exact: true })).toHaveCount(0);
  expect(metadataProjectScopes).toEqual([[], [nativeProject.id]]);
  } finally {
    releaseScopedMetadata();
  }
});

test('scoped candidate transport failure keeps core choices and the selected board available', async ({ page, baseURL }) => {
  await loginAndClearStorage(page, baseURL);
  let baseMetadata;
  await page.route(/\/kanban\/metadata(?:\?|$)/, async (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.has('project_ids[]')) return route.abort();
    const response = await route.fetch();
    baseMetadata = await response.json();
    await route.fulfill({ response, body: JSON.stringify(incompleteMetadata(baseMetadata)) });
  });
  const dataRequests = [];
  page.on('request', (request) => { if (isSnapshot(request)) dataRequests.push(request.url()); });
  const baseMetadataResponse = page.waitForResponse((response) => isMetadata(response) &&
    !new URL(response.url()).searchParams.has('project_ids[]'));
  const initialSnapshotResponse = page.waitForResponse(isSnapshot);
  await page.goto(`${baseURL}/projects/ecookbook/kanban`);
  const initialSnapshot = await initialSnapshotResponse;
  await baseMetadataResponse;
  const recoveryEnvironment = process.env.REDMINE_KANBAN_RECOVERY_TEST === '1';
  if (recoveryEnvironment) {
    expect(initialSnapshot.status()).toBe(422);
    const error = await initialSnapshot.json();
    expect(error.error.code).toBe('BOARD_SCOPE_TOO_LARGE');
    expect(error.error.server_entity_limit).toBe(2);
    expect(error).not.toHaveProperty('entities');
  } else {
    expect(initialSnapshot.ok()).toBe(true);
    expect((await initialSnapshot.json()).meta.complete).toBe(true);
    await expect(page.locator('.rk-canvas-board')).toBeVisible();
  }
  const l = await labels(page);
  const target = baseMetadata.viewable_projects.find((project) => project.name === 'Kanban Native E2E');
  expect(target).toBeTruthy();
  if (recoveryEnvironment) {
    await expect(page.getByRole('region', { name: l.board_recovery })).toBeVisible();
    await expect(page.locator('.rk-canvas-board')).toHaveCount(0);
  }
  const candidateFailure = page.waitForEvent('requestfailed', (request) => isMetadata(request) &&
    new URL(request.url()).searchParams.getAll('project_ids[]').includes(String(target.id)));
  const targetBoard = page.waitForResponse((response) => isSnapshot(response) && response.ok() &&
    new URL(response.url()).searchParams.getAll('project_ids[]').includes(String(target.id)));
  await chooseProject(page, l, target.name);
  const targetSnapshot = await targetBoard;
  expect(targetSnapshot.ok()).toBe(true);
  const targetPayload = await targetSnapshot.json();
  expect(targetPayload.meta.complete).toBe(true);
  if (recoveryEnvironment) {
    expect(targetPayload.meta.server_entity_limit).toBe(2);
    expect(targetPayload.entities).toHaveLength(2);
  }
  await candidateFailure;
  await expect(page.locator('.rk-canvas-board')).toBeVisible();
  await expect(page.getByRole('region', { name: l.board_recovery })).toHaveCount(0);
  await expect(page.getByRole('button', { name: l.issue_tracker, exact: true })).toBeEnabled();
  await page.getByRole('button', { name: l.status, exact: true }).click();
  await expect(page.getByRole('dialog', { name: l.status }).getByRole('button', { name: baseMetadata.statuses[0].name, exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: l.issue_tracker, exact: true }).click();
  const trackerMenu = page.getByRole('dialog', { name: l.issue_tracker });
  await expect(trackerMenu.getByText(l.candidate_unavailable)).toBeVisible();
  await expect(trackerMenu.getByRole('button', { name: l.retry, exact: true })).toBeVisible();
  expect(dataRequests.some((url) => new URL(url).searchParams.getAll('project_ids[]').includes(String(target.id)))).toBe(true);
});

test('obsolete scoped candidates are cancelled and refetched after returning to the base scope', async ({ page, baseURL }) => {
  await loginAndClearStorage(page, baseURL);
  let baseMetadata;
  const metadataScopes = [];
  let obsoleteRequest;
  let scopedRequestCount = 0;
  let obsoleteRequestSeen = false;
  let signalObsoleteStarted;
  let releaseObsolete;
  let signalObsoleteHandlerSettled;
  let signalSecondScopeStarted;
  const obsoleteStarted = new Promise((resolve) => { signalObsoleteStarted = resolve; });
  const obsoleteRelease = new Promise((resolve) => { releaseObsolete = resolve; });
  const obsoleteHandlerSettled = new Promise((resolve) => { signalObsoleteHandlerSettled = resolve; });
  const secondScopeStarted = new Promise((resolve) => { signalSecondScopeStarted = resolve; });
  const failedRequests = [];
  page.on('requestfailed', (request) => {
    if (isMetadata(request) && new URL(request.url()).searchParams.has('project_ids[]')) {
      failedRequests.push({ request, errorText: request.failure()?.errorText ?? '' });
    }
  });

  await page.route(/\/kanban\/metadata(?:\?|$)/, async (route) => {
    const url = new URL(route.request().url());
    const projectIds = url.searchParams.getAll('project_ids[]').map(Number);
    metadataScopes.push(projectIds);
    if (projectIds.length > 0) {
      scopedRequestCount += 1;
      if (scopedRequestCount === 1) {
        // Capture the obsolete request before any fetch can complete it.
        obsoleteRequestSeen = true;
        obsoleteRequest = route.request();
        signalObsoleteStarted();
        try {
          await obsoleteRelease;
          const staleMetadata = {
            ...baseMetadata,
            filter_options_complete: true,
            filter_options_error: undefined,
            filter_options: {
              assignees: [],
              trackers: [{ id: 999_999, name: 'Obsolete Candidate From Cancelled Scope', available_project_ids: projectIds }],
              priorities: [],
            },
          };
          await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(staleMetadata) });
        } catch (error) {
          const confirmedAbort = failedRequests.some((failure) => failure.request === obsoleteRequest &&
            /ERR_ABORTED|cancelled|canceled/i.test(failure.errorText));
          if (!confirmedAbort) throw error;
        } finally {
          signalObsoleteHandlerSettled();
        }
        return;
      }
      signalSecondScopeStarted();
      const response = await route.fetch();
      return route.fulfill({ response });
    }

    const response = await route.fetch();
    baseMetadata = await response.json();
    return route.fulfill({ response, body: JSON.stringify(incompleteMetadata(baseMetadata)) });
  });

  const baseMetadataResponse = page.waitForResponse((response) => isMetadata(response) &&
    !new URL(response.url()).searchParams.has('project_ids[]'));
  const initialSnapshotResponse = page.waitForResponse(isSnapshot);
  try {
    await page.goto(`${baseURL}/projects/kanban-native/kanban`);
    await baseMetadataResponse;
    const initialSnapshot = await initialSnapshotResponse;
    expect(initialSnapshot.ok()).toBe(true);
    expect((await initialSnapshot.json()).meta.complete).toBe(true);

    const l = await labels(page);
    const nativeProject = baseMetadata.viewable_projects.find((project) => project.name === 'Kanban Native E2E');
    expect(nativeProject).toBeTruthy();

    await page.getByRole('button', { name: l.project, exact: true }).click();
    const projectDialog = page.getByRole('dialog', { name: l.project });
    await projectDialog.getByRole('switch', { name: l.viewable_projects_short }).click();
    await projectDialog.getByRole('button', { name: nativeProject.name, exact: true }).click();
    await obsoleteStarted;

    const unscopedSnapshotStarted = page.waitForResponse((response) => isSnapshot(response) &&
      !new URL(response.url()).searchParams.has('project_ids[]'));
    const selectedProject = projectDialog.getByRole('button', { name: nativeProject.name, exact: true });
    await selectedProject.click();
    const unscopedSnapshot = await unscopedSnapshotStarted;
    expect(unscopedSnapshot.ok()).toBe(true);
    expect((await unscopedSnapshot.json()).meta.complete).toBe(true);
    await expect(page.locator('.rk-canvas-board')).toBeVisible();

    const trackerButton = page.getByRole('button', { name: l.issue_tracker, exact: true });
    await trackerButton.click();
    const unscopedTrackerMenu = page.getByRole('dialog', { name: l.issue_tracker });
    await expect(unscopedTrackerMenu.getByRole('button', { name: 'Obsolete Candidate From Cancelled Scope', exact: true })).toHaveCount(0);
    await page.keyboard.press('Escape');

    await expect.poll(() => failedRequests.some((failure) => failure.request === obsoleteRequest &&
      /ERR_ABORTED|cancelled|canceled/i.test(failure.errorText))).toBe(true);
    releaseObsolete();
    await obsoleteHandlerSettled;

    const successfulMetadata = page.waitForResponse((response) => isMetadata(response) && response.ok() &&
      new URL(response.url()).searchParams.getAll('project_ids[]').join() === String(nativeProject.id));
    const restoredSnapshot = page.waitForResponse((response) => isSnapshot(response) && response.ok() &&
      new URL(response.url()).searchParams.getAll('project_ids[]').join() === String(nativeProject.id));
    await page.getByRole('button', { name: l.project, exact: true }).click();
    await page.getByRole('dialog', { name: l.project }).getByRole('button', { name: nativeProject.name, exact: true }).click();
    await secondScopeStarted;
    const recoveredMetadata = await (await successfulMetadata).json();
    expect(recoveredMetadata.filter_options_complete).toBe(true);
    const nativeTracker = recoveredMetadata.filter_options.trackers.find((tracker) =>
      tracker.available_project_ids.includes(nativeProject.id));
    expect(nativeTracker).toBeTruthy();
    expect((await (await restoredSnapshot).json()).meta.complete).toBe(true);
    await expect(page.locator('.rk-canvas-board')).toBeVisible();
    await page.getByRole('button', { name: l.issue_tracker, exact: true }).click();
    const recoveredTrackerMenu = page.getByRole('dialog', { name: l.issue_tracker });
    await expect(recoveredTrackerMenu.getByRole('button', { name: 'Obsolete Candidate From Cancelled Scope', exact: true })).toHaveCount(0);
    await expect(recoveredTrackerMenu.getByRole('button', { name: nativeTracker.name, exact: true })).toBeVisible();
    expect(metadataScopes).toEqual([[], [nativeProject.id], [nativeProject.id]]);
  } finally {
    releaseObsolete();
    if (obsoleteRequestSeen) await obsoleteHandlerSettled;
  }
});

test('scoped candidate 403 blocks board access', async ({ page, baseURL }) => {
  await loginAndClearStorage(page, baseURL);
  let baseMetadata;
  let scopedMetadataRequests = 0;
  let markRetryStarted;
  let releaseRetry;
  const retryStarted = new Promise((resolve) => { markRetryStarted = resolve; });
  const retryRelease = new Promise((resolve) => { releaseRetry = resolve; });
  await page.route(/\/kanban\/metadata(?:\?|$)/, async (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.has('project_ids[]')) {
      scopedMetadataRequests += 1;
      if (scopedMetadataRequests === 1) return route.fulfill({ status: 403, body: 'Forbidden' });
      markRetryStarted();
      await retryRelease;
      const response = await route.fetch();
      return route.fulfill({ response });
    }
    const response = await route.fetch();
    baseMetadata = await response.json();
    await route.fulfill({ response, body: JSON.stringify(incompleteMetadata(baseMetadata)) });
  });
  const baseMetadataResponse = page.waitForResponse((response) => isMetadata(response) &&
    !new URL(response.url()).searchParams.has('project_ids[]'));
  await page.goto(`${baseURL}/projects/ecookbook/kanban`);
  await baseMetadataResponse;
  const l = await labels(page);
  const target = baseMetadata.viewable_projects.find((project) => project.name === 'Kanban Native E2E');
  expect(target).toBeTruthy();
  const denied = page.waitForResponse((response) => isMetadata(response) && response.status() === 403);
  await chooseProject(page, l, target.name);
  await denied;
  await expect(page.locator('.rk-canvas-board')).toHaveCount(0);
  const accessLostAlert = page.getByRole('alert').filter({ hasText: l.board_access_lost });
  await expect(accessLostAlert).toBeVisible();
  const retryButton = accessLostAlert.getByRole('button', { name: l.retry, exact: true });
  await expect(retryButton).toBeVisible();

  const restoredSnapshot = page.waitForResponse((response) => isSnapshot(response) && response.ok() &&
    new URL(response.url()).searchParams.getAll('project_ids[]').includes(String(target.id)));
  await retryButton.click();
  await retryStarted;
  await expect(accessLostAlert).toBeVisible();
  await expect(retryButton).toBeDisabled();
  await expect(page.locator('.rk-canvas-board')).toHaveCount(0);
  releaseRetry();
  await expect((await restoredSnapshot).status()).toBe(200);
  await expect(page.locator('.rk-canvas-board')).toBeVisible();
  await expect(accessLostAlert).toHaveCount(0);
  expect(scopedMetadataRequests).toBe(2);
});

test('complete broad candidate catalog does not refetch metadata when project changes', async ({ page, baseURL }) => {
  await loginAndClearStorage(page, baseURL);
  const scopedMetadataRequests = [];
  page.on('request', (request) => {
    if (isMetadata(request) && new URL(request.url()).searchParams.has('project_ids[]')) scopedMetadataRequests.push(request.url());
  });
  const metadataResponse = page.waitForResponse((response) => isMetadata(response) &&
    !new URL(response.url()).searchParams.has('project_ids[]'));
  await page.goto(`${baseURL}/projects/ecookbook/kanban`);
  const metadata = await (await metadataResponse).json();
  expect(metadata.filter_options_complete).toBe(true);
  const target = metadata.viewable_projects.find((project) => project.name === 'Kanban Native E2E');
  expect(target).toBeTruthy();
  const boardResponse = page.waitForResponse((response) => isSnapshot(response) && response.ok() &&
    new URL(response.url()).searchParams.getAll('project_ids[]').includes(String(target.id)));
  await chooseProject(page, await labels(page), target.name);
  await boardResponse;
  await expect(page.locator('.rk-canvas-board')).toBeVisible();
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect.poll(() => scopedMetadataRequests.length).toBe(0);
});

test('subject filter recovers a large initial scope as a complete snapshot', async ({ page, baseURL }) => {
  test.skip(process.env.REDMINE_KANBAN_RECOVERY_TEST !== '1', 'Requires the dedicated server with entity cap 2');
  await loginAndClearStorage(page, baseURL);
  const failed = page.waitForResponse(isSnapshot);
  await page.goto(`${baseURL}/projects/ecookbook/kanban`);
  const initial = await failed;
  expect(initial.status()).toBe(422);
  const error = await initial.json();
  expect(error.error.code).toBe('BOARD_SCOPE_TOO_LARGE');
  expect(error.error.server_entity_limit).toBe(2);
  expect(error).not.toHaveProperty('entities');

  const l = await labels(page);
  await page.getByRole('button', { name: l.filter, exact: true }).click();
  const search = page.getByRole('dialog', { name: l.filter }).getByPlaceholder(l.filter_subject);
  const filteredStartedAt = process.hrtime.bigint();
  const filteredResponse = page.waitForResponse((response) => {
    if (!isSnapshot(response) || !response.ok()) return false;
    return new URL(response.url()).searchParams.get('filter_q') === 'calendar issue';
  });
  await search.fill('calendar issue');
  const filtered = await filteredResponse;
  const filteredElapsedMs = Number(process.hrtime.bigint() - filteredStartedAt) / 1_000_000;
  const filteredBody = await filtered.body();
  const snapshot = JSON.parse(filteredBody.toString('utf8'));
  expect(snapshot.meta.complete).toBe(true);
  expect(snapshot.meta.server_entity_limit).toBe(2);
  expect(snapshot.meta.entity_count).toBe(snapshot.entities.length);
  expect(snapshot.entities).toHaveLength(1);
  expect(snapshot.entities[0].subject).toBe('Kanban E2E calendar issue');
  expect(snapshot.tree.root_ids).toEqual([snapshot.entities[0].id]);
  expect(snapshot.tree.children_by_parent_id).toEqual({});
  await expect(page.getByRole('region', { name: l.board_recovery })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Kanban Board' })).toBeVisible();
  console.log(JSON.stringify({
    recovery_filter: 'calendar issue',
    entity_count: snapshot.meta.entity_count,
    query_count: snapshot.meta.query_count ?? null,
    response_bytes: filteredBody.byteLength,
    elapsed_ms: Number(filteredElapsedMs.toFixed(1)),
  }));
});

test('a narrow saved view recovers a fresh failed snapshot and retains its saved source', async ({ page, baseURL }) => {
  test.skip(process.env.REDMINE_KANBAN_RECOVERY_TEST !== '1', 'Requires the dedicated server with entity cap 2');
  await loginAndClearStorage(page, baseURL);
  const metadata = await (await page.request.get(`${baseURL}/projects/ecookbook/kanban/metadata`)).json();
  const target = metadata.viewable_projects.find((p) => p.name === 'Kanban Native E2E');
  const failed = page.waitForResponse(isSnapshot);
  await page.goto(`${baseURL}/projects/ecookbook/kanban`);
  expect((await failed).status()).toBe(422);
  const userId = Number(await page.locator('#redmine-kanban-root').getAttribute('data-current-user-id'));
  await page.evaluate(({ targetId, userId }) => {
    localStorage.clear();
    localStorage.setItem(`rk_saved_views:/projects/ecookbook/kanban:user:${userId}`, JSON.stringify({ version: 1, views: [{ id: 'narrow', name: 'Narrow', settings: { filters: { projectIds: [targetId], statusIds: [], trackerIds: [], assigneeIds: [], q: '', due: 'all', dueDays: 7, priority: [], priorityFilterEnabled: false }, sortConfig: [{ field: 'updated', direction: 'desc' }], laneType: 'none', hiddenStatusIds: [], viewableProjectsEnabled: true } }] }));
  }, { targetId: target.id, userId });
  const secondFailed = page.waitForResponse(isSnapshot);
  await page.reload();
  expect((await secondFailed).status()).toBe(422);
  const l = await labels(page);
  await page.getByRole('button', { name: l.saved_views, exact: true }).click();
  const menu = page.getByRole('dialog', { name: l.saved_views });
  const requests = [];
  page.on('request', (r) => { if (/\/kanban\/data\?/.test(r.url())) requests.push(r.url()); });
  const recovered = page.waitForResponse((r) => isSnapshot(r) && r.ok());
  await menu.getByRole('button', { name: 'Narrow', exact: true }).click();
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('button', { name: 'Narrow', pressed: true })).toBeFocused();
  expect((await (await recovered).json()).meta.complete).toBe(true);
  expect(requests.length).toBeGreaterThan(0);
  expect(requests.every((url) => new URL(url).searchParams.getAll('project_ids[]').join() === String(target.id))).toBe(true);
  await expect(page.getByRole('region', { name: l.board_recovery })).toHaveCount(0);
  const raw = await page.evaluate((id) => JSON.parse(localStorage.getItem(`rk_saved_views:/projects/ecookbook/kanban:user:${id}`)), userId);
  expect(raw.views[0].settings.filters.projectIds).toEqual([target.id]);
});

test('an unavailable hidden status is explicitly removed from current conditions before a complete snapshot loads', async ({ page, baseURL }) => {
  await loginAndClearStorage(page, baseURL);
  await page.goto(`${baseURL}/projects/kanban-native/kanban`);
  const l = await labels(page);
  const userId = Number(await page.locator('#redmine-kanban-root').getAttribute('data-current-user-id'));
  const hiddenKey = `rk_hidden_status_ids:/projects/kanban-native/kanban:user:${userId}`;
  const viewsKey = `rk_saved_views:/projects/kanban-native/kanban:user:${userId}`;
  await page.evaluate(({ hiddenKey, viewsKey }) => {
    localStorage.setItem(hiddenKey, JSON.stringify([99999]));
    localStorage.setItem(viewsKey, JSON.stringify({ version: 1, views: [{ id: 'unchanged', name: 'Unchanged', settings: { filters: { projectIds: [], statusIds: [], trackerIds: [], assigneeIds: [], q: '', due: 'all', priority: [], priorityFilterEnabled: false }, sortConfig: [{ field: 'updated', direction: 'desc' }], laneType: 'none', hiddenStatusIds: [99999], viewableProjectsEnabled: false } }] }));
  }, { hiddenKey, viewsKey });
  const boardRequests = [];
  page.on('request', (request) => { if (isSnapshot(request)) boardRequests.push(request.url()); });
  await page.reload();
  const remove = page.getByRole('button', { name: l.hidden_statuses_remove_unavailable });
  await expect(remove).toBeVisible();
  expect(boardRequests).toHaveLength(0);
  await expect(page.getByText(`${l.hidden_statuses}: 99999`, { exact: false })).toBeVisible();
  await remove.click();
  const confirmation = page.getByRole('group', { name: l.hidden_statuses_remove_unavailable });
  await expect(confirmation).toContainText('99999');
  await confirmation.getByRole('button', { name: l.cancel }).click();
  await expect(remove).toBeVisible();
  expect(boardRequests).toHaveLength(0);
  await remove.click();
  const recovered = page.waitForResponse((response) => isSnapshot(response) && response.ok());
  await confirmation.getByRole('button', { name: l.hidden_statuses_remove_action }).click();
  expect((await (await recovered).json()).meta.complete).toBe(true);
  await expect(remove).toHaveCount(0);
  const persisted = await page.evaluate(({ hiddenKey, viewsKey }) => ({ hidden: JSON.parse(localStorage.getItem(hiddenKey)), view: JSON.parse(localStorage.getItem(viewsKey)).views[0].settings.hiddenStatusIds }), { hiddenKey, viewsKey });
  expect(persisted).toEqual({ hidden: [], view: [99999] });
});

test('toolbar keyboard activation, focus return, outside click and saved view operations', async ({ page, baseURL }) => {
  await loginAndClearStorage(page, baseURL);
  await page.goto(`${baseURL}/projects/kanban-native/kanban`);
  const l = await labels(page);
  const toolbar = page.locator('.rk-toolbar');
  const create = toolbar.getByRole('button', { name: l.create, exact: true });
  await expect(create).toBeVisible();
  // Reach create from the preceding document control using an actual Tab key.
  await create.focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(create).toBeFocused();
  await create.press('Enter');
  await expect(page.locator('.rk-modal-backdrop')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(page.locator('.rk-modal-backdrop')).toHaveCount(0);
  await create.press('Space');
  await expect(page.locator('.rk-modal-backdrop')).toHaveCount(1);
  await page.keyboard.press('Escape');

  const display = toolbar.getByRole('button', { name: l.display_settings, exact: true });
  await display.focus(); await display.press('Enter');
  const settings = page.getByRole('dialog', { name: l.display_settings });
  await expect(settings).toBeVisible();
  await page.keyboard.press('Tab');
  expect(await settings.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  await expect(settings.getByRole('combobox', { name: l.font_size })).toHaveValue('13');
  await settings.getByRole('combobox', { name: l.aging_warn_days }).selectOption('0');
  await page.keyboard.press('Escape');
  await expect(settings).toHaveCount(0); await expect(display).toBeFocused();
  await display.press('Space'); await expect(settings).toBeVisible();
  await toolbar.getByRole('button', { name: l.project, exact: true }).click();
  await expect(settings).toHaveCount(0);
  await expect(toolbar.getByRole('button', { name: l.project, exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await page.reload();
  await display.click();
  await expect(settings.getByRole('combobox', { name: l.aging_warn_days })).toHaveValue('0');
  await page.keyboard.press('Escape');

  await toolbar.getByRole('button', { name: l.saved_views, exact: true }).click();
  const views = page.locator('.rk-saved-views[role=dialog]');
  await expect(views.getByRole('combobox')).toHaveCount(0);
  await expect(views.getByText(l.saved_views_empty)).toBeVisible();
  await views.getByRole('button', { name: l.saved_views_new }).click();
  await expect(views.getByRole('textbox', { name: l.saved_views_name })).toBeFocused();
  await views.getByRole('textbox', { name: l.saved_views_name }).fill('My view');
  const save = views.getByRole('button', { name: l.save, exact: true });
  expect(await save.evaluate((el) => getComputedStyle(el).color === getComputedStyle(el).backgroundColor)).toBe(false);
  await save.click();
  await expect(views.getByRole('status')).toHaveText(l.saved_views_saved);
  await expect(views.getByRole('button', { name: l.saved_views_apply, exact: true })).toHaveCount(0);
  const row = views.getByRole('button', { name: 'My view', exact: true });
  await expect(row).toHaveAttribute('aria-pressed', 'true');
  const viewTrigger = toolbar.locator('.rk-saved-views-trigger');
  for (const key of ['Enter', 'Space']) {
    await row.focus();
    await page.keyboard.press('Tab');
    await expect(views.getByRole('button', { name: l.saved_views_new })).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(row).toBeFocused();
    await row.press(key);
    await expect(views).toBeVisible();
    await expect(row).toBeFocused();
    await expect(row).toHaveAttribute('aria-pressed', 'true');
    await expect(viewTrigger).toHaveAttribute('aria-expanded', 'true');
  }
  await page.keyboard.press('Escape');
  await expect(views).toHaveCount(0);
  await expect(viewTrigger).toBeFocused();
  await display.click();
  await settings.getByRole('combobox', { name: l.lane_type }).selectOption('none');
  await page.keyboard.press('Escape');
  const activeView = toolbar.getByRole('button', { name: `${l.saved_views} (${l.saved_views_changed})`, exact: true });
  await expect(activeView).toBeVisible(); await activeView.click();
  await expect(views.getByRole('button', { name: `My view (${l.saved_views_changed})`, exact: true })).toHaveAttribute('aria-pressed', 'true');
  const storedBeforeClear = await page.evaluate(() => Object.fromEntries(Object.entries(localStorage).filter(([key]) => key.startsWith('rk_saved_views:'))));
  await views.getByRole('button', { name: l.saved_views_manage }).focus();
  await page.keyboard.press('Tab');
  await expect(views.getByRole('button', { name: l.saved_views_clear })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(views).toHaveCount(0);
  await expect(viewTrigger).toBeFocused();
  await expect(viewTrigger).toHaveAccessibleName(l.saved_views);
  await display.click();
  await expect(settings.getByRole('combobox', { name: l.lane_type })).toHaveValue('none');
  await page.keyboard.press('Escape');
  await viewTrigger.click();
  await expect(row).toHaveAttribute('aria-pressed', 'false');
  await expect(views.getByRole('button', { name: l.saved_views_overwrite })).toHaveCount(0);
  await expect(views.getByRole('button', { name: l.saved_views_clear })).toHaveCount(0);
  expect(await page.evaluate(() => Object.fromEntries(Object.entries(localStorage).filter(([key]) => key.startsWith('rk_saved_views:'))))).toEqual(
    Object.fromEntries(Object.entries(storedBeforeClear).filter(([key]) => !key.endsWith(':active'))),
  );
  await row.click();
  await expect(views).toBeVisible();
  await expect(row).toHaveAttribute('aria-pressed', 'true');
  await display.click();
  await expect(settings.getByRole('combobox', { name: l.lane_type })).not.toHaveValue('none');
  await settings.getByRole('combobox', { name: l.lane_type }).selectOption('none');
  await page.keyboard.press('Escape');
  await activeView.click();
  for (const label of [l.saved_views_overwrite, l.saved_views_manage]) {
    const button = views.getByRole('button', { name: label });
    expect(await button.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  }
  await views.getByRole('button', { name: l.saved_views_overwrite }).click();
  await expect(views.getByRole('button', { name: l.saved_views_overwrite })).toHaveCount(0);
  await views.getByRole('button', { name: l.saved_views_manage }).click();
  await views.getByRole('button', { name: l.saved_views_actions.replace('%{name}', 'My view') }).click();
  await views.getByRole('button', { name: l.saved_views_rename, exact: true }).click();
  await expect(views.getByRole('textbox', { name: l.saved_views_name })).toBeFocused();
  await views.getByRole('textbox', { name: l.saved_views_name }).fill('Renamed');
  await views.getByRole('button', { name: l.saved_views_rename_submit, exact: true }).click();
  await expect(views.getByText('Renamed', { exact: true })).toBeVisible();
  await expect(viewTrigger).toHaveAccessibleName(l.saved_views);
  await views.getByRole('button', { name: l.saved_views_actions.replace('%{name}', 'Renamed') }).click();
  await views.getByRole('button', { name: l.delete, exact: true }).click();
  await views.getByRole('button', { name: l.cancel, exact: true }).click();
  await expect(views.getByText('Renamed', { exact: true })).toBeVisible();
  await views.getByRole('button', { name: l.saved_views_actions.replace('%{name}', 'Renamed') }).click();
  await views.getByRole('button', { name: l.delete, exact: true }).click();
  await views.getByRole('button', { name: l.saved_views_confirm_delete }).click();
  await expect(views.getByText(l.saved_views_empty)).toBeVisible();
  await expect(toolbar.getByRole('button', { name: l.saved_views, exact: true })).toBeVisible();
  await page.keyboard.press('Escape'); await display.click();
  await expect(settings.getByRole('combobox', { name: l.lane_type })).toHaveValue('none');
});
