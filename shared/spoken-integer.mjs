const digits = '零一二三四五六七八九';

function chineseSection(value, omitLeadingOne = true) {
  let result = '';
  let zero = false;
  for (const [divisor, suffix] of [[1000, '千'], [100, '百'], [10, '十'], [1, '']]) {
    const digit = Math.floor(value / divisor) % 10;
    if (!digit) {
      if (result && value % divisor) zero = true;
      continue;
    }
    if (zero) result += '零';
    if (!(omitLeadingOne && !result && divisor === 10 && digit === 1)) result += digits[digit];
    result += suffix;
    zero = false;
  }
  return result;
}

function chineseInteger(value) {
  if (value < 10000) return chineseSection(value);
  const remainder = value % 10000;
  return `${chineseSection(Math.floor(value / 10000))}万${remainder ? `${remainder < 1000 ? '零' : ''}${chineseSection(remainder, false)}` : ''}`;
}

export function parseSpokenInteger(text) {
  if (/^[1-9]\d{0,5}$/.test(text)) {
    const value = Number(text);
    return value <= 100000 ? value : null;
  }
  if (!/^[零一二三四五六七八九十百千万两]+$/.test(text) || (text !== '两' && /两(?![百千万])/.test(text))) return null;
  const normalized = text.replaceAll('两', '二');
  let total = 0;
  let section = 0;
  let number = 0;
  for (const char of normalized) {
    const digit = digits.indexOf(char);
    if (digit !== -1) number = digit;
    else if (char === '万') {
      total += (section + number) * 10000;
      section = 0;
      number = 0;
    } else {
      section += (number || 1) * ({十: 10, 百: 100, 千: 1000}[char]);
      number = 0;
    }
  }
  const value = total + section + number;
  return value >= 1 && value <= 100000 && chineseInteger(value) === normalized ? value : null;
}

