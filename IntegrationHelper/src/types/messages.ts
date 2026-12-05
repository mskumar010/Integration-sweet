/**
 * Typed messaging contracts for Integration Sweet.
 * Covers Content Script (Isolated World) <-> Main-World Bridge (MAIN World)
 * and internal extension message passing.
 */

export interface BridgeMessage<T = unknown> {
  source: 'integration-helper-content' | 'integration-helper-page';
  nonce: string;
  action: string;
  payload?: T;
}

export interface ExtensionMessage<T = unknown> {
  type: string;
  payload?: T;
}

export interface ThemeInfo {
  isDark: boolean;
  themeName?: string;
  customVars?: Record<string, string>;
}
