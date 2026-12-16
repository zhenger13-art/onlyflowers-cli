import jsqr from 'jsqr';
import { expect, it } from 'vitest';
import { renderAnsiTerminalQr, renderTerminalQr, terminalQrToRgba } from '../src/qr.js';

it.each([
  'weixin://wxpay/bizpayurl?pr=OnlyFlowersTest123',
  'https://qr.alipay.com/bax0123456789abcdef',
])('recovers the exact bytes of %s from the printed QR glyphs', text => {
  const rendered = Buffer.from(renderTerminalQr(text), 'utf8').toString('utf8');
  const { data, width, height } = terminalQrToRgba(rendered);
  const decoded = jsqr.default(data, width, height, { inversionAttempts: 'dontInvert' });
  expect(decoded?.binaryData).toEqual([...Buffer.from(text, 'utf8')]);
});

it('renders high-contrast 256-color ANSI QR rows with seamless black-background cells', () => {
  const plainRows = renderTerminalQr('https://api.onlyflowers.com.cn/v1/cli/auth/device/verify?code=ABCD-EFGH').split('\n');
  const ansiRows = renderAnsiTerminalQr('https://api.onlyflowers.com.cn/v1/cli/auth/device/verify?code=ABCD-EFGH').split('\n');
  expect(ansiRows).toHaveLength(plainRows.length);
  for (let i = 0; i < ansiRows.length; i++) {
    expect(ansiRows[i]).toContain('\x1b[48;5;231m');
    expect(ansiRows[i]!.endsWith('\x1b[0m')).toBe(true);
    const stripped = ansiRows[i]!.replace(/\x1b\[[0-9;]*m/g, '');
    expect(stripped).toHaveLength(plainRows[i]!.length);
  }
});

it('preserves four blank modules on each side and the final half row', () => {
  const rows = renderTerminalQr('test').split('\n');
  const width = rows[0]!.length;
  const blank = ' '.repeat(width);
  expect(rows.length * 2).toBe(width + 1);
  expect(rows.slice(0, 2)).toEqual([blank, blank]);
  expect(rows.slice(-2)).toEqual([blank, blank]);
  for (const row of rows) {
    expect(row).toHaveLength(width);
    expect(row).toMatch(/^ {4}[ ▀▄█]+ {4}$/u);
  }
  expect(rows.at(-3)).toMatch(/^ {4}▀[ ▀]*$/u);
});

it.each(['', '█\n██', '█?'])('rejects malformed QR glyphs %j', rendered => {
  expect(() => terminalQrToRgba(rendered)).toThrow('Invalid terminal QR text');
});
