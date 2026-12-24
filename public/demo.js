import { makeMap } from './map.js';
const $ = (q) => document.querySelector(q);
const paths = {
  speed: 'M3 18a10 10 0 1 1 18 0M12 14l5-6M14 15a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  book: 'M3 4q4-2 9 1 5-3 9-1v16q-4-2-9 1-5-3-9-1zM12 5v16',
  external: 'M6 18 18 6M6 6h12v12',
  pin: 'M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0M15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  reset: 'M3 12a9 9 0 1 0 2-6l-2 3M3 3v6h6',
  pause: 'M8 5v14M16 5v14',
  play: 'M6 4l13 8-13 8z',
  plus: 'M5 12h14M12 5v14',
  minus: 'M5 12h14',
  focus:
    'M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0M12 1v4M12 19v4M1 12h4M19 12h4M14 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 6v6l4 2',
  copy: 'M9 8h10q2 0 2 2v10q0 2-2 2H9q-2 0-2-2V10q0-2 2-2M16 5V4q0-2-2-2H5Q3 2 3 4v11q0 2 2 2',
  checked: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M8 12l3 3 5-6',
  check: 'M5 12l4 4L19 6',
  pizza: 'M3 21 9 3q10 1 12 12zM8 7q7 1 9 9M9 14h.1M12 11h.1M13 16h.1',
  bike: 'M9 17a3 3 0 1 1-6 0 3 3 0 1 1 6 0M21 17a3 3 0 1 1-6 0 3 3 0 1 1 6 0M3 14l2-4h6l2 4h2l-2-9h3M3 8h6M9 17h6M18 11l-2-5',
  signal: 'M4 18v-2M9 18v-6M14 18V8M19 18V4',
  terminal: 'M4 6l6 6-6 6M12 18h8',
  arrow: 'M3 12h17M14 6l6 6-6 6',
  spark: 'M10 3c1 7 2 8 8 9-6 1-7 2-8 9-1-7-2-8-8-9 6-1 7-2 8-9M19 2v6M16 5h6',
  send: 'M4 12h16M13 5l7 7-7 7',
  x: 'M6 6l12 12M18 6 6 18',
};
function icon(name) {
  return (
    '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="' +
    (name === 'pause' ? 3 : 1.85) +
    '" stroke-linecap="round" stroke-linejoin="round"><path d="' +
    paths[name] +
    '"/></svg>'
  );
}
for (const el of document.querySelectorAll('[data-icon]')) el.innerHTML = icon(el.dataset.icon);
const map = makeMap($('#map'));
const steps = [...document.querySelectorAll('li')];
for (const li of steps) li.innerHTML = '<span class="dot"></span>' + li.innerText + '<time></time>';
const clock = (t) =>
  new Date(t).toLocaleTimeString('en-GB', { timeZone: 'Asia/Kolkata', hour12: false });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let entries = [],
  session,
  state,
  controller,
  paused = false,
  running = false,
  speed = 1;
function event(kind, name, data) {
  entries.unshift({ kind, name, data, time: clock(Date.now()) });
  entries = entries.slice(0, 120);
  function row(e, tag = 'div') {
    const item = document.createElement(tag);
    item.className = 'entry';
    item.innerHTML =
      '<time>' +
      e.time +
      '</time><span class="chip ' +
      e.kind.toLowerCase() +
      '">' +
      e.kind +
      '</span><span></span>';
    item.lastChild.textContent = e.name;
    return item;
  }
  $('#log').replaceChildren(...entries.slice(0, 4).map((e) => row(e)));
  $('#events').onclick = () => {
    $('#details').replaceChildren(
      ...entries.map((e) => {
        const details = document.createElement('details'),
          pre = document.createElement('pre');
        pre.textContent = JSON.stringify(e.data, null, 2);
        details.append(row(e, 'summary'), pre);
        return details;
      }),
    );
    $('dialog').showModal();
  };
}
$('#close').onclick = () => $('dialog').close();
function status(label, ok) {
  $('#connection').classList.toggle('ok', ok);
  $('#connection').lastChild.textContent = label;
}
function error(e) {
  $('.error').hidden = false;
  $('.error').textContent = e.message;
  status('Disconnected', false);
}
async function api(path, user, body, method = body ? 'POST' : 'GET') {
  const res = await fetch('/api/' + path, {
    method,
    headers: {
      ...(user ? { Authorization: 'Bearer ' + user.token } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(10000),
  });
  const data = await res.json();
  if (!res.ok) throw Error(data.error?.message ?? 'Request failed. Start a new order to retry.');
  return data;
}
const short = (id) => id.slice(0, 8).toUpperCase();
function render(s) {
  const delivered = s.status === 'DELIVERED';
  const idx = { PLACED: 0, ACCEPTED: 1, READY: s.rider_id ? 3 : 2, PICKED_UP: 4, DELIVERED: 5 }[
    s.status
  ];
  const previous = state;
  state = s;
  $('#paid').textContent = s.paid ? 'Paid' : 'Pending';
  $('#total').textContent = '₹' + s.total;
  $('#eta-label').textContent = delivered ? 'Delivered at' : 'Estimated arrival';
  $('#eta').textContent = delivered ? clock(s.updated_at) : s.eta_minutes + ' min';
  $('#rider').textContent = delivered
    ? 'Delivery complete'
    : s.rider_id
      ? 'Rider #' + short(s.rider_id) + (s.rider_online ? ' · Online' : ' · Offline')
      : s.status === 'READY'
        ? 'Finding a rider'
        : 'Waiting for dispatch';
  $('#signal').style.visibility = s.rider_online ? 'visible' : 'hidden';
  steps.forEach((li, i) => {
    const done = delivered || i < idx;
    li.className = done ? 'done' : i === idx ? 'current' : '';
    li.firstChild.innerHTML = done ? icon('check') : '';
    if (i <= idx && !li.lastChild.textContent)
      li.lastChild.textContent = clock(i === 0 ? s.created_at : s.updated_at);
  });
  if (!previous || previous.rider_location?.seen_at !== s.rider_location?.seen_at || delivered)
    map.move(s.rider_location, delivered);
  const change =
    !previous || previous.status !== s.status
      ? 'Order · ' + s.status
      : previous.rider_id !== s.rider_id
        ? 'Rider assigned'
        : previous.offer_expires_at !== s.offer_expires_at
          ? 'Dispatch offer issued'
          : previous.rider_location?.seen_at !== s.rider_location?.seen_at
            ? 'Location · ETA ' + s.eta_minutes + ' min'
            : '';
  if (change) event('SSE', change, s);
}
async function stream(ctx, signal) {
  while (!signal.aborted) {
    try {
      const res = await fetch('/api/orders/' + ctx.order_id + '/track', {
        headers: { Authorization: 'Bearer ' + ctx.customer.token },
        signal,
      });
      if (!res.ok) throw Error('Stream unavailable');
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = '';
      status('API connected', true);
      while (!signal.aborted) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += value;
        while (buffer.includes('\n\n')) {
          const end = buffer.indexOf('\n\n'),
            frame = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          if (frame.startsWith('data: ') && !signal.aborted) {
            const s = JSON.parse(frame.slice(6));
            render(s);
            if (s.status === 'DELIVERED') return;
          }
        }
      }
    } catch {
      if (signal.aborted) return;
    }
    if (!signal.aborted) {
      status('Reconnecting', false);
      await sleep(1700);
    }
  }
}
function toggleLabel() {
  const finished = !running;
  const name = finished ? 'reset' : paused ? 'play' : 'pause';
  $('#toggle').innerHTML =
    '<span data-icon="' +
    name +
    '">' +
    icon(name) +
    '</span>' +
    (finished ? 'Replay' : paused ? 'Resume' : 'Pause');
}
async function simulate() {
  if (running) return;
  running = true;
  paused = false;
  state = null;
  entries = [];
  controller?.abort();
  controller = new AbortController();
  $('#toggle').disabled = true;
  $('.error').hidden = true;
  $('#answer').textContent = 'Ask about this order using live tracking data.';
  $('#number').textContent = 'New order';
  $('#log').replaceChildren();
  for (const li of steps) {
    li.className = '';
    li.lastChild.textContent = '';
    li.firstChild.innerHTML = '';
  }
  map.move(null, false);
  toggleLabel();
  try {
    const health = await (await fetch('/health')).json();
    if (!health.demo) throw Error('Demo mode is disabled. Open API docs to explore the endpoints.');
    session = await api('demo/session', null, null, 'POST');
    const { customer, restaurant, rider, order_id: id } = session;
    $('#number').textContent = 'Order #' + short(id);
    event('POST', 'Payment confirmed', { order_id: id, paid: true });
    void stream(session, controller.signal);
    $('#toggle').disabled = false;
    const move = async (user, status) => {
      const data = await api('orders/' + id + '/status', user, { status });
      event('POST', '/orders/' + short(id) + '/status · ' + status, data);
    };
    const ping = async (n) => {
      const point = map.point(n);
      const result = await api('riders/' + rider.id + '/location', rider, point);
      event('POST', '/riders/' + short(rider.id) + '/location', { ...point, ...result });
    };
    let lastPing = Date.now(),
      progress = 0;
    async function wait(ms) {
      while (ms > 0) {
        await sleep(100);
        if (!paused) ms -= 100 * speed;
        if (Date.now() - lastPing > 4900) {
          await ping(progress);
          lastPing = Date.now();
        }
      }
    }
    await wait(900);
    await move(restaurant, 'ACCEPTED');
    await wait(1100);
    await move(restaurant, 'READY');
    let offer;
    for (let i = 0; i < 80 && !offer; i++) {
      await wait(200);
      offer = (await api('riders/' + rider.id + '/offers', rider)).offers[0];
    }
    if (!offer) throw Error('No rider offer arrived. Start a new order to try again.');
    event('GET', 'Nearest rider offered', offer);
    const accepted = await api(
      'riders/' + rider.id + '/offers/' + offer.offer_id + '/accept',
      rider,
      null,
      'POST',
    );
    event('POST', 'Offer accepted', accepted);
    await wait(1500);
    await move(rider, 'PICKED_UP');
    for (let i = 1; i <= 24; i++) {
      await wait(1750);
      progress = i / 24;
      await ping(progress);
      lastPing = Date.now();
    }
    await wait(1200);
    await move(rider, 'DELIVERED');
    for (let i = 0; i < 15 && state?.status !== 'DELIVERED'; i++) await sleep(100);
    if (state?.status !== 'DELIVERED') render(await api('orders/' + id, customer));
  } catch (e) {
    error(e);
  } finally {
    running = false;
    $('#toggle').disabled = false;
    toggleLabel();
  }
}
$('#toggle').onclick = () => {
  if (!running) return simulate();
  paused = !paused;
  toggleLabel();
};
$('#speed').onclick = () => {
  speed = speed === 4 ? 1 : speed * 2;
  $('#speed span:last-child').textContent = speed + '× speed';
};
$('#copy').onclick = async () => {
  if (!session) return;
  try {
    await navigator.clipboard.writeText(session.order_id);
    $('#number').textContent = 'ID copied';
    setTimeout(() => ($('#number').textContent = 'Order #' + short(session.order_id)), 1000);
  } catch {
    $('#number').textContent = session.order_id;
  }
};
async function ask(question) {
  if (!session || !question.trim()) return;
  const id = session.order_id;
  try {
    const res = await api('support/ask', session.customer, { order_id: id, question });
    if (session.order_id !== id) return;
    $('#answer').textContent = res.answer;
    event('POST', '/support/ask · ' + res.intent, res);
  } catch (e) {
    $('#answer').textContent = e.message;
  }
}
for (const btn of document.querySelectorAll('.suggestions button'))
  btn.onclick = () => ask(btn.textContent);
$('form').onsubmit = (e) => {
  e.preventDefault();
  void ask($('input').value);
  $('input').value = '';
};
void simulate();
