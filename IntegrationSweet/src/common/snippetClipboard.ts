/**
 * Pure iFlow Galilei Clipboard Pruning & Snippet Model Utilities.
 * Ported from CPI-Helper common/snippet-clipboard.js + scripts/snippets.js.
 */

export const SNIPPETS_STORAGE_KEY = 'cpiHelper_snippets';
export const SNIPPETS_SETTING_KEY = 'cpiHelper_experimental_snippets';
export const GALILEI_CLIPBOARD_KEY = 'GalileiClipboard';
export const SNIPPET_EXPORT_FORMAT = 'cpiHelperSnippet';

export interface GalileiClipboardContent {
  diagramContent: string | { contents?: Record<string, Record<string, unknown>> };
  copyObjectIds?: string[];
  copySymbolIds?: string[];
  objectIdMap?: Record<string, string>;
  objectContainerMap?: Record<string, string>;
  [key: string]: unknown;
}

export interface SnippetStepSummary {
  id: string;
  name: string;
  type: string;
  isStart: boolean;
}

export interface CpiSnippetRecord {
  id: string;
  name: string;
  description: string;
  created: string;
  updated: string;
  source?: { artifact?: string | null; host?: string };
  content: GalileiClipboardContent;
}

/**
 * Strips unrelated diagram elements from SAP CPI GalileiClipboard
 * so only the copied nodes, their children, and their container chain are retained.
 */
export function pruneSnippetClipboard(content: GalileiClipboardContent): GalileiClipboardContent {
  if (!content) return content;
  try {
    const diagram =
      typeof content.diagramContent === 'string'
        ? (JSON.parse(content.diagramContent) as { contents?: Record<string, Record<string, unknown>> })
        : content.diagramContent;
    const contents = diagram?.contents || {};
    const containerMap = content.objectContainerMap || {};
    const roots = [...(content.copyObjectIds || []), ...(content.copySymbolIds || [])];
    const keep = new Set<string>(roots);

    // Down: children of copied elements (e.g. EventDefinition)
    const childrenOf: Record<string, string[]> = {};
    for (const [child, parent] of Object.entries(containerMap)) {
      (childrenOf[parent] ||= []).push(child);
    }
    let frontier = roots;
    while (frontier.length > 0) {
      const next: string[] = [];
      for (const id of frontier) {
        for (const child of childrenOf[id] || []) {
          if (!keep.has(child)) {
            keep.add(child);
            next.push(child);
          }
        }
      }
      frontier = next;
    }

    // Up: container chain needed by Paste
    let added = true;
    while (added) {
      added = false;
      for (const id of [...keep]) {
        const parent = containerMap[id];
        if (parent && !keep.has(parent)) {
          keep.add(parent);
          added = true;
        }
      }
    }

    const isIdMap = (value: unknown): value is Record<string, unknown> => {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
      const keys = Object.keys(value);
      return keys.length > 0 && keys.every((key) => Object.prototype.hasOwnProperty.call(contents, key));
    };

    const pruneIdMaps = (node: unknown): void => {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) {
        node.forEach(pruneIdMaps);
        return;
      }
      const record = node as Record<string, unknown>;
      for (const key of Object.keys(record)) {
        const val = record[key];
        if (isIdMap(val)) {
          for (const childId of Object.keys(val)) {
            if (!keep.has(childId)) delete val[childId];
          }
        } else {
          pruneIdMaps(val);
        }
      }
    };

    const prunedContents: Record<string, unknown> = {};
    for (const id of keep) {
      const obj = contents[id];
      if (!obj) continue;
      const clone = JSON.parse(JSON.stringify(obj)) as Record<string, unknown>;
      pruneIdMaps(clone);
      prunedContents[id] = clone;
    }

    const objectIdMap: Record<string, string> = {};
    for (const [key, value] of Object.entries(content.objectIdMap || {})) {
      if (keep.has(value)) objectIdMap[key] = value;
    }
    const objectContainerMap: Record<string, string> = {};
    for (const [key, value] of Object.entries(containerMap)) {
      if (keep.has(key) && keep.has(value)) objectContainerMap[key] = value;
    }

    return {
      ...content,
      objectIdMap,
      objectContainerMap,
      diagramContent: JSON.stringify({ contents: prunedContents }),
    };
  } catch {
    return content;
  }
}

export function extractSnippetSteps(content: GalileiClipboardContent): SnippetStepSummary[] {
  try {
    const diagram =
      typeof content.diagramContent === 'string'
        ? (JSON.parse(content.diagramContent) as { contents?: Record<string, Record<string, unknown>> })
        : content.diagramContent;
    const out: SnippetStepSummary[] = [];
    for (const id of content.copyObjectIds || []) {
      const obj = diagram?.contents?.[id];
      if (!obj) continue;
      const store = (
        (obj['customData'] as Record<string, unknown> | undefined)?.['copyProperties'] as
          | Record<string, unknown>
          | undefined
      )?.['propertyStoreElement'] as Record<string, unknown> | undefined;
      const className = String(obj['classDefinition'] || '').split('.').pop() || '';
      const actType = String(store?.['activityType'] || className);
      const isStart = /StartEvent/i.test(className) || /^Start/i.test(actType);
      out.push({
        id,
        name: String(obj['name'] || obj['displayName'] || obj['id'] || id),
        type: actType,
        isStart,
      });
    }
    return out;
  } catch {
    return [];
  }
}

export function createSnippetRecord(
  content: GalileiClipboardContent,
  name: string,
  description = '',
  source?: { artifact?: string | null; host?: string }
): CpiSnippetRecord {
  const now = new Date().toISOString();
  const id =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  return {
    id,
    name: name || 'Snippet',
    description,
    created: now,
    updated: now,
    source,
    content: pruneSnippetClipboard(content),
  };
}

export function snippetExportText(snippet: CpiSnippetRecord): string {
  return JSON.stringify(
    {
      format: SNIPPET_EXPORT_FORMAT,
      version: 1,
      name: snippet.name,
      description: snippet.description || '',
      content: snippet.content,
    },
    null,
    2
  );
}

export function parseSnippetImport(text: string): CpiSnippetRecord {
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new Error("Invalid JSON. Paste a snippet exported with 'Copy as JSON'.");
  }

  const content = (
    data?.['format'] === SNIPPET_EXPORT_FORMAT ? data['content'] : data
  ) as GalileiClipboardContent | undefined;

  if (!content?.diagramContent || !Array.isArray(content.copyObjectIds)) {
    throw new Error('JSON is neither an Integration Sweet snippet nor a GalileiClipboard payload.');
  }
  const steps = extractSnippetSteps(content);
  const name =
    data?.['format'] === SNIPPET_EXPORT_FORMAT
      ? String(data['name'] || 'Imported snippet')
      : steps.map((s) => s.name).join(', ') || 'Imported snippet';
  const desc = typeof data?.['description'] === 'string' ? data['description'] : '';
  return createSnippetRecord(content, name, desc);
}
