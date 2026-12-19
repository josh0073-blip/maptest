const { test, expect } = require('@playwright/test');

function appUrl() {
  const configuredBaseUrl = process.env.SMOKE_BASE_URL || process.env.PLAYWRIGHT_BASE_URL || 'http://127.0.0.1:4173/';
  return new URL('.', configuredBaseUrl).href;
}

function distance(a, b) {
  const dx = (a.x || 0) - (b.x || 0);
  const dy = (a.y || 0) - (b.y || 0);
  return Math.sqrt(dx * dx + dy * dy);
}

async function acceptConfirm(page) {
  const root = page.locator('#confirm-dialog-root');
  await expect(root).toBeVisible();
  await root.locator('.confirm-accept').click();
}

async function acceptInput(page, value) {
  const root = page.locator('#input-dialog-root');
  await expect(root).toBeVisible();
  await root.locator('.input-field').fill(value);
  await root.locator('.input-accept').click();
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'indexedDB', {
      configurable: true,
      value: undefined
    });
  });
  await page.goto(appUrl(), { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem('fm_first_run_seen', '1');
  });
  await page.evaluate(async () => {
    if (!window.indexedDB) return;
    await new Promise((resolve) => {
      const request = indexedDB.deleteDatabase('farmersMarketArchiveDB');
      request.onsuccess = () => resolve();
      request.onerror = () => resolve();
      request.onblocked = () => resolve();
    });
  });
  await page.reload({ waitUntil: 'domcontentloaded' });

  // Controls are inside <details>; open them so visibility checks reflect test intent.
  await page.evaluate(() => {
    document.querySelectorAll('details.control-group').forEach((group) => {
      group.open = true;
    });
  });

  const firstRunDismiss = page.locator('#first-run-dismiss');
  if (await firstRunDismiss.isVisible().catch(() => false)) {
    await firstRunDismiss.click();
  }

  await page.waitForFunction(() => typeof window.benchmarkVendorListUpdate === 'function');
  await expect(page.locator('#template-list .template-item')).toHaveCount(3);
  await expect(page.locator('#self-check-run-btn')).toBeVisible();
  await expect(page.locator('#add-vendor')).toBeVisible();
});

test('loads app shell and self-check panel', async ({ page }) => {
  await expect(page.locator('h1')).toHaveText('Vendor Map Editor');
  await expect(page.locator('#self-check-run-btn')).toBeVisible();
  await expect(page.locator('#self-check-results')).toContainText(/Health Check|Run checks to verify state/i);
});

test('add vendor then undo/redo', async ({ page }) => {
  const pins = page.locator('.vendor-pin');
  await expect(pins).toHaveCount(0);

  await page.locator('#add-vendor').click();
  await expect(pins).toHaveCount(1);

  await page.locator('#undo-btn').click();
  await expect(pins).toHaveCount(0);

  await page.locator('#redo-btn').click();
  await expect(pins).toHaveCount(1);
});

test('interleaved undo/redo keeps snapshots coherent', async ({ page }) => {
  const pins = page.locator('.vendor-pin');
  const title = page.locator('#mapTitle');

  await expect(pins).toHaveCount(0);
  await expect(title).toContainText('Farmers Market Vendor Map');

  await page.locator('#add-vendor').click();
  await expect(pins).toHaveCount(1);

  await page.evaluate(() => {
    const titleEl = document.getElementById('mapTitle');
    if (!titleEl) return;
    titleEl.textContent = 'Weekend Market';
    titleEl.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await expect(title).toContainText('Weekend Market');

  await page.locator('#undo-btn').click();
  await expect(title).toContainText('Farmers Market Vendor Map');
  await expect(pins).toHaveCount(1);

  await page.locator('#undo-btn').click();
  await expect(pins).toHaveCount(0);

  await page.locator('#redo-btn').click();
  await expect(pins).toHaveCount(1);
  await expect(title).toContainText('Farmers Market Vendor Map');

  await page.locator('#redo-btn').click();
  await expect(title).toContainText('Weekend Market');
  await expect(pins).toHaveCount(1);

  await page.locator('#undo-btn').click();
  await expect(title).toContainText('Farmers Market Vendor Map');

  await page.locator('#add-vendor').click();
  await expect(pins).toHaveCount(2);

  await expect(page.locator('#redo-btn')).toBeDisabled();
  await expect(pins).toHaveCount(2);
  await expect(title).toContainText('Farmers Market Vendor Map');
});

test('dragging a pin is reversible with undo/redo', async ({ page }) => {
  await page.locator('#add-vendor').click();
  const pin = page.locator('.vendor-pin').first();
  await expect(pin).toBeVisible();

  const start = await pin.boundingBox();
  expect(start).toBeTruthy();

  const dragStartX = start.x + 4;
  const dragStartY = start.y + 4;

  await page.mouse.move(dragStartX, dragStartY);
  await page.mouse.down();
  await page.mouse.move(dragStartX + 120, dragStartY + 70, { steps: 8 });
  await page.mouse.up();

  const moved = await pin.boundingBox();
  expect(moved).toBeTruthy();
  expect(distance(moved, start)).toBeGreaterThan(20);

  await page.locator('#undo-btn').click();
  const undone = await pin.boundingBox();
  expect(undone).toBeTruthy();
  expect(distance(undone, start)).toBeLessThan(10);

  await page.locator('#redo-btn').click();
  const redone = await pin.boundingBox();
  expect(redone).toBeTruthy();
  expect(distance(redone, moved)).toBeLessThan(10);
});

test('double-clicking pin label enables inline editing', async ({ page }) => {
  await page.locator('#add-vendor').click();
  const label = page.locator('.vendor-pin .label').first();

  await label.dblclick();
  await expect(label).toBeEditable();

  await page.keyboard.press('Control+a');
  await page.keyboard.type('Edited <Vendor> & Co.');
  await page.keyboard.press('Enter');

  await expect(label).toContainText('Edited');
  await expect(label).toContainText('Vendor');
  await expect(label).toContainText('Co.');
  await expect(label).not.toContainText('<');
  await expect(label).toContainText('&');
  await expect(page.locator('#template-list')).toContainText('Edited');
  await expect(page.locator('#template-list')).toContainText('Vendor');
  await expect(page.locator('#template-list')).toContainText('Co.');
});

test('uniform pin labels do not break contenteditable undo', async ({ page }) => {
  await page.locator('#feature-uniform-pin-labels-toggle').check();
  await page.locator('#add-vendor').click();
  const label = page.locator('.vendor-pin .label').first();
  const originalText = (await label.textContent()) || '';

  await label.dblclick();
  await expect(label).toBeEditable();
  await page.keyboard.press('Control+a');
  await page.keyboard.type('Edited Label');
  await expect(label).toContainText('Edited Label');

  await page.keyboard.press('Control+z');
  await expect(label).not.toContainText('Edited Label');
  await page.keyboard.press('Enter');
});

test('template toggle interleaving clears redo after new commit', async ({ page }) => {
  const pins = page.locator('.vendor-pin');
  const firstTemplateToggle = page.locator('#template-list .template-item input[type="checkbox"]').first();

  await expect(pins).toHaveCount(0);
  await firstTemplateToggle.check();
  await expect(pins).toHaveCount(1);

  await page.locator('#undo-btn').click();
  await expect(pins).toHaveCount(0);

  await page.locator('#redo-btn').click();
  await expect(pins).toHaveCount(1);

  await page.locator('#undo-btn').click();
  await expect(pins).toHaveCount(0);

  await page.locator('#add-vendor').click();
  await expect(pins).toHaveCount(1);

  await expect(page.locator('#redo-btn')).toBeDisabled();
  await expect(pins).toHaveCount(1);
});

test('vendor list library save and load', async ({ page }) => {
  const vendorLibOptions = page.locator('#vendor-lib-select option');
  const initialOptionCount = await vendorLibOptions.count();

  await page.locator('#vendor-lib-save-btn').click();
  await expect(vendorLibOptions).toHaveCount(initialOptionCount + 1);

  await page.locator('#vendor-lib-load-mode').selectOption('replace');
  await page.locator('#vendor-lib-load-btn').click();

  await expect(page.locator('#template-list .template-item')).toHaveCount(3);
});

test('undo/redo remains coherent across save and load interleaving', async ({ page }) => {
  const pins = page.locator('.vendor-pin');

  // Simplified test data
  await page.locator('#add-vendor').click();
  await expect(pins).toHaveCount(1);

  await page.locator('#save-state').click();
  await page.locator('#load-state').click();
  await expect(pins).toHaveCount(1);

  await page.locator('#undo-btn').click();
  await expect(pins).toHaveCount(0);
});

test('library storage write failures warn without breaking the editor', async ({ page }) => {
  await page.evaluate(() => {
    Object.defineProperty(Storage.prototype, 'setItem', {
      configurable: true,
      value: function () {
        throw new Error('QuotaExceededError');
      }
    });
  });

  await page.locator('#vendor-lib-save-btn').click();
  await expect(page.locator('#toast-container .toast').last()).toHaveText(/Library storage is unavailable or full/i);

  await page.locator('#add-vendor').click();
  await expect(page.locator('.vendor-pin')).toHaveCount(1);
});

test('manual template add from input works and dedupes', async ({ page }) => {
  const templates = page.locator('#template-list .template-item');
  await expect(templates).toHaveCount(3);

  await page.locator('#template-name-input').fill('Fruit Stand');
  await page.locator('#template-add-btn').click();
  await expect(templates).toHaveCount(4);
  await expect(page.locator('#template-list')).toContainText('Fruit Stand');

  await page.locator('#template-name-input').fill('fruit stand');
  await page.locator('#template-add-btn').click();
  await expect(templates).toHaveCount(4);
  await expect(page.locator('#toast-container')).toContainText('already exists');
});

test('pin category assignment persists through save and load', async ({ page }) => {
  await page.locator('#add-vendor').click();
  const pin = page.locator('.vendor-pin').first();
  await pin.click();

  await page.locator('#pin-category-picker').selectOption('2');
  await expect(pin).toHaveAttribute('data-category-id', '2');

  await page.locator('#save-state').click();

  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.locator('.vendor-pin')).toHaveCount(1);
  await expect(page.locator('.vendor-pin').first()).toHaveAttribute('data-category-id', '2');
});

test('pin category stripe color survives status changes', async ({ page }) => {
  await page.locator('#add-vendor').click();
  const pin = page.locator('.vendor-pin').first();
  await pin.click();

  await page.locator('#pin-category-picker').selectOption('2');
  const mapBox = await page.locator('#mapContent').boundingBox();
  expect(mapBox).toBeTruthy();
  await page.mouse.click(mapBox.x + mapBox.width - 10, mapBox.y + 10);

  const categoryBorderBefore = await pin.evaluate((element) => getComputedStyle(element).borderLeftColor);
  const statusBorderBefore = await pin.evaluate((element) => getComputedStyle(element).borderTopColor);

  await pin.dispatchEvent('contextmenu', { bubbles: true, cancelable: true });
  await expect(pin).toHaveClass(/status-standby/);

  const categoryBorderAfterStandby = await pin.evaluate((element) => getComputedStyle(element).borderLeftColor);
  const statusBorderAfterStandby = await pin.evaluate((element) => getComputedStyle(element).borderTopColor);

  await pin.dispatchEvent('contextmenu', { bubbles: true, cancelable: true });
  await expect(pin).toHaveClass(/status-alert/);

  const categoryBorderAfterAlert = await pin.evaluate((element) => getComputedStyle(element).borderLeftColor);

  expect(categoryBorderBefore).toBe(categoryBorderAfterStandby);
  expect(categoryBorderBefore).toBe(categoryBorderAfterAlert);
  expect(statusBorderBefore).not.toBe(statusBorderAfterStandby);
});

test('corrupt saved map payload is rejected without breaking interaction', async ({ page }) => {
  await page.evaluate(() => {
    localStorage.setItem('farmersMarketVendorMapState', JSON.stringify({
      nextId: 1,
      vendors: 'oops-not-an-array',
      vendorTemplates: [],
      vendorCategories: []
    }));
  });

  await page.locator('#load-state').click();
  await expect(page.locator('#toast-container')).toContainText('format is invalid');

  await page.locator('#add-vendor').click();
  await expect(page.locator('.vendor-pin')).toHaveCount(1);
});

test('category manager can add and delete categories', async ({ page }) => {
  await expect(page.locator('#pin-category-picker option')).toHaveCount(4);

  await page.locator('#category-name-input').fill('Flower Grower');
  await page.locator('#category-color-input').fill('#a21caf');
  await page.locator('#category-add-btn').click();

  await expect(page.locator('#pin-category-picker')).toContainText('Flower Grower');
  await page.locator('#add-vendor').click();
  const pin = page.locator('.vendor-pin').first();
  await pin.click();

  await page.locator('#pin-category-picker').selectOption({ label: 'Flower Grower' });
  await expect(pin).toHaveAttribute('data-category-id', '4');

  await page.locator('#category-color-input').fill('#be123c');
  await page.locator('#category-color-update-btn').click();
  await expect(pin).toHaveAttribute('style', /--pin-category-color:\s*#be123c/i);

  await page.locator('#category-manage-select').selectOption('4');
  await page.locator('#category-delete-btn').click();
  await acceptConfirm(page);

  await expect(pin).not.toHaveAttribute('data-category-id', '4');
  await expect(page.locator('#pin-category-picker')).not.toContainText('Flower Grower');
});

test('category display toggle hides category stripe visuals', async ({ page }) => {
  await page.locator('#add-vendor').click();
  const pin = page.locator('.vendor-pin').first();
  await pin.click();
  await page.locator('#pin-category-picker').selectOption('2');

  await expect(page.locator('body')).not.toHaveClass(/hide-pin-categories/);
  await page.locator('#toggle-pin-category-display').click();
  await expect(page.locator('body')).toHaveClass(/hide-pin-categories/);
  await expect(page.locator('#toggle-pin-category-display')).toContainText('Show Category Display');

  await page.locator('#toggle-pin-category-display').click();
  await expect(page.locator('body')).not.toHaveClass(/hide-pin-categories/);
  await expect(page.locator('#toggle-pin-category-display')).toContainText('Hide Category Display');
});

test('vendor list benchmark helper handles 100+ vendors', async ({ page }) => {
  const result = await page.evaluate(() => {
    if (typeof window.benchmarkVendorListUpdate !== 'function') {
      throw new Error('benchmarkVendorListUpdate is not available');
    }
    return window.benchmarkVendorListUpdate(120);
  });

  expect(result.vendorCount).toBe(120);
  expect(result.clusteredCount).toBeGreaterThan(0);
  expect(result.durationMs).toBeGreaterThanOrEqual(0);
});

test('experimental congestion toggle substitutes clustered labels and shows key', async ({ page }) => {
  await page.locator('#add-vendor').click();
  await page.locator('#add-vendor').click();

  const pins = page.locator('.vendor-pin');
  await expect(pins).toHaveCount(2);

  const firstPin = pins.first();
  const secondPin = pins.nth(1);
  const firstStart = await firstPin.boundingBox();
  const secondStart = await secondPin.boundingBox();
  expect(firstStart).toBeTruthy();
  expect(secondStart).toBeTruthy();

  const secondCenterX = secondStart.x + (secondStart.width / 2);
  const secondCenterY = secondStart.y + (secondStart.height / 2);
  const firstCenterX = firstStart.x + (firstStart.width / 2);
  const firstCenterY = firstStart.y + (firstStart.height / 2);

  await page.mouse.move(secondCenterX, secondCenterY);
  await page.mouse.down();
  await page.mouse.move(firstCenterX + 6, firstCenterY + 6, { steps: 8 });
  await page.mouse.up();

  await page.locator('#feature-congestion-toggle').check();

  await expect(firstPin).toHaveClass(/clustered/);
  await expect(secondPin).toHaveClass(/clustered/);
  await expect(firstPin).toHaveClass(/congestion-token/);
  await expect(secondPin).toHaveClass(/congestion-token/);

  await expect(page.locator('#congestion-key-panel')).toBeVisible();
  await expect(page.locator('#congestion-key-list li')).toHaveCount(2);
  await expect(page.locator('#congestion-key-list li').first()).not.toHaveText(/^\s*\d+\.\s*\d+\./);
  await expect(page.locator('#map-congestion-key-panel')).toBeVisible();
  await expect(page.locator('#map-congestion-key-list li')).toHaveCount(2);
  await expect(page.locator('#map-congestion-key-list li').first()).not.toHaveText(/^\s*\d+\.\s*\d+\./);

  const mapKeyPanel = page.locator('#map-congestion-key-panel');
  const mapKeyHandle = page.locator('#map-congestion-key-drag-handle');
  const mapKeyResizeHandle = page.locator('#map-congestion-key-resize-handle');
  const beforeDrag = await mapKeyPanel.boundingBox();
  expect(beforeDrag).toBeTruthy();

  await page.evaluate(() => {
    const handle = document.getElementById('map-congestion-key-drag-handle');
    if (!handle) throw new Error('map congestion key drag handle missing');
    const rect = handle.getBoundingClientRect();
    const x = rect.left + (rect.width / 2);
    const y = rect.top + (rect.height / 2);

    function fire(type, pointerId) {
      handle.dispatchEvent(new PointerEvent(type, {
        pointerId,
        pointerType: 'touch',
        isPrimary: true,
        bubbles: true,
        cancelable: true,
        clientX: x,
        clientY: y
      }));
    }

    fire('pointerdown', 31);
    fire('pointerup', 31);
    fire('pointerdown', 32);
    fire('pointerup', 32);
  });

  await acceptConfirm(page);

  await page.evaluate(() => {
    const handle = document.getElementById('map-congestion-key-drag-handle');
    if (!handle) throw new Error('map congestion key drag handle missing');
    const rect = handle.getBoundingClientRect();
    const startX = rect.left + (rect.width / 2);
    const startY = rect.top + (rect.height / 2);
    const endX = startX + 110;
    const endY = startY + 80;

    handle.dispatchEvent(new PointerEvent('pointerdown', {
      pointerId: 41,
      pointerType: 'touch',
      isPrimary: true,
      bubbles: true,
      cancelable: true,
      clientX: startX,
      clientY: startY
    }));

    document.dispatchEvent(new PointerEvent('pointermove', {
      pointerId: 41,
      pointerType: 'touch',
      isPrimary: true,
      bubbles: true,
      cancelable: true,
      clientX: endX,
      clientY: endY
    }));

    document.dispatchEvent(new PointerEvent('pointerup', {
      pointerId: 41,
      pointerType: 'touch',
      isPrimary: true,
      bubbles: true,
      cancelable: true,
      clientX: endX,
      clientY: endY
    }));
  });

  await expect(mapKeyHandle).toBeVisible();
  const afterDrag = await mapKeyPanel.boundingBox();
  expect(afterDrag).toBeTruthy();
  expect(distance(beforeDrag, afterDrag)).toBeGreaterThan(20);

  await mapKeyHandle.dblclick();
  await acceptConfirm(page);

  const mouseBeforeDrag = await mapKeyPanel.boundingBox();
  expect(mouseBeforeDrag).toBeTruthy();

  const mouseStartX = mouseBeforeDrag.x + (mouseBeforeDrag.width / 2);
  const mouseStartY = mouseBeforeDrag.y + 12;
  await page.mouse.move(mouseStartX, mouseStartY);
  await page.mouse.down();
  await page.mouse.move(mouseStartX + 70, mouseStartY + 50, { steps: 8 });
  await page.mouse.up();

  const mouseAfterDrag = await mapKeyPanel.boundingBox();
  expect(mouseAfterDrag).toBeTruthy();
  expect(distance(mouseBeforeDrag, mouseAfterDrag)).toBeGreaterThan(12);

  await expect(mapKeyResizeHandle).toBeVisible();
  const beforeResize = await mapKeyPanel.boundingBox();
  expect(beforeResize).toBeTruthy();

  await page.evaluate(() => {
    const handle = document.getElementById('map-congestion-key-resize-handle');
    if (!handle) throw new Error('map congestion key resize handle missing');
    const rect = handle.getBoundingClientRect();
    const startX = rect.left + Math.max(4, rect.width - 4);
    const startY = rect.top + Math.max(4, rect.height - 4);
    const endX = startX + 90;
    const endY = startY + 80;

    handle.dispatchEvent(new PointerEvent('pointerdown', {
      pointerId: 51,
      pointerType: 'mouse',
      isPrimary: true,
      bubbles: true,
      cancelable: true,
      button: 0,
      clientX: startX,
      clientY: startY
    }));

    document.dispatchEvent(new PointerEvent('pointermove', {
      pointerId: 51,
      pointerType: 'mouse',
      isPrimary: true,
      bubbles: true,
      cancelable: true,
      button: 0,
      clientX: endX,
      clientY: endY
    }));

    document.dispatchEvent(new PointerEvent('pointerup', {
      pointerId: 51,
      pointerType: 'mouse',
      isPrimary: true,
      bubbles: true,
      cancelable: true,
      button: 0,
      clientX: endX,
      clientY: endY
    }));
  });

  const afterResize = await mapKeyPanel.boundingBox();
  expect(afterResize).toBeTruthy();
  expect(afterResize.width).toBeGreaterThanOrEqual(beforeResize.width);
  expect(afterResize.height).toBeGreaterThan(beforeResize.height + 25);

  const firstLabel = firstPin.locator('.label');
  const secondLabel = secondPin.locator('.label');
  await expect(firstLabel).toHaveText(/^\d+$/);
  await expect(secondLabel).toHaveText(/^\d+$/);

  await page.locator('#feature-congestion-toggle').uncheck();

  await expect(page.locator('#congestion-key-panel')).toBeHidden();
  await expect(page.locator('#map-congestion-key-panel')).toBeHidden();
  await expect(firstPin).not.toHaveClass(/congestion-token/);
  await expect(secondPin).not.toHaveClass(/congestion-token/);
  await expect(firstLabel).toContainText('Vendor');
  await expect(secondLabel).toContainText('Vendor');
});

test('invalid snapshot map payload is rejected without overwriting state', async ({ page }) => {
  await page.locator('#add-vendor').click();
  await expect(page.locator('.vendor-pin')).toHaveCount(1);

  const invalidSnapshot = JSON.stringify({
    schemaVersion: 1,
    createdAt: new Date().toISOString(),
    mapState: {
      vendors: 'not-array',
      vendorTemplates: [],
      vendorCategories: []
    }
  });

  await page.locator('#snapshot-import-input').setInputFiles({
    name: 'bad-snapshot.json',
    mimeType: 'application/json',
    buffer: Buffer.from(invalidSnapshot)
  });

  page.once('dialog', (dialog) => dialog.accept());
  await page.locator('#snapshot-restore-btn').click();

  await expect(page.locator('#toast-container')).toContainText('format is invalid');
  await expect(page.locator('.vendor-pin')).toHaveCount(1);
});

test('background URL validation rejects unsafe schemes', async ({ page }) => {
  await page.locator('#bg-url-input').fill('javascript:alert(1)');
  await page.locator('#bg-url-btn').click();

  await expect(page.locator('#toast-container')).toContainText('valid image URL');
  const cssVar = await page.evaluate(() => {
    return getComputedStyle(document.documentElement).getPropertyValue('--bg-url');
  });
  expect(String(cssVar || '').toLowerCase()).not.toContain('javascript:');
});

test('manual self-check run reports result lines', async ({ page }) => {
  await page.locator('#self-check-run-btn').click();
  const resultRows = page.locator('#self-check-results .self-check-list li');
  await expect(resultRows).toHaveCount(5);
  await expect(resultRows).toContainText([
    'Map state serialization/normalization',
    'Library structure integrity',
    'Template-linked pin references',
    'Undo/redo stack bounds',
    'localStorage read/write access'
  ]);
  await expect(page.locator('#self-check-results')).toContainText('PASSED');
});

test('storage sync listener warns when another tab changes the map', async ({ page }) => {
  await page.evaluate(() => {
    window.__lastRemoteStorageChange = null;
    window.dispatchEvent(new StorageEvent('storage', {
      key: 'farmersMarketVendorMapState',
      oldValue: '{}',
      newValue: '{"nextId":2}',
      url: location.href,
      storageArea: localStorage
    }));
  });

  await expect(page.locator('body')).toHaveClass(/storage-sync-stale/);
  await expect(page.locator('#toast-container')).toContainText('changed in another tab');
  const remoteChange = await page.evaluate(() => window.__lastRemoteStorageChange);
  expect(remoteChange).toMatchObject({
    key: 'farmersMarketVendorMapState',
    oldValue: '{}',
    newValue: '{"nextId":2}'
  });
});

test('sidebar keyboard flow restores focus on close', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 900 });
  const toggle = page.locator('.sidebar-toggle');
  const sidebar = page.locator('.sidebar');

  await toggle.click();
  await expect(sidebar).toHaveClass(/open/);
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');

  await page.keyboard.press('Escape');
  await expect(sidebar).not.toHaveClass(/open/);
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(toggle).toBeFocused();
});

test('snapshot archive retention caps at the configured limit', async ({ page }) => {
  await page.evaluate(() => {
    const seed = [];
    for (let index = 0; index < 120; index++) {
      seed.push({
        id: `snap-seed-${index + 1}`,
        name: `Seed Snapshot ${index + 1}`,
        createdAt: new Date(Date.UTC(2026, 3, 1, 12, 0, index % 60)).toISOString(),
        snapshot: {
          schemaVersion: 1,
          createdAt: new Date(Date.UTC(2026, 3, 1, 12, 0, index % 60)).toISOString(),
          reason: 'seed',
          mapState: {
            nextId: 1,
            vendors: [],
            vendorCategories: [],
            vendorTemplates: [],
            backgroundUrl: '',
            backgroundScale: 1,
            backgroundOpacity: 1,
            backgroundScaleLocked: false,
            mapTitleText: 'Farmers Market Vendor Map',
            pinCategoryDisplayVisible: true
          }
        },
        tags: ['seed'],
        branchFromId: ''
      });
    }
    localStorage.setItem('farmersMarketSnapshotArchiveLibrary', JSON.stringify(seed));
  });

  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.evaluate(() => {
    document.querySelectorAll('details.control-group').forEach((group) => {
      group.open = true;
    });
  });

  await expect(page.locator('#snapshot-archive-select option')).toHaveCount(120);

  await page.locator('#snapshot-archive-name-input').fill('Overflow Snapshot');
  await page.locator('#snapshot-archive-save-btn').click();

  await expect(page.locator('#snapshot-archive-select option')).toHaveCount(120);
  await expect(page.locator('#snapshot-archive-select')).toContainText('Overflow Snapshot');
  await expect(page.locator('#snapshot-archive-select')).not.toContainText('Seed Snapshot 120');
});

test('snapshot archive preloads the bootstrap farmers market snapshot', async ({ page }) => {
  await expect(page.locator('#snapshot-archive-select')).toContainText('Farmers Market Map - 2026-04-06');
});

test('snapshot archive filtering rename duplicate delete and restore', async ({ page }) => {
  const title = page.locator('#mapTitle');
  const initialSnapshotCount = await page.locator('#snapshot-archive-select option').count();

  expect(initialSnapshotCount).toBeGreaterThanOrEqual(1);

  await page.locator('#add-vendor').click();
  await title.evaluate((element) => {
    element.textContent = 'Archive Market';
    element.dispatchEvent(new Event('input', { bubbles: true }));
  });

  await page.locator('#snapshot-archive-name-input').fill('Opening Snapshot');
  await page.locator('#snapshot-archive-event-tag-input').fill('Opening Day');
  await page.locator('#snapshot-archive-save-btn').click();

  await expect(page.locator('#snapshot-archive-select option')).toHaveCount(initialSnapshotCount + 1);

  const originalId = await page.locator('#snapshot-archive-select option').first().evaluate((option) => option.value);

  await page.locator('#snapshot-archive-select').selectOption({ value: originalId });

  await page.locator('#snapshot-archive-name-input').fill('Renamed Snapshot');
  await page.locator('#snapshot-archive-rename-btn').click();
  await expect(page.locator('#snapshot-archive-select')).toContainText('Renamed Snapshot');

  await page.locator('#snapshot-archive-duplicate-btn').click();
  await expect(page.locator('#snapshot-archive-select option')).toHaveCount(initialSnapshotCount + 2);
  await expect(page.locator('#snapshot-archive-select')).toContainText('Branch');

  const today = await page.evaluate(() => new Date().toISOString().slice(0, 10));
  const tomorrow = await page.evaluate(() => {
    const nextDay = new Date();
    nextDay.setDate(nextDay.getDate() + 1);
    return nextDay.toISOString().slice(0, 10);
  });

  await page.locator('#snapshot-archive-date-from').fill(tomorrow);
  await expect(page.locator('#snapshot-archive-select')).toContainText('No snapshots match current filters');

  await page.locator('#snapshot-archive-filter-clear-btn').click();
  await page.locator('#snapshot-archive-date-from').fill(today);
  await expect(page.locator('#snapshot-archive-select option')).toHaveCount(2);

  await page.locator('#snapshot-archive-search-input').fill('branch');
  await expect(page.locator('#snapshot-archive-select option')).toHaveCount(1);
  await page.locator('#snapshot-archive-filter-clear-btn').click();

  await page.locator('#snapshot-archive-select').selectOption({ value: originalId });
  await page.locator('#snapshot-archive-delete-btn').click();
  await acceptConfirm(page);
  await expect(page.locator('#snapshot-archive-select option')).toHaveCount(initialSnapshotCount + 1);
  await expect(page.locator('#snapshot-archive-select')).toContainText('Branch');

  await title.evaluate((element) => {
    element.textContent = 'Changed After Archive';
    element.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await expect(title).toContainText('Changed After Archive');

  await page.locator('#snapshot-archive-restore-btn').click();
  await acceptConfirm(page);
  await expect(title).toContainText('Archive Market');
  await expect(page.locator('.vendor-pin')).toHaveCount(1);
});

test('mobile sidebar toggle updates aria state and Escape closes', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 900 });
  const toggle = page.locator('.sidebar-toggle');
  const sidebar = page.locator('.sidebar');

  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.click();
  await expect(sidebar).toHaveClass(/open/);
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');

  await page.keyboard.press('Escape');
  await expect(sidebar).not.toHaveClass(/open/);
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
});

test('touch drag works on small viewport and is undoable', async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 915 });

  await page.locator('.sidebar-toggle').click();

  await page.locator('#add-vendor').click();
  const pin = page.locator('.vendor-pin').first();
  await expect(pin).toBeVisible();

  const start = await pin.boundingBox();
  expect(start).toBeTruthy();

  await page.evaluate((coords) => {
    const pinEl = document.querySelector('.vendor-pin');
    if (!pinEl) throw new Error('Pin element not found');

    const fire = (type, x, y) => {
      pinEl.dispatchEvent(new PointerEvent(type, {
        pointerId: 7,
        pointerType: 'touch',
        bubbles: true,
        cancelable: true,
        clientX: x,
        clientY: y
      }));
    };

    fire('pointerdown', coords.startX, coords.startY);
    fire('pointermove', coords.endX, coords.endY);
    fire('pointerup', coords.endX, coords.endY);
  }, {
    startX: start.x + start.width / 2,
    startY: start.y + start.height / 2,
    endX: start.x + start.width / 2 + 110,
    endY: start.y + start.height / 2 + 60
  });

  const moved = await pin.boundingBox();
  expect(moved).toBeTruthy();
  expect(distance(moved, start)).toBeGreaterThan(20);

  await page.locator('#undo-btn').click();
  const undone = await pin.boundingBox();
  expect(undone).toBeTruthy();
  expect(distance(undone, start)).toBeLessThan(10);
});

test('csv import dedupes existing names and parses quoted values', async ({ page }) => {
  const csvText = 'name\nTomato Stand\n"Fresh, Farm"\nBakery\n"Fresh, Farm"\n';
  await page.locator('#csv-file-input').setInputFiles({
    name: 'vendors.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(csvText)
  });

  await page.locator('#csv-upload-btn').click();

  const templates = page.locator('#template-list .template-item');
  await expect(templates).toHaveCount(4);
  await expect(page.locator('#template-list')).toContainText('Fresh, Farm');
  await expect(page.locator('#toast-container .toast').last()).toContainText('duplicate or unsafe names skipped');
});

test('csv import keeps vendor names with common punctuation', async ({ page }) => {
  const csvText = 'name\n"Farmer\'s Market"\n"Bread & Butter"\n"Jean-Luc Bakery (North/West)"\n';
  await page.locator('#csv-file-input').setInputFiles({
    name: 'vendors-punctuation.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(csvText)
  });

  await page.locator('#csv-upload-btn').click();

  const templateList = page.locator('#template-list');
  await expect(templateList).toContainText("Farmer's Market");
  await expect(templateList).toContainText('Bread & Butter');
  await expect(templateList).toContainText('Jean-Luc Bakery (North/West)');
  await expect(page.locator('#toast-container .toast').last()).toContainText('Added 3 vendor templates from CSV.');
});

test('validate CSV content for duplicates and unsafe characters', async ({ page }) => {
  const csvText = 'name\nTomato Stand\n"Fresh, Farm"\nBakery\n"<script>"\n';
  await page.locator('#csv-file-input').setInputFiles({
    name: 'unsafe-vendors.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(csvText)
  });

  await page.locator('#csv-upload-btn').click();

  const templates = page.locator('#template-list .template-item');
  await expect(templates).toHaveCount(4);
  await expect(page.locator('#template-list')).toContainText('Fresh, Farm');
  await expect(page.locator('#template-list')).not.toContainText('<script>');
  await expect(page.locator('#toast-container')).toContainText('unsafe names skipped');
});

test('undo/redo guards prevent invalid operations', async ({ page }) => {
  await expect(page.locator('#undo-btn')).toBeDisabled();
  await expect(page.locator('#redo-btn')).toBeDisabled();
  await expect(page.locator('.vendor-pin')).toHaveCount(0);
});

test('template CRUD operations', async ({ page }) => {
  const templates = page.locator('#template-list .template-item');
  await expect(templates).toHaveCount(3);

  await page.locator('#add-vendor').click();
  await expect(templates).toHaveCount(4);

  await page.locator('#template-list .template-item span').first().dblclick();
  await acceptInput(page, 'Updated <Template> & Name');
  await expect(page.locator('#template-list')).toContainText('Updated Template & Name');
  await expect(page.locator('#template-list')).not.toContainText('<Template>');

  await page.locator('#template-list .template-item .template-remove').last().click();
  await expect(templates).toHaveCount(3);
});

test('enhanced CSV import', async ({ page }) => {
  const csvText = 'name,active\nTemplate C,true\nTemplate D,false';
  const vendorLibOptions = page.locator('#vendor-lib-select option');
  const initialOptionCount = await vendorLibOptions.count();

  page.once('dialog', (dialog) => dialog.accept());
  await page.locator('#vendor-lib-import-input').setInputFiles({
    name: 'vendor-library.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(csvText)
  });

  await expect(vendorLibOptions).toHaveCount(initialOptionCount + 1);
  await page.locator('#vendor-lib-load-mode').selectOption('replace');
  await page.locator('#vendor-lib-load-btn').click();

  await expect(page.locator('#template-list')).toContainText('Template C');
  await expect(page.locator('#template-list')).toContainText('Template D');
});

test('export buttons invoke JPG and PDF pipelines', async ({ page }) => {
  await page.evaluate(() => {
    window.__exportTestCalls = { links: [], pdfs: [] };

    window.html2canvas = async () => ({
      width: 800,
      height: 600,
      toDataURL: () => 'data:image/jpeg;base64,export-test'
    });

    window.jspdf = {
      jsPDF: class {
        constructor() {
          this.internal = {
            pageSize: {
              getWidth: () => 842,
              getHeight: () => 595
            }
          };
        }

        addImage() {
          window.__exportTestCalls.pdfs.push('addImage');
        }

        save(name) {
          window.__exportTestCalls.pdfs.push(name);
        }
      }
    };

    window.Image = class {
      constructor() {
        this.onload = null;
        this._src = '';
      }

      set src(value) {
        this._src = value;
        if (typeof this.onload === 'function') {
          setTimeout(() => this.onload(), 0);
        }
      }

      get src() {
        return this._src;
      }

      set onload(handler) {
        this._onload = handler;
        if (this._src && typeof handler === 'function') {
          setTimeout(() => handler(), 0);
        }
      }

      get onload() {
        return this._onload;
      }
    };

    HTMLAnchorElement.prototype.click = function () {
      window.__exportTestCalls.links.push({ href: this.href, download: this.download });
    };
  });
  await page.evaluate(() => {
    document.querySelectorAll('details.control-group').forEach((group) => {
      group.open = true;
    });
  });
  await page.locator('#export-jpg').click();
  await page.locator('#export-pdf').click();

  await expect.poll(async () => {
    return page.evaluate(() => window.__exportTestCalls);
  }).toMatchObject({
    links: [{ download: expect.stringMatching(/\.jpg$/i) }],
    pdfs: ['addImage', expect.stringMatching(/\.pdf$/i)]
  });
});


test('select all adds a pin for every vendor in the list', async ({ page }) => {
  await page.locator('#select-all-btn').click();
  const confirmRoot = page.locator('#confirm-dialog-root');
  if (await confirmRoot.isVisible().catch(() => false)) {
    await confirmRoot.locator('.confirm-accept').click();
  }
  await expect(page.locator('.vendor-pin')).toHaveCount(3);
});

test('ampersand in vendor names survives save and reload', async ({ page }) => {
  await page.locator('#template-name-input').fill('Viande&Co.');
  await page.locator('#template-add-btn').click();
  // Headless Chromium exposes a file picker that never resolves; use the download fallback.
  await page.evaluate(() => { delete window.showSaveFilePicker; });
  await page.locator('#save-state').click();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => typeof window.benchmarkVendorListUpdate === 'function');
  await page.evaluate(() => document.querySelectorAll('details.control-group').forEach((group) => { group.open = true; }));
  await page.locator('#load-state').click();
  const confirmRoot = page.locator('#confirm-dialog-root');
  if (await confirmRoot.isVisible().catch(() => false)) {
    await confirmRoot.locator('.confirm-accept').click();
  }
  await expect(page.locator('#template-list')).toContainText('Viande&Co.');
});

test('export renders a non-blank image on a fresh map', async ({ page }) => {
  // Serve html2canvas locally so this test does not depend on the CDN.
  await page.route('**/html2canvas.min.js', (route) => route.fulfill({
    path: require('path').join(__dirname, '..', 'node_modules', 'html2canvas', 'dist', 'html2canvas.min.js'),
    contentType: 'application/javascript'
  }));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => typeof window.benchmarkVendorListUpdate === 'function');
  await page.evaluate(() => document.querySelectorAll('details.control-group').forEach((group) => { group.open = true; }));
  await page.locator('#add-vendor').click();
  // Wrap html2canvas so we can inspect what the real Export button renders.
  await page.evaluate(() => {
    const original = window.html2canvas;
    window.__exportDarkPixels = null;
    window.html2canvas = async (element, options) => {
      const canvas = await original(element, options);
      const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
      let count = 0;
      for (let i = 0; i < data.length; i += 4) if (data[i] < 245) count++;
      window.__exportDarkPixels = count;
      return canvas;
    };
  });
  const downloadPromise = page.waitForEvent('download');
  await page.locator('#export-jpg').click();
  await downloadPromise;
  const darkPixels = await page.evaluate(() => window.__exportDarkPixels);
  expect(darkPixels).toBeGreaterThan(0);
});

test('export keeps yellow (maybe) pin color even while a pin is animating', async ({ page }) => {
  await page.route('**/html2canvas.min.js', (route) => route.fulfill({
    path: require('path').join(__dirname, '..', 'node_modules', 'html2canvas', 'dist', 'html2canvas.min.js'),
    contentType: 'application/javascript'
  }));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => typeof window.benchmarkVendorListUpdate === 'function');
  await page.evaluate(() => document.querySelectorAll('details.control-group').forEach((group) => { group.open = true; }));
  await page.locator('#add-vendor').click();
  await page.locator('.vendor-pin').nth(0).click();
  await page.locator('#pin-status-picker').selectOption('standby');
  await page.evaluate(() => {
    const original = window.html2canvas;
    window.__yellowPixel = null; 
    window.html2canvas = async (element, options) => {
      const pin = document.querySelector('.vendor-pin');
      const box = pin.getBoundingClientRect();
      const host = element.getBoundingClientRect();
      const canvas = await original(element, options);
      const scale = canvas.width / Math.round(element.offsetWidth);
      // Sample the pin body just right of its category stripe.
      const x = Math.round((box.left - host.left + 14) * scale);
      const y = Math.round((box.top - host.top + box.height / 2 - 10) * scale);
      window.__yellowPixel = Array.from(canvas.getContext('2d').getImageData(x, y, 1, 1).data);
      window.__stillAnimated = pin.classList.contains('animated');
      return canvas;
    };
    // Re-trigger the pop animation right before export, like a drag/select would.
    const pinEl = document.querySelector('.vendor-pin');
    pinEl.classList.remove('animated'); void pinEl.offsetWidth; pinEl.classList.add('animated');
  });
  const downloadPromise = page.waitForEvent('download');
  await page.locator('#export-jpg').click();
  await downloadPromise;
  const px = await page.evaluate(() => window.__yellowPixel);
  // Yellow: red and green high, blue clearly lower. Green would have blue >= green*0.8.
  expect(px[0]).toBeGreaterThan(220);
  expect(px[1]).toBeGreaterThan(200);
  expect(px[2]).toBeLessThan(200);
});

test('uniform pin labels shrink long names to fit instead of cutting them off', async ({ page }) => {
  await page.evaluate(() => document.querySelectorAll('details.control-group').forEach((group) => { group.open = true; }));
  await page.locator('#feature-uniform-pin-labels-toggle').check();
  await page.locator('#add-vendor').click();
  const label = page.locator('.vendor-pin .label').first();
  const baseSize = await label.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  await label.evaluate((el) => { el.textContent = 'Fishing Creek Glassworks'; });
  await expect.poll(() => label.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeLessThan(baseSize);
  const fits = await label.evaluate((el) => ({ s: el.scrollWidth, c: el.clientWidth, f: getComputedStyle(el).fontSize, w: getComputedStyle(el).width, t: el.textContent }));
  expect(fits.s).toBeLessThanOrEqual(fits.c + 1);
  // A short name goes back to the normal size.
  await label.evaluate((el) => { el.textContent = 'Kaz'; });
  await expect.poll(() => label.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBe(baseSize);
});

test('Saturday, Sunday and Other keep separate maps and survive a reload', async ({ page }) => {
  const savedBackground = () => page.evaluate(() => JSON.parse(localStorage.getItem('farmersMarketVendorMapState')).backgroundUrl);
  await page.locator('#add-vendor').click();
  await page.locator('#add-vendor').click();
  await expect(page.locator('.vendor-pin')).toHaveCount(2);

  // The map that is open when slots are first used becomes that slot.
  await page.locator('[data-slot="saturday"]').click();
  await expect(page.locator('[data-slot="saturday"]')).toHaveAttribute('aria-pressed', 'true');

  // A never-used slot starts empty on its own default background.
  await page.locator('[data-slot="sunday"]').click();
  await expect(page.locator('.vendor-pin')).toHaveCount(0);
  await expect.poll(savedBackground).toContain('Southland');
  await page.locator('#add-vendor').click();
  await expect(page.locator('.vendor-pin')).toHaveCount(1);

  await page.locator('[data-slot="other"]').click();
  await expect(page.locator('.vendor-pin')).toHaveCount(0);
  await expect.poll(savedBackground).toContain('Loudon');

  await page.locator('[data-slot="saturday"]').click();
  await expect(page.locator('.vendor-pin')).toHaveCount(2);
  await page.locator('[data-slot="sunday"]').click();
  await expect(page.locator('.vendor-pin')).toHaveCount(1);

  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => typeof window.benchmarkVendorListUpdate === 'function');
  await expect(page.locator('[data-slot="sunday"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.vendor-pin')).toHaveCount(1);
  await page.locator('[data-slot="saturday"]').click();
  await expect(page.locator('.vendor-pin')).toHaveCount(2);
});

test('updating from a weekly list keeps pin positions, removes absent vendors and adds new ones', async ({ page }) => {
  const positions = () => page.evaluate(() => Object.fromEntries(
    Array.from(document.querySelectorAll('.vendor-pin')).map((pin) => [
      pin.querySelector('.label').textContent.trim(), pin.style.left + ',' + pin.style.top
    ])
  ));
  await page.evaluate(() => window.syncMapToNameList(['Alpha', 'Beta', 'Gamma']));
  await expect(page.locator('.vendor-pin')).toHaveCount(3);
  // Move Alpha somewhere distinctive, the way a drag would.
  await page.evaluate(() => {
    const pin = Array.from(document.querySelectorAll('.vendor-pin')).find((p) => p.textContent.includes('Alpha'));
    pin.style.left = '777px'; pin.style.top = '333px';
  });
  const before = await positions();

  // This week: Alpha (messy spacing/case from a spreadsheet), no Beta/Gamma, new Delta.
  const names = await page.evaluate(() => window.parseWeekNameList('Column 1\n"alpha "\nDelta,Yes\nBeta,no\n'));
  expect(names).toEqual(['alpha', 'Delta']);
  const result = await page.evaluate((list) => window.syncMapToNameList(list), names);
  expect(result).toEqual({ kept: 1, added: 1, removed: 2 });
  await expect(page.locator('.vendor-pin')).toHaveCount(2);
  const after = await positions();
  expect(Object.keys(after).sort()).toEqual(['Alpha', 'Delta']);
  expect(after.Alpha).toBe(before.Alpha);
});

// ---- Cloud sync (against a simulated Supabase server; no real network) ----
function makeFakeCloud() {
  const cloud = { key: 'secret-pass', slots: {}, clock: 0, locked: false };
  const stamp = () => new Date(Date.UTC(2026, 11, 17, 12, 0, ++cloud.clock)).toISOString();
  cloud.put = (slot, data) => { cloud.slots[slot] = { slot, data, updated_at: stamp(), updated_by: 'other-device' }; };
  cloud.handle = (method, url, bodyText) => {
    const path = url.pathname.replace('/rest/v1/', '');
    const body = bodyText ? JSON.parse(bodyText) : {};
    if (path === 'rpc/has_edit_key') return true;
    if (path === 'rpc/check_edit_key') return { ok: body.p_key === cloud.key, error: body.p_key === cloud.key ? null : 'bad_key' };
    if (path === 'rpc/claim_edit_key') return { ok: false, error: 'already_set' };
    if (path === 'rpc/save_slot') {
      if (body.p_key !== cloud.key) return { ok: false, error: 'bad_key' };
      const cur = cloud.slots[body.p_slot];
      if (cur && !body.p_force && (!body.p_base || body.p_base !== cur.updated_at)) {
        return { ok: false, error: 'conflict', updated_at: cur.updated_at };
      }
      cloud.slots[body.p_slot] = { slot: body.p_slot, data: body.p_data, updated_at: stamp(), updated_by: body.p_device };
      return { ok: true, updated_at: cloud.slots[body.p_slot].updated_at };
    }
    if (path.startsWith('map_slots')) {
      const slot = url.searchParams.get('slot');
      if (slot) { const row = cloud.slots[slot.replace('eq.', '')]; return row ? [row] : []; }
      return Object.values(cloud.slots).map((r) => ({ slot: r.slot, updated_at: r.updated_at }));
    }
    return { error: 'unknown' };
  };
  return cloud;
}

async function connectFakeCloud(page, cloud) {
  await page.route('**/*.supabase.co/**', async (route) => {
    const req = route.request();
    const cors = {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': '*',
      'access-control-allow-methods': '*'
    };
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const result = cloud.handle(req.method(), new URL(req.url()), req.postData());
    return route.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify(result) });
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.cloudSync && typeof window.benchmarkVendorListUpdate === 'function');
  await page.evaluate(() => document.querySelectorAll('details.control-group').forEach((group) => { group.open = true; }));
}

const syncNow = (page) => page.evaluate(() => window.cloudSync.cycle({ pull: true, immediate: true, full: true }));

test('cloud sync: view-only until the passphrase is entered, then saves; wrong passphrase is refused', async ({ page }) => {
  const cloud = makeFakeCloud();
  await connectFakeCloud(page, cloud);
  await page.locator('#add-vendor').click();
  await page.locator('[data-slot="saturday"]').click();
  await syncNow(page);
  expect(cloud.slots.saturday).toBeUndefined();
  await expect(page.locator('#cloud-sync-status')).toContainText('view only');

  await page.evaluate(() => { document.getElementById('cloud-sync-group').open = true; });
  await page.locator('#cloud-pass-input').fill('not-it');
  await page.locator('#cloud-enter-btn').click();
  await expect(page.locator('#cloud-ready')).toBeHidden();

  await page.locator('#cloud-pass-input').fill('secret-pass');
  await page.locator('#cloud-enter-btn').click();
  await expect.poll(() => cloud.slots.saturday && cloud.slots.saturday.data.vendors.length).toBe(1);
  await expect(page.locator('#cloud-sync-status')).toContainText('synced');
});

test('cloud sync: a newer cloud map replaces an unchanged local copy', async ({ page }) => {
  const cloud = makeFakeCloud();
  await connectFakeCloud(page, cloud);
  await page.locator('#add-vendor').click();
  await page.locator('[data-slot="saturday"]').click();
  await page.evaluate(() => { document.getElementById('cloud-sync-group').open = true; });
  await page.locator('#cloud-pass-input').fill('secret-pass');
  await page.locator('#cloud-enter-btn').click();
  await expect.poll(() => !!cloud.slots.saturday).toBe(true);

  // Another device saves a 3-pin Saturday.
  const base = JSON.parse(JSON.stringify(cloud.slots.saturday.data));
  const extra = (id) => Object.assign({}, base.vendors[0], { id, name: 'Vendor ' + id, x: 40 + id * 30 });
  base.vendors = [base.vendors[0], extra(2), extra(3)];
  base.nextId = 4;
  cloud.put('saturday', base);
  await syncNow(page);
  await expect(page.locator('.vendor-pin')).toHaveCount(3);
});

test('cloud sync: a map changed in two places asks which version to keep', async ({ page }) => {
  const cloud = makeFakeCloud();
  await connectFakeCloud(page, cloud);
  await page.locator('#add-vendor').click();
  await page.locator('[data-slot="saturday"]').click();
  await page.evaluate(() => { document.getElementById('cloud-sync-group').open = true; });
  await page.locator('#cloud-pass-input').fill('secret-pass');
  await page.locator('#cloud-enter-btn').click();
  await expect.poll(() => !!cloud.slots.saturday).toBe(true);

  // Change here (not yet synced) and elsewhere.
  await page.locator('#add-vendor').click();
  await expect(page.locator('.vendor-pin')).toHaveCount(2);
  const remote = JSON.parse(JSON.stringify(cloud.slots.saturday.data));
  remote.mapTitleText = 'Changed elsewhere';
  cloud.put('saturday', remote);
  // The sync waits for the person's answer, so do not wait for it to finish here.
  const syncing = syncNow(page);

  const root = page.locator('#confirm-dialog-root');
  await expect(root).toBeVisible();
  await expect(root).toContainText('changed on another device');
  await root.locator('.confirm-cancel').click(); // keep this device
  await expect.poll(() => cloud.slots.saturday.data.vendors.length).toBe(2);
  await expect(page.locator('.vendor-pin')).toHaveCount(2);
  await syncing;
});

test('a desktop-sized map opened on a phone keeps pins on the same spot of the background', async ({ page }) => {
  // Save a map the way a 1400x900 desktop window would.
  const desktopState = {
    nextId: 3,
    vendors: [
      { id: 1, name: 'Corner', x: 700, y: 450, templateId: null, categoryId: null },
      { id: 2, name: 'Edge', x: 1200, y: 100, templateId: null, categoryId: null }
    ],
    vendorCategories: [], vendorTemplates: [],
    backgroundUrl: '', backgroundScale: 1, backgroundOpacity: 1, backgroundScaleLocked: false,
    mapTitleText: 'Phone test', pinCategoryDisplayVisible: true,
    mapCanvasWidth: 1400, mapCanvasHeight: 900
  };
  await page.evaluate((state) => localStorage.setItem('farmersMarketVendorMapState', JSON.stringify(state)), desktopState);
  await page.setViewportSize({ width: 390, height: 780 });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => typeof window.benchmarkVendorListUpdate === 'function');
  await expect(page.locator('.vendor-pin')).toHaveCount(2);

  const info = await page.evaluate(() => {
    const content = document.getElementById('mapContent');
    const pin = (name) => Array.from(document.querySelectorAll('.vendor-pin')).find((p) => p.textContent.includes(name));
    return {
      width: content.style.width,
      height: content.style.height,
      corner: [pin('Corner').style.left, pin('Corner').style.top],
      edge: [pin('Edge').style.left, pin('Edge').style.top],
      zoom: document.getElementById('zoom-range').value
    };
  });
  expect(info.width).toBe('1400px');
  expect(info.height).toBe('900px');
  expect(info.corner).toEqual(['700px', '450px']);
  expect(info.edge).toEqual(['1200px', '100px']);
  // Zoomed out so the whole map fits the narrow screen.
  expect(Number(info.zoom)).toBeLessThan(0.5);
});

test('cloud sync: a copy stretched to another screen size is replaced by the cloud copy once', async ({ page }) => {
  const cloud = makeFakeCloud();
  // The desktop saved a 1400x900 map with a pin at 700,450.
  const desktop = {
    nextId: 2, vendors: [{ id: 1, name: 'Corner', x: 700, y: 450, templateId: null, categoryId: null }],
    vendorCategories: [], vendorTemplates: [], backgroundUrl: '', backgroundScale: 1, backgroundOpacity: 1,
    backgroundScaleLocked: false, mapTitleText: 'T', pinCategoryDisplayVisible: true,
    mapCanvasWidth: 1400, mapCanvasHeight: 900
  };
  cloud.put('saturday', desktop);
  // This phone already holds a copy that the old version stretched to its own 390x700 screen.
  const stretched = Object.assign({}, desktop, {
    vendors: [{ id: 1, name: 'Corner', x: 195, y: 350, templateId: null, categoryId: null }],
    mapCanvasWidth: 390, mapCanvasHeight: 700
  });
  await page.evaluate(({ stretched, stamp }) => {
    localStorage.setItem('farmersMarketVendorMapState', JSON.stringify(stretched));
    localStorage.setItem('farmersMarketMapSlots', JSON.stringify({ active: 'saturday', slots: {} }));
    const h = window.__cloudSyncContentHash(JSON.stringify(stretched));
    localStorage.setItem('farmersMarketCloudSync', JSON.stringify({ passphrase: '', device: 'phone', slots: { saturday: { remoteUpdatedAt: stamp, syncedHash: h } } }));
  }, { stretched, stamp: cloud.slots.saturday.updated_at });
  await connectFakeCloud(page, cloud);
  await expect.poll(() => page.evaluate(() => {
    const pin = document.querySelector('.vendor-pin');
    return pin ? pin.style.left : '';
  })).toBe('700px');
});

test('new pins from a list land in one stack at the top-left corner, even when the background is zoomed in', async ({ page }) => {
  await page.evaluate(() => {
    const state = JSON.parse(localStorage.getItem('farmersMarketVendorMapState') || '{}');
    state.backgroundScale = 3.7;
    localStorage.setItem('farmersMarketVendorMapState', JSON.stringify(state));
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => typeof window.benchmarkVendorListUpdate === 'function');
  const names = Array.from({ length: 24 }, (_, i) => 'New Vendor ' + (i + 1));
  await page.evaluate((list) => window.syncMapToNameList(list), names);
  await expect(page.locator('.vendor-pin')).toHaveCount(24);
  const spots = await page.evaluate(() => Array.from(document.querySelectorAll('.vendor-pin')).map((p) => [parseFloat(p.style.left), parseFloat(p.style.top)]));
  // Everything is in one stack, near the corner in on-screen pixels (not spread by the 3.7x scale).
  expect(new Set(spots.map((s) => s.join(','))).size).toBe(1);
  expect(spots[0][0]).toBeLessThan(40);
  expect(spots[0][1]).toBeLessThan(40);
});
