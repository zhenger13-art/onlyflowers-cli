import qrcode from 'qrcode';

const quietZone = 4;
const ansiReset = '\x1b[0m';
// ANSI 256-color palette entries 16 (#000000) and 231 (#ffffff) resist terminal themes.
const ansiBgWhite = '\x1b[48;5;231m';
const ansiBgBlack = '\x1b[48;5;16m';
// Drawing white half-blocks on a pure-black cell background bridges line-height gaps cleanly.
const ansiWhiteOnBlack = '\x1b[38;5;231;48;5;16m';

/** Each terminal cell carries two vertical modules, with dark foreground ink. */
export function renderTerminalQr(text: string): string {
  const { modules } = qrcode.create(text, { errorCorrectionLevel: 'M' });
  const margin = ' '.repeat(quietZone);
  const blank = ' '.repeat(modules.size + 2 * quietZone);
  const border = Array<string>(quietZone / 2).fill(blank);
  const rows = [...border];
  for (let y = 0; y < modules.size; y += 2) {
    let row = margin;
    for (let x = 0; x < modules.size; x++) {
      const upper = modules.get(y, x);
      // QR sizes are odd, so the last lower half stays white.
      const lower = y + 1 < modules.size && modules.get(y + 1, x);
      row += upper ? (lower ? '█' : '▀') : (lower ? '▄' : ' ');
    }
    rows.push(row + margin);
  }
  return [...rows, ...border].join('\n');
}

/** High-contrast TTY renderer that eliminates macOS/Linux terminal line-spacing gaps. */
export function renderAnsiTerminalQr(text: string): string {
  const { modules } = qrcode.create(text, { errorCorrectionLevel: 'M' });
  const totalCols = modules.size + 2 * quietZone;
  const blankRow = ansiBgWhite + ' '.repeat(totalCols) + ansiReset;
  const border = Array<string>(quietZone / 2).fill(blankRow);
  const margin = ' '.repeat(quietZone);
  const rows = [...border];
  for (let y = 0; y < modules.size; y += 2) {
    let style = ansiBgWhite;
    let row = style + margin;
    for (let x = 0; x < modules.size; x++) {
      const upper = modules.get(y, x);
      const lower = y + 1 < modules.size && modules.get(y + 1, x);
      const nextStyle = upper && lower ? ansiBgBlack : !upper && !lower ? ansiBgWhite : ansiWhiteOnBlack;
      const glyph = upper === lower ? ' ' : upper ? '▄' : '▀';
      if (nextStyle !== style) {
        row += nextStyle;
        style = nextStyle;
      }
      row += glyph;
    }
    if (style !== ansiBgWhite) row += ansiBgWhite;
    rows.push(row + margin + ansiReset);
  }
  return [...rows, ...border].join('\n');
}

/** Rasterize the emitted glyphs without consulting the encoder's matrix. */
export function terminalQrToRgba(renderedText: string) {
  const rows = renderedText.split('\n');
  const columns = rows[0]?.length ?? 0;
  if (!columns || rows.some(row => row.length !== columns || /[^ ▀▄█]/u.test(row))) {
    throw new Error('Invalid terminal QR text');
  }

  const scale = 4;
  const width = columns * scale;
  const height = rows.length * 2 * scale;
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  for (const [rowIndex, row] of rows.entries()) {
    for (let y = 0; y < 2 * scale; y++) {
      const half = y < scale ? '▀' : '▄';
      const offset = (rowIndex * 2 * scale + y) * width;
      for (let x = 0; x < width; x++) {
        const glyph = row[Math.floor(x / scale)];
        if (glyph === '█' || glyph === half) {
          const pixel = (offset + x) * 4;
          data.fill(0, pixel, pixel + 3);
        }
      }
    }
  }
  return { data, width, height };
}
