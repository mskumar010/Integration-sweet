import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

describe('Manifest V3 Schema & Asset Compliance', () => {
  const rootDir = path.resolve(__dirname, '..');
  const manifestPath = fs.existsSync(path.join(rootDir, 'dist/manifest.json'))
    ? path.join(rootDir, 'dist/manifest.json')
    : path.join(rootDir, 'public/manifest.json');

  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

  it('declares Manifest V3 specification', () => {
    expect(manifest.manifest_version).toBe(3);
  });

  it('contains valid extension metadata', () => {
    expect(manifest.name).toBe('IntegrationHelper for SAP Integration Suite');
    expect(manifest.short_name).toBe('IntegrationHelper');
    expect(manifest.version).toBe('1.0.4');
    expect(manifest.description).toBeDefined();
  });

  it('registers ephemeral background service worker with module type', () => {
    expect(manifest.background).toBeDefined();
    expect(manifest.background.service_worker).toBe('background/index.js');
    expect(manifest.background.type).toBe('module');
  });

  it('configures isolated content script and MAIN world bridge', () => {
    expect(manifest.content_scripts).toBeDefined();
    expect(manifest.content_scripts.length).toBeGreaterThanOrEqual(2);

    const isolatedScript = manifest.content_scripts.find(
      (cs: { world?: string }) => !cs.world || cs.world === 'ISOLATED'
    );
    expect(isolatedScript).toBeDefined();
    expect(isolatedScript.js).toContain('content/index.js');
    expect(isolatedScript.css).toContain('content/style.css');
    expect(isolatedScript.run_at).toBe('document_idle');

    const mainScript = manifest.content_scripts.find(
      (cs: { world?: string }) => cs.world === 'MAIN'
    );
    expect(mainScript).toBeDefined();
    expect(mainScript.js).toContain('content/pageBridge.js');
    expect(mainScript.run_at).toBe('document_idle');
  });

  it('enforces least privilege permissions and strict host patterns', () => {
    expect(manifest.permissions).toEqual(['storage']);
    expect(manifest.host_permissions).toContain('https://*.hana.ondemand.com/*');
    expect(manifest.host_permissions).toContain('https://*.platform.sapcloud.cn/*');
    // Ensure no broad wildcards like <all_urls> or *://*/*
    expect(manifest.host_permissions).not.toContain('<all_urls>');
    expect(manifest.host_permissions).not.toContain('*://*/*');
  });

  it('enforces strict Content Security Policy without eval or remote CDNs', () => {
    expect(manifest.content_security_policy).toBeDefined();
    const csp = manifest.content_security_policy.extension_pages;
    expect(csp).toBeDefined();
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).not.toContain('unsafe-eval');
    expect(csp).not.toContain('https://');
    expect(csp).not.toContain('http://');
  });

  it('ensures all referenced icon assets exist on disk in public/', () => {
    for (const size of ['16', '32', '48', '128']) {
      const relPath = manifest.icons[size];
      expect(relPath).toBeDefined();
      const fullPath = path.join(rootDir, 'public', relPath);
      expect(fs.existsSync(fullPath), `Icon missing at ${fullPath}`).toBe(true);
    }
  });

  it('ensures popup action is configured with existing popup html', () => {
    expect(manifest.action).toBeDefined();
    expect(manifest.action.default_popup).toBe('popup/index.html');
    const popupHtml = path.join(rootDir, 'src/popup/index.html');
    expect(fs.existsSync(popupHtml)).toBe(true);
  });

  it('validates dist/ output files when extension is built', () => {
    const distDir = path.join(rootDir, 'dist');
    if (fs.existsSync(distDir)) {
      expect(fs.existsSync(path.join(distDir, 'manifest.json'))).toBe(true);
      expect(fs.existsSync(path.join(distDir, 'background/index.js'))).toBe(true);
      expect(fs.existsSync(path.join(distDir, 'content/index.js'))).toBe(true);
      expect(fs.existsSync(path.join(distDir, 'content/pageBridge.js'))).toBe(true);
      expect(fs.existsSync(path.join(distDir, 'content/style.css'))).toBe(true);
      expect(fs.existsSync(path.join(distDir, 'popup/index.html'))).toBe(true);
      expect(fs.existsSync(path.join(distDir, 'icons/icon-16.png'))).toBe(true);
      expect(fs.existsSync(path.join(distDir, 'fonts/DarkCpi.woff'))).toBe(true);
    }
  });
});
