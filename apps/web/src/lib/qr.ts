import qrcode from 'qrcode-generator';

/**
 * A QR code of `text` as one SVG path in module units, for the public page's "Show QR code".
 * Drawn by React, so no generated markup is put into the page. Error correction M: readable when
 * printed small or a little worn.
 */
export function qrCode(text: string): { size: number; path: string } {
  const code = qrcode(0, 'M');
  code.addData(text);
  code.make();
  const size = code.getModuleCount();
  let path = '';
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      if (code.isDark(row, col)) path += `M${col} ${row}h1v1h-1z`;
    }
  }
  return { size, path };
}
