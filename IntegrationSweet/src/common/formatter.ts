/**
 * Lossless pretty printer for XML and JSON payloads.
 * Operates on token streams without AST parsing round-trips,
 * preserving CDATA, comments, big numbers, and key order.
 */

export type PayloadType = 'xml' | 'json' | 'sql' | 'text';

export interface PrettifyResult {
  text: string;
  type: PayloadType;
  changed: boolean;
}

interface XmlToken {
  type: 'text' | 'comment' | 'cdata' | 'pi' | 'doctype' | 'open' | 'close' | 'selfclose';
  value: string;
}

/**
 * Detects the payload type from initial characters and content heuristics.
 */
export function detectPayloadType(input: unknown): PayloadType {
  const trimmed = String(input ?? '').trim();
  if (trimmed.startsWith('<')) {
    return 'xml';
  }
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    return 'json';
  }
  const sqlOccurrence = trimmed
    .substring(0, 100)
    .toLowerCase()
    .match(/select|from|where|update|insert|upsert|create table|union|join|values|group by/gm)?.length;

  if (
    (sqlOccurrence && sqlOccurrence >= 2) ||
    (trimmed.startsWith('--') && sqlOccurrence && sqlOccurrence >= 1) ||
    trimmed.startsWith('--sql')
  ) {
    return 'sql';
  }
  return 'text';
}

/**
 * Splits XML source into markup and text tokens.
 */
export function tokenizeXml(source: string): XmlToken[] {
  const tokens: XmlToken[] = [];
  const length = source.length;
  let index = 0;

  const push = (type: XmlToken['type'], value: string): void => {
    tokens.push({ type, value });
  };

  const until = (terminator: string, from: number): number => {
    const end = source.indexOf(terminator, from);
    return end === -1 ? length : end + terminator.length;
  };

  while (index < length) {
    if (source[index] !== '<') {
      const end = source.indexOf('<', index);
      const stop = end === -1 ? length : end;
      push('text', source.slice(index, stop));
      index = stop;
      continue;
    }

    let end: number;
    if (source.startsWith('<!--', index)) {
      end = until('-->', index + 4);
      push('comment', source.slice(index, end));
    } else if (source.startsWith('<![CDATA[', index)) {
      end = until(']]>', index + 9);
      push('cdata', source.slice(index, end));
    } else if (source.startsWith('<?', index)) {
      end = until('?>', index + 2);
      push('pi', source.slice(index, end));
    } else if (source.startsWith('<!', index)) {
      // Doctype with potential internal subset
      let depth = 0;
      end = index + 2;
      while (end < length) {
        const char = source[end];
        if (char === '[') depth++;
        else if (char === ']') depth--;
        else if (char === '>' && depth <= 0) break;
        end++;
      }
      end = Math.min(end + 1, length);
      push('doctype', source.slice(index, end));
    } else {
      // Regular tag with potential quoted attributes containing '>'
      let quote: string | null = null;
      end = index + 1;
      while (end < length) {
        const char = source[end];
        if (quote) {
          if (char === quote) quote = null;
        } else if (char === '"' || char === "'") {
          quote = char;
        } else if (char === '>') {
          break;
        } else if (char === '<') {
          // Guard against broken markup
          end--;
          break;
        }
        end++;
      }
      end = Math.min(end + 1, length);
      const value = source.slice(index, end);
      if (value.startsWith('</')) {
        push('close', value);
      } else if (/\/\s*>$/.test(value)) {
        push('selfclose', value);
      } else {
        push('open', value);
      }
    }
    index = end;
  }

  return tokens;
}

/**
 * Formats XML with consistent indentation without altering inner CDATA or attributes.
 */
export function formatXml(source: string, indentSize = 2): string {
  try {
    const tokens = tokenizeXml(String(source ?? ''));
    const unit = ' '.repeat(indentSize > 0 ? indentSize : 2);
    const lines: string[] = [];
    let level = 0;

    const indent = (): string => unit.repeat(Math.max(level, 0));
    const isBlank = (token: XmlToken | undefined): boolean =>
      Boolean(token && token.type === 'text' && token.value.trim() === '');

    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i];
      if (!token) continue;

      switch (token.type) {
        case 'text': {
          if (isBlank(token)) break;
          lines.push(indent() + token.value.trim());
          break;
        }
        case 'open': {
          // Check if it's a single-line tag: <tag>text</tag> or <tag><![CDATA[...]]></tag>
          let j = i + 1;
          let inline = '';
          while (j < tokens.length && (tokens[j]?.type === 'text' || tokens[j]?.type === 'cdata')) {
            inline += tokens[j]?.value ?? '';
            j++;
          }
          const nextToken = tokens[j];
          if (nextToken && nextToken.type === 'close') {
            const hasCdata = inline.includes('<![CDATA[');
            const content = inline.trim() === '' && !hasCdata ? '' : inline;
            lines.push(indent() + token.value + content + nextToken.value);
            i = j;
            break;
          }
          lines.push(indent() + token.value);
          level++;
          break;
        }
        case 'close': {
          level--;
          lines.push(indent() + token.value);
          break;
        }
        default: {
          lines.push(indent() + token.value);
        }
      }
    }

    return lines.join('\n');
  } catch {
    return String(source ?? '');
  }
}

/**
 * Formats JSON with consistent indentation without JSON.parse roundtrip precision loss.
 */
export function formatJson(source: string, indentSize = 2): string {
  try {
    const text = String(source ?? '').trim();
    if (!text) return '';

    const unit = ' '.repeat(indentSize > 0 ? indentSize : 2);
    let out = '';
    let level = 0;
    let inString = false;

    const newline = (): string => '\n' + unit.repeat(Math.max(level, 0));
    const nextSignificant = (from: number): string => {
      for (let k = from; k < text.length; k++) {
        const char = text[k];
        if (char && !/\s/.test(char)) return char;
      }
      return '';
    };

    for (let i = 0; i < text.length; i++) {
      const char = text[i];
      if (!char) continue;

      if (inString) {
        out += char;
        if (char === '\\') {
          out += text[++i] ?? '';
        } else if (char === '"') {
          inString = false;
        }
        continue;
      }

      switch (char) {
        case '"':
          inString = true;
          out += char;
          break;
        case '{':
        case '[': {
          const closing = char === '{' ? '}' : ']';
          if (nextSignificant(i + 1) === closing) {
            out += char + closing;
            i = text.indexOf(closing, i + 1);
          } else {
            level++;
            out += char + newline();
          }
          break;
        }
        case '}':
        case ']':
          level--;
          out += newline() + char;
          break;
        case ',':
          out += ',' + newline();
          break;
        case ':':
          out += ': ';
          break;
        default:
          if (!/\s/.test(char)) out += char;
      }
    }

    return out;
  } catch {
    return String(source ?? '');
  }
}

/**
 * Prettifies an input payload safely. Never throws on invalid syntax.
 */
export function prettifyPayload(input: unknown, indentSize = 2): PrettifyResult {
  const source = String(input ?? '');
  const type = detectPayloadType(source);
  let text = source;

  try {
    if (type === 'xml') {
      text = formatXml(source.trim(), indentSize);
    } else if (type === 'json') {
      text = formatJson(source.trim(), indentSize);
    }
  } catch {
    text = source;
  }

  return {
    text,
    type,
    changed: text !== source,
  };
}
