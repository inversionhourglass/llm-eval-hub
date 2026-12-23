import fs from 'node:fs';
import path from 'node:path';
import { getConfigPath } from './paths.js';

export interface LocalHubConfig {
  server?: string;
  token?: string;
  dataDir?: string;
  port?: number;
  host?: string;
}

export type HubConfigKey = keyof LocalHubConfig;

export const ALLOWED_CONFIG_KEYS: readonly HubConfigKey[] = [
  'server',
  'token',
  'dataDir',
  'port',
  'host',
];

export function readHubConfig(): LocalHubConfig {
  const cfgPath = getConfigPath();
  if (!fs.existsSync(cfgPath)) return {};
  try {
    return JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as LocalHubConfig;
  } catch {
    return {};
  }
}

export function writeHubConfig(config: LocalHubConfig): void {
  const cfgPath = getConfigPath();
  fs.mkdirSync(path.dirname(cfgPath), { recursive: true });
  fs.writeFileSync(cfgPath, `${JSON.stringify(config, null, 2)}\n`);
}

export function setHubConfigKey(key: string, rawValue: string): LocalHubConfig {
  if (!ALLOWED_CONFIG_KEYS.includes(key as HubConfigKey)) {
    throw new Error(
      `Unknown config key "${key}". Allowed keys: ${ALLOWED_CONFIG_KEYS.join(', ')}`,
    );
  }
  const current = readHubConfig();
  if (key === 'port') {
    const port = Number(rawValue);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error(`Invalid port "${rawValue}"`);
    }
    current.port = port;
  } else if (key === 'server') {
    current.server = rawValue.replace(/\/+$/, '');
  } else {
    current[key as 'token' | 'dataDir' | 'host'] = rawValue;
  }
  writeHubConfig(current);
  return current;
}

export function unsetHubConfigKey(key: string): LocalHubConfig {
  if (!ALLOWED_CONFIG_KEYS.includes(key as HubConfigKey)) {
    throw new Error(
      `Unknown config key "${key}". Allowed keys: ${ALLOWED_CONFIG_KEYS.join(', ')}`,
    );
  }
  const current = readHubConfig();
  delete current[key as HubConfigKey];
  writeHubConfig(current);
  return current;
}
