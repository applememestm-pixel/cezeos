const byId = id => document.getElementById(id);
const inviteKey = 'cezeos-santa-invite';
let pending = false;
let currentId;
const moscowDate = new Intl.DateTimeFormat('ru-RU', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Moscow'
});

async function request(path, body) {
  const options = body === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  };
  const response = await fetch('/api/' + path, options);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}

function status(message) {
  byId('status').textContent = message;
}

function show(name) {
  for (const id of ['login', 'invite', 'dashboard', 'exchange']) byId(id).hidden = id !== name;
}

function invited() {
  return location.hash.match(/^#invite\/([\w-]{32})$/)?.[1];
}

function setInvite(value) {
  try {
    if (value) sessionStorage.setItem(inviteKey, value);
    else sessionStorage.removeItem(inviteKey);
  } catch {}
}

function pendingInvite() {
  if (invited()) return invited();
  if (location.hash) return null;
  try { return sessionStorage.getItem(inviteKey); } catch { return null; }
}

function showExchange(exchange) {
  show('exchange');
  document.documentElement.dataset.season = exchange.theme;
  byId('ornament').textContent = exchange.theme === 'halloween' ? '☾' : '❄';
  byId('exchange-title').textContent = exchange.title;
  byId('count').textContent = 'Участников: ' + exchange.total + ' из ' + exchange.capacity +
    (exchange.drawn ? ' · Жеребьёвка прошла' : ' · Нужно минимум 4 для жеребьёвки');
  byId('organizer').hidden = !exchange.owned;
  if (exchange.owned) {
    byId('invite-link').value = location.origin + '/santa#invite/' + exchange.invite;
    byId('invite-link').hidden = exchange.drawn;
    byId('invite-link').labels[0].hidden = exchange.drawn;
    byId('draw').hidden = exchange.drawn;
  }
  byId('wishes').hidden = exchange.drawn;
  byId('wish-text').value = exchange.wishes;
  byId('leave').hidden = exchange.owned || exchange.drawn;
  byId('result').hidden = !exchange.drawn;
  byId('dates').textContent = exchange.drawn ? 'Дарение: ' + moscowDate.format(exchange.giftsAt) + ' МСК' : '';
  byId('recipient').textContent = exchange.recipient?.name ??
    (exchange.drawn ? 'Имя откроется ' + moscowDate.format(exchange.revealsAt) + ' МСК' : '');
  byId('recipient-wishes').textContent = exchange.recipient?.wishes || 'Пожеланий нет.';
}

let renderVersion = 0;
async function render() {
  const version = ++renderVersion;
  show(null);
  delete document.documentElement.dataset.season;
  byId('ornament').textContent = '❄';
  status('Загружаем обмены…');
  try {
    const session = await request('session');
    if (version !== renderVersion) return;
    if (!session.profile) {
      show('login');
      byId('telegram').hidden = !session.providers.telegram;
      byId('demo').hidden = !session.providers.demo;
      const auth = new URLSearchParams(location.search).get('auth');
      status(auth === 'cancelled' ? 'Вход отменён.' : auth === 'failed' ? 'Не удалось войти. Попробуйте ещё раз.'
        : !session.providers.telegram && !session.providers.demo ? 'Вход через Telegram пока недоступен.' : '');
      return;
    }
    const invite = pendingInvite();
    const id = location.hash.match(/^#exchange\/([a-f0-9-]{36})$/)?.[1];
    if (invite) {
      show('invite');
    } else if (id) {
      const exchange = await request('santa/' + id);
      if (version !== renderVersion) return;
      currentId = id;
      showExchange(exchange);
    } else {
      const exchanges = await request('santa');
      if (version !== renderVersion) return;
      byId('exchanges').replaceChildren(...exchanges.map(exchange => {
        const row = document.createElement('li');
        const link = document.createElement('a');
        link.href = '#exchange/' + exchange.id;
        link.textContent = exchange.title;
        row.append(link, exchange.drawn ? ' · Жеребьёвка прошла' : '');
        return row;
      }));
      show('dashboard');
    }
    status('');
  } catch (error) {
    if (version === renderVersion) status(error.message);
  }
}

async function submit(control, action) {
  if (pending) return;
  pending = control.disabled = true;
  try {
    status('');
    await action();
  } catch (error) {
    status(error.message);
  } finally {
    pending = control.disabled = false;
  }
}

function onForm(id, action) {
  byId(id).addEventListener('submit', event => {
    event.preventDefault();
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form));
    submit(form.querySelector('button'), () => action(values, form));
  });
}

function onButton(id, action) {
  byId(id).addEventListener('click', event => submit(event.currentTarget, action));
}

byId('telegram').addEventListener('click', () => {
  const invite = pendingInvite();
  if (invite) setInvite(invite);
});
byId('invite-link').addEventListener('focus', event => event.currentTarget.select());
byId('skip-invite').addEventListener('click', () => setInvite(null));
onForm('demo', async values => {
  await request('session/demo', values);
  await render();
});
onForm('create', async (values, form) => {
  const exchange = await request('santa', {
    title: values.title, capacity: Number(values.capacity), duration: Number(values.duration)
  });
  form.reset();
  location.hash = 'exchange/' + exchange.id;
});
onButton('join', async () => {
  const exchange = await request('santa/join', { invite: pendingInvite() });
  setInvite(null);
  location.replace('/santa#exchange/' + exchange.id);
});
onForm('wishes', async values => {
  await request('santa/' + currentId + '/wishes', values);
  status('Пожелания сохранены.');
});
onButton('draw', async () => {
  if (!confirm('Провести жеребьёвку? После этого список участников и пожелания изменить нельзя.')) return;
  await request('santa/' + currentId + '/draw', {});
  await render();
});
onButton('leave', async () => {
  await request('santa/' + currentId + '/leave', {});
  location.replace('/santa');
});

addEventListener('hashchange', render);
render();
