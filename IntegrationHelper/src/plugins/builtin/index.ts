/**
 * MVP Builtin Plugins Registration.
 * Note: Only the 4 MVP plugins requested are active now.
 * Post-MVP plugins plug directly into pluginRegistry via CpiHelperCompatiblePlugin.
 */

import { pluginRegistry } from '../registry';
import { environmentTrafficLightPlugin } from './environmentTrafficLight';
import { undeployPlugin } from './undeploy';
import { unlockPlugin } from './unlock';
import { xmlToXsdPlugin } from './xmlToXsd';

let initialized = false;

export function registerBuiltinPlugins(): void {
  if (initialized) return;
  initialized = true;

  pluginRegistry.register(environmentTrafficLightPlugin);
  pluginRegistry.register(unlockPlugin);
  pluginRegistry.register(undeployPlugin);
  pluginRegistry.register(xmlToXsdPlugin);
}
