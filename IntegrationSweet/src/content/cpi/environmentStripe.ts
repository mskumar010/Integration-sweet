/**
 * Environment Safety Stripe.
 * Injects a non-shifting 3px colored accent stripe onto the SAP Shell header
 * (#shell--toolHeader) based on tenant hostname (Green=DEV, Yellow=QA, Red=PRD).
 * Zero layout shifts.
 */

import { detectEnvironmentTier } from './tenant';
import { logger } from '../../common/logger';

export class EnvironmentStripe {
  private static stripeEl: HTMLElement | null = null;

  public static inject(): void {
    if (this.stripeEl || document.getElementById('ih-env-stripe')) {
      return;
    }

    const { tier, color } = detectEnvironmentTier(window.location.host);

    const stripe = document.createElement('div');
    stripe.id = 'ih-env-stripe';
    stripe.setAttribute('data-env-tier', tier);
    stripe.title = `Integration Sweet: Environment [${tier}] (${window.location.host})`;

    Object.assign(stripe.style, {
      position: 'fixed',
      top: '0px',
      left: '0px',
      right: '0px',
      height: '3px',
      backgroundColor: color,
      zIndex: '10000',
      pointerEvents: 'none',
      boxShadow: `0 1px 4px ${color}80`,
      transition: 'background-color 0.3s ease',
    });

    document.body.appendChild(stripe);
    this.stripeEl = stripe;
    logger.info(`[EnvironmentStripe] Injected 3px stripe for environment [${tier}] (${color}).`);
  }

  public static setColor(color: string, tierLabel?: string): void {
    if (!this.stripeEl && !document.getElementById('ih-env-stripe')) {
      this.inject();
    }
    const target = this.stripeEl || document.getElementById('ih-env-stripe');
    if (!target) return;
    target.style.backgroundColor = color;
    target.style.boxShadow = `0 1px 4px ${color}80`;
    if (tierLabel) {
      target.setAttribute('data-env-tier', tierLabel);
      target.title = `Integration Sweet: Environment [${tierLabel}] (${window.location.host})`;
    }
  }

  public static remove(): void {
    if (this.stripeEl?.parentNode) {
      this.stripeEl.parentNode.removeChild(this.stripeEl);
      this.stripeEl = null;
    }
  }
}
