/**
 * Where-Used & Deep Search Engine for SAP Cloud Integration.
 *
 * Indexes IFlow BPMN .iflw XML bundles via IflwParser.
 * Builds an inverted index mapping ProcessDirect endpoints and JMS queue names
 * to the IFlows that provide or consume them.
 * Provides where-used endpoint resolution and full-text/regex search across XML,
 * channels, scripts, properties, and auxiliary resources.
 */

import {
  IflwParser,
  ParsedIflwSummary,
} from '../common/iflwParser';
import { logger } from '../common/logger';

export type EndpointType = 'ProcessDirect' | 'JMS' | 'Other';
export type ChannelRole = 'Provider' | 'Consumer' | 'Producer' | 'Unknown';

export interface WhereUsedMatch {
  iflowId: string;
  iflowName?: string;
  packageId?: string;
  channelId: string;
  channelName: string;
  componentType: string;
  direction: 'Sender' | 'Receiver' | 'Unknown';
  endpoint: string;
  isDynamic: boolean;
  role: ChannelRole;
}

export interface WhereUsedResult {
  endpoint: string;
  type: EndpointType;
  providers: WhereUsedMatch[];
  consumers: WhereUsedMatch[];
  matches: WhereUsedMatch[];
  allMatches: WhereUsedMatch[];
}

export interface SearchMatch {
  iflowId: string;
  iflowName?: string;
  packageId?: string;
  matchedIn: 'xml' | 'channel' | 'script' | 'property' | 'file';
  snippet: string;
  line?: number;
  column?: number;
  channelName?: string;
  propertyName?: string;
  fileName?: string;
  details?: Record<string, unknown>;
}

export interface IFlowFile {
  path: string;
  content: string;
}

export interface IFlowBundle {
  id: string;
  name?: string;
  packageId?: string;
  version?: string;
  xmlContent: string;
  files?: IFlowFile[];
}

export interface WhereUsedSummary {
  totalEndpoints: number;
  processDirectCount: number;
  jmsQueueCount: number;
  dynamicCount: number;
  totalIFlows: number;
}

export interface SearchOptions {
  maxResults?: number;
  caseSensitive?: boolean;
}

const SENSITIVE_KEY_RE =
  /(?:pass(?:word|phrase)?|secret|private[_\s-]?key|api[_\s-]?key|access[_\s-]?token|auth[_\s-]?token|client[_\s-]?secret|credential)/i;
const URL_CREDENTIALS_RE = /([a-z][a-z0-9+.-]*:\/\/[^:\s/@]+:)([^@\s/]+)(@)/gi;
const QUERY_SECRET_RE =
  /([?&](?:password|passwd|pwd|secret|token|apikey|api_key|client_secret)=)([^&#\s"']+)/gi;

export function isSensitiveKeyName(key: string): boolean {
  return SENSITIVE_KEY_RE.test(key || '');
}

export function redactSensitiveText(text: string): string {
  if (!text) return text;
  return text
    .replace(URL_CREDENTIALS_RE, '$1[REDACTED]$3')
    .replace(QUERY_SECRET_RE, '$1[REDACTED]');
}

export class DeepSearchEngine {
  private iflows: Map<
    string,
    {
      bundle: IFlowBundle;
      summary: ParsedIflwSummary;
    }
  > = new Map();

  // Inverted index: key is normalized endpoint (e.g. lowercase trimmed)
  private endpointIndex: Map<string, WhereUsedResult> = new Map();

  /**
   * Resolves the role of an integration channel based on adapter type and direction.
   */
  public static determineRole(componentType: string, direction: string): ChannelRole {
    const comp = componentType.toLowerCase();
    const dir = direction.toLowerCase();

    if (comp === 'processdirect') {
      if (dir === 'sender') return 'Provider';
      if (dir === 'receiver') return 'Consumer';
    } else if (comp === 'jms') {
      if (dir === 'receiver') return 'Producer';
      if (dir === 'sender') return 'Consumer';
    } else {
      if (dir === 'sender') return 'Provider';
      if (dir === 'receiver') return 'Consumer';
    }

    return 'Unknown';
  }

  /**
   * Normalizes an endpoint or queue string for index lookups.
   */
  public static normalizeEndpoint(endpoint: string): string {
    return endpoint ? endpoint.trim().toLowerCase() : '';
  }

  /**
   * Indexes a single IFlow bundle. Overwrites previous index entries for the same IFlow ID.
   */
  public indexIFlow(bundle: IFlowBundle): void;
  public indexIFlow(id: string, xmlContent: string, options?: Partial<Omit<IFlowBundle, 'id' | 'xmlContent'>>): void;
  public indexIFlow(
    bundleOrId: IFlowBundle | string,
    xmlContent?: string,
    options?: Partial<Omit<IFlowBundle, 'id' | 'xmlContent'>>
  ): void {
    let bundle: IFlowBundle;

    if (typeof bundleOrId === 'string') {
      bundle = {
        id: bundleOrId,
        xmlContent: xmlContent || '',
        name: options?.name,
        packageId: options?.packageId,
        version: options?.version,
        files: options?.files,
      };
    } else {
      bundle = bundleOrId;
    }

    if (!bundle || !bundle.id) {
      logger.warn('[DeepSearchEngine] Attempted to index invalid bundle without an ID.');
      return;
    }

    // Remove existing bundle if re-indexing
    if (this.iflows.has(bundle.id)) {
      this.removeIFlow(bundle.id);
    }

    const summary = IflwParser.parse(bundle.xmlContent);
    this.iflows.set(bundle.id, { bundle, summary });

    // Index channels into the inverted index
    for (const channel of summary.channels) {
      const endpoint = channel.endpoint ? channel.endpoint.trim() : '';
      if (!endpoint) continue;

      const normKey = DeepSearchEngine.normalizeEndpoint(endpoint);
      const role = DeepSearchEngine.determineRole(channel.componentType, channel.direction);

      let epType: EndpointType = 'Other';
      if (channel.componentType.toLowerCase() === 'processdirect') {
        epType = 'ProcessDirect';
      } else if (channel.componentType.toLowerCase() === 'jms') {
        epType = 'JMS';
      }

      let existing = this.endpointIndex.get(normKey);
      if (!existing) {
        existing = {
          endpoint,
          type: epType,
          providers: [],
          consumers: [],
          matches: [],
          allMatches: [],
        };
        this.endpointIndex.set(normKey, existing);
      }

      // If existing type was Other and this channel specifies ProcessDirect or JMS, upgrade type
      if (existing.type === 'Other' && epType !== 'Other') {
        existing.type = epType;
      }

      const match: WhereUsedMatch = {
        iflowId: bundle.id,
        iflowName: bundle.name,
        packageId: bundle.packageId,
        channelId: channel.id,
        channelName: channel.name,
        componentType: channel.componentType,
        direction: channel.direction,
        endpoint,
        isDynamic: channel.isDynamic,
        role,
      };

      existing.matches.push(match);
      existing.allMatches.push(match);

      if (role === 'Provider' || role === 'Producer') {
        existing.providers.push(match);
      } else if (role === 'Consumer') {
        existing.consumers.push(match);
      }
    }
  }

  /**
   * Indexes a collection of IFlow bundles.
   */
  public indexIFlows(bundles: IFlowBundle[]): void {
    if (!Array.isArray(bundles)) return;
    for (const bundle of bundles) {
      this.indexIFlow(bundle);
    }
  }

  /**
   * Removes an IFlow and all its associated matches from the inverted index.
   */
  public removeIFlow(iflowId: string): boolean {
    if (!this.iflows.has(iflowId)) {
      return false;
    }

    this.iflows.delete(iflowId);

    // Prune references in the endpoint index
    for (const [key, entry] of Array.from(this.endpointIndex.entries())) {
      entry.matches = entry.matches.filter((m) => m.iflowId !== iflowId);
      entry.allMatches = entry.matches;
      entry.providers = entry.providers.filter((m) => m.iflowId !== iflowId);
      entry.consumers = entry.consumers.filter((m) => m.iflowId !== iflowId);

      // If no flows reference this endpoint anymore, clean up key
      if (entry.matches.length === 0) {
        this.endpointIndex.delete(key);
      }
    }

    return true;
  }

  /**
   * Clears the entire index.
   */
  public clear(): void {
    this.iflows.clear();
    this.endpointIndex.clear();
  }

  /**
   * Returns all indexed IFlow bundles.
   */
  public getIndexedIFlows(): IFlowBundle[] {
    return Array.from(this.iflows.values()).map((v) => v.bundle);
  }

  /**
   * Returns a specific indexed IFlow by ID.
   */
  public getIFlow(id: string): IFlowBundle | undefined {
    return this.iflows.get(id)?.bundle;
  }

  /**
   * Checks whether an IFlow is currently indexed.
   */
  public hasIFlow(id: string): boolean {
    return this.iflows.has(id);
  }

  /**
   * Number of currently indexed IFlows.
   */
  public getIFlowCount(): number {
    return this.iflows.size;
  }

  /**
   * Returns all unique endpoint names currently in the index.
   */
  public getAllEndpoints(): string[] {
    return Array.from(this.endpointIndex.values()).map((e) => e.endpoint);
  }

  /**
   * Queries the Where-Used inverted index for a given endpoint, queue name, or partial search term.
   * Ranks exact matches first, then prefix matches, followed by substring matches.
   */
  public searchWhereUsed(endpointOrName: string): WhereUsedResult[] {
    if (!endpointOrName || typeof endpointOrName !== 'string') {
      return [];
    }

    const query = endpointOrName.trim();
    if (!query) {
      return [];
    }

    const queryNorm = query.toLowerCase();
    const stripLeadingSlash = (s: string) => s.replace(/^\/+/, '');
    const queryStripped = stripLeadingSlash(queryNorm);

    const exactMatches: WhereUsedResult[] = [];
    const prefixMatches: WhereUsedResult[] = [];
    const substringMatches: WhereUsedResult[] = [];
    const metaMatches: WhereUsedResult[] = [];

    for (const entry of this.endpointIndex.values()) {
      const epNorm = entry.endpoint.toLowerCase();
      const epStripped = stripLeadingSlash(epNorm);

      if (epNorm === queryNorm || (queryStripped && epStripped === queryStripped)) {
        exactMatches.push(entry);
      } else if (epNorm.startsWith(queryNorm) || (queryStripped && epStripped.startsWith(queryStripped))) {
        prefixMatches.push(entry);
      } else if (epNorm.includes(queryNorm) || (queryStripped && epStripped.includes(queryStripped))) {
        substringMatches.push(entry);
      } else {
        // Check if any channel name or IFlow ID matches
        const matchesQuery = entry.matches.some(
          (m) =>
            m.iflowId.toLowerCase().includes(queryNorm) ||
            m.channelName.toLowerCase().includes(queryNorm) ||
            (m.iflowName && m.iflowName.toLowerCase().includes(queryNorm))
        );
        if (matchesQuery) {
          metaMatches.push(entry);
        }
      }
    }

    // Clone results to ensure caller cannot mutate internal index
    const cloneResult = (item: WhereUsedResult): WhereUsedResult => ({
      endpoint: item.endpoint,
      type: item.type,
      providers: [...item.providers],
      consumers: [...item.consumers],
      matches: [...item.matches],
      allMatches: [...item.allMatches],
    });

    return [...exactMatches, ...prefixMatches, ...substringMatches, ...metaMatches].map(cloneResult);
  }

  /**
   * Executes a full-text search across all indexed IFlow XML content,
   * channels, properties, script references, and supplementary files.
   */
  public searchFullText(query: string | RegExp, options: SearchOptions = {}): SearchMatch[] {
    const maxResults = options.maxResults ?? 500;
    const caseSensitive = options.caseSensitive ?? false;
    const results: SearchMatch[] = [];

    if (!query) {
      return results;
    }

    if (typeof query === 'string' && !query.trim()) {
      return results;
    }

    if (query instanceof RegExp && (!query.source || query.source === '(?:)' || query.source === '')) {
      return results;
    }

    // Build regex matcher
    let regex: RegExp;
    if (query instanceof RegExp) {
      // Re-create regex to ensure 'g' flag behavior does not preserve lastIndex across calls
      const flags = Array.from(new Set((query.flags + 'g').split(''))).join('');
      regex = new RegExp(query.source, flags);
    } else {
      const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      regex = new RegExp(escaped, caseSensitive ? 'g' : 'gi');
    }

    const testString = (str: string): boolean => {
      if (!str) return false;
      regex.lastIndex = 0;
      return regex.test(str);
    };

    const extractSnippet = (line: string, matchIndex: number, matchLength: number): string => {
      const padding = 40;
      const start = Math.max(0, matchIndex - padding);
      const end = Math.min(line.length, matchIndex + matchLength + padding);
      let snippet = line.substring(start, end).trim();
      if (start > 0) snippet = '...' + snippet;
      if (end < line.length) snippet = snippet + '...';
      return redactSensitiveText(snippet);
    };

    for (const { bundle, summary } of this.iflows.values()) {
      if (results.length >= maxResults) break;

      // 1. Search in XML lines
      if (bundle.xmlContent) {
        const lines = bundle.xmlContent.split(/\r?\n/);
        for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
          if (results.length >= maxResults) break;

          const line = lines[lineIdx]!;
          regex.lastIndex = 0;
          let match: RegExpExecArray | null;

          while ((match = regex.exec(line)) !== null) {
            results.push({
              iflowId: bundle.id,
              iflowName: bundle.name,
              packageId: bundle.packageId,
              matchedIn: 'xml',
              snippet: extractSnippet(line, match.index, match[0].length),
              line: lineIdx + 1,
              column: match.index + 1,
              fileName: `${bundle.id}.iflw`,
            });

            if (results.length >= maxResults) break;
            if (match[0].length === 0) {
              regex.lastIndex++;
            }
          }
        }
      }

      // 2. Search in Channel definitions & properties
      for (const ch of summary.channels) {
        if (results.length >= maxResults) break;

        if (testString(ch.name) || testString(ch.endpoint) || testString(ch.componentType)) {
          results.push({
            iflowId: bundle.id,
            iflowName: bundle.name,
            packageId: bundle.packageId,
            matchedIn: 'channel',
            channelName: ch.name,
            snippet: `Channel [${ch.name}] type: ${ch.componentType}, endpoint: ${redactSensitiveText(ch.endpoint)}`,
            details: { channelId: ch.id, direction: ch.direction },
          });
        }

        // Properties
        for (const [key, val] of Object.entries(ch.properties)) {
          if (results.length >= maxResults) break;
          if (testString(key) || testString(val)) {
            const safeVal = isSensitiveKeyName(key) ? '[REDACTED]' : redactSensitiveText(val);
            results.push({
              iflowId: bundle.id,
              iflowName: bundle.name,
              packageId: bundle.packageId,
              matchedIn: 'property',
              channelName: ch.name,
              propertyName: key,
              snippet: `Property in [${ch.name}]: ${key} = ${safeVal}`,
              details: { key, value: safeVal },
            });
          }
        }
      }

      // 3. Search in Script references
      for (const sc of summary.scripts) {
        if (results.length >= maxResults) break;

        if (testString(sc.fileName) || (sc.functionName && testString(sc.functionName))) {
          results.push({
            iflowId: bundle.id,
            iflowName: bundle.name,
            packageId: bundle.packageId,
            matchedIn: 'script',
            fileName: sc.fileName,
            snippet: `Script reference: ${sc.fileName}${sc.functionName ? ` -> ${sc.functionName}` : ''}`,
            details: { stepId: sc.stepId, functionName: sc.functionName },
          });
        }
      }

      // 4. Search in supplementary files (e.g. Groovy / JS scripts)
      if (bundle.files && Array.isArray(bundle.files)) {
        for (const file of bundle.files) {
          if (results.length >= maxResults) break;

          if (testString(file.path)) {
            results.push({
              iflowId: bundle.id,
              iflowName: bundle.name,
              packageId: bundle.packageId,
              matchedIn: 'file',
              fileName: file.path,
              snippet: `File path: ${file.path}`,
            });
          }

          if (file.content) {
            const fileLines = file.content.split(/\r?\n/);
            for (let fLineIdx = 0; fLineIdx < fileLines.length; fLineIdx++) {
              if (results.length >= maxResults) break;

              const fLine = fileLines[fLineIdx]!;
              regex.lastIndex = 0;
              let fileMatch: RegExpExecArray | null;

              while ((fileMatch = regex.exec(fLine)) !== null) {
                results.push({
                  iflowId: bundle.id,
                  iflowName: bundle.name,
                  packageId: bundle.packageId,
                  matchedIn: 'file',
                  fileName: file.path,
                  snippet: extractSnippet(fLine, fileMatch.index, fileMatch[0].length),
                  line: fLineIdx + 1,
                  column: fileMatch.index + 1,
                });

                if (results.length >= maxResults) break;
                if (fileMatch[0].length === 0) {
                  regex.lastIndex++;
                }
              }
            }
          }
        }
      }
    }

    return results;
  }

  /**
   * Generates a high-level summary of all indexed endpoints and queues.
   */
  public getWhereUsedSummary(): WhereUsedSummary {
    let processDirectCount = 0;
    let jmsQueueCount = 0;
    let dynamicCount = 0;

    for (const entry of this.endpointIndex.values()) {
      if (entry.type === 'ProcessDirect') processDirectCount++;
      if (entry.type === 'JMS') jmsQueueCount++;
      if (entry.matches.some((m) => m.isDynamic)) dynamicCount++;
    }

    return {
      totalEndpoints: this.endpointIndex.size,
      processDirectCount,
      jmsQueueCount,
      dynamicCount,
      totalIFlows: this.iflows.size,
    };
  }
}

/**
 * Shared singleton instance for in-extension usage.
 */
export const deepSearchEngine = new DeepSearchEngine();
