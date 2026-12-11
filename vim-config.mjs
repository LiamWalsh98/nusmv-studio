import { parseVimSet } from './vim-options.mjs';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { homedir } from 'node:os';
import lua from 'luaparse';

const modes = { n: ['normal'], i: ['insert'], v: ['visual'], x: ['visual'], '': ['normal', 'visual'] };
const special = { esc: 'Esc', escape: 'Esc', cr: 'CR', enter: 'CR', return: 'CR', tab: 'Tab', space: 'Space', bs: 'BS', del: 'Del', up: 'Up', down: 'Down', left: 'Left', right: 'Right', home: 'Home', end: 'End', pageup: 'PageUp', pagedown: 'PageDown' };
const vimCommand = /^(?:w(?:rite)?|q(?:uit)?|wq|x|clo(?:se)?|ene(?:w)?|bn(?:ext)?|bp(?:revious)?|noh(?:lsearch)?|u(?:ndo)?|red(?:o)?|wincmd [hjklw])$/i;
const field = (node, key) => node?.fields?.find(f => (f.key?.name ?? f.key?.value) === key)?.value;
const literal = node => node?.type === 'StringLiteral' ? Buffer.from(node.value, 'latin1').toString('utf8') : null;
function keys(text, leader, localLeader) {
  return text.replace(/<leader>/gi, () => leader).replace(/<localleader>/gi, () => localLeader)
    .replace(/ /g, '<Space>').replace(/<((?:[csma]-)*)([\w-]+)>/gi, (whole, mods, key) =>
      '<' + mods.toUpperCase() + (special[key.toLowerCase()] ?? key) + '>');
}

export async function readVimMappings({ home = homedir(), env = process.env } = {}) {
  const config = env.XDG_CONFIG_HOME || path.join(home, '.config');
  const nvim = path.join(process.platform === 'win32' ? env.LOCALAPPDATA || config : config, env.NVIM_APPNAME || 'nvim');
  const mappings = new Map(), sources = [], warnings = [], visited = new Set();
  let leader = '\\', localLeader = '\\', skipped = 0;

  function add(mode, left, right, recursive = false) {
    if (!Object.hasOwn(modes, mode) || !left) { skipped++; return; }
    const lhs = keys(left, leader, localLeader);
    for (const context of modes[mode]) mappings.delete(context + ':' + lhs);
    if (!right || /<(?:plug|sid|expr|nop)>/i.test(left + right)) { skipped++; return; }
    let rhs;
    const ex = right.match(/^(?:<cmd>|:)\s*(.*?)\s*<cr>$/i);
    const split = right.match(/^<c-w>([hjklw])$/i);
    if (split) rhs = ':wincmd ' + split[1].toLowerCase();
    else if (ex) {
      if (!vimCommand.test(ex[1])) {
        const set = /^set(?:local|global)?\s+(.+)$/.exec(ex[1]);
        try { if (!set || !parseVimSet(set[1].split(/\s+/))) { skipped++; return; } }
        catch { skipped++; return; }
      }
      rhs = ':' + ex[1];
    } else {
      if (/:|<cmd>/i.test(right)) { skipped++; return; }
      rhs = keys(right, leader, localLeader);
    }
    for (const context of modes[mode]) mappings.set(context + ':' + lhs, { context, lhs, rhs, recursive });
  }
  async function contents(file) {
    if (visited.has(file) || visited.size >= 64) return;
    try {
      const info = await stat(file);
      if (!info.isFile() || info.size > 1024 * 1024) return;
      visited.add(file);
      const data = await readFile(file, 'utf8');
      sources.push(file);
      return data;
    } catch (error) {
      if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') warnings.push(path.basename(file) + ' could not be read.');
    }
  }
  async function readVim(file) {
    const data = await contents(file);
    if (data === undefined) return false;
    let depth = 0;
    for (let line of data.split(/\r?\n/)) {
      line = line.trim().replace(/^:/, '');
      if (/^(if|for|while|function!?)\s/i.test(line)) { depth++; continue; }
      if (/^end(if|for|while|function)\b/i.test(line)) { depth = Math.max(0, depth - 1); continue; }
      if (depth) continue;
      const set = line.match(/^let\s+(?:g:)?map(local)?leader\s*=\s*(['"])(.*?)\2/i);
      if (set) {
        const value = set[3].replace(/\\([\\ "])/g, '$1');
        if (set[1]) localLeader = value; else leader = value;
        continue;
      }
      const source = line.match(/^(?:source|so)\s+(~[\\/][^\s|]+)$/);
      if (source) { await readVim(path.join(home, source[1].slice(2))); continue; }
      const remove = line.match(/^([invx]?)(unmap|mapclear)(?:\s+(\S+))?\s*$/);
      if (remove) {
        const contexts = modes[remove[1]];
        if (remove[2] === 'mapclear') {
          for (const [key, m] of mappings) if (contexts.includes(m.context)) mappings.delete(key);
        } else if (remove[3]) {
          for (const context of contexts) mappings.delete(context + ':' + keys(remove[3], leader, localLeader));
        }
        continue;
      }
      const map = line.match(/^([invx]?)(noremap|map)\s+((?:<\w+>\s+)*)(\S+)\s+(.+)$/);
      if (!map) continue;
      if (/<(expr|buffer|script)>/i.test(map[3]) || map[5].includes('|')) { skipped++; continue; }
      add(map[1], map[4], map[5], map[2] === 'map');
    }
    return true;
  }
  async function readLua(file, nvchad = false) {
    const data = await contents(file);
    if (data === undefined) return false;
    let body;
    try { ({ body } = lua.parse(Buffer.from(data).toString('latin1'), { luaVersion: '5.3', encodingMode: 'pseudo-latin1', comments: false })); }
    catch { warnings.push(path.basename(file) + ' contains unsupported Lua syntax.'); return true; }
    const aliases = new Map();
    function name(node) {
      if (node?.type === 'Identifier') return aliases.get(node.name) ?? node.name;
      if (node?.type === 'MemberExpression') return name(node.base) + '.' + node.identifier.name;
      return '';
    }
    for (const statement of body) {
      const variable = statement.variables?.[0], value = statement.init?.[0];
      if (statement.type === 'LocalStatement' && value && name(value)) aliases.set(variable.name, name(value));
      if (name(variable) === 'vim.g.mapleader' && literal(value) !== null) leader = literal(value);
      if (name(variable) === 'vim.g.maplocalleader' && literal(value) !== null) localLeader = literal(value);
      const disabled = name(variable).endsWith('.disabled');
      if (nvchad && (name(variable).endsWith('.general') || disabled)) {
        for (const group of value?.fields ?? []) {
          for (const entry of group.value?.fields ?? []) {
            if (disabled) {
              const lhs = literal(entry.key);
              for (const context of modes[group.key?.name] ?? []) if (lhs) mappings.delete(context + ':' + keys(lhs, leader, localLeader));
              continue;
            }
            const opts = field(entry.value, 'opts');
            if (field(opts, 'expr')?.value) { skipped++; continue; }
            add(group.key?.name, literal(entry.key), literal(entry.value.fields?.[0]?.value), field(opts, 'remap')?.value === true);
          }
        }
      }
      const call = statement.expression ?? value;
      const fn = name(call?.base), args = call?.arguments ?? [];
      if (fn === 'require') {
        const module = literal(call.argument ?? args[0]);
        if (module && /^[\w.-]+$/.test(module) && !module.includes('..')) {
          const base = path.join(nvim, 'lua', ...module.split('.'));
          if (!await readLua(base + '.lua', module === 'custom.mappings')) await readLua(path.join(base, 'init.lua'));
        }
      }
      if (fn !== 'vim.keymap.set' && fn !== 'vim.api.nvim_set_keymap') continue;
      const [mode, lhs, rhs, opts] = args;
      if (field(opts, 'expr')?.value || field(opts, 'buffer')) { skipped++; continue; }
      const recursive = fn === 'vim.keymap.set' ? field(opts, 'remap')?.value === true : !field(opts, 'noremap')?.value;
      const contexts = mode?.fields?.map(f => literal(f.value)) ?? [literal(mode)];
      for (const context of contexts) add(context, literal(lhs), literal(rhs), recursive);
    }
    return true;
  }

  const vimrcs = [path.join(home, '.vimrc'), path.join(home, '_vimrc'), path.join(home, '.vim/vimrc'), path.join(config, 'vim/vimrc')];
  for (const file of vimrcs) if (await readVim(file)) break;
  if (await readLua(path.join(nvim, 'init.lua'))) {
    // NvChad v2 loads these tables through its runtime config loader.
    if (visited.has(path.join(nvim, 'lua/core/init.lua'))) {
      await readLua(path.join(nvim, 'lua/core/mappings.lua'), true);
      await readLua(path.join(nvim, 'lua/custom/chadrc.lua'));
    }
  } else await readVim(path.join(nvim, 'init.vim'));
  return { mappings: [...mappings.values()], sources, skipped, warnings };
}
