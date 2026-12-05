import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
// @ts-expect-error - package.mjs is an ESM Node script
import { packageExtension } from '../scripts/package.mjs';

describe('Chrome Extension Zip Packaging (R1)', () => {
  const rootDir = path.resolve(__dirname, '..');
  const distDir = path.resolve(rootDir, 'dist');
  let generatedZip = '';
  let generatedDistZip = '';

  it('packageExtension() creates a single timestamped IntegrationSweet-YYMMDDHHmm.zip in root and dist', () => {
    expect(fs.existsSync(path.join(distDir, 'manifest.json'))).toBe(true);

    const result = packageExtension();
    generatedZip = result.outZip;
    generatedDistZip = result.distZip;

    expect(result.zipName).toMatch(/^IntegrationSweet-\d{10}\.zip$/);
    expect(fs.existsSync(generatedZip)).toBe(true);
    expect(fs.existsSync(generatedDistZip)).toBe(true);
    expect(fs.statSync(generatedZip).size).toBeGreaterThan(1000);
    expect(fs.statSync(generatedDistZip).size).toBe(fs.statSync(generatedZip).size);

    const rootZips = fs.readdirSync(rootDir).filter((f) => /^(?:IntegrationHelper|IntegrationSuite|IntegrationSweet).*\.zip$/i.test(f));
    const distZips = fs.readdirSync(distDir).filter((f) => /^(?:IntegrationHelper|IntegrationSuite|IntegrationSweet).*\.zip$/i.test(f));
    expect(rootZips).toEqual([result.zipName]);
    expect(distZips).toEqual([result.zipName]);
    expect(fs.existsSync(result.stableChromeZip)).toBe(true);
    expect(fs.existsSync(result.stableFirefoxZip)).toBe(true);
    expect(fs.statSync(result.stableChromeZip).size).toBe(fs.statSync(generatedZip).size);
  });

  it('zip archive passes unzip integrity test without errors', () => {
    const testResult = execSync(`unzip -t "${generatedZip}"`, { encoding: 'utf-8' });
    expect(testResult).toContain('No errors detected');
  });

  it('zip archive contains manifest.json at the archive root', () => {
    const listing = execSync(`unzip -l "${generatedZip}"`, { encoding: 'utf-8' });
    const lines = listing.split('\n');
    const manifestLine = lines.find((line) => line.trim().endsWith('manifest.json'));

    expect(manifestLine).toBeDefined();
    expect(manifestLine).toMatch(/\s+manifest\.json$/);
    expect(manifestLine).not.toMatch(/dist\/manifest\.json/);
  });

  it('zip archive includes background, content, popup, and converterModal lazy chunk', () => {
    const listing = execSync(`unzip -l "${generatedZip}"`, { encoding: 'utf-8' });
    expect(listing).toContain('background/index.js');
    expect(listing).toContain('content/index.js');
    expect(listing).toContain('popup/index.html');
    expect(listing).toContain('content/chunks/converterModal.js');
    expect(listing).not.toContain('converter/index.html');
  });
});
