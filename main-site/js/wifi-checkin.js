// Same-wifi self check-in (migrations/030), after uwuHere's: the organisers'
// check-in page waits on the PeerJS broker under the event's peer name
// (api/_lib/checkin.js wifiPeerId), and the phone of someone going connects
// to it directly over a WebRTC data channel and sends their own check-in
// code. The page checks them in exactly as if it had scanned that code, and
// answers.
//
// What makes it a proof of being there: both Peers are made with no ICE
// servers at all, no STUN and no TURN (docs/STUN-p2p-spec.md uses STUN; this
// does not, on purpose), so the only addresses either side offers are its own
// on the network it is on. Two phones can then only reach each other on the
// same wifi (or one's hotspot). The organisers' page also reads which path the
// channel took and refuses one that is not between two local addresses.
// Venue wifi that keeps devices apart ("client isolation", common on guest
// and hotel networks) blocks it; the other ways are there for that.
//
// The broker (0.peerjs.com) only introduces the two: both need a connection
// to the internet for that moment, and it sees the peer names and addresses,
// never the code.

const BROKER_TIMEOUT_MS = 15000;
const ANSWER_TIMEOUT_MS = 20000;
const PEER_OPTIONS = { debug: 0, config: { iceServers: [] } };

let loading = null;

function loadPeerJs() {
  if (window.peerjs && window.peerjs.Peer) {
    return Promise.resolve(window.peerjs.Peer);
  }
  if (!loading) {
    loading = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = '/js/vendor/peerjs.min.js';
      script.onload = () => resolve(window.peerjs.Peer);
      script.onerror = () => {
        loading = null;
        reject(new Error('peerjs'));
      };
      document.head.append(script);
    });
  }
  return loading;
}

// Whether this browser can do it at all.
export function wifiSupported() {
  return typeof window.RTCPeerConnection === 'function';
}

// The kind of address each end of the channel's chosen path is: 'host' for
// an address on the device's own network. null when the browser does not
// say.
async function pathKinds(connection) {
  const peerConnection = connection.peerConnection;
  if (!peerConnection || typeof peerConnection.getStats !== 'function') {
    return null;
  }
  const stats = await peerConnection.getStats();
  const byId = new Map();
  let pair = null;
  let selectedId = null;
  stats.forEach((report) => {
    byId.set(report.id, report);
    if (report.type === 'transport' && report.selectedCandidatePairId) {
      selectedId = report.selectedCandidatePairId;
    }
  });
  if (selectedId) {
    pair = byId.get(selectedId);
  }
  if (!pair) {
    stats.forEach((report) => {
      if (report.type === 'candidate-pair' && report.state === 'succeeded' && (report.selected === true || report.nominated === true)) {
        pair = report;
      }
    });
  }
  if (!pair) {
    return null;
  }
  const local = byId.get(pair.localCandidateId);
  const remote = byId.get(pair.remoteCandidateId);
  if (!local || !remote) {
    return null;
  }
  return { local: local.candidateType, remote: remote.candidateType };
}

// The organisers' side. onCode(code) answers { ok, name?, error? } for a
// code a phone sent; onState(state) hears 'starting', 'waiting', 'taken'
// (another page has the name: open it on one device only), 'offline' or
// 'unsupported'. Returns stop().
export function hostWifiCheckin(peerName, { onCode, onState }) {
  let peer = null;
  let stopped = false;
  let retry = null;

  if (!wifiSupported()) {
    onState('unsupported');
    return () => {};
  }

  function answer(connection, reply) {
    try {
      connection.send(reply);
    } catch {
      // The phone has gone; nothing to tell.
    }
    setTimeout(() => connection.close(), 1500);
  }

  function serve(connection) {
    connection.on('data', async (message) => {
      if (!message || typeof message !== 'object' || message.type !== 'checkin' || typeof message.code !== 'string') {
        answer(connection, { ok: false, error: 'bad_request' });
        return;
      }
      const kinds = await pathKinds(connection).catch(() => null);
      if (kinds && (kinds.local !== 'host' || !['host', 'prflx'].includes(kinds.remote))) {
        answer(connection, { ok: false, error: 'wifi_not_local' });
        return;
      }
      let reply;
      try {
        reply = await onCode(message.code.slice(0, 200));
      } catch {
        reply = { ok: false, error: 'checkin_failed' };
      }
      answer(connection, reply);
    });
  }

  async function start() {
    if (stopped) {
      return;
    }
    onState('starting');
    let Peer;
    try {
      Peer = await loadPeerJs();
    } catch {
      onState('offline');
      retry = setTimeout(start, 15000);
      return;
    }
    if (stopped) {
      return;
    }
    peer = new Peer(peerName, PEER_OPTIONS);
    peer.on('open', () => onState('waiting'));
    peer.on('connection', serve);
    peer.on('disconnected', () => {
      if (!stopped && peer && !peer.destroyed) {
        onState('offline');
        peer.reconnect();
      }
    });
    peer.on('error', (error) => {
      if (stopped) {
        return;
      }
      if (error && error.type === 'unavailable-id') {
        onState('taken');
      } else {
        onState('offline');
      }
      if (error && ['network', 'server-error', 'socket-error', 'socket-closed', 'unavailable-id'].includes(error.type)) {
        peer.destroy();
        peer = null;
        retry = setTimeout(start, 15000);
      }
    });
  }

  start();
  return () => {
    stopped = true;
    clearTimeout(retry);
    if (peer) {
      peer.destroy();
      peer = null;
    }
  };
}

// The attendee's side: sends their code to the organisers' page. Resolves
// with its answer, { ok, name?, error? }; rejects with an Error whose code
// is wifi_unsupported, wifi_host_offline (the organisers' page is not open)
// or wifi_unreachable (not on the same network).
export async function checkInOverWifi(peerName, code) {
  const fail = (reason) => Object.assign(new Error(reason), { code: reason });
  if (!wifiSupported()) {
    throw fail('wifi_unsupported');
  }
  let Peer;
  try {
    Peer = await loadPeerJs();
  } catch {
    throw fail('offline');
  }
  return new Promise((resolve, reject) => {
    const peer = new Peer(PEER_OPTIONS);
    let done = false;
    const finish = (error, value) => {
      if (done) {
        return;
      }
      done = true;
      clearTimeout(timer);
      setTimeout(() => peer.destroy(), 500);
      if (error) {
        reject(error);
      } else {
        resolve(value);
      }
    };
    const timer = setTimeout(() => finish(fail('wifi_unreachable')), BROKER_TIMEOUT_MS + ANSWER_TIMEOUT_MS);
    peer.on('error', (error) => {
      if (error && error.type === 'peer-unavailable') {
        finish(fail('wifi_host_offline'));
      } else if (error && ['network', 'server-error', 'socket-error', 'socket-closed'].includes(error.type)) {
        finish(fail('offline'));
      } else {
        finish(fail('wifi_unreachable'));
      }
    });
    peer.on('open', () => {
      const connection = peer.connect(peerName, { reliable: true });
      connection.on('open', () => connection.send({ type: 'checkin', code }));
      connection.on('data', (reply) => {
        if (reply && typeof reply === 'object') {
          finish(null, reply);
        }
      });
      connection.on('error', () => finish(fail('wifi_unreachable')));
      // The broker passed the offer on, but no direct path opened: not on
      // the same network.
      setTimeout(() => {
        if (!connection.open) {
          finish(fail('wifi_unreachable'));
        }
      }, ANSWER_TIMEOUT_MS);
    });
  });
}
