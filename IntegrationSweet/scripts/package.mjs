#!/usr/bin/env node

/**
 * Packages the built extension in dist/ into timestamped IntegrationSweet-YYMMDDHHmm.zip
 * (removing older stale zip files) and enforces per-entry gzip bundle size budgets.
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const distDir = path.resolve(rootDir, 'dist');

const CONTENT_GZIP_BUDGET_BYTES = 50 * 1024; // 50 KB gzip budget

export function formatZipTimestamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  const yy = String(date.getFullYear()).slice(-2);
  const mm = pad(date.getMonth() + 1);
  const dd = pad(date.getDate());
  const hh = pad(date.getHours());
  const min = pad(date.getMinutes());
  return `${yy}${mm}${dd}${hh}${min}`;
}

export function buildZipFilename(date = new Date()) {
  return `IntegrationSweet-${formatZipTimestamp(date)}.zip`;
}

function removeStaleZips(dir) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir)) {
    if (/^(?:IntegrationHelper|IntegrationSuite|IntegrationSweet).*\.zip$/i.test(entry)) {
      fs.unlinkSync(path.join(dir, entry));
    }
  }
}

export function reportBundleSizes() {
  const entries = [
    'content/index.js',
    'content/pageBridge.js',
    'background/index.js',
    'popup/popup.js',
  ];

  const report = [];
  for (const rel of entries) {
    const fullPath = path.join(distDir, rel);
    if (!fs.existsSync(fullPath)) continue;
    const raw = fs.readFileSync(fullPath);
    const gzipBytes = zlib.gzipSync(raw, { level: 9 }).length;
    report.push({ entry: rel, rawBytes: raw.length, gzipBytes });
    console.log(
      `[bundle] ${rel}: ${(raw.length / 1024).toFixed(2)} KB raw | ${(gzipBytes / 1024).toFixed(2)} KB gzip`
    );
  }

  const contentEntry = report.find((r) => r.entry === 'content/index.js');
  if (contentEntry && contentEntry.gzipBytes > CONTENT_GZIP_BUDGET_BYTES) {
    throw new Error(
      `Content script gzip size (${contentEntry.gzipBytes} B) exceeds 50 KB budget (${CONTENT_GZIP_BUDGET_BYTES} B).`
    );
  }

  return report;
}

export function packageExtension(date = new Date()) {
  const manifestPath = path.join(distDir, 'manifest.json');
  if (!fs.existsSync(distDir) || !fs.existsSync(manifestPath)) {
    throw new Error(`dist/manifest.json not found at ${manifestPath}. Run npm run build first.`);
  }

  reportBundleSizes();

  const zipName = buildZipFilename(date);
  const outZip = path.resolve(rootDir, zipName);
  const distZip = path.resolve(distDir, zipName);

  removeStaleZips(rootDir);
  removeStaleZips(distDir);

  execSync(
    `cd "${distDir}" && zip -r -FS -q "${outZip}" . -x "*.zip" -x "*.DS_Store*"`,
    { stdio: 'inherit' }
  );

  if (!fs.existsSync(outZip)) {
    throw new Error(`Failed to create package zip at ${outZip}`);
  }

  fs.copyFileSync(outZip, distZip);

  const sizeKb = (fs.statSync(outZip).size / 1024).toFixed(1);
  console.log(`[package] Created extension package: ${outZip} (${sizeKb} kB) and mirrored to dist/`);

  const firefox = packageFirefoxTarget(date);

  const releasesDir = path.resolve(rootDir, '..', 'releases');
  fs.mkdirSync(releasesDir, { recursive: true });
  const stableChromeZip = path.join(releasesDir, 'IntegrationSweet-chrome-edge.zip');
  const stableFirefoxZip = path.join(releasesDir, 'IntegrationSweet-firefox.zip');
  fs.copyFileSync(outZip, stableChromeZip);
  fs.copyFileSync(firefox.firefoxZip, stableFirefoxZip);
  console.log(`[package] Updated direct-download zips in ${releasesDir}/`);

  return { zipName, outZip, distZip, sizeKb, firefox, stableChromeZip, stableFirefoxZip };
}

export function buildFirefoxManifest(baseManifest) {
  const ff = JSON.parse(JSON.stringify(baseManifest));
  ff.background = {
    scripts: [baseManifest.background?.service_worker || 'background/index.js'],
    type: 'module',
  };
  ff.browser_specific_settings = {
    gecko: {
      id: 'integration-sweet@cpi-helper.local',
      strict_min_version: '128.0',
    },
  };
  return ff;
}

function copyDirFiltered(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (/\.zip$/i.test(entry.name)) continue;
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirFiltered(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

export function packageFirefoxTarget(date = new Date()) {
  const firefoxDir = path.resolve(rootDir, 'dist-firefox');
  const manifestPath = path.join(distDir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`dist/manifest.json not found at ${manifestPath}.`);
  }

  fs.rmSync(firefoxDir, { recursive: true, force: true });
  copyDirFiltered(distDir, firefoxDir);

  const baseManifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const ffManifest = buildFirefoxManifest(baseManifest);
  fs.writeFileSync(path.join(firefoxDir, 'manifest.json'), JSON.stringify(ffManifest, null, 2));

  const zipName = `IntegrationSweet-firefox-${formatZipTimestamp(date)}.zip`;
  const firefoxZip = path.join(firefoxDir, zipName);
  execSync(
    `cd "${firefoxDir}" && zip -r -FS -q "${firefoxZip}" . -x "*.zip" -x "*.DS_Store*"`,
    { stdio: 'inherit' }
  );

  const sizeKb = (fs.statSync(firefoxZip).size / 1024).toFixed(1);
  console.log(`[package] Created Firefox MV3 target: ${firefoxDir}/ (${zipName}, ${sizeKb} kB)`);
  return { firefoxDir, firefoxZip, zipName, sizeKb };
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  try {
    packageExtension();
  } catch (err) {
    console.error('[package] Packaging failed:', err);
    process.exit(1);
  }
}
