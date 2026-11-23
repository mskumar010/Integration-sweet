#!/usr/bin/env node

/**
 * Packages the built extension in dist/ into IntegrationHelper.zip
 * Ensures manifest.json is at the root of the zip archive.
 */

import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const distDir = path.resolve(rootDir, 'dist');
const outZip = path.resolve(rootDir, 'IntegrationHelper.zip');
const distZip = path.resolve(distDir, 'IntegrationHelper.zip');

export function packageExtension() {
  const manifestPath = path.join(distDir, 'manifest.json');
  if (!fs.existsSync(distDir) || !fs.existsSync(manifestPath)) {
    throw new Error(`dist/manifest.json not found at ${manifestPath}. Run npm run build first.`);
  }

  // Remove existing zips if present
  if (fs.existsSync(outZip)) {
    fs.unlinkSync(outZip);
  }
  if (fs.existsSync(distZip)) {
    fs.unlinkSync(distZip);
  }

  // Use zip to package contents of distDir directly with manifest.json at root
  execSync(`cd "${distDir}" && zip -r -FS -q "${outZip}" . -x "IntegrationHelper.zip" -x "*.DS_Store*"`, {
    stdio: 'inherit',
  });

  if (!fs.existsSync(outZip)) {
    throw new Error(`Failed to create package zip at ${outZip}`);
  }

  // Also copy to dist directory
  fs.copyFileSync(outZip, distZip);

  const sizeKb = (fs.statSync(outZip).size / 1024).toFixed(1);
  console.log(`[package] Created extension package: ${outZip} (${sizeKb} kB) and mirrored to dist/`);
  return { outZip, distZip, sizeKb };
}

// If executed directly from CLI
if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  try {
    packageExtension();
  } catch (err) {
    console.error('[package] Packaging failed:', err);
    process.exit(1);
  }
}
