const $ = selector => document.querySelector(selector);
const hostDesktop = location.hash === '#desktop';
const wsUrl = () => `ws://127.0.0.1:${location.port || 8787}`;
let socket;
let role = null;
let approved = false;
let active = false;
let state = { funds: 180, elapsed: 0, queue: [], laneCount: 5, mode: 'waiting' };
let selected = {};
let lane = 2;
let peer;
let dataChannel;
let roomCode = '';
let roomCreatedResolve;
let pendingAnswer;
let lastDeploy = 0;

const units = [
  {id:'rifle',name:'Rifle squad',cost:55,group:'Infantry',desc:'Reliable line infantry. Strongest in a coordinated group.',max:4},
  {id:'storm',name:'Stormtroopers',cost:95,group:'Infantry',desc:'Aggressive close assault troops with better equipment.',max:3},
  {id:'sniper',name:'Sniper team',cost:110,group:'Specialist',desc:'Long-range pressure that punishes exposed defenders.',max:1},
  {id:'mg',name:'Machine-gun team',cost:125,group:'Specialist',desc:'Pins down a lane and supports the rest of the attack.',max:1},
  {id:'mortar',name:'Mortar crew',cost:145,group:'Support',desc:'Indirect fire to disrupt a dug-in position.',max:1},
  {id:'sapper',name:'Sappers',cost:100,group:'Specialist',desc:'Close-range threat with demolition capability.',max:2},
  {id:'halftrack',name:'Half-track',cost:185,group:'Vehicle',desc:'Armored transport carrying a small assault force.',max:1},
  {id:'tank',name:'Light tank',cost:260,group:'Vehicle',desc:'Heavy armor. Expensive and vulnerable to dedicated counters.',max:1},
  {id:'smoke',name:'Smoke barrage',cost:70,group:'Tactic',desc:'Obscures a lane during an assault window.',max:1},
  {id:'feint',name:'Diversion',cost:65,group:'Tactic',desc:'A small probing attack that draws attention from your main push.',max:1}
];

function log(message) { $('#feed').textContent = message; }
function setStatus(message, online = false) { $('#connection').classList.toggle('online', online); $('#connection span').textContent = message; }
function sendLocal(message) { if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message)); }
function sendPeer(message) { if (dataChannel?.readyState === 'open') dataChannel.send(JSON.stringify(message)); }
function connectLocal() {
  if (socket && socket.readyState <= WebSocket.OPEN) return;
  socket = new WebSocket(wsUrl());
  socket.onopen = () => { setStatus('App ready', true); };
  socket.onclose = () => { if (role === 'host') setStatus('Host server disconnected'); };
  socket.onerror = () => setStatus('Local server unavailable');
  socket.onmessage = event => onLocalMessage(JSON.parse(event.data));
}
function cost() { return units.reduce((sum, unit) => sum + (selected[unit.id] || 0) * unit.cost, 0); }
function describeCommand(command = {}) {
  const names = Object.fromEntries(units.map(unit => [unit.id, unit.name]));
  return Object.entries(command.units || {}).filter(([, count]) => Number(count) > 0)
    .map(([id, count]) => `${count} × ${names[id] || id}`).join(', ') || 'Enemy force';
}
function render() {
  $('#funds').textContent = `${Math.floor(state.funds)} pts`;
  $('#time').textContent = active ? `${Math.floor(state.elapsed / 60)}:${String(Math.floor(state.elapsed % 60)).padStart(2, '0')}` : 'Waiting';
  const cooldown = Math.max(0, 30 - (Date.now() - lastDeploy) / 1000);
  $('#cooldown').textContent = cooldown ? `${Math.ceil(cooldown)} sec` : 'Ready';
  $('#roster').innerHTML = units.map(unit => `<article class="unit"><div class="unit-top"><h3>${unit.name}</h3><span class="cost">${unit.cost} PTS</span></div><p>${unit.desc}</p><div class="unit-bottom"><span class="muted">${unit.group}</span><div class="count"><button data-act="minus" data-id="${unit.id}">−</button><span>${selected[unit.id] || 0}</span><button data-act="plus" data-id="${unit.id}">+</button></div></div></article>`).join('');
  $('#lanes').innerHTML = Array.from({length:5}, (_, index) => `<button class="lane ${lane === index ? 'selected' : ''}" data-lane="${index}">LANE ${index + 1}<br>${['WEST','NW','CENTER','NE','EAST'][index]}</button>`).join('');
  const chosen = units.filter(unit => selected[unit.id]).map(unit => `${selected[unit.id]} × ${unit.name}`).join(' · ');
  $('#selected').textContent = chosen ? `${chosen} · ${cost()} pts` : 'No units selected';
  $('#deploy').disabled = !active || !approved || !dataChannel || dataChannel.readyState !== 'open' || cost() > state.funds || !cost() || Date.now() - lastDeploy < 30000;
}
function waitForIceGathering(pc) {
  const hasPublicCandidate = () => / typ srflx /.test(pc.localDescription?.sdp || '');
  if (pc.iceGatheringState === 'complete' || hasPublicCandidate()) return Promise.resolve(hasPublicCandidate());
  return new Promise(resolve => {
    const finish = value => { clearTimeout(timer); pc.removeEventListener('icecandidate', onCandidate); pc.removeEventListener('icegatheringstatechange', onGathering); resolve(value); };
    const onCandidate = event => { if (event.candidate?.type === 'srflx' || hasPublicCandidate()) finish(true); else if (!event.candidate) finish(hasPublicCandidate()); };
    const onGathering = () => { if (pc.iceGatheringState === 'complete') finish(hasPublicCandidate()); };
    const timer = setTimeout(() => finish(hasPublicCandidate()), 15000);
    pc.addEventListener('icecandidate', onCandidate);
    pc.addEventListener('icegatheringstatechange', onGathering);
  });
}
function encodeInvite(code, description) {
  return `EC1:${btoa(JSON.stringify({code, type: description.type, sdp: description.sdp}))}`;
}
function decodeInvite(value) {
  const text = value.trim();
  if (!text.startsWith('EC1:')) throw new Error('That is not an Enemy Commander invite (it should start with EC1:).');
  const data = JSON.parse(atob(text.slice(4)));
  if (!data.code || !data.sdp || !['offer','answer'].includes(data.type)) throw new Error('Invite data is incomplete. Copy the full text.');
  return data;
}
function makePeer() {
  peer?.close();
  peer = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
  peer.onconnectionstatechange = () => {
    if (peer.connectionState === 'connected') setStatus('Direct peer connection', true);
    else if (peer.connectionState === 'failed') { setStatus('Direct connection failed'); log('Your networks could not establish a direct path. Try again, or use a VPN that puts both computers on the same network.'); }
    else if (peer.connectionState === 'disconnected') setStatus('Reconnecting direct link');
  };
  peer.oniceconnectionstatechange = () => { if (peer.iceConnectionState === 'failed') log('Direct connection blocked by one of the network routers. Try again or use a VPN.'); };
  return peer;
}
function attachDataChannel(channel) {
  dataChannel = channel;
  channel.onopen = () => {
    if (role === 'guest') { setStatus('Waiting for host approval', true); sendPeer({type:'join', code:roomCode}); }
    else setStatus('Friend connected', true);
    render();
  };
  channel.onclose = () => { approved = false; active = false; setStatus('Friend disconnected'); log('Direct connection closed.'); render(); };
  channel.onerror = () => log('Direct connection error.');
  channel.onmessage = event => {
    let message;
    try { message = JSON.parse(event.data); } catch { return; }
    if (role === 'host') onPeerHostMessage(message);
    else onPeerGuestMessage(message);
  };
}
function onLocalMessage(message) {
  if (message.type === 'error') {
    log(message.message);
    sendPeer({type:'order-rejected', message:message.message});
    return;
  }
  if (message.type === 'room') {
    role = 'host';
    roomCode = message.code;
    $('#invite-code').textContent = roomCode;
    state = message.state;
    if (roomCreatedResolve) { roomCreatedResolve(); roomCreatedResolve = null; }
    return;
  }
  if (message.type === 'state') {
    state = {...state, ...message.state};
    active = state.mode === 'active';
    if (active) $('#activate').textContent = 'Pause remote control';
    else $('#activate').textContent = 'Start remote control';
    sendPeer({type:'state', state});
    render();
    return;
  }
  if (message.type === 'direct-order-accepted') {
    sendPeer({type:'order-accepted', state:message.state, command:message.command});
    log(`Order accepted · ${describeCommand(message.command)} · lane ${message.command.lane + 1} · ${message.command.cost} pts. Waiting for the game to confirm deployment…`);
    return;
  }
  if (message.type === 'deployment-result') {
    const command = message.command || {};
    const result = {type:'deployment-result', ...message};
    sendPeer(result);
    if (message.state) state = {...state, ...message.state};
    log(message.ok
      ? `IN GAME: ${message.summary} · lane ${Number(command.lane) + 1}.`
      : `NOT DEPLOYED: ${message.summary || 'The game did not create the requested units.'} Funds refunded.`);
    render();
    return;
  }
  if (message.type === 'direct-order-rejected') { sendPeer({type:'order-rejected', message:message.message}); return; }
}
function onPeerHostMessage(message) {
  if (message.type === 'join') {
    if (message.code !== roomCode) { sendPeer({type:'approved', value:false}); dataChannel.close(); return; }
    $('#approval').classList.remove('hidden');
    log('Your friend is waiting for approval.');
  } else if (message.type === 'deploy') {
    if (!approved || !active) { sendPeer({type:'order-rejected', message:'Host has not started remote control.'}); return; }
    sendLocal({type:'direct-deploy', command:message.command});
  }
}
function onPeerGuestMessage(message) {
  if (message.type === 'approved') {
    approved = message.value;
    if (!approved) { log('Host declined the connection.'); setStatus('Not approved'); return; }
    log('Host approved. Waiting for the match to start.');
  } else if (message.type === 'state') {
    state = {...state, ...message.state};
    active = state.mode === 'active';
    if (active) { $('#entry').classList.add('hidden'); $('#game').classList.remove('hidden'); }
    render();
  } else if (message.type === 'order-accepted') {
    if (message.state) state = {...state, ...message.state};
    lastDeploy = Date.now();
    selected = {};
    log(`Order accepted by host · ${describeCommand(message.command)} · lane ${message.command.lane + 1}. Waiting for the game…`);
    render();
  } else if (message.type === 'deployment-result') {
    if (message.state) state = {...state, ...message.state};
    log(message.ok
      ? `IN GAME: ${message.summary} · lane ${Number(message.command?.lane) + 1}.`
      : `NOT DEPLOYED: ${message.summary || 'The game did not create the requested units.'} Funds refunded.`);
    render();
  } else if (message.type === 'order-rejected') {
    log(message.message || 'Order rejected.');
    render();
  }
}
async function createDirectInvite() {
  try {
    $('#create').disabled = true;
    connectLocal();
    if (socket.readyState !== WebSocket.OPEN) await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, {once:true}); socket.addEventListener('error', reject, {once:true}); });
    const created = new Promise(resolve => { roomCreatedResolve = resolve; });
    sendLocal({type:'create'});
    await created;
    const pc = makePeer();
    role = 'host';
    attachDataChannel(pc.createDataChannel('enemy-commander', {ordered:true}));
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    const publicPath = await waitForIceGathering(pc);
    $('#offer-output').value = encodeInvite(roomCode, pc.localDescription);
    $('#invite').classList.remove('hidden');
    $('#activate,#close-room').classList.remove('hidden');
    $('#activate').disabled = true;
    log(publicPath ? 'Direct invite ready. Send the offer text to your friend.' : 'No public ICE candidate was found. Try the direct invite; if it fails, your network may block peer connections.');
    setStatus('Waiting for friend answer');
  } catch (error) { log(`Could not create invite: ${error.message}`); $('#create').disabled = false; }
}
async function answerDirectInvite() {
  try {
    const invite = decodeInvite($('#offer-input').value);
    if (invite.type !== 'offer') throw new Error('Paste the host offer, not an answer.');
    role = 'guest'; roomCode = invite.code;
    const pc = makePeer();
    pc.ondatachannel = event => attachDataChannel(event.channel);
    await pc.setRemoteDescription({type:invite.type, sdp:invite.sdp});
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    const publicPath = await waitForIceGathering(pc);
    $('#answer-output').value = encodeInvite(roomCode, pc.localDescription);
    $('#answer-result').classList.remove('hidden');
    setStatus('Send answer to host');
    log(publicPath ? 'Answer ready. Send the answer text back to the host.' : 'No public ICE candidate was found. Send the answer; the host network may block peer connections.');
  } catch (error) { log(`Could not read invite: ${error.message}`); }
}
async function connectPeerAnswer() {
  try {
    const answer = decodeInvite($('#answer-input').value);
    if (answer.type !== 'answer' || answer.code !== roomCode) throw new Error('That answer does not match this host invite.');
    await peer.setRemoteDescription({type:answer.type, sdp:answer.sdp});
    $('#connect-answer').disabled = true;
    setStatus('Connecting directly...');
    log('Connecting directly to your friend.');
  } catch (error) { log(`Could not connect: ${error.message}`); }
}
async function copyText(selector, success) {
  try { await navigator.clipboard.writeText($(selector).value); log(success); }
  catch { $(selector).focus(); $(selector).select(); log('Text selected. Copy it and send it to your friend.'); }
}
function costFor(command) { return units.reduce((sum, unit) => sum + (command.units?.[unit.id] || 0) * unit.cost, 0); }

document.querySelectorAll('.tab').forEach(button => button.addEventListener('click', () => {
  document.querySelectorAll('.tab').forEach(tab => tab.classList.remove('selected'));
  button.classList.add('selected');
  $('#friend-pane').classList.toggle('hidden', button.dataset.pane !== 'friend');
  $('#host-pane').classList.toggle('hidden', button.dataset.pane !== 'host');
  if (button.dataset.pane === 'host') connectLocal();
}));
$('#create').addEventListener('click', createDirectInvite);
$('#join-direct').addEventListener('click', answerDirectInvite);
$('#connect-answer').addEventListener('click', connectPeerAnswer);
$('#copy-offer').addEventListener('click', () => copyText('#offer-output', 'Offer copied. Send it to your friend.'));
$('#copy-answer').addEventListener('click', () => copyText('#answer-output', 'Answer copied. Send it back to the host.'));
$('#approve').addEventListener('click', () => { approved = true; sendLocal({type:'approve'}); sendPeer({type:'approved', value:true}); $('#approval').classList.add('hidden'); $('#activate').disabled = false; log('Friend approved. Start the match mode when ready.'); });
$('#deny').addEventListener('click', () => { sendPeer({type:'approved', value:false}); dataChannel?.close(); $('#approval').classList.add('hidden'); });
$('#activate').addEventListener('click', () => {
  if (active) {
    active = false;
    sendLocal({type:'mode', mode:'waiting'});
    sendPeer({type:'state', state:{...state, mode:'waiting'}});
    $('#activate').textContent = 'Start remote control';
    log('Remote control paused.');
  } else {
    sendLocal({type:'mode', mode:'active'});
    log('Checking that Enemy Commander is enabled in the game…');
  }
});
$('#close-room').addEventListener('click', () => { dataChannel?.close(); peer?.close(); socket?.close(); location.reload(); });
$('#roster').addEventListener('click', event => { const button=event.target.closest('button[data-id]'); if(!button)return; const unit=units.find(item=>item.id===button.dataset.id);const count=selected[unit.id]||0;if(button.dataset.act==='plus'&&count<unit.max&&cost()+unit.cost<=state.funds)selected[unit.id]=count+1;if(button.dataset.act==='minus'&&count>0){selected[unit.id]=count-1;if(!selected[unit.id])delete selected[unit.id]}render(); });
$('#lanes').addEventListener('click', event => { const button=event.target.closest('[data-lane]'); if(button){lane=Number(button.dataset.lane);render();} });
$('#deploy').addEventListener('click', () => { const command={units:{...selected},lane,requestedAt:Date.now()};sendPeer({type:'deploy',command});lastDeploy=Date.now();selected={};log('Order sent directly to host.');render(); });
$('#answer-output').addEventListener('focus', event => event.target.select());

if (hostDesktop) connectLocal();
setInterval(() => { if (active || role === 'guest') render(); }, 1000);
render();

