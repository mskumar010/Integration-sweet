/**
 * SAP Integration Suite navigation jump targets and URL builders.
 * Shared single source of truth for the Drawer Go-To menu, Popup, and Command Palette.
 * Ported from CPI-Helper common/jump-targets.js.
 */

export interface JumpTarget {
  group: 'main' | 'monitoring' | 'artifact';
  area: 'Monitor' | 'Design';
  path: string;
  label: string;
  icon: string;
  accent?: string;
  toolbar?: boolean;
}

export const CPIH_FAILED_MESSAGES_PATH =
  '/shell/monitoring/Messages/' +
  encodeURIComponent(JSON.stringify({ status: 'FAILED', time: 'PASTHOUR', type: 'INTEGRATION_FLOW' }));

export const CPIH_JUMP_TARGETS: readonly JumpTarget[] = [
  { group: 'main', area: 'Monitor', path: '/shell/monitoring/Messages/', label: 'All Messages', icon: 'envelope', accent: 'green', toolbar: true },
  { group: 'main', area: 'Monitor', path: CPIH_FAILED_MESSAGES_PATH, label: 'Failed Messages', icon: 'alert', accent: 'red', toolbar: true },
  { group: 'main', area: 'Monitor', path: '/shell/monitoring/MessageStatusOverview', label: 'Status Overview', icon: 'donut', accent: 'yellow', toolbar: true },
  { group: 'main', area: 'Monitor', path: '/shell/monitoring/Artifacts/', label: 'Integration Content', icon: 'layers', accent: 'grey', toolbar: true },
  { group: 'main', area: 'Design', path: '/shell/design', label: 'Packages', icon: 'package', accent: 'blue', toolbar: true },
  { group: 'monitoring', area: 'Monitor', path: '/shell/monitoring/SecurityMaterials', label: 'Security Material', icon: 'shield', toolbar: true },
  { group: 'monitoring', area: 'Monitor', path: '/shell/monitoring/Keystore', label: 'Keystore', icon: 'key', toolbar: true },
  { group: 'monitoring', area: 'Monitor', path: '/shell/monitoring/AccessPolicies', label: 'Access Policies', icon: 'shieldCheck' },
  { group: 'monitoring', area: 'Monitor', path: '/shell/monitoring/JdbcMaterial', label: 'JDBC Material', icon: 'database' },
  { group: 'monitoring', area: 'Monitor', path: '/shell/monitoring/Connectivity', label: 'Connectivity Tests', icon: 'plug', toolbar: true },
  { group: 'monitoring', area: 'Monitor', path: '/shell/monitoring/DataStores', label: 'Data Stores', icon: 'archive', toolbar: true },
  { group: 'monitoring', area: 'Monitor', path: '/shell/monitoring/Variables', label: 'Variables', icon: 'variable', toolbar: true },
  { group: 'monitoring', area: 'Monitor', path: '/shell/monitoring/MessageQueues', label: 'Message Queues', icon: 'queue', toolbar: true },
  { group: 'monitoring', area: 'Monitor', path: '/shell/monitoring/NumberRangeObject', label: 'Number Ranges', icon: 'hash' },
  { group: 'monitoring', area: 'Monitor', path: '/shell/monitoring/PartnerDirectory', label: 'Partner Directory', icon: 'addressBook' },
  { group: 'monitoring', area: 'Monitor', path: '/shell/monitoring/UserRoles', label: 'User Roles', icon: 'userCheck' },
  { group: 'monitoring', area: 'Monitor', path: '/shell/monitoring/MessageUsage', label: 'Message Usage', icon: 'barChart' },
  { group: 'monitoring', area: 'Monitor', path: '/shell/monitoring/SystemLogs', label: 'System Logs', icon: 'fileText' },
  { group: 'monitoring', area: 'Monitor', path: '/shell/monitoring/Locks', label: 'Message Locks', icon: 'lock', toolbar: true },
  { group: 'monitoring', area: 'Monitor', path: '/shell/monitoring/DesigntimeLocks', label: 'Designtime Artifact Locks', icon: 'fileLock' },
];

export const CPIH_MESSAGE_TYPES = new Set(['IFlow', 'ODATA_API', 'REST_API', 'SOAP_API', 'API']);
export const CPIH_DEPLOYABLE_TYPES = new Set([
  ...CPIH_MESSAGE_TYPES,
  'MCP_Server',
  'Value_Mapping',
  'Script_Collection',
  'Message_Mapping',
]);

export const CPIH_WORKSPACE_TYPES: Record<string, { type: string; segment: string }> = {
  IFlow: { type: 'IFlow', segment: 'integrationflows' },
  ScriptCollection: { type: 'Script_Collection', segment: 'scriptcollections' },
  MessageMapping: { type: 'Message_Mapping', segment: 'messagemappings' },
  ValueMapping: { type: 'Value_Mapping', segment: 'valuemappings' },
  RESTAPIProvider: { type: 'REST_API', segment: 'restapis' },
  SOAPAPIProvider: { type: 'SOAP_API', segment: 'soapapis' },
  'OData Service': { type: 'ODATA_API', segment: 'odataservices' },
  API: { type: 'API', segment: 'apis' },
  MCPSERVER: { type: 'MCP_Server', segment: 'mcpservers' },
};

export function encodeMonitorFilter(
  runtimeLocationId: string | undefined,
  filter: Record<string, unknown>
): string {
  const payload = runtimeLocationId ? { edge: { runtimeLocationId }, ...filter } : filter;
  return encodeURIComponent(JSON.stringify(payload));
}

export function buildPackagePath(packageId: string): string {
  return `/shell/design/contentpackage/${encodeURIComponent(packageId)}?section=ARTIFACTS`;
}

export function buildArtifactPath(
  packageId: string,
  workspaceType: string,
  artifactId: string
): string | null {
  const known = CPIH_WORKSPACE_TYPES[workspaceType];
  if (!known || !packageId || !artifactId) return null;
  return `/shell/design/contentpackage/${encodeURIComponent(packageId)}/${known.segment}/${encodeURIComponent(artifactId)}`;
}

export function buildArtifactJumpTargets(params: {
  artifactId?: string | null;
  artifactType?: string | null;
  packageId?: string | null;
  runtimeLocationId?: string;
}): JumpTarget[] {
  const { artifactId, artifactType, packageId, runtimeLocationId } = params;
  const targets: JumpTarget[] = [];

  if (artifactId && artifactType && CPIH_MESSAGE_TYPES.has(artifactType)) {
    const filter = { status: 'ALL', packageId: 'ALL', artifactIds: [artifactId], type: 'ALL', time: 'PASTHOUR' };
    targets.push({
      group: 'artifact',
      area: 'Monitor',
      path: `/shell/monitoring/Messages/${encodeMonitorFilter(runtimeLocationId, filter)}`,
      label: 'Messages of this artifact',
      icon: 'envelope',
    });
  }

  if (artifactId && artifactType && CPIH_DEPLOYABLE_TYPES.has(artifactType)) {
    targets.push({
      group: 'artifact',
      area: 'Monitor',
      path: `/shell/monitoring/Artifacts/${encodeMonitorFilter(runtimeLocationId, { artifact: artifactId })}`,
      label: 'Deployment status',
      icon: 'layers',
    });
  }

  if (packageId) {
    targets.push({
      group: 'artifact',
      area: 'Design',
      path: buildPackagePath(packageId),
      label: 'Open package',
      icon: 'package',
    });
  }

  return targets;
}
