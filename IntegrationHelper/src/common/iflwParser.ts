/**
 * BPMN .iflw XML Parser for SAP Cloud Integration.
 * Parses raw .iflw XML strings using the browser's native DOMParser (text/xml).
 * Extracts receiver/sender integration channels, endpoints, script references,
 * and identifies dynamic runtime expressions (e.g. ${header.targetAddress}).
 * Zero runtime dependencies, 100% pure functional logic.
 */

export interface ParsedChannel {
  id: string;
  name: string;
  componentType: string;
  direction: 'Sender' | 'Receiver' | 'Unknown';
  endpoint: string;
  isDynamic: boolean;
  properties: Record<string, string>;
}

export interface ParsedScript {
  fileName: string;
  functionName?: string;
  stepId: string;
}

export interface ParsedIflwSummary {
  channels: ParsedChannel[];
  scripts: ParsedScript[];
  processDirectEndpoints: Array<{ address: string; isDynamic: boolean; direction: string }>;
  jmsQueues: Array<{ queueName: string; isDynamic: boolean; direction: string }>;
}

export class IflwParser {
  /**
   * Parses an .iflw XML string and returns extracted channels, endpoints, and scripts.
   */
  public static parse(xmlContent: string): ParsedIflwSummary {
    const summary: ParsedIflwSummary = {
      channels: [],
      scripts: [],
      processDirectEndpoints: [],
      jmsQueues: [],
    };

    if (!xmlContent || typeof xmlContent !== 'string' || !xmlContent.trim()) {
      return summary;
    }

    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(xmlContent, 'text/xml');

      const parserError = doc.querySelector('parsererror');
      if (parserError) {
        return summary;
      }

      const allElements = Array.from(doc.getElementsByTagName('*'));

      // Helper to find elements by localName or tagName suffix
      const getElementsByName = (name: string, root: Document | Element = doc): Element[] => {
        const rootElements = root === doc ? allElements : Array.from(root.getElementsByTagName('*'));
        return rootElements.filter((el) => el.localName === name || el.tagName === name || el.tagName.endsWith(`:${name}`));
      };

      // 1. Extract Message Flows (Channels)
      const messageFlows = getElementsByName('messageFlow');
      for (const flow of messageFlows) {
        const id = flow.getAttribute('id') || '';
        const name = flow.getAttribute('name') || '';

        // Extract ifl:property tags within extensionElements
        const props: Record<string, string> = {};
        const propertyNodes = getElementsByName('property', flow);
        for (const p of propertyNodes) {
          const k = p.getAttribute('key');
          const v = p.getAttribute('value');
          if (k) {
            props[k] = v || '';
          }
        }

        const componentType = props['ComponentType'] || props['componentType'] || 'Generic';
        const directionRaw = props['direction'] || '';
        const direction = directionRaw.toLowerCase() === 'sender' ? 'Sender' : (directionRaw.toLowerCase() === 'receiver' ? 'Receiver' : 'Unknown');

        // Resolve primary endpoint address depending on component type
        let endpoint = '';
        if (componentType === 'ProcessDirect') {
          endpoint = props['address'] || '';
        } else if (componentType === 'JMS') {
          endpoint = props['QueueName'] || props['queueName'] || '';
        } else if (componentType === 'HTTP' || componentType === 'HTTPS') {
          endpoint = props['httpAddressWithoutQueryParameters'] || props['address'] || props['url'] || '';
        } else if (componentType === 'SOAP') {
          endpoint = props['address'] || '';
        } else {
          endpoint = props['address'] || props['url'] || props['host'] || '';
        }

        const isDynamic = /\$\{[^}]+\}/.test(endpoint);

        const channel: ParsedChannel = {
          id,
          name,
          componentType,
          direction,
          endpoint,
          isDynamic,
          properties: props,
        };
        summary.channels.push(channel);

        if (componentType === 'ProcessDirect' && endpoint) {
          summary.processDirectEndpoints.push({
            address: endpoint,
            isDynamic,
            direction,
          });
        } else if (componentType === 'JMS' && endpoint) {
          summary.jmsQueues.push({
            queueName: endpoint,
            isDynamic,
            direction,
          });
        }
      }

      // 2. Extract Script References (CallActivity or ServiceTask with Groovy/JS)
      const activities = [
        ...getElementsByName('callActivity'),
        ...getElementsByName('serviceTask'),
      ];

      for (const act of activities) {
        const stepId = act.getAttribute('id') || '';
        const propNodes = getElementsByName('property', act);
        let scriptFile = '';
        let scriptFunc = '';

        for (const p of propNodes) {
          const k = p.getAttribute('key');
          const v = p.getAttribute('value');
          if (k === 'script' || k === 'scriptFile') {
            scriptFile = v || '';
          } else if (k === 'subScript' || k === 'scriptFunction') {
            scriptFunc = v || '';
          }
        }

        if (scriptFile) {
          summary.scripts.push({
            fileName: scriptFile,
            functionName: scriptFunc || undefined,
            stepId,
          });
        }
      }
    } catch {
      // Graceful error handling
    }

    return summary;
  }
}
