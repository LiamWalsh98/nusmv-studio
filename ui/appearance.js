import { updateIcon } from './app-icon.js';
import { labelText, labelAttribute, registerStaticLabels, setNonchalance } from './labels.js';
import { backgrounds, buttonStyles, defaultAppearance, presets, resolveAppearance } from '../theme-options.mjs';
import { editorTheme } from './editor-theme.js';

let state = defaultAppearance();
export const savedVimOptions = () => ({ ...state.vim });
let readError;
export async function loadAppearance() {
  registerStaticLabels();
  try { state = await window.studio.readAppearance(); }
  catch (error) { readError = error; }
  setNonchalance(state.nonchalance);
}

const root = document.documentElement;
const systemDark = matchMedia('(prefers-color-scheme: dark)');
const $ = name => document.getElementById('theme-' + name);
const appliedTokens = new Set();

function rgb(hex) {
  return [1, 3, 5].map(i => Number.parseInt(hex.slice(i, i + 2), 16));
}
function mix(a, b, ratio) {
  const end = rgb(b);
  return '#' + rgb(a).map((start, i) => Math.round(start + (end[i] - start) * ratio).toString(16).padStart(2, '0')).join('');
}
function luminance(hex) {
  const [r, g, b] = rgb(hex).map(v => {
    const s = v / 255;
    return s <= .04045 ? s / 12.92 : ((s + .055) / 1.055) ** 2.4;
  });
  return r * .2126 + g * .7152 + b * .0722;
}
function contrast(a, b) {
  const x = luminance(a), y = luminance(b);
  return (Math.max(x, y) + .05) / (Math.min(x, y) + .05);
}
// Keep a user's exact swatch for fills. Text and thin outlines need a related
// ink that reads on both the editor canvas and the slightly darker panels.
function accentInk(accent, ink, paper, chrome) {
  for (let i = 0; i <= 10; i++) {
    const candidate = mix(accent, ink, i / 10);
    if (Math.min(contrast(candidate, paper), contrast(candidate, chrome)) >= 4.6) return candidate;
  }
  return ink;
}
function applyAppearance(monaco) {
  const theme = resolveAppearance(state);
  const mode = state.mode === 'system' ? (systemDark.matches ? 'dark' : 'light') : state.mode;
  const dark = mode === 'dark';
  Object.assign(root.dataset, { mode, theme: theme.base, display: theme.phosphor ? 'phosphor' : 'standard', background: theme.background, buttons: theme.buttons, glow: String(theme.glow) });
  for (const token of appliedTokens) root.style.removeProperty(token);
  appliedTokens.clear();
  const classic = theme.base === 'Classic';
  const palette = theme[mode];
  const { chrome, graph, base16 } = palette;
  const { base00: paper, base05: text } = base16;
  const accent = theme.accent ?? palette.accent;
  const ink = accentInk(accent, text, paper, chrome);
  const muted = mix(text, paper, .24), faint = mix(text, paper, .4);
  const border = mix(text, chrome, .79), strong = mix(text, chrome, .59);
  const fillText = contrast(accent, '#161616') > contrast(accent, '#ffffff') ? '#161616' : '#ffffff';
  const pass = dark ? '#a3d8a8' : '#356644', fail = dark ? '#ffac9e' : '#a33333';
  const tokens = {};
  if (!classic) Object.assign(tokens, {
    bg: paper, panel: chrome, 'panel-head': chrome, raised: mix(chrome, paper, .6), text,
    'text-muted': muted, 'text-faint': faint, border, 'border-strong': strong,
    edge: mix(text, graph, .38), pass, fail, warn: dark ? '#efbf80' : '#815011',
    'pass-soft': mix(pass, paper, .88), 'fail-soft': mix(fail, paper, .88),
    'warn-soft': mix(dark ? '#efbf80' : '#815011', paper, .87),
  });
  if (!classic || theme.accent) Object.assign(tokens, {
    accent: ink, 'accent-fill': accent, 'accent-ink': fillText, 'accent-hover': mix(accent, fillText === '#ffffff' ? '#000000' : '#ffffff', .09),
    hover: mix(ink, chrome, .88), 'accent-soft': mix(ink, paper, .89),
    'node-fill': mix(accent, graph, dark ? .75 : .83), 'node-stroke': ink,
  });
  tokens.plot = graph;
  for (const [name, value] of Object.entries(tokens)) {
    const key = '--' + name;
    root.style.setProperty(key, value);
    appliedTokens.add(key);
  }
  const bar = getComputedStyle(document.querySelector('.titlebar'));
  const toHex = color => '#' + color.match(/\d+/g).slice(0, 3).map(n => Number(n).toString(16).padStart(2, '0')).join('');
  const tile = bar.backgroundColor === 'rgba(0, 0, 0, 0)' ? chrome : toHex(bar.backgroundColor);
  const accentColor = getComputedStyle(root).getPropertyValue('--accent').trim();
  const iconInk = contrast(accentColor, tile) >= 3 ? accentColor : toHex(bar.color);
  void updateIcon({ paper: tile, ink: iconInk, rule: theme.background === 'scanlines' ? iconInk : toHex(bar.color),
    background: theme.background, glow: theme.glow });
  const selection = theme.accent ? mix(ink, paper, .69) : base16.base02;
  monaco.editor.defineTheme('studio-appearance', editorTheme(mode, palette, {
    cursor: classic && !theme.accent ? accent : ink,
    selection, inactiveSelection: mix(selection, paper, .43),
    border, strong, error: classic ? getComputedStyle(root).getPropertyValue('--fail').trim() : fail, classic,
  }));
  monaco.editor.setTheme('studio-appearance');
  return { accent, theme };
}

function buildChoices(key, options) {
  const container = $(key);
  for (const [value, name] of Object.entries(options)) {
    const label = document.createElement('label');
    label.className = 'theme-choice';
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'theme-' + key;
    radio.value = value;
    const sample = document.createElement('span');
    sample.setAttribute('aria-hidden', 'true');
    if (key === 'mode') {
      const icons = { light: 'weather-sunny', dark: 'weather-moon', system: 'day-night' };
      sample.className = 'icon';
      sample.style.setProperty('--icon', 'url(assets/icons/' + icons[value] + '.svg)');
    } else {
      sample.className = key === 'background' ? 'pattern' : 'sample-button';
      sample.dataset[key] = value;
    }
    label.append(radio, sample, labelText(name));
    container.append(label);
  }
}

export function connectAppearance(monaco, notify) {
  buildChoices('mode', { light: 'Light', dark: 'Dark', system: 'System' });
  buildChoices('background', backgrounds);
  buildChoices('buttons', buttonStyles);
  function render() {
    setNonchalance(state.nonchalance);
    $('nonchalance').checked = state.nonchalance;
    const { accent, theme } = applyAppearance(monaco);
    const groups = [['Built-in themes', presets], ['My themes', state.custom]];
    $('preset').replaceChildren(...groups.filter(([, list]) => list.length).map(([label, list]) => {
      const group = document.createElement('optgroup');
      labelAttribute(group, 'label', label);
      for (const item of list) {
        const option = new Option(item.name, item.name);
        if (list === presets) option.replaceChildren(labelText(item.label ?? item.name));
        group.append(option);
      }
      return group;
    }));
    $('preset').value = state.selected;
    for (const [key, value] of Object.entries({ mode: state.mode, background: theme.background, buttons: theme.buttons })) {
      for (const radio of $(key).querySelectorAll('input')) radio.checked = radio.value === value;
    }
    $('glow').checked = theme.glow;
    $('accent').value = accent;
    $('accent-reset').disabled = !state.overrides.accent;
    $('reset').disabled = !Object.keys(state.overrides).length;
  }
  async function change(action, value) {
    try {
      state = await window.studio.changeAppearance(action, value);
      $('status').replaceChildren(action === 'save' ? labelText('Saved to ', '~/.nusmv-studio-themes.json') : '');
      if (action === 'save') $('name').value = '';
    } catch (error) { $('status').textContent = error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''); }
    render();
  }
  $('nonchalance').onchange = event => change('nonchalance', event.target.checked);
  $('preset').onchange = event => change('select', event.target.value);
  $('mode').onchange = event => change('mode', event.target.value);
  for (const key of ['background','buttons','glow','accent']) $(key).onchange = event => {
    const value = key === 'glow' ? event.target.checked : event.target.value;
    const baseline = resolveAppearance({ ...state, overrides: {} });
    change('override', { key, setting: value === baseline[key] ? null : value });
  };
  $('accent-reset').onclick = () => change('override', { key: 'accent', setting: null });
  $('reset').onclick = () => change('reset');
  $('save').onsubmit = event => { event.preventDefault(); change('save', $('name').value.trim()); };
  systemDark.addEventListener('change', render);
  render();
  if (readError) notify(readError.message);
  return 'studio-appearance';
}
