import { describe, expect, it } from 'vitest';
import { amount, csvField, csvFile } from '../../src/bookings/export';

describe('csvField', () => {
  it('turns text a spreadsheet would run as a formula into text', () => {
    expect(csvField('=1+1')).toBe("'=1+1");
    expect(csvField('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(csvField('+cmd|calc')).toBe("'+cmd|calc");
    expect(csvField('-2+3')).toBe("'-2+3");
    expect(csvField('\tTab')).toBe("'\tTab");
  });

  it('treats arithmetic, full-width signs and hidden lead characters in text as formulas', () => {
    expect(csvField('-100-900')).toBe("'-100-900");
    expect(csvField('+63 917 123 4567')).toBe("'+63 917 123 4567");
    expect(csvField('\uFF1D1+1')).toBe("'\uFF1D1+1");
    expect(csvField('\uFF20SUM(A1)')).toBe("'\uFF20SUM(A1)");
    expect(csvField('  =1+1')).toBe("'  =1+1");
    expect(csvField('\u200B=1+1')).toBe("'\u200B=1+1");
    expect(csvField('Ana Reyes')).toBe('Ana Reyes');
  });

  it('leaves amounts as they are and writes phone numbers so spreadsheets keep them as text', () => {
    expect(csvField({ phone: '+63 917 123 4567' })).toBe(String.raw`"=""+63 917 123 4567"""`);
    expect(csvField({ phone: '+639171234567' })).toBe(String.raw`"=""+639171234567"""`);
    expect(csvField({ phone: '09171234567' })).toBe(String.raw`"=""09171234567"""`);
    expect(csvField({ phone: '(02) 8123-4567' })).toBe(String.raw`"=""(02) 8123-4567"""`);
    expect(csvField({ amount: '-200.00' })).toBe('-200.00');
    expect(csvField(3)).toBe('3');
    expect(csvField(null)).toBe('');
  });

  it('still neutralizes a phone or an amount not in its exact shape', () => {
    expect(csvField({ phone: '-5-3' })).toBe("'-5-3");
    expect(csvField({ phone: '=1+1' })).toBe("'=1+1");
    expect(csvField({ amount: '-1-1' })).toBe("'-1-1");
  });

  it('quotes commas, quotes and line breaks', () => {
    expect(csvField('a, b')).toBe('"a, b"');
    expect(csvField('say "hi"')).toBe('"say ""hi"""');
    expect(csvField('one\ntwo')).toBe('"one\ntwo"');
    expect(csvField('=a,b')).toBe(`"'=a,b"`);
  });
});

describe('csvFile and amount', () => {
  it('writes a byte-order mark and CRLF line ends', () => {
    expect(csvFile(['A', 'B'], [[1, 'x']])).toBe('\uFEFFA,B\r\n1,x\r\n');
  });

  it('writes minor units as plain decimals', () => {
    expect(amount(108000)).toEqual({ amount: '1080.00' });
    expect(amount(5)).toEqual({ amount: '0.05' });
    expect(amount(-20050)).toEqual({ amount: '-200.50' });
    expect(amount(0)).toEqual({ amount: '0.00' });
  });
});
