// Turns "tomorrow 9am" or "every weekday at 8" into a date.
// Plain code rather than the model, because small models are bad at dates.
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const NUM = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, fifteen: 15, twenty: 20, thirty: 30, half: 0.5 };
const UNIT = { minute: 6e4, min: 6e4, hour: 36e5, hr: 36e5, day: 864e5, week: 6048e5 };
const DAY_RE = /\b(sun|mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?)(?:day)?s?\b/g;
const dayIndex = s => DAYS.findIndex(d => d.startsWith(s.slice(0, 3)));

function clock(s) {
  let m;
  if (/\bnoon\b|\bmidday\b/.test(s)) return [12, 0];
  if (/\bmidnight\b/.test(s)) return [0, 0];
  if ((m = /\b(\d{1,2})(?:[:.](\d{2}))?\s*([ap])\.?m\b/.exec(s))) {
    const h = Number(m[1]), min = Number(m[2] || 0);
    return h >= 1 && h <= 12 && min < 60 ? [(h % 12) + (m[3] === 'p' ? 12 : 0), min] : null;
  }
  if ((m = /\b([01]?\d|2[0-3]):([0-5]\d)\b/.exec(s))) {
    let h = Number(m[1]);
    if (h < 12 && /\b(tonight|evening|afternoon|night)\b/.test(s)) h += 12;
    return [h, Number(m[2])];
  }
  if ((m = /\bat (\d{1,2})(?:\s*o'?clock)?\b/.exec(s)) && Number(m[1]) < 24) {
    let h = Number(m[1]);
    if (h >= 1 && h <= 7 && !/morning/.test(s)) h += 12;            // "at 5" means 5 pm
    else if (h < 12 && /tonight|evening|night/.test(s)) h += 12;
    return [h, 0];
  }
  if (/\bmorning\b/.test(s)) return [9, 0];
  if (/\bafternoon\b/.test(s)) return [14, 0];
  if (/\bevening\b/.test(s)) return [18, 0];
  if (/\btonight\b|\bnight\b/.test(s)) return [20, 0];
  return null;
}

export function nextRun(rule, after = new Date()) {
  if (rule.ms) return new Date(after.getTime() + rule.ms);
  const d = new Date(after);
  d.setHours(rule.h, rule.m, 0, 0);
  if (rule.dom) {
    const put = () => d.setDate(Math.min(rule.dom, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
    put();
    if (d <= after) { d.setDate(1); d.setMonth(d.getMonth() + 1); put(); }
    return d;
  }
  while (d <= after || !rule.days.includes(d.getDay())) d.setDate(d.getDate() + 1);
  return d;
}

export function parseWhen(input, now = new Date()) {
  const s = String(input || '').toLowerCase().replace(/,/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s) return null;
  const t = clock(s);
  const [h, m] = t || [9, 0];
  let x;

  if (/\b(every|each|daily|weekly|monthly|hourly)\b/.test(s)) {
    let rule = null;
    const days = [...s.matchAll(DAY_RE)].map(r => dayIndex(r[1]));
    if (/\bhourly\b/.test(s)) rule = { ms: 36e5 };
    else if ((x = /(?:every|each)\s+(?:(\d+|[a-z]+)\s+)?(minute|min|hour|hr)s?\b/.exec(s)) && (!x[1] || NUM[x[1]] || Number(x[1])))
      rule = { ms: Math.max(5 * 6e4, (x[1] ? Number(x[1]) || NUM[x[1]] : 1) * UNIT[x[2]]) };
    else if (/weekday|working day/.test(s)) rule = { days: [1, 2, 3, 4, 5], h, m };
    else if (/weekend/.test(s)) rule = { days: [0, 6], h, m };
    else if (/month/.test(s)) rule = { dom: Math.min(31, Number((/(\d{1,2})(?:st|nd|rd|th)/.exec(s) || [])[1]) || now.getDate()), h, m };
    else if (days.length) rule = { days, h, m };
    else if (/week/.test(s)) rule = { days: [now.getDay()], h, m };
    else if (/daily|day|morning|evening|night|afternoon/.test(s)) rule = { days: [0, 1, 2, 3, 4, 5, 6], h, m };
    return rule && { at: nextRun(rule, now), repeat: rule };
  }

  if ((x = /\b(?:in|after)\s+(?:about\s+)?(\d+(?:\.\d+)?|[a-z]+)\s+(?:an?\s+|of\s+)?(minute|min|hour|hr|day|week)s?\b/.exec(s))) {
    const n = Number(x[1]) || NUM[x[1]];
    if (n) {
      const d = new Date(now.getTime() + n * UNIT[x[2]]);
      if (t && /day|week/.test(x[2])) d.setHours(h, m, 0, 0);
      return { at: d, repeat: null };
    }
  }

  if (/^\d{4}-\d\d-\d\d/.test(s)) {
    const d = new Date(s.length === 10 ? `${s}T09:00` : s.replace(' ', 'T').toUpperCase());
    if (!isNaN(d)) return { at: d, repeat: null };
  }

  const d = new Date(now); d.setHours(h, m, 0, 0);
  const mon = 'jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec';
  if ((x = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${mon})[a-z]*(?:\\s+(\\d{4}))?`).exec(s)) ||
      (x = new RegExp(`\\b(${mon})[a-z]*\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?:\\s+(\\d{4}))?`).exec(s))) {
    const [dom, name] = isNaN(x[1]) ? [Number(x[2]), x[1]] : [Number(x[1]), x[2]];
    d.setFullYear(Number(x[3]) || now.getFullYear(), MONTHS.indexOf(name), dom);
    if (d.getDate() !== dom) return null;                             // 31 Feb
    if (!x[3] && d < now) d.setFullYear(d.getFullYear() + 1);
    return { at: d, repeat: null };
  }
  const plus = n => { d.setDate(d.getDate() + n); return { at: d, repeat: null }; };
  if (/day after tomorrow/.test(s)) return plus(2);
  if (/\btomorrow\b|\btmrw?\b/.test(s)) return plus(1);
  if (/\bnext week\b/.test(s)) return plus(7);
  if (/\bweekend\b/.test(s)) return plus((6 - d.getDay() + 7) % 7 || 7);
  const named = [...s.matchAll(DAY_RE)][0];
  if (named) {
    const add = (dayIndex(named[1]) - d.getDay() + 7) % 7;
    return plus(add === 0 && (d <= now || /\bnext\b/.test(s)) ? 7 : add);
  }
  if (t) return d <= now ? plus(1) : { at: d, repeat: null };
  if (/\btoday\b/.test(s)) return { at: new Date(now.getTime() + 36e5), repeat: null };
  return null;
}

export function sayWhen(value, now = new Date()) {
  const d = new Date(value);
  const time = d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true });
  const diff = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 864e5);
  if (diff === 0) return `today at ${time}`;
  if (diff === 1) return `tomorrow at ${time}`;
  if (diff === -1) return `yesterday at ${time}`;
  const opts = { weekday: 'short', day: 'numeric', month: 'short' };
  if (d.getFullYear() !== now.getFullYear()) opts.year = 'numeric';
  return `${d.toLocaleDateString('en-IN', opts)} at ${time}`;
}

export function sayRepeat(r) {
  if (!r) return '';
  if (r.ms) { const mins = r.ms / 6e4; return mins % 60 ? `every ${mins} minutes` : mins === 60 ? 'every hour' : `every ${mins / 60} hours`; }
  if (r.dom) return `monthly on day ${r.dom}`;
  if (r.days.length === 7) return 'every day';
  if (r.days.join() === '1,2,3,4,5') return 'every weekday';
  return `every ${r.days.map(i => DAYS[i][0].toUpperCase() + DAYS[i].slice(1)).join(', ')}`;
}
