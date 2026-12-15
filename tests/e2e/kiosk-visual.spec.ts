import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

const STATES = [
  'attract',
  'countdown',
  'shot-review',
  'review',
  'review-4-slot',
  'processing',
  'uploading-backoff',
  'final',
  'recovery-camera',
  'recovery-upload',
  'recovery-interrupted',
  'admin-frame',
  'admin-settings',
] as const;

test('recent photos preserve mixed frame aspect ratios in tiles and details', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/?visual=recent-gallery');
  await page.getByRole('button', { name: 'Recent Photos' }).click();
  const preview = page.locator('.gallery-tile__preview').first();
  await expect(preview).toBeVisible();
  for (const [width, height] of [
    [1600, 900],
    [900, 1600],
    [1000, 1000],
  ]) {
    const source = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="steelblue"/></svg>`)}`;
    await preview.evaluate(async (element, src) => {
      const image = element as HTMLImageElement;
      image.src = src;
      await image.decode();
    }, source);
    const bounds = await preview.boundingBox();
    expect(bounds!.width / bounds!.height).toBeCloseTo(width! / height!, 2);
    const contentHeight = await page
      .locator('.gallery-tile__preview-container')
      .first()
      .evaluate((element) => {
        const style = getComputedStyle(element);
        return (
          element.getBoundingClientRect().height -
          Number.parseFloat(style.paddingTop) -
          Number.parseFloat(style.paddingBottom)
        );
      });
    expect(Math.abs(contentHeight - bounds!.height)).toBeLessThanOrEqual(2);
  }
  await page.locator('.gallery-tile__open').first().click();
  const detail = page.locator('.recent-detail-modal__image');
  await expect(detail).toBeVisible();
  await detail.evaluate(async (element) => {
    const image = element as HTMLImageElement;
    image.src =
      'data:image/svg+xml,' +
      encodeURIComponent(
        '<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900"><rect width="100%" height="100%" fill="steelblue"/></svg>',
      );
    await image.decode();
  });
  const bounds = await detail.boundingBox();
  expect(bounds!.width / bounds!.height).toBeCloseTo(16 / 9, 2);
});

const VIEWPORTS = [
  { label: '1366x768', width: 1366, height: 768 },
  { label: '1280x720', width: 1280, height: 720 },
] as const;

const SECONDARY_STATES = [
  'admin-frame-error',
  'admin-gallery',
  'admin-gallery-empty',
  'admin-settings-ready',
  'admin-settings-degraded',
  'admin-settings-error',
  'operator-login',
  'operator-bootstrap',
  'operator-restart',
  'camera-setup',
] as const;

for (const viewport of VIEWPORTS) {
  for (const state of STATES) {
    test(`${state} fits and remains accessible at ${viewport.label}`, async ({ page }) => {
      if (state === 'processing' || state === 'uploading-backoff') {
        await page.emulateMedia({ reducedMotion: 'reduce' });
      }
      const externalRequests: string[] = [];
      page.on('request', (request) => {
        const url = new URL(request.url());
        if (url.origin !== 'http://127.0.0.1:4174') {
          externalRequests.push(request.url());
        }
      });

      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.goto(`/?visual=${state}`);
      await expect(page.locator('main, .admin-shell').first()).toBeVisible();
      await page.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all(
          [...document.images].map((image) =>
            image.complete
              ? Promise.resolve()
              : new Promise<void>((resolveImage) => {
                  image.addEventListener('load', () => resolveImage(), { once: true });
                  image.addEventListener('error', () => resolveImage(), { once: true });
                }),
          ),
        );
      });
      if ((await page.getByTestId('processing-animation').count()) > 0) {
        await expect(page.locator('.processing-animation__fallback')).toBeVisible();
      }
      await page.addStyleTag({
        content: `
          *, *::before, *::after {
            animation-delay: 0s !important;
            animation-duration: 0s !important;
            caret-color: transparent !important;
            transition-delay: 0s !important;
            transition-duration: 0s !important;
          }
        `,
      });

      const layout = await page.evaluate(() => ({
        bodyHeight: document.body.scrollHeight,
        bodyWidth: document.body.scrollWidth,
        documentHeight: document.documentElement.scrollHeight,
        documentWidth: document.documentElement.scrollWidth,
        viewportHeight: window.innerHeight,
        viewportWidth: window.innerWidth,
      }));
      expect(layout.bodyWidth).toBeLessThanOrEqual(layout.viewportWidth);
      expect(layout.documentWidth).toBeLessThanOrEqual(layout.viewportWidth);
      expect(layout.bodyHeight).toBeLessThanOrEqual(layout.viewportHeight);
      expect(layout.documentHeight).toBeLessThanOrEqual(layout.viewportHeight);
      expect(externalRequests).toEqual([]);

      if (state === 'final') {
        const qrMetrics = await page
          .getByRole('img', { name: 'QR code for your private photo download' })
          .evaluate((image: HTMLImageElement) => {
            const rect = image.getBoundingClientRect();
            return {
              height: rect.height,
              naturalHeight: image.naturalHeight,
              naturalWidth: image.naturalWidth,
              unobstructed:
                document.elementFromPoint(
                  rect.left + rect.width / 2,
                  rect.top + rect.height / 2,
                ) === image,
              width: rect.width,
            };
          });
        expect(qrMetrics.width).toBeGreaterThanOrEqual(180);
        expect(qrMetrics.height).toBe(qrMetrics.width);
        expect(qrMetrics.naturalWidth).toBeGreaterThanOrEqual(300);
        expect(qrMetrics.naturalHeight).toBe(qrMetrics.naturalWidth);
        expect(qrMetrics.unobstructed).toBe(true);
      }

      const accessibility = await new AxeBuilder({ page }).analyze();
      const seriousOrCritical = accessibility.violations.filter(
        (violation) => violation.impact === 'serious' || violation.impact === 'critical',
      );
      expect(seriousOrCritical).toEqual([]);

      await expect(page).toHaveScreenshot(`${state}-${viewport.label}.png`, {
        animations: 'disabled',
        fullPage: false,
      });
    });
  }

  test(`review Collage 2 fits at ${viewport.label}`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.goto('/?visual=review');
    await page.getByTestId('collage-option-2').click();
    await expect(page.getByTestId('collage-option-2')).toHaveAttribute('aria-checked', 'true');
    await waitForVisualAssets(page);
    await expectNoPageOverflow(page);
    await expect(page).toHaveScreenshot(`review-collage-2-${viewport.label}.png`, {
      animations: 'disabled',
      fullPage: false,
    });
  });

  test(`Operator Frame Editor Collage 2 fits at ${viewport.label}`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.goto('/?visual=admin-frame');
    const frameItem2 = page.getByTestId('frame-item-2');
    await frameItem2.click();
    await expect(page.locator('.frame-library__item').nth(1)).toHaveClass(/is-selected/);
    await waitForVisualAssets(page);
    await expectNoPageOverflow(page);
    await expect(page).toHaveScreenshot(`admin-frame-collage-2-${viewport.label}.png`, {
      animations: 'disabled',
      fullPage: false,
    });
  });
}

for (const state of SECONDARY_STATES) {
  test(`${state} remains accessible at 1366x768`, async ({ page }) => {
    await page.setViewportSize({ width: 1_366, height: 768 });
    await page.goto(`/?visual=${state}`);
    await expect(page.locator('main, .admin-shell, [role="dialog"]').first()).toBeVisible();
    await waitForVisualAssets(page);
    await expectNoPageOverflow(page);

    const accessibility = await new AxeBuilder({ page }).analyze();
    const seriousOrCritical = accessibility.violations.filter(
      (violation) => violation.impact === 'serious' || violation.impact === 'critical',
    );
    expect(seriousOrCritical).toEqual([]);

    await expect(page).toHaveScreenshot(`${state}-1366x768.png`, {
      animations: 'disabled',
      fullPage: false,
    });
  });
}

test('QR station active queue fits at 1920x1080', async ({ page }) => {
  await page.setViewportSize({ width: 1_920, height: 1_080 });
  await page.goto('/?view=qr-station&visual=qr-station-active');
  await expect(page.getByTestId('qr-station-active')).toBeVisible();
  await expect(
    page.getByRole('heading', {
      name: 'You’re all set. Scan to take it home.',
    }),
  ).toBeVisible();
  await expect(page.getByText(/Clears in \d+s/)).toBeVisible();
  await waitForVisualAssets(page);
  await expectNoPageOverflow(page);

  const qrSize = await page
    .getByRole('img', { name: 'QR code for photo download' })
    .evaluate((image) => image.getBoundingClientRect().width);
  expect(qrSize).toBeGreaterThanOrEqual(180);

  const accessibility = await new AxeBuilder({ page }).analyze();
  expect(
    accessibility.violations.filter(
      (violation) => violation.impact === 'serious' || violation.impact === 'critical',
    ),
  ).toEqual([]);

  await expect(page).toHaveScreenshot('qr-station-active-1920x1080.png', {
    animations: 'disabled',
    fullPage: false,
    maxDiffPixelRatio: 0.02,
  });
});

test('forced colors preserve visible focus and status', async ({ page }) => {
  await page.emulateMedia({ forcedColors: 'active' });
  await page.setViewportSize({ width: 1_366, height: 768 });
  await page.goto('/?visual=admin-settings-degraded');
  const firstNavigationItem = page
    .getByLabel('Operator navigation')
    .getByRole('button', { name: 'Frame editor' });
  await firstNavigationItem.focus();
  await expect(firstNavigationItem).toBeFocused();
  const outline = await firstNavigationItem.evaluate(
    (element) => getComputedStyle(element).outlineStyle,
  );
  expect(outline).not.toBe('none');
  await expect(page.getByText('Degraded', { exact: true })).toBeVisible();
  await expect(page).toHaveScreenshot('admin-settings-forced-colors-1366x768.png', {
    animations: 'disabled',
    fullPage: false,
  });
});

test('operator settings show a single pane and preserve desktop upload columns', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1_366, height: 768 });
  await page.goto('/?visual=admin-settings');

  const overview = page.getByRole('region', { name: 'Overview', exact: true });
  await expect(overview).toBeVisible();
  expect(
    await page
      .locator('.ops-overview')
      .evaluate((element) => Number.parseFloat(getComputedStyle(element).columnGap)),
  ).toBeGreaterThanOrEqual(16);

  const jump = page.getByRole('navigation', { name: 'Settings sections' });
  await jump.getByRole('link', { name: 'Upload queue' }).click();
  await expect(page.getByRole('region', { name: 'Upload queue' })).toBeInViewport();
  await expect(overview).toBeHidden();
  await expect(jump.getByRole('link', { name: 'Upload queue' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  const uploadList = page.locator('.upload-list');
  await expect(uploadList).toBeVisible();
  const uploadLayout = await uploadList.evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      columns: style.gridTemplateColumns.split(' ').filter(Boolean).length,
      gap: Number.parseFloat(style.gap),
    };
  });
  expect(uploadLayout.columns).toBeGreaterThanOrEqual(2);
  expect(uploadLayout.gap).toBeGreaterThanOrEqual(12);
  await expect(page).toHaveScreenshot('admin-upload-queue-spaced-1366x768.png', {
    animations: 'disabled',
    fullPage: false,
  });

  for (const section of ['Capture', 'Google Photos', 'Security & Cloud'] as const) {
    await jump.getByRole('link', { name: section }).click();
    await expect(page.getByRole('region', { name: section })).toBeInViewport();
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
  }

  await expect(page).toHaveScreenshot('admin-security-scroll-1366x768.png', {
    animations: 'disabled',
    fullPage: false,
  });
});

test('recent photos dialog stays within the kiosk viewport and owns its scroll', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1_366, height: 768 });
  await page.goto('/?visual=recent-gallery');
  await page.getByRole('button', { name: 'Recent Photos' }).click();
  const dialog = page.getByTestId('recent-gallery');
  await expect(dialog).toBeVisible();
  const metrics = await dialog.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const grid = element.querySelector<HTMLElement>('.recent-gallery__grid');
    return {
      bottom: rect.bottom,
      gridOverflowY: grid ? getComputedStyle(grid).overflowY : null,
      height: rect.height,
      right: rect.right,
    };
  });
  expect(metrics.right).toBeLessThanOrEqual(1_350);
  expect(metrics.bottom).toBeLessThanOrEqual(752);
  expect(metrics.height).toBeLessThanOrEqual(736);
  expect(metrics.gridOverflowY).toBe('auto');
  await expect(page).toHaveScreenshot('recent-photos-bounded-1366x768.png', {
    animations: 'disabled',
    fullPage: false,
  });
});

test('frame inspector groups keep controls separated', async ({ page }) => {
  await page.setViewportSize({ width: 1_366, height: 768 });
  await page.goto('/?visual=admin-frame');
  const panel = page.locator('.slot-tabs [role="tabpanel"]');
  const radioGroup = panel.getByRole('radiogroup', { name: 'Crop behavior' });
  await expect(panel).toBeVisible();
  await expect(radioGroup).toBeVisible();
  expect(
    await panel.evaluate((element) => Number.parseFloat(getComputedStyle(element).gap)),
  ).toBeGreaterThanOrEqual(16);
  expect(
    await radioGroup.evaluate((element) => Number.parseFloat(getComputedStyle(element).gap)),
  ).toBeGreaterThanOrEqual(8);
  await expect(page).toHaveScreenshot('admin-frame-inspector-spaced-1366x768.png', {
    animations: 'disabled',
    fullPage: false,
  });
});

test('reduced motion removes cosmetic rotation and shutter flash', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1_366, height: 768 });
  await page.goto('/?visual=processing');
  await expect(page.getByTestId('processing-screen')).toBeVisible();
  await expect(page.locator('.processing-animation__fallback')).toBeVisible();
  await expect(page.locator('.processing-animation svg')).toHaveCount(0);

  await page.goto('/?visual=countdown');
  const flash = page.locator('.shutter-flash');
  await flash.evaluate((element) => element.classList.add('is-active'));
  await expect
    .poll(() =>
      flash.evaluate((element) => {
        const style = getComputedStyle(element);
        return { animationName: style.animationName, opacity: style.opacity };
      }),
    )
    .toEqual({ animationName: 'none', opacity: '0' });
});

test('processing shows its local animation without external requests', async ({ page }) => {
  const externalRequests: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).origin !== 'http://127.0.0.1:4174') {
      externalRequests.push(request.url());
    }
  });
  await page.setViewportSize({ width: 1_366, height: 768 });
  await page.goto('/?visual=processing');
  await expect(page.locator('.processing-animation svg')).toBeVisible();
  expect(externalRequests).toEqual([]);
});

test('review fits and remains accessible at portrait viewport', async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.goto('/?visual=review');
  await expect(page.getByTestId('review-screen')).toBeVisible();
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(
      [...document.images].map((image) =>
        image.complete
          ? Promise.resolve()
          : new Promise<void>((resolveImage) => {
              image.addEventListener('load', () => resolveImage(), { once: true });
              image.addEventListener('error', () => resolveImage(), { once: true });
            }),
      ),
    );
  });
  await page.screenshot({ path: 'test-results/review-portrait-768x1024.png', fullPage: true });

  const layout = await page.evaluate(() => ({
    bodyWidth: document.body.scrollWidth,
    documentWidth: document.documentElement.scrollWidth,
    viewportWidth: window.innerWidth,
  }));
  expect(layout.bodyWidth).toBeLessThanOrEqual(layout.viewportWidth);
  expect(layout.documentWidth).toBeLessThanOrEqual(layout.viewportWidth);

  const accessibility = await new AxeBuilder({ page }).analyze();
  const seriousOrCritical = accessibility.violations.filter(
    (violation) => violation.impact === 'serious' || violation.impact === 'critical',
  );
  expect(seriousOrCritical).toEqual([]);
});

for (const state of ['shot-review', 'review-4-slot'] as const) {
  test(`${state} fits and remains accessible at portrait 768x1024`, async ({ page }) => {
    const externalRequests: string[] = [];
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (url.origin !== 'http://127.0.0.1:4174') {
        externalRequests.push(request.url());
      }
    });

    await page.setViewportSize({ width: 768, height: 1024 });
    await page.goto(`/?visual=${state}`);
    if (state === 'shot-review') {
      await expect(page.getByTestId('shot-review-screen')).toBeVisible();
      await expect(page.getByTestId('shot-review-image')).toBeVisible();
      await expect(page.getByTestId('shot-review-continue')).toBeVisible();
      await expect(page.getByTestId('shot-review-retake')).toBeVisible();
      await expect(page.locator('[data-testid="shot-review-strip"] li')).toHaveCount(4);
    } else {
      await expect(page.getByTestId('review-screen')).toBeVisible();
      await expect(page.getByRole('list', { name: 'Your photos' })).toHaveClass(
        /review-shots--grid/,
      );
      await expect(page.getByRole('list', { name: 'Your photos' }).locator('img')).toHaveCount(4);
    }
    await waitForVisualAssets(page);
    await page.addStyleTag({
      content: `
        *, *::before, *::after {
          animation-delay: 0s !important;
          animation-duration: 0s !important;
          caret-color: transparent !important;
          transition-delay: 0s !important;
          transition-duration: 0s !important;
        }
      `,
    });

    await expectNoPageOverflow(page);
    expect(externalRequests).toEqual([]);

    const accessibility = await new AxeBuilder({ page }).analyze();
    const seriousOrCritical = accessibility.violations.filter(
      (violation) => violation.impact === 'serious' || violation.impact === 'critical',
    );
    expect(seriousOrCritical).toEqual([]);

    await expect(page).toHaveScreenshot(`${state}-768x1024.png`, {
      animations: 'disabled',
      fullPage: false,
    });
  });
}

test('operator frame editor remains reachable at portrait viewport', async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.goto('/?visual=admin-frame');
  await expect(page.getByTestId('frame-editor')).toBeVisible();
  await waitForVisualAssets(page);

  const width = await page.evaluate(() => ({
    document: document.documentElement.scrollWidth,
    viewport: window.innerWidth,
  }));
  expect(width.document).toBeLessThanOrEqual(width.viewport);

  for (const locator of [
    page.getByRole('button', { name: /save configuration/i }),
    page.getByRole('region', { name: /visual frame layout preview/i }),
    page.getByRole('complementary', { name: /selected photo slot settings/i }),
  ]) {
    await locator.scrollIntoViewIfNeeded();
    await expect(locator).toBeVisible();
    const bounds = await locator.boundingBox();
    expect(bounds).not.toBeNull();
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(768);
  }
});

test('camera setup is a bounded, structured dialog', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/?visual=attract');
  await page.getByRole('button', { name: 'Camera Setup' }).click();
  const dialog = page.getByRole('dialog', { name: 'Camera Configuration' });
  await expect(dialog).toBeVisible();
  const bounds = await dialog.boundingBox();
  expect(bounds).not.toBeNull();
  expect(bounds!.x).toBeGreaterThanOrEqual(0);
  expect(bounds!.y).toBeGreaterThanOrEqual(0);
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(1280);
  expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(720);
  await expect(page.locator('.camera-source-card')).toHaveCount(4);
  await expect(page.locator('.camera-preview-box')).toBeVisible();
  await expect(page.getByRole('slider', { name: 'Camera zoom' })).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole('button', { name: 'Close' })).toBeFocused();
});

test('review fits and remains accessible at large desktop viewport', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto('/?visual=review');
  await expect(page.getByTestId('review-screen')).toBeVisible();
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(
      [...document.images].map((image) =>
        image.complete
          ? Promise.resolve()
          : new Promise<void>((resolveImage) => {
              image.addEventListener('load', () => resolveImage(), { once: true });
              image.addEventListener('error', () => resolveImage(), { once: true });
            }),
      ),
    );
  });
  await page.screenshot({ path: 'test-results/review-desktop-1920x1080.png', fullPage: true });

  const layout = await page.evaluate(() => ({
    bodyWidth: document.body.scrollWidth,
    documentWidth: document.documentElement.scrollWidth,
    bodyHeight: document.body.scrollHeight,
    documentHeight: document.documentElement.scrollHeight,
    viewportWidth: window.innerWidth,
    viewportHeight: window.innerHeight,
  }));
  expect(layout.bodyWidth).toBeLessThanOrEqual(layout.viewportWidth);
  expect(layout.documentWidth).toBeLessThanOrEqual(layout.viewportWidth);
  expect(layout.bodyHeight).toBeLessThanOrEqual(layout.viewportHeight);
  expect(layout.documentHeight).toBeLessThanOrEqual(layout.viewportHeight);

  const accessibility = await new AxeBuilder({ page }).analyze();
  const seriousOrCritical = accessibility.violations.filter(
    (violation) => violation.impact === 'serious' || violation.impact === 'critical',
  );
  expect(seriousOrCritical).toEqual([]);
});

const SESSION_PRINT_VISUAL_CASES = [
  {
    name: 'processing-printing at 1366x768',
    url: '/?visual=processing-printing',
    viewport: { width: 1_366, height: 768 },
    phase: 'preparing',
    reducedMotion: true,
    qrAlt: null,
  },
  {
    name: 'final-printing at 1366x768',
    url: '/?visual=final-printing',
    viewport: { width: 1_366, height: 768 },
    phase: 'printing',
    reducedMotion: false,
    qrAlt: 'QR code for your private photo download',
  },
  {
    name: 'final-printing at 1280x720',
    url: '/?visual=final-printing',
    viewport: { width: 1_280, height: 720 },
    phase: 'printing',
    reducedMotion: false,
    qrAlt: 'QR code for your private photo download',
  },
  {
    name: 'final-printed at 1366x768',
    url: '/?visual=final-printed',
    viewport: { width: 1_366, height: 768 },
    phase: 'completed',
    reducedMotion: false,
    qrAlt: 'QR code for your private photo download',
  },
  {
    name: 'final-print-paused at 1366x768',
    url: '/?visual=final-print-paused',
    viewport: { width: 1_366, height: 768 },
    phase: 'paused',
    reducedMotion: false,
    qrAlt: 'QR code for your private photo download',
  },
  {
    name: 'recovery-upload-printed at 1366x768',
    url: '/?visual=recovery-upload-printed',
    viewport: { width: 1_366, height: 768 },
    phase: 'completed',
    reducedMotion: false,
    qrAlt: null,
  },
  {
    name: 'qr-station-printing at 1920x1080',
    url: '/?view=qr-station&visual=qr-station-printing',
    viewport: { width: 1_920, height: 1_080 },
    phase: 'printing',
    reducedMotion: false,
    qrAlt: 'QR code for photo download',
  },
  {
    name: 'qr-station-printed at 1920x1080',
    url: '/?view=qr-station&visual=qr-station-printed',
    viewport: { width: 1_920, height: 1_080 },
    phase: 'completed',
    reducedMotion: false,
    qrAlt: 'QR code for photo download',
  },
] as const;

for (const visualCase of SESSION_PRINT_VISUAL_CASES) {
  test(`session print status ${visualCase.name} fits and remains accessible`, async ({ page }) => {
    if (visualCase.reducedMotion) {
      await page.emulateMedia({ reducedMotion: 'reduce' });
    }
    await page.setViewportSize(visualCase.viewport);
    await page.goto(visualCase.url);

    const status = page.getByTestId('session-print-status');
    await expect(status).toBeVisible();
    await expect(status).toHaveAttribute('data-print-phase', visualCase.phase);
    await waitForVisualAssets(page);
    await expectNoPageOverflow(page);

    if (visualCase.qrAlt !== null) {
      const qrMetrics = await page
        .getByRole('img', { name: visualCase.qrAlt })
        .evaluate((image: HTMLImageElement) => {
          const rect = image.getBoundingClientRect();
          return {
            height: rect.height,
            naturalHeight: image.naturalHeight,
            naturalWidth: image.naturalWidth,
            unobstructed:
              document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2) ===
              image,
            width: rect.width,
          };
        });
      expect(qrMetrics.width).toBeGreaterThanOrEqual(180);
      expect(qrMetrics.height).toBe(qrMetrics.width);
      expect(qrMetrics.naturalWidth).toBeGreaterThanOrEqual(300);
      expect(qrMetrics.naturalHeight).toBe(qrMetrics.naturalWidth);
      expect(qrMetrics.unobstructed).toBe(true);
    }

    const accessibility = await new AxeBuilder({ page }).analyze();
    const seriousOrCritical = accessibility.violations.filter(
      (violation) => violation.impact === 'serious' || violation.impact === 'critical',
    );
    expect(seriousOrCritical).toEqual([]);
  });
}

async function waitForVisualAssets(page: import('@playwright/test').Page): Promise<void> {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(
      [...document.images].map((image) =>
        image.complete
          ? Promise.resolve()
          : new Promise<void>((resolveImage) => {
              image.addEventListener('load', () => resolveImage(), { once: true });
              image.addEventListener('error', () => resolveImage(), { once: true });
            }),
      ),
    );
  });
}

async function expectNoPageOverflow(page: import('@playwright/test').Page): Promise<void> {
  const layout = await page.evaluate(() => ({
    bodyHeight: document.body.scrollHeight,
    bodyWidth: document.body.scrollWidth,
    documentHeight: document.documentElement.scrollHeight,
    documentWidth: document.documentElement.scrollWidth,
    viewportHeight: window.innerHeight,
    viewportWidth: window.innerWidth,
  }));
  expect(layout.bodyWidth).toBeLessThanOrEqual(layout.viewportWidth);
  expect(layout.documentWidth).toBeLessThanOrEqual(layout.viewportWidth);
  expect(layout.bodyHeight).toBeLessThanOrEqual(layout.viewportHeight);
  expect(layout.documentHeight).toBeLessThanOrEqual(layout.viewportHeight);
}

test('both displays recover from a broken QR without starting another session', async ({
  page,
}) => {
  for (const url of ['/?visual=final', '/?view=qr-station&visual=qr-station-active']) {
    await page.goto(url);
    const qr = page.getByRole('img', { name: /QR code for/i });
    await expect(page.getByRole('heading', { name: /all set/i })).toBeVisible();
    await qr.evaluate((el: HTMLImageElement) => {
      el.src = 'data:image/png;base64,AA==';
    });
    await expect(page.getByRole('alert')).toHaveText('QR code unavailable');
    await expect(page.getByRole('heading', { name: /all set/i })).toHaveCount(0);
    const retry = page.getByRole('button', { name: 'Retry code' });
    await expect(retry).toBeInViewport({ ratio: 1 });
    await retry.click();
    await expect(page.getByRole('heading', { name: /all set/i })).toBeVisible();
    expect(await qr.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);
  }
});

test('touch controls stay large enough in guest and operator workflows', async ({ page }) => {
  for (const [state, selector] of [
    ['review', '.review-layouts__all'],
    ['admin-frame', '.frame-library__controls button, .slot-tabs [role="tab"]'],
    [
      'admin-settings',
      '.settings-nav a, .admin-nav button, [data-testid="printer-settings"] button',
    ],
    ['camera-setup', '.camera-setup-dialog button:not([role="switch"]):not([role="radio"])'],
  ] as const) {
    await page.goto('/?visual=' + state);
    const controls = page.locator(selector);
    await expect(controls.first()).toBeVisible();
    const small = await controls.evaluateAll((els) =>
      els
        .filter((el) => {
          const box = el.getBoundingClientRect();
          return box.width && Math.min(box.width, box.height) < 43.9;
        })
        .map((el) => el.getAttribute('aria-label') ?? el.textContent),
    );
    expect(small, state).toEqual([]);
  }
});

test('a failed frame preview blocks approval until the preview is restored', async ({ page }) => {
  await page.goto('/?visual=review');
  const image = page.locator('.review-stage .photostrip__artwork');
  await image.evaluate((el: HTMLImageElement) => {
    el.src = 'data:image/png;base64,AA==';
  });
  const accept = page.getByRole('button', { name: 'Use these photos' });
  await expect(accept).toBeDisabled();
  await page.getByRole('button', { name: 'Retry preview' }).click();
  await expect(image).toHaveJSProperty('complete', true);
  expect(await image.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);
  await expect(accept).toBeEnabled();
});

test('settings panes keep unfinished edits, expose diagnostics and support touch layouts', async ({
  page,
}) => {
  await page.goto('/?visual=admin-settings');
  await page.locator('summary', { hasText: 'Diagnostics' }).click();
  await expect(page.getByText('Local database ready.')).toBeVisible();
  await page.getByRole('button', { name: /Capture.*countdown/ }).click();
  await page.getByTestId('capture-countdown-seconds').fill('13');
  for (const [width, height] of [
    [1920, 1080],
    [1366, 768],
    [1280, 720],
    [768, 1024],
    [390, 844],
    [320, 640],
  ] as const) {
    await page.setViewportSize({ width, height });
    for (const id of [
      'overview',
      'capture',
      'displays',
      'printer',
      'network',
      'google',
      'queue',
      'security',
    ]) {
      if (width > 900) {
        await page.locator(`a[href="#settings-${id}"]`).click();
      } else {
        await page.getByRole('combobox', { name: 'Settings section' }).selectOption(id);
      }
      await expect(page.locator('.account-section:visible')).toHaveCount(1);
      await expect(page.locator(`#settings-${id}`)).toBeInViewport();
      if (id === 'capture')
        await expect(page.getByTestId('capture-countdown-seconds')).toHaveValue('13');
      const issues = await page.locator('.admin-shell').evaluate((shell) => {
        const small = [...shell.querySelectorAll('button, a, summary, input, select')].filter(
          (el) => {
            const r = el.getBoundingClientRect();
            if (!r.width || el.getAttribute('type') === 'hidden') return false;
            const box =
              el.getAttribute('role') === 'switch'
                ? (el.closest('label')?.getBoundingClientRect() ?? r)
                : r;
            return Math.min(box.height, box.width) < 43.9;
          },
        );
        return [
          ...small,
          ...[
            ...shell.querySelectorAll(
              '.settings-scroll, .settings-header, .admin-nav, .account-section',
            ),
          ].filter((el) => el.scrollWidth > el.clientWidth + 1),
        ].map((el) => el.outerHTML.slice(0, 130));
      });
      expect(issues, `${width} ${id}`).toEqual([]);
    }
  }
});

test('overview distinguishes a simulated camera and opens the failed delivery for retry', async ({
  page,
}) => {
  await page.goto('/?visual=admin-settings-ready');
  await expect(page.getByRole('heading', { name: 'All checks passed' })).toBeVisible();
  await expect(page.getByText('Simulated camera in use.')).toBeVisible();
  await page.goto('/?visual=admin-settings');
  await expect(page.getByText('Open the upload queue to retry failed deliveries.')).toBeVisible();
  await page.getByRole('button', { name: /Upload queue.*failed/ }).click();
  await expect(page.getByRole('button', { name: 'Retry upload' })).toBeInViewport();
});

test('shared admin navigation opens each workspace and camera configuration', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/?visual=admin-gallery');
  const sidebar = page.getByLabel('Operator navigation');
  const sections = sidebar.getByRole('navigation', { name: 'Settings sections' });
  await expect(sections.getByRole('link')).toHaveCount(8);
  const width = await sidebar.evaluate((el) => el.clientWidth);
  await expect(page.getByRole('button', { name: 'Retry upload' })).toBeInViewport();
  await sidebar.getByRole('button', { name: 'Frame editor' }).click();
  await expect(page.getByTestId('frame-editor')).toBeVisible();
  await expect(sidebar).toHaveJSProperty('clientWidth', width);
  await sections.getByRole('link', { name: 'Displays' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Displays' })).toBeVisible();
  await sidebar.getByRole('button', { name: 'Recent photos' }).click();
  await expect(page.getByTestId('gallery-item-1')).toBeVisible();
  await sections.getByRole('link', { name: 'Overview' }).click();
  await page.getByRole('button', { name: /Camera.*Healthy/ }).click();
  const camera = page.getByRole('dialog', { name: 'Camera configuration' });
  await expect(camera).toBeVisible();
  await camera.getByText('Mock Hardware', { exact: true }).click();
  await expect(camera.getByText('Mock camera emulator')).toBeVisible();
  await camera.getByRole('button', { name: 'Cancel' }).click();
  await expect(camera).toBeHidden();
  await expect(sidebar).toHaveJSProperty('clientWidth', width);
});

test('compact admin and camera controls fit phones and portrait tablets', async ({ page }) => {
  for (const [width, height] of [
    [320, 640],
    [390, 844],
    [768, 1024],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.goto('/?visual=admin-frame');
    await page.getByLabel('Shots / slots').fill('6');
    await page.getByRole('tab', { name: 'Slot 6' }).click();
    await expect(page.getByRole('heading', { name: 'Photo 6' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save configuration' })).toBeEnabled();
    await assertPaneWidth('.frame-editor, .frame-library, .slot-inspector, .slot-tabs');
    await page.goto('/?visual=admin-gallery');
    await page.locator('.gallery-tile__open').first().click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await assertPaneWidth('.recent-detail-modal__body, .recent-gallery__grid');
    await page.goto('/?visual=camera-setup');
    await expect(page.getByRole('button', { name: 'Apply & Save' })).toBeInViewport({ ratio: 1 });
    await page.getByRole('slider', { name: 'Camera zoom' }).scrollIntoViewIfNeeded();
    await expect(page.getByRole('slider', { name: 'Camera zoom' })).toBeInViewport();
    await assertPaneWidth('.camera-setup-dialog, .camera-setup-dialog__content');
  }
  async function assertPaneWidth(selector: string) {
    const panes = page.locator(selector);
    await expect(panes.first()).toBeVisible();
    expect(
      await panes.evaluateAll((elements) =>
        elements
          .filter((el) => el.scrollWidth > el.clientWidth + 1)
          .map((el) => el.getAttribute('class')),
      ),
    ).toEqual([]);
  }
});
