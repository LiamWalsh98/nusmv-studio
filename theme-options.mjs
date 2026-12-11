// Each mode has eight editor tones (base00–07), eight syntax inks (base08–0F),
// then the workbench chrome, control accent and graph canvas.
function palette(tones, inks, surfaces) {
  const colors = (tones + ' ' + inks).split(' ');
  const base16 = Object.fromEntries(colors.map((color, i) => [
    'base' + i.toString(16).toUpperCase().padStart(2, '0'), '#' + color,
  ]));
  const [chrome, accent, graph] = surfaces.split(' ').map(color => '#' + color);
  return { base16, chrome, accent, graph };
}

function preset(name, background, buttons, light, dark, phosphor = false) {
  return { name, background, buttons, light, dark, phosphor, glow: phosphor };
}

// Keep the stored preset name so existing selections and custom theme bases still resolve.
const classic = preset('Classic', 'dots', 'classic',
    palette('fbfcfc f1f2f2 bfe6dc 676e6c 4a5250 18211f 0c1110 050707',
            '814479 ab5607 865313 963748 006a63 205d94 7234c9 526128', 'eff2f2 0d8a72 fbfcfc'),
    palette('141818 1d2121 2b5a50 858b8a a6acab dde5e3 edf1f0 f8faf9',
            'e9b5e5 f2a66b f1c783 ffac98 76d8c4 99caff c3a1f5 b1cf8d', '1a2020 38c2a4 141818'));

export const defaultTheme = 'Mojave Amber';
export const presets = [
  preset('Mojave Amber', 'scanlines', 'outline',
    palette('fff5de f7ecd5 e1d5be 7a674f 67533a 463017 24190c 0f0a05',
            'a03a50 a95017 76377f 596a27 146d65 345c86 805600 6d3929', 'eee0bd ffb642 f6e9cb'),
    palette('19150e 231e15 4e3a1a 978768 baa781 f6ddac faedd4 fdf8ee',
            'f29da5 f5a066 d4a0dc bccd83 75cebe 95b8e5 ffbf5e cf9782', '251d12 ffb642 1d170e'), true),
  preset('Vault Green', 'scanlines', 'outline',
    palette('eff8e9 e5f0e0 cddaca 526f5b 3d5c48 183c27 0c1f14 050d08',
            'a13860 99521e 766000 713d92 006971 305b99 29682e 68432e', 'daeacf 1aff80 e4f2dd'),
    palette('0c1811 15221a 0f4d2b 738f7d 94b59f cbf5d9 e4faeb f4fdf7',
            'ff95b0 ffad77 e8d57a cca2e2 65d6d2 8cb9fc 89ed98 c39e84', '13251b 1aff80 0e1c14'), true),
  preset('Quantum Cyan', 'scanlines', 'outline',
    palette('edf8fd e3f0f5 cadae1 4d6f7f 375c6e 123d50 09202a 040d11',
            'ab3d63 9f491f 765d0d 447129 75439d 304d9d 00687c 754033', 'd9eaf2 2ecfff e1f0f6'),
    palette('0d171e 162128 154152 788b93 9aafb8 d3edf6 e8f6fa f6fbfd',
            'ff98b5 fbaa78 f2ce77 9bd785 c9a4f7 91afff 65ddf5 d8a694', '14232c 2ecfff 0f1c24'), true),
  preset('Sierra Mist', 'scanlines', 'outline',
    palette('eff9f7 e6f1ef cfdcda 596e6b 475e5b 29423f 152221 090e0d',
            '984b69 96562d 75612e 536c3c 74558f 395d86 246a68 694337', 'dceee9 c0ffff e1f0ed'),
    palette('101a1c 192425 384f50 808e8e a4b3b2 e0f1ef eff8f7 f8fcfc',
            'e6abc1 e8b28e ebd69b b4d49a cbb5e2 abc7e7 8de4d7 c79e91', '1a292c c0ffff 142022'), true),
  { ...classic, label: 'Vibecoded-core' },
  preset('Riso Press', 'dots', 'print',
    palette('fffaed f5f1e8 ebc6c9 596a9e 465995 253d85 132045 080d1c',
            '6739aa b34917 82620b 347434 00776b 234fa1 b21e58 763341', 'f3e9e6 a91a51 f8eddc'),
    palette('181a34 22243c 4d3350 918e8f b7b2ab f8f0dc fbf7ed fefcf8',
            'c49aff ff9d67 f3d16e 9ada82 6edfc4 9db5ff ff76a4 e6a69d', '252441 ff88af 1e213d')),
  preset('Oscilloscope', 'grid', 'inset',
    palette('eaf0dc e1e8d4 c0cfb3 546a56 425945 223d29 122015 070d09',
            '913c50 95511d 6d6313 6a4482 146a65 375c7d 356327 624129', 'dbe5c9 346129 e1ebce'),
    palette('111a14 1a241d 34492f 838f7f a5b3a0 e0efd7 eff7ea f8fcf7',
            'e99a9f e9ab75 f1d982 c3a0d4 76d3b7 9dbfe0 a7df76 c19c79', '18271c a9e789 142119')),
  preset('Porcelain', 'plain', 'rounded',
    palette('faf9f5 f0f0ee c9d1de 5f6b7e 4a586e 263752 141d2b 080c11',
            '954863 a4512a 7f622a 446d45 276e71 725197 264e91 753b34', 'e7edf5 244b92 eff3f8'),
    palette('192336 222c3e 394863 91969e b2b6bb ebeced f5f5f6 fbfbfb',
            'e5a1b5 eab38c ead29b a8d1a7 91d4d7 c6aae8 a5c4f8 ba8b78', '202e44 a5c4f8 1d2940')),
  preset('Black Cherry', 'plain', 'soft',
    palette('fff6f4 f7edec e0c6cf 806275 6c4b61 49233e 261220 0f070d',
            '783c8a a04e29 80621c 5c6c35 1e6865 475e8e ab345e 713f34', 'f0e0e8 782554 faedef'),
    palette('241723 2d202c 543848 988992 baaab2 f3e3e9 f9f0f4 fcf9fa',
            'd4a5e5 f4b082 e4cb91 b7d58f 81cabb a7bde9 f591b6 c59587', '352334 f4a6c6 2c1a2a')),
  preset('Safety Yellow', 'plain', 'square',
    palette('fafaf5 f0f0eb d8d8d3 6a6b67 50514d 232521 121311 070807',
            'a62251 a74b0d 6d399d 396c26 006b73 204f98 766000 6e372a', 'e9e9e0 e8c72b f1f2e8'),
    palette('1e201e 272927 504926 8f918c b3b5ae f0f2e9 f7f8f4 fcfcfa',
            'ff8cae ffa161 c8a0ff a2d77b 69d5d2 99b9ff f7d23f da9e81', '2a2c28 f7d23f 252622')),
  preset('Survey Map', 'contours', 'soft',
    palette('f5f2e5 eceadd c9d1c1 606a5e 4e594d 2f3d31 182019 0a0d0a',
            '90415b 9f5129 776123 714680 246864 3d5b7f 446435 6c4331', 'e2e6d3 376448 e9eddd'),
    palette('1d2823 26312b 3e4c3d 949b8c b1b7a6 e3e7d2 f0f3e8 f9faf6',
            'e4a3b3 e8aa7c e5cc83 cca9d2 83caba 9dbbd8 a9c890 c29b83', '28372c adc596 243129')),
  preset('Cyanotype', 'drafting', 'square',
    palette('edf4fa e3ebf3 becfde 516a82 3b5671 153454 0b1b2c 040b12',
            '9e3d64 a24d22 795b16 3b6c43 126975 644793 214e82 703b35', 'dce8f3 20547f dfeefa'),
    palette('102b48 1a3450 33536e 8b9eb0 adbecd e8f4fe f3f9fe fafdff',
            'f29ab7 f3af80 ebd295 9ed6a9 7dd6db c8adf5 93c5ff d69f95', '173556 a8d9ee 143453')),
  preset('Proof Sheet', 'plain', 'square',
    palette('f8f6ef efede6 cbc9c2 6c6a64 52504a 27251f 141310 080807',
            '914959 905630 76622f 526944 346863 455d79 634036 6e5085', 'ece9df 33312b f2f0e8'),
    palette('22211e 2b2a27 4f4d47 95938c b5b3ab ece9df f5f4ee fbfaf8',
            'dfa3ae deb08d ddcc99 adc99b 8cc6bb a1bad6 b99280 c0a8d3', '302e29 e6e1d1 262521')),
  preset('Satsuma', 'ruled', 'rounded',
    palette('fff8ec f7efe3 eacebc 78685d 67554a 49352b 261c16 0f0b09',
            'ad3e59 714598 806119 4d6e30 126e69 395987 a3481a 773c28', 'f6e6d3 a4401b fbefe0'),
    palette('2b201d 342925 5c4032 a19288 c0b1a5 f6e5d6 faf1ea fdfaf6',
            'ff97aa c7a7ed e9cf81 b0d58b 80d1c2 a0bcec ffaa70 d49a82', '3a2a23 ffab79 31251f')),
  preset('Alloy', 'plain', 'raised',
    palette('f4f5f7 ebecef cccbe8 65686e 51555b 30343b 191b1f 0a0b0c',
            '9c3d67 9a501e 7a601b 446a35 176b71 355990 5c41a3 6e4135', 'e1e3e9 443db4 e9ebef'),
    palette('21232a 2a2c33 43435b 92959b b0b3b9 e4e7ed f1f3f6 f9fafb',
            'ed9ebc f1ad7b e9ce86 a6d391 84cdd2 a4c0f4 bbabff ca9c8a', '30333c b4acff 272a32')),
];

export const backgrounds = {
  dots: 'Dots', grid: 'Grid', drafting: 'Drafting grid', contours: 'Topography',
  ruled: 'Ruled lines', scanlines: 'Scan lines', plain: 'Plain',
};
export const buttonStyles = {
  classic: 'Classic', square: 'Square', soft: 'Soft corners', rounded: 'Rounded',
  outline: 'Outlined', inset: 'Inset', raised: 'Bevelled', print: 'Offset shadow',
};
export const defaultAppearance = () => ({ version: 1, nonchalance: false, updates: { autoDownload: false, autoInstall: false }, vim: {}, selected: defaultTheme, mode: 'system', overrides: {}, custom: [] });

export function validateOverrides(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid theme overrides.');
  const result = {};
  for (const [key, setting] of Object.entries(value)) {
    if ((key === 'background' && typeof setting === 'string' && Object.hasOwn(backgrounds, setting)) ||
        (key === 'buttons' && typeof setting === 'string' && Object.hasOwn(buttonStyles, setting)) ||
        (key === 'glow' && typeof setting === 'boolean') ||
        (key === 'accent' && typeof setting === 'string' && /^#[0-9a-f]{6}$/i.test(setting))) {
      result[key] = setting;
    } else throw new Error('Invalid theme setting: ' + key);
  }
  return result;
}

export function resolveAppearance(state) {
  const custom = state.custom.find(item => item.name === state.selected);
  const base = presets.find(item => item.name === (custom?.base ?? state.selected));
  return { ...base, ...custom?.overrides, ...state.overrides, base: base.name };
}
