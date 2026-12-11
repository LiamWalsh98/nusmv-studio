import { validateVimOptions } from './vim-options.mjs';
import { readFileSync, writeFileSync, renameSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { defaultAppearance, presets, validateOverrides, resolveAppearance } from './theme-options.mjs';

function validateName(name, existing) {
  if (typeof name !== 'string' || !name.trim() || name !== name.trim() || name.length > 64 || /[\x00-\x1f]/.test(name))
    throw new Error('Choose a theme name between 1 and 64 characters.');
  if (existing.some(item => item.name.toLowerCase() === name.toLowerCase()))
    throw new Error('A theme with this name already exists.');
  return name;
}

function updatePreferences(value = {}) {
  for (const [key, setting] of Object.entries(value)) {
    if (!['autoDownload', 'autoInstall'].includes(key) || typeof setting !== 'boolean')
      throw Error('Invalid app update preference.');
  }
  return { autoDownload: false, autoInstall: false, ...value };
}

function validateState(data) {
  if (data?.version !== 1 || !Array.isArray(data.custom)) throw new Error('Unsupported theme file.');
  // Older files stored the opposite preference under uncMode.
  if (data.nonchalance === undefined && data.uncMode !== undefined && typeof data.uncMode !== 'boolean')
    throw new Error('Invalid legacy capitalization setting.');
  const { nonchalance = data.uncMode === false } = data;
  if (typeof nonchalance !== 'boolean') throw new Error('Invalid nonchalance setting.');
  const custom = [];
  for (const item of data.custom) {
    const name = validateName(item.name, [...presets, ...custom]);
    if (!presets.some(p => p.name === item.base)) throw new Error('Unknown base theme.');
    custom.push({ name, base: item.base, overrides: validateOverrides(item.overrides) });
  }
  if (![...presets, ...custom].some(p => p.name === data.selected)) throw new Error('Unknown theme.');
  if (!['light', 'dark', 'system'].includes(data.mode)) throw new Error('Unknown color mode.');
  return { version: 1, nonchalance, updates: updatePreferences(data.updates), vim: validateVimOptions(data.vim ?? {}), selected: data.selected, mode: data.mode, overrides: validateOverrides(data.overrides), custom };
}

export class ThemeStore {
  constructor(file) { this.file = file; }

  read() {
    try {
      return validateState(JSON.parse(readFileSync(this.file, 'utf8')));
    } catch (error) {
      if (error.code === 'ENOENT') return defaultAppearance();
      throw new Error('Could not read ' + this.file + ': ' + error.message);
    }
  }

  change(action, value) {
    const state = this.read();
    switch (action) {
      case 'nonchalance':
        if (typeof value !== 'boolean') throw new Error('Invalid nonchalance setting.');
        state.nonchalance = value;
        break;
      case 'updates':
        state.updates = updatePreferences({ ...state.updates, ...value });
        break;
      case 'vim':
        state.vim = { ...state.vim, ...validateVimOptions(value) };
        break;
      case 'select':
        state.selected = value;
        state.overrides = {};
        break;
      case 'mode':
        state.mode = value;
        break;
      case 'override': {
        const { key, setting } = value;
        if (setting === null) delete state.overrides[key];
        else Object.assign(state.overrides, validateOverrides({ [key]: setting }));
        break;
      }
      case 'reset':
        state.overrides = {};
        break;
      case 'save': {
        const labels = presets.map(preset => ({ name: preset.label ?? preset.name }));
        const name = validateName(value, [...labels, ...state.custom]);
        const parent = state.custom.find(p => p.name === state.selected);
        state.custom.push({ name, base: resolveAppearance(state).base, overrides: { ...parent?.overrides, ...state.overrides } });
        state.selected = name;
        state.overrides = {};
        break;
      }
      default: throw new Error('Unknown appearance command.');
    }
    const next = validateState(state);
    const temp = this.file + '.' + randomUUID() + '.tmp';
    try {
      writeFileSync(temp, JSON.stringify(next, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
      renameSync(temp, this.file);
    } finally { rmSync(temp, { force: true }); }
    return next;
  }
}
