/**
 * IntegrationHelper Navigation Manager.
 * Generates structured SAP Integration Suite navigation targets and deep links
 * for Monitor Message Processing, Manage Integration Content, and Package Design.
 * Provides a clean dispatch abstraction supporting tab opening and future modal display.
 */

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
  let cleaned = ext.trim().replace(/^\/+/, '');
  if (cleaned && !cleaned.endsWith('/')) {
    cleaned += '/';
  }
  return cleaned;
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

    if (runtimeLocationId) {
      filterPayload['edge'] = { runtimeLocationId };
    }

    const encoded = encodeURIComponent(JSON.stringify(filterPayload));
    return `/${ext}shell/monitoring/Messages/${encoded}`;
  }

  /**
   * Builds the Manage Integration Content deep link for the specified artifact.
   * Pattern: /${urlExtension}shell/monitoring/Artifacts/${encodeURIComponent(JSON.stringify({ artifact: artifactId }))}
   */
  public buildManageContentUrl(options: ManageContentOptions): string {
    const { artifactId, urlExtension = '' } = options;
    const ext = normalizeUrlExtension(urlExtension);
    const encoded = encodeURIComponent(JSON.stringify({ artifact: artifactId }));
    return `/${ext}shell/monitoring/Artifacts/${encoded}`;
  }

  /**
   * Builds the Package Design deep link.
   * Pattern: /${urlExtension}shell/design/contentpackage/${encodeURIComponent(packageId)}?section=ARTIFACTS
   */
  public buildPackageDesignUrl(options: PackageDesignOptions): string {
    const { packageId, urlExtension = '', section = 'ARTIFACTS' } = options;
    const ext = normalizeUrlExtension(urlExtension);
    const query = section ? `?section=${encodeURIComponent(section)}` : '';
    return `/${ext}shell/design/contentpackage/${encodeURIComponent(packageId)}${query}`;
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
