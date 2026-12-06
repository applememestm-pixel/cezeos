const byId = id => document.getElementById(id);
const form = byId('broadcast');
const watch = byId('watch');
const stop = byId('stop');
const video = byId('video');
const roomId = new URL(location.href).searchParams.get('id');
const hosting = !roomId;
let active;

async function request(path = '', data, method = data === undefined ? 'GET' : 'POST', keepalive = false) {
  const response = await fetch('/api/live' + path, {
    method, keepalive, headers: { 'Content-Type': 'application/json' },
    body: data === undefined ? undefined : JSON.stringify(data)
  });
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error), { status: response.status });
  return result;
}

function status(message) {
  byId('status').textContent = message;
}

async function gather(peer, description) {
  await peer.setLocalDescription(description);
  if (peer.iceGatheringState !== 'complete') {
    await new Promise(resolve => {
      const finish = () => {
        clearTimeout(deadline);
        peer.removeEventListener('icegatheringstatechange', check);
        resolve();
      };
      const check = () => {
        if (peer.iceGatheringState === 'complete') finish();
      };
      const deadline = setTimeout(finish, 7000);
      peer.addEventListener('icegatheringstatechange', check);
    });
  }
  return peer.localDescription.sdp;
}

function close(message = '') {
  const session = active;
  if (!session) return;
  active = undefined;
  clearTimeout(session.timer);
  session.stream?.getTracks().forEach(track => track.stop());
  session.peer?.close();
  for (const peer of session.peers.values()) peer.close();
  if (hosting && session.path) void request(session.path, undefined, 'DELETE', true).catch(() => {});
  if (!hosting && session.ticket) {
    void request(session.path + '/watch', { ticket: session.ticket, leave: true }, 'POST', true).catch(() => {});
  }
  video.srcObject = null;
  video.hidden = true;
  byId('share').hidden = true;
  stop.hidden = true;
  form.hidden = !hosting;
  watch.hidden = hosting;
  status(message);
}

function show(stream, muted) {
  video.srcObject = stream;
  video.muted = muted;
  video.hidden = false;
  void video.play().catch(() => {});
}

async function answer(session, { ticket, offer }) {
  const peer = new RTCPeerConnection({ iceServers: session.iceServers });
  session.peers.set(ticket, peer);
  try {
    for (const track of session.stream.getTracks()) peer.addTrack(track, session.stream);
    await peer.setRemoteDescription(offer);
    const sdp = await gather(peer, await peer.createAnswer());
    if (active === session) await request(session.path + '/answer', { ticket, sdp });
  } catch {
    peer.close();
    session.peers.delete(ticket);
  }
}

async function poll(session) {
  try {
    if (hosting) {
      const { peers } = await request(session.path + '/host', {});
      if (active !== session) return;
      const tickets = new Set(peers.map(({ ticket }) => ticket));
      for (const [ticket, peer] of session.peers) {
        if (tickets.has(ticket)) continue;
        peer.close();
        session.peers.delete(ticket);
      }
      for (const entry of peers) {
        if (entry.offer && !session.peers.has(entry.ticket)) void answer(session, entry);
      }
    } else {
      const { answer } = await request(session.path + '/watch', { ticket: session.ticket });
      if (active !== session) return;
      if (answer && !session.peer.remoteDescription) await session.peer.setRemoteDescription(answer);
      if (session.peer.connectionState !== 'connected' && Date.now() > session.deadline) {
        close('Не удалось подключиться к эфиру.');
      }
    }
  } catch (error) {
    if (active === session) close(error.message);
  }
  if (active === session) session.timer = setTimeout(() => poll(session), 4000);
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (active) return;
  const session = { peers: new Map() };
  active = session;
  const title = new FormData(form).get('title');
  form.hidden = true;
  try {
    if (!navigator.mediaDevices?.getDisplayMedia || !window.RTCPeerConnection) {
      throw new Error('Для захвата экрана откройте CeZeOs по HTTPS в настольном браузере.');
    }
    session.stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
    const track = session.stream.getVideoTracks()[0];
    track.addEventListener('ended', () => {
      if (active === session && session.path) close('Эфир завершён.');
    });
    const { id, iceServers } = await request('', { title });
    session.path = '/' + id;
    if (track.readyState === 'ended') return close('Захват экрана завершён.');
    session.iceServers = iceServers;
    const url = new URL('/live.html', location.origin);
    url.searchParams.set('id', id);
    byId('share-url').value = url.href;
    byId('share').hidden = false;
    stop.hidden = false;
    show(session.stream, true);
    status('Эфир идёт. Отправьте ссылку зрителям.');
    void poll(session);
  } catch (error) {
    if (active === session) close(error.message);
  }
});

watch.addEventListener('click', async () => {
  if (active) return;
  const session = { path: '/' + encodeURIComponent(roomId), peers: new Map() };
  active = session;
  watch.hidden = true;
  try {
    status('Подключаемся к эфиру…');
    const { iceServers } = await request(session.path + '/ice', {});
    session.peer = new RTCPeerConnection({ iceServers });
    session.peer.ontrack = event => {
      if (active !== session) return;
      show(event.streams[0], false);
      status('');
    };
    session.peer.onconnectionstatechange = () => {
      if (active === session && session.peer.connectionState === 'failed') close('Связь с автором потеряна.');
    };
    session.peer.addTransceiver('video', { direction: 'recvonly' });
    session.peer.addTransceiver('audio', { direction: 'recvonly' });
    const sdp = await gather(session.peer, await session.peer.createOffer());
    const { ticket } = await request(session.path + '/join', { sdp });
    session.ticket = ticket;
    session.deadline = Date.now() + 30000;
    stop.hidden = false;
    void poll(session);
  } catch (error) {
    if (active === session) close(error.message);
  }
});

stop.addEventListener('click', () => close(hosting ? 'Эфир завершён.' : 'Просмотр завершён.'));
window.addEventListener('pagehide', () => close());

if (!hosting) {
  form.hidden = true;
  request('/' + encodeURIComponent(roomId)).then(({ title }) => {
    byId('live-title').textContent = title;
    watch.hidden = false;
  }).catch(error => status(error.message));
}
