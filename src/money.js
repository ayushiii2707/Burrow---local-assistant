// Reads bank statement CSV files. All the sums are plain code, so the model cannot get them wrong.
import { all, run } from './db.js';

export function parseCSV(text) {
  const rows = []; let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += c; }
    else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell.trim()); cell = ''; }
    else if (c === '\n') { row.push(cell.trim()); rows.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  if (cell || row.length) { row.push(cell.trim()); rows.push(row); }
  return rows.filter(r => r.some(Boolean));
}

const CATEGORIES = [
  ['Groceries', /bigbasket|blinkit|zepto|instamart|dmart|grocer|supermarket|whole foods|trader joe/i],
  ['Eating out', /swiggy|zomato|doordash|restaurant|cafe|coffee|starbucks|domino|mcdonald|pizza/i],
  ['Travel', /uber|ola\b|rapido|irctc|indigo|air india|makemytrip|metro|petrol|fuel|airline|hotel|airbnb/i],
  ['Subscriptions', /netflix|spotify|prime|hotstar|youtube|icloud|apple\.com|google one|openai|subscription/i],
  ['Bills', /electric|water|gas bill|broadband|airtel|jio|vodafone|insurance|rent|adani|tata power|bescom/i],
  ['Shopping', /amazon|flipkart|myntra|ajio|nykaa|ikea|shop/i],
  ['Health', /pharm|apollo|1mg|hospital|clinic|doctor|gym|cult\.?fit/i],
];
const category = (d, amount) => (amount > 0 ? 'Money in' : (CATEGORIES.find(([, re]) => re.test(d)) || ['Other'])[0]);

function isoDate(s) {
  let m;
  if ((m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(s))) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  if ((m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/.exec(s))) {
    let [, d, mo, y] = m;
    if (Number(mo) > 12) [d, mo] = [mo, d];                    // US order; otherwise day first
    return `${y.length === 2 ? `20${y}` : y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }
  const t = new Date(s);
  return isNaN(t) ? null : `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
}
const num = s => { const v = String(s || '').replace(/[^\d.()-]/g, ''); const n = parseFloat(v.replace(/[()]/g, '')); return isNaN(n) ? 0 : /^\(/.test(v) ? -Math.abs(n) : n; };

export function importCSV(text, source) {
  const rows = parseCSV(text);
  const at = rows.findIndex(r => r.some(c => /date/i.test(c)) && r.some(c => /amount|debit|credit|withdraw|deposit/i.test(c)));
  if (at < 0) throw new Error('I could not find date and amount columns in that file.');
  const head = rows[at], col = re => head.findIndex(c => re.test(c));
  const c = { date: col(/date/i), desc: col(/desc|narrat|detail|particular|merchant|payee|remark/i), amount: col(/^(?!.*balance).*amount/i), out: col(/debit|withdraw/i), in: col(/credit|deposit/i), kind: col(/^(type|dr.?\/?.?cr)/i) };
  run('DELETE FROM txns WHERE source=?', source);               // importing the same file again replaces it
  let n = 0;
  for (const r of rows.slice(at + 1)) {
    const date = isoDate(r[c.date] || '');
    if (!date) continue;
    let amount = c.out >= 0 || c.in >= 0 ? Math.abs(num(r[c.in])) - Math.abs(num(r[c.out])) : num(r[c.amount]);
    if (c.kind >= 0 && c.out < 0) amount = /dr|debit/i.test(r[c.kind]) ? -Math.abs(amount) : Math.abs(amount);
    if (!amount) continue;
    const desc = r[c.desc] || 'Unknown';
    run('INSERT INTO txns(date,description,amount,category,source) VALUES(?,?,?,?,?)', date, desc, amount, category(desc, amount), source);
    n++;
  }
  if (!n) throw new Error('I found the columns but no transactions.');
  return n;
}

export const cash = n => `₹${Math.abs(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const merchant = d => d.toLowerCase().replace(/\b(upi|pos|neft|imps|ach|txn|ref|card|payment|to|from)\b/g, ' ').replace(/[^a-z ]+/g, ' ').replace(/\s+/g, ' ').trim().split(' ').slice(0, 2).join(' ');
const days = (a, b) => Math.abs(new Date(a) - new Date(b)) / 864e5;

export function overview() {
  const rows = all('SELECT * FROM txns ORDER BY date');
  if (!rows.length) return null;
  const spent = rows.filter(r => r.amount < 0);
  const by = {};
  for (const r of spent) by[r.category] = (by[r.category] || 0) - r.amount;
  const duplicates = [], groups = {};
  spent.forEach((r, i) => {
    const twin = spent.slice(i + 1).find(o => o.amount === r.amount && merchant(o.description) === merchant(r.description) && days(o.date, r.date) <= 2);
    if (twin) duplicates.push({ description: r.description, amount: -r.amount, dates: [r.date, twin.date] });
    (groups[merchant(r.description)] ||= []).push(r);
  });
  const recurring = [];
  for (const g of Object.values(groups)) {
    const gaps = g.slice(1).map((r, i) => days(r.date, g[i].date));
    const similar = g.every(r => Math.abs(r.amount - g[0].amount) <= Math.abs(g[0].amount) * 0.1);
    if (g.length >= 2 && similar && gaps.every(x => x >= 26 && x <= 34)) recurring.push({ description: g[0].description, amount: -g.at(-1).amount, last: g.at(-1).date });
  }
  return {
    from: rows[0].date, to: rows.at(-1).date, count: rows.length,
    moneyIn: rows.filter(r => r.amount > 0).reduce((a, r) => a + r.amount, 0), moneyOut: spent.reduce((a, r) => a - r.amount, 0),
    categories: Object.entries(by).sort((a, b) => b[1] - a[1]), duplicates, recurring,
  };
}

export function describe(o = overview()) {
  if (!o) return 'No bank statement has been added yet. Attach a CSV export from your bank to get started.';
  const lines = [`From ${o.from} to ${o.to}: ${cash(o.moneyOut)} spent, ${cash(o.moneyIn)} received.`, `Where it went: ${o.categories.map(([c, n]) => `${c} ${cash(n)}`).join(', ')}.`];
  if (o.recurring.length) lines.push(`Repeats monthly: ${o.recurring.map(r => `${r.description} ${cash(r.amount)}`).join(', ')}.`);
  if (o.duplicates.length) lines.push(`Possible double charges: ${o.duplicates.map(d => `${d.description} ${cash(d.amount)} on ${d.dates.join(' and ')}`).join('; ')}.`);
  return lines.join('\n');
}
