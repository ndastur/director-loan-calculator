// Money is integer pence throughout. Rates are basis points (3575 = 35.75%).

export function toPence(input) {
  if (typeof input === 'number') return Math.round(input * 100);
  const clean = String(input).replace(/[£,\s]/g, '');
  if (!/^-?\d+(\.\d{0,2})?$/.test(clean)) throw new Error(`Invalid amount: ${input}`);
  const [whole, frac = ''] = clean.replace('-', '').split('.');
  const pence = Number(whole) * 100 + Number((frac + '00').slice(0, 2));
  return clean.startsWith('-') ? -pence : pence;
}

export function applyBp(pence, bp) {
  return Math.round((pence * bp) / 10000);
}

export function formatPence(p, { sign = false } = {}) {
  const neg = p < 0;
  const abs = Math.abs(Math.round(p));
  const pounds = Math.floor(abs / 100).toLocaleString('en-GB');
  const s = `£${pounds}.${String(abs % 100).padStart(2, '0')}`;
  if (neg) return `-${s}`;
  return sign && p > 0 ? `+${s}` : s;
}

export function formatBp(bp) {
  return `${(bp / 100).toFixed(2).replace(/\.?0+$/, '')}%`;
}
