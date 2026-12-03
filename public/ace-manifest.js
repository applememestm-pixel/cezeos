export const themePlatforms = Object.freeze(/** @type {const} */ (['web', 'desktop', 'android', 'ios']));
export const metadataTextLimits = Object.freeze({ author: 100, description: 600, license: 160 });
const stableVersion = '1.0.0';
const metadataKeys = ['version', 'platforms', ...Object.keys(metadataTextLimits)];
const manifestKeys = ['name', 'aceVersion', 'resources', ...metadataKeys];

/** @typedef {{version?: string, author?: string, description?: string, license?: string, platforms?: string[]}} ThemeMetadata */

/** @returns {ThemeMetadata} */
export function themeMetadata(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).some(key => !metadataKeys.includes(key))) throw new Error('Invalid ACE metadata');
  /** @type {ThemeMetadata} */
  const metadata = {};
  if (input.version !== undefined) {
    if (typeof input.version !== 'string' || input.version.length > 40 ||
        !/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z]+(?:[.-][0-9A-Za-z]+)*)?$/.test(input.version)) {
      throw new Error('Invalid ACE release version');
    }
    if (input.version !== stableVersion) metadata.version = input.version;
  }
  for (const [key, limit] of Object.entries(metadataTextLimits)) {
    const text = input[key];
    if (text === undefined) continue;
    if (typeof text !== 'string' || text.length > limit || /[\x00-\x09\x0b-\x1f\x7f]/.test(text)) {
      throw new Error('Invalid ACE description');
    }
    if (text.trim()) metadata[key] = text.trim();
  }
  const platforms = input.platforms;
  if (platforms !== undefined) {
    if (!Array.isArray(platforms) || !platforms.length || platforms.length > themePlatforms.length ||
        new Set(platforms).size !== platforms.length || platforms.some(value => !themePlatforms.includes(value))) {
      throw new Error('Invalid ACE platforms');
    }
    metadata.platforms = [...platforms];
  }
  return metadata;
}

export function makeThemeManifest(name, resources, metadata) {
  return { name, version: stableVersion, aceVersion: 1, resources, ...themeMetadata(metadata) };
}

export function readThemeManifest(manifest, resources) {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest) ||
      Object.keys(manifest).some(key => !manifestKeys.includes(key)) ||
      manifest.aceVersion !== 1 || typeof manifest.name !== 'string' || typeof manifest.version !== 'string' ||
      !manifest.name.trim() || manifest.name.length > 100 || !Array.isArray(manifest.resources) ||
      manifest.resources.length !== resources.length || !resources.every(name => manifest.resources.includes(name))) {
    throw new Error('Invalid ACE manifest');
  }
  const { name, aceVersion, resources: files, ...metadata } = manifest;
  return themeMetadata(metadata);
}
