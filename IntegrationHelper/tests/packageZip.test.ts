import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
// @ts-expect-error - package.mjs is an ESM Node script
import { packageExtension } from '../scripts/package.mjs';

describe('Chrome Extension Zip Packaging (R1)', () => {
  const rootDir = path.resolve(__dirname, '..');
  const distDir = path.resolve(rootDir, 'dist');
  const rootZip = path.resolve(rootDir, 'IntegrationHelper.zip');
  const distZip = path.resolve(distDir, 'IntegrationHelper.zip');

  it('packageExtension() creates IntegrationHelper.zip in root and dist', () => {
    // Ensure dist exists with manifest.json
    expect(fs.existsSync(path.join(distDir, 'manifest.json'))).toBe(true);

    const result = packageExtension();
    expect(result.outZip).toBe(rootZip);
    expect(result.distZip).toBe(distZip);

    expect(fs.existsSync(rootZip)).toBe(true);
    expect(fs.existsSync(distZip)).toBe(true);
    expect(fs.statSync(rootZip).size).toBeGreaterThan(1000);
    expect(fs.statSync(distZip).size).toBe(fs.statSync(rootZip).size);
  });

  it('zip archive passes unzip integrity test without errors', () => {
    const testResult = execSync(`unzip -t "${rootZip}"`, { encoding: 'utf-8' });
    expect(testResult).toContain('No errors detected');
  });

  it('zip archive contains manifest.json at the archive root', () => {
    const listing = execSync(`unzip -l "${rootZip}"`, { encoding: 'utf-8' });
    // manifest.json must appear at root level (not dist/manifest.json or ./manifest.json)
    const lines = listing.split('\n');
    const manifestLine = lines.find((line) => line.trim().endsWith('manifest.json'));

    expect(manifestLine).toBeDefined();
    expect(manifestLine).toMatch(/\s+manifest\.json$/);
    expect(manifestLine).not.toMatch(/dist\/manifest\.json/);
  });

  it('zip archive includes background, content, and popup entrypoints', () => {
    const listing = execSync(`unzip -l "${rootZip}"`, { encoding: 'utf-8' });
    expect(listing).toContain('background/index.js');
    expect(listing).toContain('content/index.js');
    expect(listing).toContain('popup/index.html');
  });
});
