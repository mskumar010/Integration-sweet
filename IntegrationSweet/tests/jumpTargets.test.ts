import { describe, expect, it } from 'vitest';
import {
  buildArtifactJumpTargets,
  buildArtifactPath,
  buildPackagePath,
  CPIH_JUMP_TARGETS,
  encodeMonitorFilter,
} from '../src/common/jumpTargets';

describe('jumpTargets', () => {
  it('includes all CPI Helper global and monitoring jump routes', () => {
    const paths = CPIH_JUMP_TARGETS.map((t) => t.path);
    expect(paths).toContain('/shell/monitoring/Messages/');
    expect(paths).toContain('/shell/monitoring/Keystore');
    expect(paths).toContain('/shell/monitoring/DataStores');
    expect(paths).toContain('/shell/monitoring/DesigntimeLocks');
    expect(paths).toContain('/shell/design');
  });

  it('encodes edge runtime location into monitor filters when present', () => {
    const encoded = encodeMonitorFilter('edge_cell_1', { status: 'FAILED' });
    const decoded = JSON.parse(decodeURIComponent(encoded));
    expect(decoded.edge).toEqual({ runtimeLocationId: 'edge_cell_1' });
    expect(decoded.status).toBe('FAILED');
  });

  it('builds workspace artifact and package paths accurately', () => {
    expect(buildPackagePath('Pkg.One')).toBe('/shell/design/contentpackage/Pkg.One?section=ARTIFACTS');
    expect(buildArtifactPath('Pkg.One', 'IFlow', 'Flow_1')).toBe(
      '/shell/design/contentpackage/Pkg.One/integrationflows/Flow_1'
    );
    expect(buildArtifactPath('Pkg.One', 'ScriptCollection', 'SC_1')).toBe(
      '/shell/design/contentpackage/Pkg.One/scriptcollections/SC_1'
    );
    const targets = buildArtifactJumpTargets({
      artifactId: 'Flow_1',
      artifactType: 'IFlow',
      packageId: 'Pkg.One',
    });
    expect(targets.length).toBeGreaterThanOrEqual(2);
  });
});
