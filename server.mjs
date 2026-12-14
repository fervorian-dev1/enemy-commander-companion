import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { mkdir, appendFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { randomInt } from 'node:crypto';
import { WebSocketServer, WebSocket } from 'ws';

const port = Number(process.env.PORT || 8787);
const root = new URL('.', import.meta.url);
const server = createServer(async (req, res) => {
  const path = req.url === '/' ? '/index.html' : req.url;
  if (!['/index.html', '/app.js', '/style.css'].includes(path)) { res.writeHead(404).end('Not found'); return; }
  try { const body = await readFile(new URL(`.${path}`, root)); res.writeHead(200, { 'content-type': path.endsWith('.js') ? 'text/javascript' : path.endsWith('.css') ? 'text/css' : 'text/html', 'cache-control': 'no-store' }).end(body); }
  catch { res.writeHead(500).end('Unable to load app'); }
});
const wss = new WebSocketServer({ server, maxPayload: 16_384 });
const rooms = new Map();
const commandFile = join(process.env.APPDATA || homedir(), 'mnb', 'EnemyCommander', 'commands.txt');
const resultFile = join(process.env.APPDATA || homedir(), 'mnb', 'EnemyCommander', 'results.txt');
let commandId = Date.now();
let resultOffset = 0;
const pendingCommands = new Map();
const send = (ws, data) => { if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(data)); };
const code = () => { let s=''; for(let i=0;i<6;i++) s += 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[randomInt(32)]; return s; };
function cleanRoom(room) { if (!room.host && !room.guest) rooms.delete(room.code); }
async function gameModeEnabled() {
  try { return (await readFile(join(process.env.APPDATA || homedir(),'mnb','EnemyCommander','mode.txt'),'utf8')).trim()==='on'; }
  catch { return false; }
}
async function classicBattleReady() {
  try { return (await readFile(join(process.env.APPDATA || homedir(),'mnb','EnemyCommander','battle.txt'),'utf8')).trim()==='ready'; }
  catch { return false; }
}
async function collectGameResults() {
  let contents;
  try { contents = await readFile(resultFile, 'utf8'); } catch { return; }
  if (resultOffset > contents.length) resultOffset = 0;
  const fresh = contents.slice(resultOffset);
  resultOffset = contents.length;
  for (const line of fresh.split(/\r?\n/)) {
    const match = line.match(/^(\d+)\|(ok|fail)\|(.*)$/);
    if (!match) continue;
    const id = Number(match[1]);
    const pending = pendingCommands.get(id);
    if (!pending) continue;
    pendingCommands.delete(id);
    const ok = match[2] === 'ok';
    if (!ok) {
      pending.room.state.funds = Math.min(650, pending.room.state.funds + pending.command.cost);
      pending.room.state.lastDeploy = pending.previousLastDeploy;
    }
    const result = { type:'deployment-result', ok, summary:match[3] || (ok ? 'Enemy units deployed' : 'The game did not create the requested units'), command:pending.command, state:pending.room.state };
    send(pending.room.host, {type:'deployment-result', ...result});
    send(pending.room.guest, {type:'deployment-result', ...result});
  }
}
setInterval(() => { collectGameResults().catch(error => console.error('Could not read game deployment results:', error)); }, 300).unref();
setInterval(() => {
  for (const room of rooms.values()) {
    if (room.state.mode !== 'active') continue;
    room.state.elapsed = (room.state.elapsed || 0) + 1;
    room.state.funds = Math.min(650, (room.state.funds || 0) + 1.1);
    send(room.guest, { type: 'state', state: room.state });
    send(room.host, { type: 'state', state: room.state });
  }
}, 1000).unref();
wss.on('connection', ws => {
  ws.on('message', async raw => {
    let m; try { m = JSON.parse(raw); } catch { return send(ws,{type:'error',message:'Invalid message'}); }
    if (m.type === 'create') {
      if (ws.room) return;
      let c; do { c=code(); } while(rooms.has(c));
      const room={code:c,host:ws,guest:null,approved:false,state:{funds:180,elapsed:0,queue:[],laneCount:5,mode:'waiting'}};
      rooms.set(c,room); ws.room=room; ws.role='host';
      send(ws,{type:'room',code:c,role:'host',state:room.state}); return;
    }
    if (m.type === 'join') {
      const room=rooms.get(String(m.code||'').toUpperCase());
      if (!room || !room.host || room.guest) return send(ws,{type:'error',message:'Room unavailable'});
      room.guest=ws; ws.room=room; ws.role='guest';
      send(ws,{type:'joined',approved:room.approved,state:room.state}); send(room.host,{type:'guest-request'}); return;
    }
    const room=ws.room; if (!room) return send(ws,{type:'error',message:'Join a room first'});
    if(m.type==='approve' && ws.role==='host') { room.approved=true; send(room.guest,{type:'approved',value:true}); return; }
    if(m.type==='deny' && ws.role==='host') { send(room.guest,{type:'approved',value:false}); room.guest.close(); room.guest=null; room.approved=false; return; }
    if(m.type==='state' && ws.role==='host') { room.state={...room.state,...m.state}; send(room.guest,{type:'state',state:room.state}); return; }
    if(m.type==='mode' && ws.role==='host') {
      if(m.mode==='active' && !await gameModeEnabled()) return send(ws,{type:'error',message:'Arm Enemy Commander in the game first, then start a fresh Classic survival run. Remote control can only start once that battle is active.'});
      if(m.mode==='active' && !await classicBattleReady()) return send(ws,{type:'error',message:'The Enemy Commander mod is armed, but no active Classic survival battle is ready yet. Start a fresh Classic run, wait for the battlefield, then try again.'});
      room.state.mode=m.mode==='active'?'active':'waiting'; send(ws,{type:'state',state:room.state}); send(room.guest,{type:'state',state:room.state}); return;
    }
    if((m.type==='deploy' && ws.role==='guest') || (m.type==='direct-deploy' && ws.role==='host')) {
      if(!room.approved || room.state.mode!=='active') return send(ws,{type:'error',message:'Host has not started Enemy Commander mode'});
      const command=m.command||{};
      const allowed=new Set(['rifle','storm','sniper','mg','mortar','sapper','halftrack','tank','smoke','feint']);
      const units={}; let total=0;
      for(const [kind,value] of Object.entries(command.units||{})) {
        const n=Number(value); if(!allowed.has(kind)||!Number.isInteger(n)||n<0||n>4) return send(ws,{type:'error',message:'Invalid unit order'});
        if(n) { units[kind]=n; total+=n; }
      }
      const prices={rifle:55,storm:95,sniper:110,mg:125,mortar:145,sapper:100,halftrack:185,tank:260,smoke:70,feint:65};
      const cost=Object.entries(units).reduce((sum,[kind,count])=>sum+prices[kind]*count,0);
      const now=Date.now();
      const modeOn=await gameModeEnabled();
      if(!modeOn) return send(ws,{type:'error',message:'Enable remote control in the in-game Enemy Commander menu first'});
      if(!await classicBattleReady()) return send(ws,{type:'error',message:'The game is not in an active Classic survival battle. The order was not charged.'});
      if(!total||cost>room.state.funds||now-(room.state.lastDeploy||0)<30000) return send(ws,{type:'error',message:'Order rejected: budget or deployment cooldown'});
      const previousLastDeploy=room.state.lastDeploy||0;
      room.state.funds-=cost; room.state.lastDeploy=now;
      const lane=Math.max(0,Math.min(4,Number(command.lane)||0));
      const mapped={...units}; if(mapped.storm){mapped.elite=(mapped.elite||0)+mapped.storm;delete mapped.storm;}
      const payload=Object.entries(mapped).map(([k,v])=>`${k}=${v}`).join(',');
      await mkdir(join(process.env.APPDATA || homedir(),'mnb','EnemyCommander'),{recursive:true});
      await appendFile(commandFile,`${++commandId}|${lane}|${payload}\n`,'utf8');
      const acceptedCommand={...command,units,cost,lane,id:commandId};
      pendingCommands.set(commandId, {room, command:acceptedCommand, previousLastDeploy});
      if(ws.role==='host') send(ws,{type:'direct-order-accepted',command:acceptedCommand,state:room.state});
      else { send(room.host,{type:'command',command:acceptedCommand}); send(ws,{type:'order-accepted',state:room.state}); send(ws,{type:'state',state:room.state}); }
      send(room.host,{type:'state',state:room.state});
      return;
    }
  });
  ws.on('close',()=>{const r=ws.room;if(!r)return;if(ws.role==='guest'){r.guest=null;}else{r.host=null;send(r.guest,{type:'host-disconnected'});}cleanRoom(r);});
});
export function startServer() { return new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', () => { console.log(`Enemy Commander local app server listening on ${port}`); resolve(server); }); }); }
if (process.env.ENEMY_COMMANDER_DESKTOP !== '1') startServer().catch(error => { console.error(error); process.exitCode = 1; });
