/**
 * Environment Traffic Light Plugin (CPI Helper compatible).
 * Lets users customize Dev/QA/Prod host matchers & warning stripe colors
 * without any page-layout shifts.
 */

import { EnvironmentStripe } from '../../content/cpi/environmentStripe';
import { detectEnvironmentTier } from '../../content/cpi/tenant';
import type { CpiHelperCompatiblePlugin } from '../types';

export const environmentTrafficLightPlugin: CpiHelperCompatiblePlugin = {
  metadataVersion: '1.0.0',
  id: 'environment-traffic-light',
  name: 'Environment Traffic Light',
  version: '1.0.0',
  author: 'Integration Sweet / CPI Helper',
  description: 'Displays a customizable Dev/QA/Prod safety stripe at the top of SAP Integration Suite.',
  defaultActive: true,
  settings: {
    info: {
      type: 'label',
      text: 'Comma-separated substrings matched against hostname (Prod checked first).',
    },
    prodKeywords: {
      type: 'textinput',
      text: 'Production Keywords',
      placeholder: 'prod, prd, -p., live',
      default: 'prod, prd, -p., live, production',
    },
    qaKeywords: {
      type: 'textinput',
      text: 'QA / Test Keywords',
      placeholder: 'qa, test, tst, uat, stage, pre-prod',
      default: 'qa, test, tst, uat, stage, staging, quality, pre-prod, preprod, -t., -q.',
    },
    devKeywords: {
      type: 'textinput',
      text: 'Dev / Sandbox Keywords',
      placeholder: 'dev, sandbox, trial, -d.',
      default: 'dev, sandbox, trial, -d.',
    },
    prodColor: {
      type: 'textinput',
      text: 'Production Stripe Color (hex)',
      default: '#ff453a',
    },
    qaColor: {
      type: 'textinput',
      text: 'QA Stripe Color (hex)',
      default: '#ffd60a',
    },
    devColor: {
      type: 'textinput',
      text: 'Dev Stripe Color (hex)',
      default: '#30d158',
    },
  },
  heartbeat(helper, settings) {
    const host = (helper.tenant || window.location.host).toLowerCase();
    const parseList = (key: string, fallback: string): string[] =>
      String(settings[`environment-traffic-light---${key}`] ?? fallback)
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);

    const prodKeys = parseList('prodKeywords', 'prod, prd, -p., live, production');
    const qaKeys = parseList('qaKeywords', 'qa, test, tst, uat, stage, staging, quality, pre-prod, preprod, -t., -q.');
    const devKeys = parseList('devKeywords', 'dev, sandbox, trial, -d.');

    const qaMatched = qaKeys.some((k) => host.includes(k));
    const isPreProd = host.includes('pre-prod') || host.includes('preprod');

    if (!isPreProd && prodKeys.some((k) => host.includes(k))) {
      const color = String(settings['environment-traffic-light---prodColor'] || '#ff453a');
      EnvironmentStripe.setColor(color, 'PRD');
      return;
    }
    if (qaMatched) {
      const color = String(settings['environment-traffic-light---qaColor'] || '#ffd60a');
      EnvironmentStripe.setColor(color, 'QA');
      return;
    }
    if (devKeys.some((k) => host.includes(k))) {
      const color = String(settings['environment-traffic-light---devColor'] || '#30d158');
      EnvironmentStripe.setColor(color, 'DEV');
      return;
    }

    const fallback = detectEnvironmentTier(host);
    EnvironmentStripe.setColor(fallback.color, fallback.tier);
  },
};
