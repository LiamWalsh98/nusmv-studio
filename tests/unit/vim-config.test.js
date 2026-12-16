import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { readVimMappings } from '../../src/main/vim-config.js';

test('imports static keymaps in configuration order across Vim, Lua modules and NvChad', async t => {
  const home = await mkdtemp(path.join(tmpdir(), 'studio-keymap-'));
  t.after(() => rm(home, {recursive:true, force:true}));
  const config = path.join(home, 'config');
  const nvim = path.join(config, 'nvim');
  for (const folder of ['core', 'custom']) await mkdir(path.join(nvim, 'lua', folder), {recursive:true});
  await writeFile(path.join(home, '.vimrc'), [
    'let mapleader = ","', 'nnoremap <leader>s :w<CR>', 'inoremap <silent> jk <esc>',
    'nnoremap Q gg', 'nunmap Q', 'nnoremap <expr> R SomeFunction()', 'if 0', 'nmap z x', 'endif',
  ].join('\n'));
  await writeFile(path.join(nvim, 'init.lua'), 'require "core"\nrequire("keys")');
  await writeFile(path.join(nvim, 'lua/keys.lua'), [
    'local map = vim.keymap.set', 'map({"n","v"}, "H", "^")',
    'map("n", "X", function() print("plugin") end)', 'map("n", "F", "f", { buffer = true })',
  ].join('\n'));
  await writeFile(path.join(nvim, 'lua/core/init.lua'), 'local g = vim.g\ng.mapleader = " "');
  await writeFile(path.join(nvim, 'lua/core/mappings.lua'), 'M.general = { n = { ["Q"] = {"gg"} } }');
  await writeFile(path.join(nvim, 'lua/custom/chadrc.lua'), 'M.mappings = require "custom.mappings"');
  await writeFile(path.join(nvim, 'lua/custom/mappings.lua'), [
    'M.general = { i = { ["jk"] = {"<ESC>"} }, n = { ["<leader>h"] = {"<C-w>h"} } }',
    'M.disabled = { n = { ["Q"] = "" } }',
  ].join('\n'));
  const { mappings, warnings } = await readVimMappings({home, env:{XDG_CONFIG_HOME:config, LOCALAPPDATA:config}});
  assert.deepEqual(warnings, []);
  assert.deepEqual(mappings.map(m => [m.context, m.lhs, m.rhs]), [
    ['normal', ',s', ':w'], ['normal','H','^'], ['visual','H','^'], ['insert', 'jk', '<Esc>'],
    ['normal', '<Space>h', ':wincmd h'],
  ]);
});
