/**
 * Native CPI Helper Plugin Compatibility Contract.
 * Allows CPI Helper plugin definitions (metadataVersion, settings, heartbeat,
 * toolbarButton, messageSidebarButton, messageSidebarContent, scriptButton, etc.)
 * to execute safely inside Integration Sweet without eval or global Fomantic UI pollution.
 */

export type PluginSettingScope = 'browser' | 'tenant' | 'iflow' | null | undefined;

export interface PluginSettingOption {
  value: string;
  label: string;
  default?: boolean;
}

export interface PluginSettingDefinition {
  type: 'checkbox' | 'radio' | 'select' | 'textinput' | 'label' | 'text' | 'button';
  text?: string;
  title?: string;
  placeholder?: string;
  class?: string;
  scope?: PluginSettingScope;
  default?: string | boolean;
  options?: PluginSettingOption[];
  src?: string;
  showWhen?: { key: string; value: string };
  fun?: () => void;
}

export interface PluginIconSpec {
  type: 'icon' | 'text' | 'svg';
  text: string;
  class?: string;
}

export interface PluginHelperContext {
  tenant: string;
  integrationFlowId: string;
  currentArtifactId: string | null;
  currentArtifactType: string | null;
  currentIflowId: string | null;
  currentIflowName?: string | null;
  currentPackageId: string | null;
  urlExtension: string;
  runtimePathExtension: string;
  runtimeLocationId: string;
  cpiPlatform: 'cf' | 'neo';
  functions: {
    popup: (content: Node | string, header: string, options?: { fullscreen?: boolean }) => void;
    toast: (message: string, title?: string, type?: 'info' | 'success' | 'warning' | 'error') => void;
    refreshMessages?: () => void;
  };
}

export type PluginSettingsMap = Record<string, unknown>;

export interface CpiHelperCompatiblePlugin {
  metadataVersion: string;
  id: string;
  name: string;
  version: string;
  author?: string;
  website?: string;
  email?: string;
  description: string;
  defaultActive?: boolean;
  settings: Record<string, PluginSettingDefinition>;
  heartbeat?: (pluginHelper: PluginHelperContext, settings: PluginSettingsMap) => Promise<void> | void;
  toolbarButton?: {
    title: string;
    icon?: PluginIconSpec;
    globalToolbar?: boolean;
    condition?: (pluginHelper: PluginHelperContext) => boolean;
    onClick: (pluginHelper: PluginHelperContext, settings: PluginSettingsMap) => Promise<void> | void;
  };
  messageSidebarButton?: {
    title: string;
    icon: PluginIconSpec;
    condition?: (
      pluginHelper: PluginHelperContext,
      settings: PluginSettingsMap,
      runInfo: Record<string, unknown>
    ) => boolean;
    onClick: (
      pluginHelper: PluginHelperContext,
      settings: PluginSettingsMap,
      runInfo: Record<string, unknown>,
      active: boolean
    ) => Promise<void> | void;
  };
  messageSidebarContent?: {
    title?: string;
    icon?: PluginIconSpec;
    static?: boolean;
    globalToolbar?: boolean;
    condition?: (pluginHelper: PluginHelperContext) => boolean;
    onRender: (
      pluginHelper: PluginHelperContext,
      settings: PluginSettingsMap
    ) => HTMLElement | Node | void | Promise<HTMLElement | Node | void>;
  };
  scriptButton?: {
    title: string;
    icon?: PluginIconSpec;
    condition?: (pluginHelper: PluginHelperContext, settings: PluginSettingsMap) => boolean;
    onClick: (pluginHelper: PluginHelperContext, settings: PluginSettingsMap) => Promise<void> | void;
  };
  scriptCollectionButton?: {
    title: string;
    icon?: PluginIconSpec;
    condition?: (pluginHelper: PluginHelperContext, settings: PluginSettingsMap) => boolean;
    onClick: (pluginHelper: PluginHelperContext, settings: PluginSettingsMap) => Promise<void> | void;
  };
  xsltButton?: {
    title: string;
    icon?: PluginIconSpec;
    condition?: (pluginHelper: PluginHelperContext, settings: PluginSettingsMap) => boolean;
    onClick: (pluginHelper: PluginHelperContext, settings: PluginSettingsMap) => Promise<void> | void;
  };
  messageMappingButton?: {
    title: string;
    icon?: PluginIconSpec;
    condition?: (pluginHelper: PluginHelperContext, settings: PluginSettingsMap) => boolean;
    onClick: (pluginHelper: PluginHelperContext, settings: PluginSettingsMap) => Promise<void> | void;
  };
}
