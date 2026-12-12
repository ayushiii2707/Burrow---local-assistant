const $ = s => document.querySelector(s);
// Builds elements from plain text, so nothing a message contains can run as code.
const h = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) k in e && k !== 'list' ? (e[k] = v) : e.setAttribute(k, v);
  e.append(...kids.flat().filter(k => k !== null && k !== undefined && k !== false));
  return e;
};
async function api(method, path, body) {
  const r = await fetch('/api/' + path, { method, body: body && JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401) { if (!$('#login').open) $('#login').showModal(); throw new Error('Sign in first.'); }
  if (!r.ok) throw new Error(j.error || 'That did not work.');
  return j;
}
const time = ts => new Date(ts).toLocaleString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

/* Chat */
let decided = {}, lastTs = 0, files = [], heard = null;
const log = $('#log');
function linkify(text) {
  return text.split(/(https?:\/\/[^\s<>"]+|\/p\/[\w-]+)/).map((p, i) => (i % 2 ? h('a', { href: p, target: '_blank', rel: 'noreferrer' }, p.startsWith('/p/') ? 'Open the page' : p) : p));
}
function show(m) {
  $('.hello')?.remove(); $('.typing')?.remove();
  if (m.ts - lastTs > 30 * 6e4) log.append(h('div', { className: 'when' }, time(m.ts)));
  lastTs = m.ts;
  const text = m.content.replace(/<outside>[\s\S]*?<\/outside>/g, '(attached)');
  const el = h('div', { className: `msg ${m.role}` }, (m.meta.images || []).filter(Boolean).map(f => h('img', { src: `/files/${f}`, alt: 'Your picture' })), linkify(text));
  if (m.meta.approval) {
    const id = m.meta.approval, acts = h('div', { className: 'acts' });
    acts.dataset.id = id;
    const draw = () => {
      el.classList.toggle('ask', !decided[id]);
      acts.replaceChildren(...(decided[id] ? [h('span', { className: 'small soft' }, decided[id] === 'approved' ? 'You said yes' : 'You said no')]
        : [true, false].map(yes => h('button', { className: yes ? 'go' : '', onclick: () => { decided[id] = yes ? 'approved' : 'declined'; draw(); if (yes) working(); api('POST', 'decide', { id, yes }).catch(alertText); } }, yes ? 'Yes, go ahead' : 'No'))));
    };
    acts.redraw = draw; draw(); el.append(acts);
  }
  log.append(el); log.scrollTop = log.scrollHeight;
  if (m.role === 'assistant' && heard) { heard(m.content); heard = null; }
}
function working() {
  if ($('.typing')) return;
  log.append(h('div', { className: 'msg typing', 'aria-label': 'Burrow is working' }, h('i'), h('i'), h('i')));
  log.scrollTop = log.scrollHeight;
}
const alertText = e => { $('.typing')?.remove(); log.append(h('div', { className: 'when bad' }, e.message)); log.scrollTop = log.scrollHeight; };

async function sendText(text) {
  const out = files; files = []; chips();
  if (!text && !out.length) return;
  try { await api('POST', 'message', { text, files: out }); working(); } catch (e) { alertText(e); }
}
const box = $('#text');
const grow = () => { box.style.height = 'auto'; box.style.height = box.scrollHeight + 2 + 'px'; };
box.oninput = grow;
box.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('#form').requestSubmit(); } };
$('#form').onsubmit = e => { e.preventDefault(); const t = box.value.trim(); box.value = ''; grow(); sendText(t); };
const chips = () => $('#chips').replaceChildren(...files.map((f, i) => h('button', { type: 'button', title: 'Remove', onclick: () => { files.splice(i, 1); chips(); } }, `${f.name} ×`)));
async function attach(list) {
  for (const f of list) {
    const url = await new Promise(r => { const x = new FileReader(); x.onload = () => r(x.result); x.readAsDataURL(f); });
    files.push({ name: f.name || 'picture.png', type: f.type, data: url.slice(url.indexOf(',') + 1) });
  }
  chips();
}
$('#file').onchange = e => { attach(e.target.files).then(() => (e.target.value = '')); };
box.onpaste = e => { if (e.clipboardData.files.length) { e.preventDefault(); attach(e.clipboardData.files); } };
document.ondragover = e => e.preventDefault();
document.ondrop = e => { e.preventDefault(); attach(e.dataTransfer.files); };

const hello = phone => h('div', { className: 'hello' }, h('img', { src: '/icon.svg', alt: '' }), h('h1', {}, "Hi, I'm Burrow"),
  h('p', { className: 'soft' }, 'I live on this computer. Text me things to remember, do or keep an eye on. I ask before I send, buy or submit anything.'),
  !phone && h('div', { className: 'warn' }, 'Want to text me from your phone? ', h('button', { className: 'go', onclick: () => open('connections') }, 'Connect WhatsApp or Telegram')),
  h('div', { className: 'tries' }, ['Remind me to call the dentist tomorrow at 11am', 'I always take the window seat, and I am vegetarian', 'Add milk, eggs and coffee to my shopping list', 'Find a good ramen recipe and make a page for it'].map(t => h('button', { onclick: () => sendText(t) }, t))));

/* Talking out loud: listens until you pause, answers, then listens again. */
async function talk() {
  const dialog = $('#talk'), words = $('#talktext');
  let stream, live = true, audio;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch { return alertText(new Error('Burrow needs the microphone for that.')); }
  const ac = new AudioContext(), an = ac.createAnalyser(); ac.createMediaStreamSource(stream).connect(an);
  const data = new Uint8Array(an.fftSize);
  const stop = () => { live = false; heard = null; audio?.pause(); stream.getTracks().forEach(t => t.stop()); ac.close().catch(() => {}); if (dialog.open) dialog.close(); };
  $('#hang').onclick = stop; dialog.onclose = () => live && stop(); dialog.showModal();
  while (live) {
    words.textContent = 'Listening…';
    const rec = new MediaRecorder(stream), parts = [];
    rec.ondataavailable = e => parts.push(e.data);
    const done = new Promise(r => (rec.onstop = r)); rec.start();
    let spoke = 0, silent = Date.now();
    while (live) {
      await new Promise(r => setTimeout(r, 60));
      an.getByteTimeDomainData(data);
      const v = Math.sqrt(data.reduce((s, x) => s + (x - 128) ** 2, 0) / data.length);
      $('#orb').style.setProperty('--v', 1 + Math.min(v / 60, 0.35));
      if (v > 5) { spoke++; silent = Date.now(); }
      if (spoke > 4 && Date.now() - silent > 1300) break;
    }
    rec.stop(); await done;
    if (!live) break;
    words.textContent = 'Thinking…';
    try {
      const r = await fetch('/api/listen', { method: 'POST', body: new Blob(parts) }), j = await r.json();
      if (!r.ok) throw new Error(j.error);
      if (!j.text) continue;
      words.textContent = j.text;
      const reply = new Promise(res => (heard = res));
      await sendText(j.text);
      const answer = await reply;
      if (!live) break;
      words.textContent = answer;
      const s = await fetch('/api/speak', { method: 'POST', body: JSON.stringify({ text: answer }) });
      audio = new Audio(URL.createObjectURL(await s.blob()));
      await new Promise(res => { audio.onended = audio.onerror = audio.onpause = res; audio.play().catch(res); });
    } catch (e) { stop(); alertText(e); }
  }
}
$('#call').onclick = talk;

/* Panels */
const row = (main, sub, label, act) => h('div', { className: 'row' }, h('div', {}, main, sub && h('div', { className: 'small soft' }, sub)), act && h('button', { onclick: act }, label));
const list = (rows, empty) => (rows.length ? h('div', { className: 'rows' }, rows) : h('p', { className: 'soft' }, empty));
const drop = (path, view) => async () => { await api('DELETE', path); open(view); };
const field = (label, props = {}) => h('label', {}, label, h('input', props));
const money = n => '₹' + Math.abs(n).toLocaleString('en-IN', { maximumFractionDigits: 0 });
const note = h('p', { className: 'small', role: 'status' });
const tell = (text, bad) => { note.textContent = text; note.className = bad ? 'small bad' : 'small soft'; note.scrollIntoView({ block: 'nearest' }); };
const save = (fn, view) => async e => { e?.preventDefault?.(); tell('Saving…'); try { await fn(); if (view) await open(view); tell('Saved.'); } catch (x) { tell(x.message, true); } };

const views = {
  async plans() {
    const [plans, items] = await Promise.all([api('GET', 'plans'), api('GET', 'lists')]);
    const lists = Object.groupBy(items, i => i.list);
    return [h('h1', {}, 'Plans'), h('p', { className: 'soft' }, 'What Burrow will do without being asked again.'),
      list(plans.map(p => row(p.title, [p.next_at ? time(p.next_at) : p.kind === 'place' ? `when you ${p.data.on === 'leave' ? 'leave' : 'get to'} ${p.data.place}` : '', p.repeatText, p.last?.startsWith('failed') ? p.last : ''].filter(Boolean).join(' · '), 'Cancel', drop(`plans?id=${p.id}`, 'plans'))), 'Nothing yet. Try "remind me to stretch every weekday at 4pm".'),
      ...Object.entries(lists).flatMap(([name, its]) => [h('h2', {}, name[0].toUpperCase() + name.slice(1) + ' list'), list(its.map(i => row(i.text, '', 'Done', drop(`lists?id=${i.id}`, 'plans'))), '')])];
  },
  async memory() {
    const rows = await api('GET', 'memory'), input = h('input', { placeholder: 'Something Burrow should know', 'aria-label': 'New memory' });
    return [h('h1', {}, 'Memory'), h('p', { className: 'soft' }, 'Everything Burrow knows about you. Deleting an entry removes it for good.'),
      h('form', { className: 'fields', onsubmit: save(() => api('POST', 'memory', { text: input.value }), 'memory') }, h('label', {}, input), h('button', { className: 'go' }, 'Add')),
      list(rows.map(m => row(m.text, m.scope === 'owner' ? '' : 'From a group chat, used only there', 'Delete', drop(`memory?id=${m.id}`, 'memory'))), 'Nothing saved yet.'), note];
  },
  async money() {
    const { overview: o, recent } = await api('GET', 'money');
    const head = [h('h1', {}, 'Money'), h('p', { className: 'soft' }, 'From bank statements you add. Attach a CSV export in Chat; it is read on this computer.')];
    if (!o) return [...head, h('p', {}, 'No statement yet.')];
    const top = o.categories[0]?.[1] || 1;
    return [...head, h('div', { className: 'figures' }, h('div', {}, h('b', {}, money(o.moneyOut)), 'spent'), h('div', {}, h('b', {}, money(o.moneyIn)), 'received'), h('div', {}, h('b', {}, String(o.count)), `transactions, ${o.from} to ${o.to}`)),
      ...o.duplicates.map(d => h('div', { className: 'warn' }, `Possible double charge: ${d.description}, ${money(d.amount)}, on ${d.dates.join(' and ')}.`)),
      h('h2', {}, 'Where it went'), h('div', {}, o.categories.map(([c, n]) => { const i = h('i'); i.style.width = `${(n / top) * 100}%`; return h('div', { className: 'bar' }, c, i, money(n)); })),
      ...(o.recurring.length ? [h('h2', {}, 'Repeats every month'), list(o.recurring.map(r => h('div', { className: 'row' }, h('div', {}, r.description, h('div', { className: 'small soft' }, `last on ${r.last}`)), h('span', {}, money(r.amount)))), '')] : []),
      h('h2', {}, 'Recent'), list(recent.map(t => h('div', { className: 'row' }, h('div', {}, t.description, h('div', { className: 'small soft' }, `${t.date} · ${t.category}`)), h('span', {}, (t.amount > 0 ? '+' : '') + money(t.amount)))), ''),
      h('p', {}, h('button', { onclick: drop('money', 'money') }, 'Delete all transactions'))];
  },
  async pages() {
    const rows = await api('GET', 'pages');
    return [h('h1', {}, 'Pages'), h('p', { className: 'soft' }, 'Plans, comparisons and itineraries Burrow wrote for you.'),
      list(rows.map(p => row(h('a', { href: `/p/${p.slug}`, target: '_blank' }, p.title), time(p.ts), 'Delete', drop(`pages?slug=${p.slug}`, 'pages'))), 'None yet. Try "make a page comparing three weekend trips from Mumbai".')];
  },
  async activity() {
    const rows = await api('GET', 'activity');
    return [h('h1', {}, 'Activity'), h('p', { className: 'soft' }, 'Every action Burrow took or asked to take, newest first.'),
      list(rows.map(a => h('div', { className: 'row' }, h('div', {}, a.tool.replace(/_/g, ' '), h('div', { className: 'small soft' }, `${time(a.ts)} · ${a.outcome.slice(0, 160)}`)))), 'Nothing yet.')];
  },
  async connections() {
    const c = await api('GET', 'connections'), s = c.settings;
    const check = (key, label, sub) => { const i = h('input', { type: 'checkbox', checked: s[key] }); i.onchange = save(() => api('POST', 'settings', { [key]: i.checked }).catch(e => { i.checked = !i.checked; throw e; })); return h('label', { className: 'check' }, i, h('span', {}, label, h('div', { className: 'small soft' }, sub))); };
    const channel = (which, on, help) => { const k = h('input', { type: 'password', autocomplete: 'off', placeholder: on ? 'Replace key' : 'Paste key' }); return [h('p', { className: 'small soft' }, help), h('form', { className: 'fields', onsubmit: save(() => api('POST', 'channel', { which, key: k.value }), 'connections') }, h('label', {}, k), h('button', { className: 'go' }, on ? 'Replace' : 'Connect'), on && h('button', { type: 'button', onclick: save(() => api('POST', 'channel', { which }), 'connections') }, 'Disconnect'))]; };
    const name = h('input', { value: s.name }), brief = h('input', { type: 'time', value: s.morningBrief }), qf = h('input', { type: 'number', min: 0, max: 23, value: s.quietFrom }), qt = h('input', { type: 'number', min: 0, max: 23, value: s.quietTo });
    const target = h('select', {}, [['web', 'This app'], [c.telegram.paired && s.homeThread.startsWith('tg:') ? s.homeThread : '', 'Telegram'], [c.whatsappThread, 'WhatsApp'], [c.twilio.thread, 'WhatsApp test (Twilio)']].filter(([v]) => v).map(([v, l]) => h('option', { value: v, selected: v === s.homeThread }, l)));
    const site = h('input', { placeholder: 'example.com' }), user = h('input', { autocomplete: 'off' }), pass = h('input', { type: 'password', autocomplete: 'new-password' });
    const pn = h('input', { placeholder: 'home' }), lat = h('input', { inputMode: 'decimal' }), lon = h('input', { inputMode: 'decimal' }), erase = h('input', { placeholder: 'erase everything' });
    const sid = h('input', { placeholder: 'AC…', autocomplete: 'off' }), tok = h('input', { type: 'password', autocomplete: 'off' }), num = h('input', { value: c.twilio.number, inputMode: 'tel' }), twOn = c.twilio.status !== 'off';
    const tOn = c.telegram.status !== 'off', wOn = c.whatsapp.status !== 'off';
    return [h('h1', {}, 'Connections'), note,
      h('h2', {}, 'You'), h('form', { className: 'fields', onsubmit: save(() => api('POST', 'settings', { name: name.value, morningBrief: brief.value, quietFrom: +qf.value, quietTo: +qt.value, homeThread: target.value })) },
        h('label', {}, 'Your name', name), h('label', {}, 'Morning brief at', brief), h('label', {}, 'Quiet from (hour)', qf), h('label', {}, 'Quiet until (hour)', qt), h('label', {}, 'Message me first in', target), h('button', { className: 'go' }, 'Save')),
      h('h2', {}, 'This Mac'), check('watchMail', 'Watch my mail', 'Uses the Mail app. Tells you about bills, travel changes and things that need a reply.'), check('watchCalendar', 'Watch my calendar', 'Uses the Calendar app. Warns you before events and adds them to the morning brief.'), check('browserVisible', "Show Burrow's Chrome window", 'Applies the next time it opens. Keep it on if you want to sign in to sites yourself.'), check('stayAwake', 'Stay awake while plugged in', 'Burrow cannot answer your phone while this Mac sleeps. Leave the lid open.'),
      h('h2', {}, 'WhatsApp'), h('p', {}, `Status: ${c.whatsapp.status}`), ...channel('whatsapp', wOn, 'On your phone, open WhatsApp > Settings > Agents > Add an agent. Name it Burrow, copy its API key and paste it here. Then send it "hi" in WhatsApp. WhatsApp is still rolling this out, so if you have no Agents menu, update WhatsApp or use Telegram for now. These chats pass through Meta and are not end-to-end encrypted.'),
      h('details', { open: twOn }, h('summary', {}, 'No Agents menu? Test WhatsApp through Twilio'),
        h('p', { className: 'small soft' }, "For trying it out only. You write to Twilio's shared test number, rejoin every 3 days, and Burrow can only write to you within 24 hours of your last message. Twilio charges for messages, and a free trial cannot send Burrow's replies. Chats pass through Twilio and Meta. Meta restricts general AI assistants on this service in most countries, so it could be cut off."),
        h('p', {}, `Status: ${c.twilio.status}`), c.twilio.code && h('div', { className: 'warn' }, `In WhatsApp, join the sandbox, then send this code to ${c.twilio.number}: ${c.twilio.code}`),
        h('form', { className: 'fields', onsubmit: save(() => api('POST', 'channel', { which: 'twilio', key: `${sid.value.trim()}:${tok.value.trim()}`, number: num.value }), 'connections') }, h('label', {}, 'Account SID', sid), h('label', {}, 'Auth Token', tok), h('label', {}, 'Twilio number', num), h('button', { className: 'go' }, twOn ? 'Replace' : 'Connect'), twOn && h('button', { type: 'button', onclick: save(() => api('POST', 'channel', { which: 'twilio' }), 'connections') }, 'Disconnect'))),
      h('h2', {}, 'Telegram'), h('p', {}, `Status: ${c.telegram.status}`), c.telegram.code && h('div', { className: 'warn' }, `Open @${c.telegram.bot || 'your bot'} in Telegram and send: ${c.telegram.code}`), ...channel('telegram', tOn, 'Message @BotFather, send /newbot, and paste the key it gives you. Add the bot to a group to share it. These chats pass through Telegram.'),
      h('h2', {}, 'Saved logins'), h('p', { className: 'small soft' }, 'Kept in your Mac Keychain. The model never sees them, and Burrow asks each time before filling one in.'), list(c.logins.map(l => row(l.site, l.username, 'Delete', drop(`login-vault?site=${l.site}`, 'connections'))), ''),
      h('form', { className: 'fields', onsubmit: save(() => api('POST', 'login-vault', { site: site.value, username: user.value, password: pass.value }), 'connections') }, h('label', {}, 'Website', site), h('label', {}, 'Username', user), h('label', {}, 'Password', pass), h('button', { className: 'go' }, 'Save login')),
      h('h2', {}, 'Places'), h('p', { className: 'small soft' }, 'For reminders like "when I get home". Your phone reports its location through a Shortcut; the README shows how.'), list(c.places.map(p => row(p.name, `${p.lat}, ${p.lon}${p.inside ? ' · you are here' : ''}`, 'Delete', drop(`places?id=${p.id}`, 'connections'))), ''),
      h('form', { className: 'fields', onsubmit: save(() => api('POST', 'places', { name: pn.value, lat: lat.value, lon: lon.value }), 'connections') }, h('label', {}, 'Name', pn), h('label', {}, 'Latitude', lat), h('label', {}, 'Longitude', lon), h('button', { type: 'button', onclick: () => navigator.geolocation.getCurrentPosition(p => { lat.value = p.coords.latitude.toFixed(5); lon.value = p.coords.longitude.toFixed(5); }, () => tell('This browser would not share your location.', true)) }, 'Use here'), h('button', { className: 'go' }, 'Save place')),
      h('details', {}, h('summary', {}, 'Phone location details'), c.location.urls.length ? c.location.urls.map(u => h('p', {}, 'Address: ', h('code', {}, u))) : h('p', { className: 'small' }, 'Start Burrow with --lan so your phone can reach it.'), h('p', {}, 'Key: ', h('code', {}, c.location.token))),
      h('h2', {}, 'Voice'), h('p', {}, c.voice ? 'Ready. Use Talk in Chat.' : 'Speaking works now. Run install.sh in the burrow folder to let Burrow listen too.'),
      h('h2', {}, 'Plug-ins'), list(Object.entries(c.plugins).map(([n, v]) => row(n, v)), 'None. Add local MCP servers under "mcp" in config.json.'),
      h('h2', {}, 'Your data'), h('p', {}, h('button', { onclick: async () => { const b = new Blob([JSON.stringify(await api('GET', 'export'), null, 2)]); h('a', { href: URL.createObjectURL(b), download: 'burrow-export.json' }).click(); } }, 'Download a copy')),
      h('form', { className: 'fields', onsubmit: async e => { e.preventDefault(); try { await api('POST', 'erase', { confirm: erase.value }); location.reload(); } catch (x) { tell(x.message, true); } } }, h('label', {}, 'Delete all messages, memories, logins and files. This cannot be undone. Type "erase everything".', erase), h('button', { className: 'bad' }, 'Erase'))];
  },
};

async function open(view) {
  for (const b of document.querySelectorAll('#nav button')) b.dataset.view === view ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current');
  $('#chat').hidden = view !== 'chat'; $('#panel').hidden = view === 'chat';
  if (view === 'chat') { log.scrollTop = log.scrollHeight; return box.focus(); }
  const keep = $('#panel').dataset.view === view ? $('#panel').scrollTop : 0;
  try { $('#panel').replaceChildren(...(await views[view]()).filter(Boolean)); } catch (e) { $('#panel').replaceChildren(h('p', { className: 'bad' }, e.message)); }
  $('#panel').dataset.view = view; $('#panel').scrollTop = keep;
}
$('#nav').onclick = e => { const v = e.target.dataset?.view; if (v) { note.textContent = ''; open(v); } };

async function begin() {
  const s = await api('GET', 'state');
  decided = s.decided; lastTs = 0; log.replaceChildren();
  s.messages.length ? s.messages.forEach(show) : log.append(hello(s.phone));
  $('#call').hidden = !s.canListen;
  $('#status').textContent = !s.model.running ? 'Ollama is not running, so Burrow cannot think.' : s.model.missing.length ? `Missing model: ${s.model.missing.join(', ')}` : `Running on this Mac with ${s.model.chat}`;
}
function listenForMessages() {
  const es = new EventSource('/api/events');
  let dropped = false;
  es.onopen = () => { if (dropped) { dropped = false; begin(); } };
  es.onerror = () => { dropped = true; };
  es.addEventListener('message', e => e.data && show(JSON.parse(e.data)));
  es.addEventListener('working', e => JSON.parse(e.data).thread === 'web' && working());
  es.addEventListener('approval', e => { const d = JSON.parse(e.data); decided[d.id] = d.status; document.querySelector(`.acts[data-id="${d.id}"]`)?.redraw(); });
}
const login = token => fetch('/api/login', { method: 'POST', body: JSON.stringify({ token }) }).then(r => r.ok);
$('#unlock').onclick = async e => { e.preventDefault(); if (await login($('#key').value.trim().replace(/^.*#/, ''))) location.reload(); else $('#loginbad').textContent = 'That key is not right.'; };

window.onhashchange = () => location.hash.length > 1 && location.reload();   // the link was pasted into an open tab
const token = location.hash.slice(1);
if (token) { history.replaceState(null, '', '/'); await login(token); }
try { await begin(); listenForMessages(); box.focus(); } catch { /* the sign-in box is open */ }
