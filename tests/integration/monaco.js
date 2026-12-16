export async function editorTokens(page, queries) {
  const matches = await page.waitForFunction(queries => {
    const rows = [...document.querySelectorAll('#editor .view-line')].map(row => ({
      row, text: row.textContent.replaceAll('\u00a0', ' '),
    }));
    const points = [];
    for (const { word, prefix = '', line, last, color, style } of queries) {
      const match = line ? rows[line - 1] : rows.find(({ text }) => text.startsWith(prefix) && text.includes(word));
      if (!match) return false;
      const start = last ? match.text.lastIndexOf(word) : match.text.indexOf(word);
      if (start < 0) return false;

      let column = start + Math.floor(word.length / 2);
      const walker = document.createTreeWalker(match.row, NodeFilter.SHOW_TEXT);
      let glyph = walker.nextNode();
      while (glyph && column >= glyph.length) {
        column -= glyph.length;
        glyph = walker.nextNode();
      }
      if (!glyph) return false;
      const rendered = getComputedStyle(glyph.parentElement);
      if (color && rendered.color !== color) return false;
      if (style === 'bold' && Number(rendered.fontWeight) < 600) return false;
      if (style === 'italic' && rendered.fontStyle !== 'italic') return false;

      const range = document.createRange();
      range.setStart(glyph, column);
      range.setEnd(glyph, column + 1);
      const box = range.getBoundingClientRect();
      if (!box.width || !box.height) return false;
      points.push({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
    }
    return points;
  }, queries, { timeout: 5000 });
  try {
    return await matches.jsonValue();
  } finally {
    await matches.dispose();
  }
}
