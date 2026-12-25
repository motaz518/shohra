import { describe, expect, it } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { BREAKPOINTS, MAX_BOTTOM_TABS, breakpointFor, shellLayoutFor } from './layout';
import { dirFor, nextLang, pick } from './i18n-core';

const root = resolve(__dirname, '..', '..');

describe('responsive layout model', () => {
  it('uses the required breakpoints: 320 phone, 768 tablet, 1024 laptop, 1440 desktop', () => {
    expect(BREAKPOINTS.md).toBe(768);
    expect(BREAKPOINTS.lg).toBe(1024);
    expect(BREAKPOINTS.xl).toBe(1440);
    expect(breakpointFor(320)).toBe('xs');
    expect(breakpointFor(767)).toBe('sm');
    expect(breakpointFor(768)).toBe('md');
    expect(breakpointFor(1023)).toBe('md');
    expect(breakpointFor(1024)).toBe('lg');
    expect(breakpointFor(1440)).toBe('xl');
    expect(breakpointFor(2560)).toBe('uw');
  });

  it('phones and tablets (320 / 768) get bottom tabs and no sidebar', () => {
    for (const w of [320, 375, 480, 768, 1023]) {
      const l = shellLayoutFor(w);
      expect(l.navMode).toBe('bottom-tabs');
      expect(l.showBottomTabs).toBe(true);
      expect(l.showSidebar).toBe(false);
      expect(l.showCommandBar).toBe(false);
    }
  });

  it('laptops and desktops (1024 / 1440 / 2560) get a sidebar + command bar and no bottom tabs', () => {
    for (const w of [1024, 1280, 1440, 1920, 2560]) {
      const l = shellLayoutFor(w);
      expect(l.navMode).toBe('sidebar');
      expect(l.showSidebar).toBe(true);
      expect(l.showCommandBar).toBe(true);
      expect(l.showBottomTabs).toBe(false);
    }
  });

  it('bottom tabs never exceed the 5-slot limit and touch targets stay at least 44px', () => {
    expect(MAX_BOTTOM_TABS).toBe(5);
    for (const w of [320, 768, 1024, 1440, 2560]) {
      const l = shellLayoutFor(w);
      expect(l.touchMinPx).toBeGreaterThanOrEqual(44);
      expect(l.gutterPx).toBeGreaterThanOrEqual(16);
    }
  });

  it('scales grid columns and container width with the viewport', () => {
    expect(shellLayoutFor(320).kpiColumns).toBe(1);
    expect(shellLayoutFor(768).kpiColumns).toBe(2);
    expect(shellLayoutFor(1024).kpiColumns).toBe(4);
    expect(shellLayoutFor(2560).kpiColumns).toBe(5);
    expect(shellLayoutFor(320).containerMaxPx).toBeNull();
    expect(shellLayoutFor(1440).containerMaxPx).toBeGreaterThan(shellLayoutFor(1024).containerMaxPx ?? 0);
    expect(shellLayoutFor(2560).mediaColumns).toBeGreaterThan(shellLayoutFor(320).mediaColumns);
  });

  it('falls back to a phone layout for invalid widths', () => {
    expect(shellLayoutFor(NaN).breakpoint).toBe('xs');
    expect(shellLayoutFor(0).navMode).toBe('bottom-tabs');
  });
});

describe('i18n direction', () => {
  it('Arabic is RTL, English is LTR, and the toggle swaps them', () => {
    expect(dirFor('ar')).toBe('rtl');
    expect(dirFor('en')).toBe('ltr');
    expect(nextLang('ar')).toBe('en');
    expect(nextLang('en')).toBe('ar');
    expect(pick('ar', 'مرحبا', 'Hello')).toBe('مرحبا');
    expect(pick('en', 'مرحبا', 'Hello')).toBe('Hello');
  });
});

describe('PWA + safe areas + private media cache rules', () => {
  const css = readFileSync(resolve(root, 'src/index.css'), 'utf8');

  it('CSS uses safe-area insets and touch-friendly sizing', () => {
    expect(css).toContain('env(safe-area-inset-top');
    expect(css).toContain('env(safe-area-inset-bottom');
    expect(css).toContain('env(safe-area-inset-left');
    expect(css).toContain('env(safe-area-inset-right');
    expect(css).toContain('touch-action: manipulation');
    expect(css).toContain('min-height: 44px');
  });

  it('ships an installable manifest with icons and a service worker', () => {
    const manifestPath = resolve(root, 'public/manifest.webmanifest');
    expect(existsSync(manifestPath)).toBe(true);
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { name: string; display: string; start_url: string; icons: Array<{ src: string }> };
    expect(manifest.display).toBe('standalone');
    expect(manifest.start_url).toBe('/');
    expect(manifest.icons.length).toBeGreaterThanOrEqual(2);
    for (const icon of manifest.icons) expect(existsSync(resolve(root, 'public', icon.src.replace(/^\//, '')))).toBe(true);
    expect(existsSync(resolve(root, 'public/sw.js'))).toBe(true);
    expect(existsSync(resolve(root, 'public/offline.html'))).toBe(true);
  });

  it('service worker never caches API, playback, range or authorised requests', () => {
    const sw = readFileSync(resolve(root, 'public/sw.js'), 'utf8');
    expect(sw).toMatch(/\/api\//);
    expect(sw).toMatch(/range/i);
    expect(sw).toMatch(/authorization/i);
    expect(sw).toMatch(/\.method !== 'GET'/);
    expect(sw).toContain('PRIVATE_PREFIXES');
    expect(sw).toMatch(/caches\.match/);
  });

  it('index.html links the manifest and viewport covers notches', () => {
    const html = readFileSync(resolve(root, 'index.html'), 'utf8');
    expect(html).toContain('manifest.webmanifest');
    expect(html).toMatch(/viewport-fit=cover/);
  });
});
