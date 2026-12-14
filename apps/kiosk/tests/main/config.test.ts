import { describe, expect, it } from 'vitest';

import {
  DEFAULT_PROD_SUPABASE_PUBLISHABLE_KEY,
  DEFAULT_PROD_SUPABASE_URL,
  loadRuntimeConfig,
  resolveCloudDeliveryOptions,
} from '../../src/main/config.js';

describe('runtime capture configuration', () => {
  it('leaves captureOverride null in production so persisted settings control capture timing and mode', () => {
    expect(loadRuntimeConfig({}, false).captureOverride).toBeNull();
    expect(
      loadRuntimeConfig({ GRACE_BOOTH_E2E_COUNTDOWN_MS: '5000' }, false).captureOverride,
    ).toBeNull();
  });

  it('defaults E2E mode to 40ms countdown while respecting persisted review mode', () => {
    const config = loadRuntimeConfig({ GRACE_BOOTH_E2E: '1' }, false);
    expect(config.captureOverride).toEqual({ countdownMs: 40, reviewMode: null });
  });

  it('supports explicit E2E countdown durations, settings passthrough, review mode overrides, and 1..10 fail shots', () => {
    expect(
      loadRuntimeConfig({ GRACE_BOOTH_E2E: '1', GRACE_BOOTH_E2E_COUNTDOWN_MS: '5000' }, false)
        .captureOverride,
    ).toEqual({ countdownMs: 5_000, reviewMode: null });

    expect(
      loadRuntimeConfig({ GRACE_BOOTH_E2E: '1', GRACE_BOOTH_E2E_COUNTDOWN_MS: '30000' }, false)
        .captureOverride,
    ).toEqual({ countdownMs: 30_000, reviewMode: null });

    expect(
      loadRuntimeConfig(
        {
          GRACE_BOOTH_E2E: '1',
          GRACE_BOOTH_E2E_COUNTDOWN_MS: 'settings',
          GRACE_BOOTH_E2E_REVIEW_MODE: 'continuous',
        },
        false,
      ).captureOverride,
    ).toEqual({ countdownMs: null, reviewMode: 'continuous' });

    expect(
      loadRuntimeConfig({ GRACE_BOOTH_E2E: '1', GRACE_BOOTH_E2E_CAPTURE_FAIL_SHOT: '10' }, false)
        .e2e.captureFailShot,
    ).toBe(10);

    expect(() =>
      loadRuntimeConfig({ GRACE_BOOTH_E2E: '1', GRACE_BOOTH_E2E_COUNTDOWN_MS: '9' }, false),
    ).toThrow();
    expect(() =>
      loadRuntimeConfig({ GRACE_BOOTH_E2E: '1', GRACE_BOOTH_E2E_COUNTDOWN_MS: '30001' }, false),
    ).toThrow();
    expect(() =>
      loadRuntimeConfig({ GRACE_BOOTH_E2E: '1', GRACE_BOOTH_E2E_REVIEW_MODE: 'manual' }, false),
    ).toThrow();
    expect(() =>
      loadRuntimeConfig({ GRACE_BOOTH_E2E: '1', GRACE_BOOTH_E2E_CAPTURE_FAIL_SHOT: '11' }, false),
    ).toThrow();
  });
});

describe('resolveCloudDeliveryOptions', () => {
  it('prefers persisted custom Supabase credentials over built-in production defaults', () => {
    const config = loadRuntimeConfig({}, true);
    expect(config.cloud.source).toBe('default');
    expect(
      resolveCloudDeliveryOptions(config, {
        supabaseUrl: 'https://custom.supabase.co',
        supabasePublishableKey: 'sb_publishable_custom_key_1234567890',
      }),
    ).toEqual({
      url: 'https://custom.supabase.co',
      publishableKey: 'sb_publishable_custom_key_1234567890',
    });
  });

  it('prefers explicit environment variables over persisted Supabase credentials', () => {
    const config = loadRuntimeConfig(
      {
        GRACE_BOOTH_SUPABASE_URL: 'https://env-override.supabase.co',
        GRACE_BOOTH_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_env_override_1234567890',
      },
      false,
    );
    expect(config.cloud.source).toBe('env');
    expect(
      resolveCloudDeliveryOptions(config, {
        supabaseUrl: 'https://custom.supabase.co',
        supabasePublishableKey: 'sb_publishable_custom_key_1234567890',
      }),
    ).toEqual({
      url: 'https://env-override.supabase.co',
      publishableKey: 'sb_publishable_env_override_1234567890',
    });
  });

  it('falls back to production defaults in normal mode and null in E2E when persisted settings are missing', () => {
    const prodConfig = loadRuntimeConfig({}, false);
    expect(
      resolveCloudDeliveryOptions(prodConfig, {
        supabaseUrl: null,
        supabasePublishableKey: null,
      }),
    ).toEqual({
      url: DEFAULT_PROD_SUPABASE_URL,
      publishableKey: DEFAULT_PROD_SUPABASE_PUBLISHABLE_KEY,
    });

    const e2eConfig = loadRuntimeConfig({ GRACE_BOOTH_E2E: '1' }, false);
    expect(e2eConfig.cloud.source).toBe('none');
    expect(
      resolveCloudDeliveryOptions(e2eConfig, {
        supabaseUrl: null,
        supabasePublishableKey: null,
      }),
    ).toEqual({
      url: null,
      publishableKey: null,
    });
  });
});
