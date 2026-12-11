export const vimDefaults = { number: true, relativenumber: false, wrap: false, cursorline: true, scrolloff: 0 };
const aliases = { nu: 'number', rnu: 'relativenumber', cul: 'cursorline', so: 'scrolloff' };

export function validateVimOptions(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Invalid Vim settings.');
  for (const [key, item] of Object.entries(value)) {
    if (!Object.hasOwn(vimDefaults, key) || (key === 'scrolloff'
      ? !Number.isSafeInteger(item) || item < 0 || item > 1073741824
      : typeof item !== 'boolean')) throw Error('Invalid Vim setting: ' + key);
  }
  return { ...value };
}

export function parseVimSet(args, current = vimDefaults) {
  const patch = {}, messages = [];
  const entries = args.map(arg => /^(no|inv)?([a-z]+)([?!&]|=\d+)?$/.exec(arg));
  const names = entries.map(m => m && (Object.hasOwn(aliases, m[2]) ? aliases[m[2]] : m[2]));
  if (args.length && !names.some(name => Object.hasOwn(vimDefaults, name))) return null;
  for (const [i, name] of names.entries()) {
    if (!Object.hasOwn(vimDefaults, name)) throw Error('Unsupported option: ' + args[i]);
    const [, prefix, , suffix] = entries[i];
    const value = patch[name] ?? current[name];
    if (!prefix && (suffix === '?' || (name === 'scrolloff' && !suffix))) {
      messages.push(typeof value === 'boolean' ? (value ? '' : 'no') + name : name + '=' + value);
    } else if (!prefix && suffix === '&') patch[name] = vimDefaults[name];
    else if (name === 'scrolloff' && !prefix && suffix?.startsWith('=')) patch[name] = Number(suffix.slice(1));
    else if (name !== 'scrolloff' && (!suffix || (!prefix && suffix === '!'))) {
      patch[name] = prefix === 'inv' || suffix === '!' ? !value : prefix !== 'no';
    } else throw Error('Invalid option: ' + args[i]);
  }
  if (!args.length) return parseVimSet(Object.keys(vimDefaults).map(name => name + '?'), current);
  return { patch: validateVimOptions(patch), message: messages.join('  ') };
}
