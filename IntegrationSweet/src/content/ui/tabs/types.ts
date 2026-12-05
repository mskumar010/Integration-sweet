/**
 * Shared context interface for modular Integration Sweet drawer tabs.
 */

import type { TenantContext } from '../../cpi/tenant';

export type DrawerTabId =
  | 'messages'
  | 'info'
  | 'runtime'
  | 'recent'
  | 'keystore'
  | 'search'
  | 'fixes'
  | 'settings';

export interface DrawerTabContext {
  getTenantContext: () => TenantContext;
  getTheme: () => 'light' | 'dark';
  setTheme: (theme: 'light' | 'dark') => void;
  navigateInApp: (url: string, event?: MouseEvent) => void;
  showToast: (message: string, title?: string, type?: 'info' | 'success' | 'warning' | 'error') => void;
  showPopup: (content: Node | string, title: string, opts?: { fullscreen?: boolean }) => void;
  onRuntimeChanged: () => Promise<void> | void;
  onThemeChanged: (theme: 'light' | 'dark') => void;
  onPluginsChanged: () => Promise<void> | void;
}
