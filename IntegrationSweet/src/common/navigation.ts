/**
 * Integration Sweet Navigation Manager.
 * Generates structured SAP Integration Suite navigation targets and deep links
 * for Monitor Message Processing, Manage Integration Content, and Package Design.
 * Provides a clean dispatch abstraction supporting tab opening and future modal display.
 */

import { encodeMonitorFilter, buildPackagePath } from './jumpTargets';

export type NavigationTargetType =
  | 'MONITOR_MESSAGES'
  | 'MANAGE_CONTENT'
  | 'PACKAGE_DESIGN'
  | 'GENERIC';

export interface MonitorMessagesOptions {
  artifactId: string;
  urlExtension?: string;
  packageId?: string;
  status?: string;
  type?: string;
  time?: string;
  runtimeLocationId?: string;
}

export interface ManageContentOptions {
  artifactId: string;
  urlExtension?: string;
}

export interface PackageDesignOptions {
  packageId: string;
  urlExtension?: string;
  section?: string;
}

export interface NavigationTarget {
  type: NavigationTargetType;
  title: string;
  url: string;
  openInNewTab(targetUrl?: string): Window | null;
  openInModal?(targetUrl?: string): void;
}

export type ModalNavigationHandler = (targetUrl: string, target?: NavigationTarget) => void;

/**
 * Normalizes URL extension ensuring trailing slash and no leading slashes.
 * e.g. "itspaces" -> "itspaces/", "itspaces/" -> "itspaces/", "" -> ""
 */
export function normalizeUrlExtension(ext?: string): string {
  if (!ext) return '';
  const cleaned = ext.trim().replace(/^\/+/, '');
  if (cleaned && !cleaned.endsWith('/')) {
    return `${cleaned}/`;
  }
  return cleaned;
}

const SAVE_BUTTON_TITLES = new Set(['save', 'speichern']);
const EDIT_BUTTON_TITLES = new Set(['edit', 'bearbeiten']);

/** Extracts SAP CPI shell area ("design", "monitoring", ...) from a pathname. */
export function getShellArea(pathname: string): string {
  return pathname.match(/^(?:\/itspaces)?\/shell\/([^/?]+)/)?.[1] || '';
}

function isButtonVisible(btn: HTMLElement, hasLayout: boolean): boolean {
  if (btn.hidden || btn.style.display === 'none' || btn.getAttribute('aria-hidden') === 'true') {
    return false;
  }
  if (hasLayout) {
    return btn.offsetParent !== null;
  }
  return true;
}

/**
 * Matches CPI Helper's edit-mode guard:
 * An open non-Package artifact editor is in edit mode if Save/Speichern is visible
 * and Edit/Bearbeiten is not visible (English & German UI), or URL contains edit=true.
 */
export function isEditorInEditMode(opts: {
  activeArtifactId?: string | null;
  activeArtifactType?: string;
  href?: string;
  doc?: Document;
}): boolean {
  const doc = opts.doc ?? (typeof document !== 'undefined' ? document : undefined);
  const href = opts.href ?? (typeof window !== 'undefined' ? window.location.href : '');

  if (href.includes('?edit=true') || href.includes('#edit=true')) {
    return true;
  }
  if (!opts.activeArtifactId || opts.activeArtifactType === 'Package' || !doc) {
    return false;
  }

  const bodyRect = doc.body?.getBoundingClientRect?.();
  const hasLayout = Boolean(bodyRect && bodyRect.width > 0);
  const buttons = Array.from(doc.querySelectorAll('button'));
  const visibleTitles = buttons
    .filter((btn) => isButtonVisible(btn, hasLayout))
    .map((btn) => String(btn.title || btn.textContent || '').trim().toLowerCase())
    .filter(Boolean);

  return (
    visibleTitles.some((t) => SAVE_BUTTON_TITLES.has(t)) &&
    !visibleTitles.some((t) => EDIT_BUTTON_TITLES.has(t))
  );
}

/**
 * Performs CPI-Helper-equivalent SPA navigation:
 * - Modifier clicks open in a new tab safely.
 * - Blocks in-tab navigation during active artifact Edit Mode.
 * - Uses history.pushState + PopStateEvent within the same SAP /shell/<area>/
 *   and falls back to location.assign across shell areas or origins.
 */
export function performSpaNavigation(
  targetUrl: string,
  opts: {
    activeArtifactId?: string | null;
    activeArtifactType?: string;
    event?: MouseEvent;
    onEditBlocked?: () => void;
    doc?: Document;
  } = {}
): 'new-tab' | 'blocked-edit' | 'pushstate' | 'reload' | 'noop' {
  if (!targetUrl || typeof window === 'undefined') return 'noop';

  const ev = opts.event;
  if (ev && (ev.button > 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey)) {
    ev.preventDefault();
    window.open(targetUrl, '_blank', 'noopener,noreferrer');
    return 'new-tab';
  }

  if (
    isEditorInEditMode({
      activeArtifactId: opts.activeArtifactId,
      activeArtifactType: opts.activeArtifactType,
      doc: opts.doc,
    })
  ) {
    ev?.preventDefault();
    opts.onEditBlocked?.();
    return 'blocked-edit';
  }

  const current = new URL(window.location.href);
  const target = new URL(targetUrl, current.href);
  if (target.origin !== current.origin || getShellArea(target.pathname) !== getShellArea(current.pathname)) {
    window.location.assign(target.href);
    return 'reload';
  }

  if (target.href !== current.href) {
    window.history.pushState({}, '', `${target.pathname}${target.search}${target.hash}`);
    window.dispatchEvent(new PopStateEvent('popstate', { state: {} }));
    return 'pushstate';
  }

  return 'noop';
}

export class NavigationManager {
  private modalHandler: ModalNavigationHandler | null = null;

  /**
   * Registers a modal navigation handler for in-modal display.
   */
  public registerModalHandler(handler: ModalNavigationHandler | null): void {
    this.modalHandler = handler;
  }

  public getModalHandler(): ModalNavigationHandler | null {
    return this.modalHandler;
  }

  /**
   * Opens the target URL in a new browser tab.
   */
  public openInNewTab(targetUrl: string): Window | null {
    if (!targetUrl) return null;
    if (typeof window !== 'undefined' && window.open) {
      return window.open(targetUrl, '_blank', 'noopener,noreferrer');
    }
    return null;
  }

  /**
   * Opens or triggers modal navigation. If a modal handler is registered,
   * invokes it. Otherwise dispatches a custom event 'ih-open-modal-navigation'
   * on the window as a clean decoupling hook for future modal implementations.
   */
  public openInModal(targetUrl: string, target?: NavigationTarget): void {
    if (!targetUrl) return;
    if (this.modalHandler) {
      this.modalHandler(targetUrl, target);
      return;
    }

    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('ih-open-modal-navigation', {
          detail: { url: targetUrl, target },
        })
      );
    }
  }

  /**
   * Builds the Monitor Message Processing deep link for the specified artifact.
   * Pattern: /${urlExtension}shell/monitoring/Messages/${encodeURIComponent(JSON.stringify(filter))}
   */
  public buildMonitorMessagesUrl(options: MonitorMessagesOptions): string {
    const {
      artifactId,
      urlExtension = '',
      packageId = 'ALL',
      status = 'ALL',
      type = 'ALL',
      time = 'PASTHOUR',
      runtimeLocationId,
    } = options;

    const ext = normalizeUrlExtension(urlExtension);
    const filterPayload: Record<string, unknown> = {
      status,
      packageId,
      artifactIds: [artifactId],
      type,
      time,
    };

    const encoded = encodeMonitorFilter(runtimeLocationId, filterPayload);
    return `/${ext}shell/monitoring/Messages/${encoded}`;
  }

  /**
   * Builds the Manage Integration Content deep link for the specified artifact.
   * Pattern: /${urlExtension}shell/monitoring/Artifacts/${encodeURIComponent(JSON.stringify({ artifact: artifactId }))}
   */
  public buildManageContentUrl(options: ManageContentOptions): string {
    const { artifactId, urlExtension = '' } = options;
    const ext = normalizeUrlExtension(urlExtension);
    const encoded = encodeMonitorFilter(undefined, { artifact: artifactId });
    return `/${ext}shell/monitoring/Artifacts/${encoded}`;
  }

  /**
   * Builds the Package Design deep link.
   * Pattern: /${urlExtension}shell/design/contentpackage/${encodeURIComponent(packageId)}?section=ARTIFACTS
   */
  public buildPackageDesignUrl(options: PackageDesignOptions): string {
    const { packageId, urlExtension = '', section = 'ARTIFACTS' } = options;
    const ext = normalizeUrlExtension(urlExtension);
    const base = buildPackagePath(packageId).split('?')[0]!;
    const query = section ? `?section=${encodeURIComponent(section)}` : '';
    return `/${ext}${base.replace(/^\/+/, '')}${query}`;
  }

  /**
   * Creates a Monitor Messages NavigationTarget.
   */
  public createMonitorMessagesTarget(options: MonitorMessagesOptions): NavigationTarget {
    const url = this.buildMonitorMessagesUrl(options);
    return {
      type: 'MONITOR_MESSAGES',
      title: `Monitor Message Processing (${options.artifactId})`,
      url,
      openInNewTab: (customUrl?: string) => this.openInNewTab(customUrl || url),
      openInModal: (customUrl?: string) => this.openInModal(customUrl || url, this.createMonitorMessagesTarget(options)),
    };
  }

  /**
   * Creates a Manage Integration Content NavigationTarget.
   */
  public createManageContentTarget(options: ManageContentOptions): NavigationTarget {
    const url = this.buildManageContentUrl(options);
    return {
      type: 'MANAGE_CONTENT',
      title: `Manage Integration Content (${options.artifactId})`,
      url,
      openInNewTab: (customUrl?: string) => this.openInNewTab(customUrl || url),
      openInModal: (customUrl?: string) => this.openInModal(customUrl || url, this.createManageContentTarget(options)),
    };
  }

  /**
   * Creates a Package Design NavigationTarget.
   */
  public createPackageDesignTarget(options: PackageDesignOptions): NavigationTarget {
    const url = this.buildPackageDesignUrl(options);
    return {
      type: 'PACKAGE_DESIGN',
      title: `Package Design (${options.packageId})`,
      url,
      openInNewTab: (customUrl?: string) => this.openInNewTab(customUrl || url),
      openInModal: (customUrl?: string) => this.openInModal(customUrl || url, this.createPackageDesignTarget(options)),
    };
  }

  /**
   * Creates a generic NavigationTarget.
   */
  public createGenericTarget(title: string, url: string): NavigationTarget {
    return {
      type: 'GENERIC',
      title,
      url,
      openInNewTab: (customUrl?: string) => this.openInNewTab(customUrl || url),
      openInModal: (customUrl?: string) => this.openInModal(customUrl || url),
    };
  }
}

export const navigationManager = new NavigationManager();
