// The `table` callable end to end, against the emulators:
//   firebase emulators:exec --only functions,firestore "node --test test/table.emulator.js"
import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {initializeApp,deleteApp} from 'firebase/app';
import {getFunctions,connectFunctionsEmulator,httpsCallable} from 'firebase/functions';
import {initializeApp as adminApp,deleteApp as deleteAdminApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
import {TILES} from '../src/table.js';
import {inboxOf} from '../src/tableCallable.js';
import {sweepEnvironment,sweepGame} from '../src/tableSweep.js';

if(!process.env.FIRESTORE_EMULATOR_HOST)throw Error('Emulator endpoints are required');
const admin=adminApp({projectId:'patzekhna'},'table-integration');
const db=getFirestore(admin);
const app=initializeApp({projectId:'patzekhna',apiKey:'emulator-only',appId:'emulator-only'},'table-integration');
const functions=getFunctions(app,'europe-west1');
connectFunctionsEmulator(functions,'127.0.0.1',Number(process.env.FUNCTIONS_EMULATOR_PORT ?? 5001));
const call=httpsCallable(functions,'table');
after(async()=>{await deleteApp(app);await deleteAdminApp(admin)});

const env='development';
const key=c=>c.repeat(64);
const lobbyKey=name=>createHash('sha256').update(`public-lobby:${name}`).digest('hex');
const id=k=>createHash('sha256').update(k).digest('hex');
const player=(k,nickname)=>({playerKey:k,environment:env,nickname,platform:'ios',appVersion:'1.2.5'});
const table=async(who,action,extra={})=>(await call({...who,action,...extra})).data;
const game=async gameId=>(await db.doc(`tables/${env}/games/${gameId}`).get()).data();
const hand=async(gameId,handId)=>(await db.doc(`tables/${env}/games/${gameId}/hands/${handId}`).get()).get('tiles');
const fails=(promise,code,message)=>assert.rejects(promise,e=>e.code===`functions/${code}` && (!message || e.message.includes(message)));
const ready=async(who,gameId,value=true)=>table(who,'ready',{gameId,ready:value});
async function startNow(host,other,gameId) {
  await ready(host,gameId);
  await ready(other,gameId);
  await table(host,'start',{gameId});
  // These tests exercise turns, so advance the emulator's shared start clock past the countdown.
  await db.doc(`tables/${env}/games/${gameId}`).update({'turn.startedMs':Date.now()-1});
}
const spell=(word,used)=>[...word].map(l=>{
  const t=TILES.find(t=>t.letter===l && !used.has(t.id));
  used.add(t.id);
  return t.id;
});

test('lobby chat publishes only presets from seated players and ends when play starts',{timeout:15_000},async()=>{
  const host=player(lobbyKey('chat-host'),'מארח');
  const guest=player(lobbyKey('chat-guest'),'אורח');
  const outsider=player(lobbyKey('chat-outsider'),'צופה');
  const {gameId,code}=await table(host,'create');
  const send=(who,phrase)=>table(who,'lobbyChat',{gameId,phrase});
  await table(guest,'join',{code});
  await ready(guest,gameId);

  await fails(send(guest,'free text'),'invalid-argument','Invalid lobby phrase');
  await fails(send(outsider,'getReady'),'permission-denied');
  const ref=db.doc(`tables/${env}/games/${gameId}`);
  let stopListening;
  const messages=new Promise((resolve,reject)=>{
    stopListening=ref.onSnapshot(snapshot=>{
      const seats=snapshot.get('seats');
      if(seats?.every(seat=>seat.lobbyChat))resolve(seats);
    },reject);
  });
  try {
    const [[hello,goodbye],seats]=await Promise.all([
      Promise.all([send(host,'niceToSeeYou'),send(guest,'seeYouSoon')]),
      messages,
    ]);
    await fails(send(host,'getReady'),'resource-exhausted','lobby-chat-cooldown');
    assert.deepEqual(seats.map(s=>s.lobbyChat),[
      {phrase:'niceToSeeYou',sentMs:hello.sentMs},
      {phrase:'seeYouSoon',sentMs:goodbye.sentMs},
    ]);
    assert.equal(seats[1].ready,true);
  } finally {
    stopListening?.();
  }
  await startNow(host,guest,gameId);
  assert.ok((await game(gameId)).seats.every(seat=>seat.lobbyChat===undefined));
  await fails(send(guest,'getReady'),'failed-precondition','not-playing');
});

test('public discovery, visitor leases and room visibility follow the waiting room',async()=>{
  const host=player(lobbyKey('host'),'מארח'), guest=player(lobbyKey('guest'),'אורח'), watcher=player(lobbyKey('watcher'),'צופה');
  const hostSession='a'.repeat(32), guestSession='b'.repeat(32);
  await table(host,'presence',{mode:'open',session:hostSession});
  await table(guest,'lobbyPresence',{mode:'open',session:guestSession});
  const hidden=await table(host,'create',{});
  assert.equal((await game(hidden.gameId)).visibility,'private');
  assert.equal((await table(watcher,'browseLobby')).rooms.some(r=>r.gameId===hidden.gameId),false);
  const made=await table(host,'create',{visibility:'public',maxPlayers:2});
  let browse=await table(watcher,'browseLobby');
  const room=browse.rooms.find(r=>r.gameId===made.gameId);
  assert.deepEqual({host:room.host,seats:room.seats,maxPlayers:room.maxPlayers,bots:room.bots},
    {host:'מארח',seats:1,maxPlayers:2,bots:0});
  assert.equal(JSON.stringify(room).includes(made.code),false,'browse reveals no invite code');
  assert.ok(browse.visitors.includes('אורח'));
  assert.deepEqual(browse.players.find(p=>p.nickname==='מארח'),
    {id:id(host.playerKey),profile:null,nickname:'מארח',busy:true,roomId:made.gameId},
    'a public waiting host appears busy to other browsers');
  await table(guest,'lobbyPresence',{mode:'close',session:guestSession});
  await table(guest,'lobbyPresence',{mode:'pulse',session:guestSession});
  assert.equal((await table(watcher,'browseLobby')).visitors.includes('אורח'),false);

  await table(host,'presence',{mode:'close',session:hostSession});
  assert.equal((await table(watcher,'browseLobby')).rooms.some(r=>r.gameId===made.gameId),false,
    'an offline host is not advertised');
  await table(host,'presence',{mode:'open',session:'c'.repeat(32)});
  await fails(table(host,'settings',{gameId:made.gameId,maxPlayers:5}),'invalid-argument');
  await table(guest,'joinPublic',{gameId:made.gameId});
  assert.equal((await table(watcher,'browseLobby')).rooms.some(r=>r.gameId===made.gameId),false,
    'older clients still see only joinable rooms');
  assert.equal((await table(watcher,'browseLobby')).allRooms.find(r=>r.gameId===made.gameId).status,'full');
  await fails(table(watcher,'join',{code:made.code}),'failed-precondition','full');
  await fails(table(host,'settings',{gameId:made.gameId,maxPlayers:1}),'invalid-argument');
  await table(host,'settings',{gameId:made.gameId,maxPlayers:3});
  await table(watcher,'join',{code:made.code});
  await fails(table(host,'settings',{gameId:made.gameId,maxPlayers:2}),'failed-precondition','occupied');
  await table(watcher,'leave',{gameId:made.gameId});
  await table(host,'settings',{gameId:made.gameId,maxPlayers:2});
  await table(guest,'leave',{gameId:made.gameId});
  assert.equal((await table(watcher,'browseLobby')).rooms.some(r=>r.gameId===made.gameId),true,
    'a freed seat reopens the room');
  await table(host,'settings',{gameId:made.gameId,visibility:'private'});
  assert.equal((await table(watcher,'browseLobby')).rooms.some(r=>r.gameId===made.gameId),false);
  await fails(table(watcher,'joinPublic',{gameId:made.gameId}),'failed-precondition','private');
  assert.equal((await table(watcher,'join',{code:made.code})).gameId,made.gameId,
    'private code joins still work');
  await ready(host,made.gameId);
  await ready(watcher,made.gameId);
  await table(host,'settings',{gameId:made.gameId,visibility:'public'});
  assert.deepEqual((await game(made.gameId)).seats.map(s=>s.ready),[true,true],
    'changing visibility does not clear readiness');
  await table(host,'start',{gameId:made.gameId});
  assert.equal((await game(made.gameId)).discoverable,true);
  const playing=await table(guest,'browseLobby');
  assert.equal(playing.allRooms.find(r=>r.gameId===made.gameId).status,'playing');
  assert.equal(playing.rooms.some(r=>r.gameId===made.gameId),false);
  assert.deepEqual(playing.players.filter(p=>p.busy).map(p=>p.nickname).sort(),['מארח','צופה'].sort());
  await fails(table(guest,'joinPublic',{gameId:made.gameId}),'failed-precondition','started');
  await table(watcher,'leave',{gameId:made.gameId});
  assert.equal((await game(made.gameId)).discoverable,false);
  assert.equal((await table(guest,'browseLobby')).allRooms.some(r=>r.gameId===made.gameId),false);
  const again=await table(host,'again',{gameId:made.gameId});
  assert.equal((await game(again.gameId)).visibility,'private');
  assert.equal((await game(again.gameId)).settings.maxPlayers,2);
});

test('available rooms and players sort before full and playing ones',async()=>{
  const openHost=player(lobbyKey('sort-open'),'פתוח');
  const fullHost=player(lobbyKey('sort-full'),'מלא');
  const playHost=player(lobbyKey('sort-play'),'משחק');
  const fullGuest=player(lobbyKey('sort-full-guest'),'יושב');
  const playGuest=player(lobbyKey('sort-play-guest'),'יריב');
  const browser=player(lobbyKey('sort-browser'),'פנוי');
  const viewer=player(lobbyKey('sort-viewer'),'צופה נוסף');
  for(const [who,session] of [[openHost,'e'],[fullHost,'f'],[playHost,'0']])
    await table(who,'presence',{mode:'open',session:session.repeat(32)});
  await table(browser,'lobbyPresence',{mode:'open',session:'1'.repeat(32)});
  const open=await table(openHost,'create',{visibility:'public',maxPlayers:2});
  const full=await table(fullHost,'create',{visibility:'public',maxPlayers:2});
  await table(fullGuest,'joinPublic',{gameId:full.gameId});
  const playing=await table(playHost,'create',{visibility:'public',maxPlayers:2});
  await table(playGuest,'joinPublic',{gameId:playing.gameId});
  await ready(playHost,playing.gameId);
  await ready(playGuest,playing.gameId);
  await table(playHost,'start',{gameId:playing.gameId});
  const listing=await table(viewer,'browseLobby');
  const cards=listing.allRooms.filter(r=>[open.gameId,full.gameId,playing.gameId].includes(r.gameId));
  assert.deepEqual(cards.map(r=>r.status),['available','full','playing']);
  assert.deepEqual(listing.rooms.filter(r=>[open.gameId,full.gameId,playing.gameId].includes(r.gameId)).map(r=>r.gameId),
    [open.gameId]);
  assert.equal(listing.players[0].nickname,'פנוי');
  assert.equal(listing.players[0].busy,false);
  assert.deepEqual(listing.players.filter(p=>p.busy).map(p=>p.nickname).sort(),
    ['פתוח','מלא','יושב','משחק','יריב'].sort());
});

test('two public joins racing for the last seat cannot overfill it',async()=>{
  const host=player(lobbyKey('race-host'),'מארחת'), first=player(lobbyKey('race-first'),'ראשון'), second=player(lobbyKey('race-second'),'שני');
  await table(host,'presence',{mode:'open',session:'d'.repeat(32)});
  const made=await table(host,'create',{visibility:'public',maxPlayers:2});
  const joins=await Promise.allSettled([first,second].map(who=>table(who,'joinPublic',{gameId:made.gameId})));
  assert.equal(joins.filter(result=>result.status==='fulfilled').length,1);
  assert.equal((await game(made.gameId)).seats.length,2);
});

test('a managed host has one active table and an expired table lease finishes a bot game',async()=>{
  const host={...player(lobbyKey('lease-host'),'מארח חדש'),managed:true,balance:100};
  const viewer=player(lobbyKey('lease-viewer'),'צופה חדש');
  const made=await table(host,'create',{visibility:'public'});
  await assert.rejects(table(host,'create',{visibility:'public'}),error=>
    error.code==='functions/failed-precondition' && error.message.includes('active-room') &&
    error.details?.gameId===made.gameId && error.details?.handId===made.handId);
  await table(host,'addBot',{gameId:made.gameId});
  await ready(host,made.gameId);
  await table(host,'start',{gameId:made.gameId});
  await table(host,'tablePulse',{gameId:made.gameId});
  assert.equal((await game(made.gameId)).seats[0].leaseManaged,true);
  assert.equal((await table(host,'browseLobby')).allRooms.some(room=>room.gameId===made.gameId),false,
    'the player does not see their own active table in public browse');
  const ref=db.doc(`tables/${env}/games/${made.gameId}`);
  const current=await game(made.gameId);
  await ref.update({seats:current.seats.map((seat,i)=>i===0 ? {...seat,tableUntilMs:Date.now()-1} : seat)});
  assert.equal((await table(viewer,'browseLobby')).allRooms.some(room=>room.gameId===made.gameId),false);
  await sweepGame(db,env,ref);
  const finished=await game(made.gameId);
  assert.equal(finished.state,'finished');
  assert.equal(finished.discoverable,false);
  assert.equal(finished.seats[0].left,true);
  assert.equal(finished.result.reason,'abandoned');
  const waiting=await table(host,'create',{visibility:'public'});
  assert.equal((await game(waiting.gameId)).seats[0].leaseManaged,true);
  const waitingRef=db.doc(`tables/${env}/games/${waiting.gameId}`);
  const waitingGame=await game(waiting.gameId);
  await waitingRef.update({seats:waitingGame.seats.map(seat=>({...seat,tableUntilMs:Date.now()-1}))});
  await sweepGame(db,env,waitingRef);
  assert.equal((await game(waiting.gameId)).state,'cancelled','a host who never returns closes a waiting room');
  const next=await table(host,'create');
  await table(host,'leave',{gameId:next.gameId});
  assert.equal((await table(host,'create')).gameId.length>0,true,'an explicit leave releases the reservation');
});

test('a stalled legacy bot game disappears and is finished by the sweep',async()=>{
  const host={...player(lobbyKey('legacy-stall'),'מארח ותיק'),balance:100};
  const viewer=player(lobbyKey('legacy-viewer'),'צופה ותיק');
  const made=await table(host,'create',{visibility:'public'});
  await table(host,'addBot',{gameId:made.gameId});
  await ready(host,made.gameId);
  await table(host,'start',{gameId:made.gameId});
  const ref=db.doc(`tables/${env}/games/${made.gameId}`);
  await ref.update({'turn.endsAt':Date.now()-11*60_000});
  assert.equal((await table(viewer,'browseLobby')).allRooms.some(room=>room.gameId===made.gameId),false);
  await sweepGame(db,env,ref);
  assert.equal((await game(made.gameId)).state,'finished');
});

// Puts chosen tiles in a seat's hand, swapping with the pool so the box stays whole.
async function giveHand(gameId,handId,tiles) {
  const g=await game(gameId);
  const secretRef=db.doc(`tables/${env}/games/${gameId}/private/state`);
  const secret=(await secretRef.get()).data();
  const hands=await Promise.all(secret.handIds.map(h=>hand(gameId,h)));
  const mine=secret.handIds.indexOf(handId);
  const wanted=new Set(tiles);
  const freed=hands[mine].filter(t=>!wanted.has(t));
  for(const [i,h] of hands.entries())if(i!==mine)hands[i]=h.map(t=>wanted.has(t) ? freed.pop() : t);
  const pool=secret.pool.map(t=>wanted.has(t) ? freed.pop() : t);
  pool.push(...freed);
  hands[mine]=tiles;
  const onBoard=new Set(g.board.flatMap(w=>w.tiles));
  assert.equal(new Set([...hands.flat(),...pool,...onBoard]).size,106);
  await secretRef.set({...secret,pool});
  await Promise.all(secret.handIds.map((h,i)=>db.doc(`tables/${env}/games/${gameId}/hands/${h}`).set({tiles:hands[i]})));
  await db.doc(`tables/${env}/games/${gameId}`).update({
    seats:g.seats.map((s,i)=>({...s,count:hands[i].length})),pool:pool.length});
}

test('a lobby fills by code, the host starts, and each hand stays private',async()=>{
  const a=player(key('a'),'אריה'), b=player(key('b'),'דוב'), c=player(key('c'),'זאב');
  const made=await table(a,'create',{rackSize:16,turnSeconds:90});
  assert.match(made.code,/^[A-Z2-9]{6}$/);
  const joined=await table(b,'join',{code:made.code});
  assert.equal(joined.gameId,made.gameId);
  assert.notEqual(joined.handId,made.handId);
  assert.deepEqual(await table(b,'join',{code:made.code}).then(r=>r.handId),joined.handId,'joining twice keeps the seat');
  await fails(table(a,'join',{code:'ZZZZZZ'}),'not-found');
  await fails(table(b,'start',{gameId:made.gameId}),'permission-denied');
  await fails(table(a,'start',{gameId:made.gameId}),'failed-precondition','not-ready');
  await ready(a,made.gameId);
  await ready(b,made.gameId);
  await table(a,'settings',{gameId:made.gameId,rackSize:12,colors:3});
  await table(c,'join',{code:made.code});
  await table(c,'leave',{gameId:made.gameId});
  let g=await game(made.gameId);
  assert.equal(g.seats.length,2);
  assert.equal(g.settings.rackSize,12);
  assert.equal(g.settings.turnSeconds,90);
  assert.equal(g.settings.colors,3);
  assert.deepEqual(g.seats.map(s=>s.ready),[false,false],'settings changes clear consent');
  await ready(a,made.gameId);
  await fails(table(a,'start',{gameId:made.gameId}),'failed-precondition','not-ready');
  await ready(b,made.gameId);
  await table(a,'start',{gameId:made.gameId});
  g=await game(made.gameId);
  assert.equal(g.state,'playing');
  assert.equal(g.turn.startedMs-g.startedMs,3_000,'the countdown is three seconds on the server clock');
  assert.ok(g.turn.startedMs>Date.now(),'all phones get a countdown before the first turn');
  assert.equal(g.pool,106-24);
  assert.deepEqual(g.seats.map(s=>s.count),[12,12]);
  assert.ok(Object.keys(g.colors).length>20,'about half the letters painted');
  assert.equal((await hand(made.gameId,made.handId)).length,12);
  assert.equal(JSON.stringify(g).includes(key('a')),false,'the device key itself is never stored');
  assert.equal(JSON.stringify(g).includes(made.handId),false,'no hand id on the public table');
  await fails(table(c,'join',{code:made.code}),'not-found');
});

test('turns: an opening play, a draw, a broken board at timeout, leaving ends the game',async()=>{
  const a=player(key('d'),'נמר'), b=player(key('e'),'צבי');
  const made=await table(a,'create',{});
  const joined=await table(b,'join',{code:made.code});
  await startNow(a,b,made.gameId);
  let g=await game(made.gameId);
  const seats={[g.seats[0].id]:{who:a,handId:made.handId},[g.seats[1].id]:{who:b,handId:joined.handId}};
  const on=()=>seats[g.seats[g.turn.seat].id];
  const off=()=>seats[g.seats[1-g.turn.seat].id];

  // Not your turn, a stale turn, a weak opening: all refused.
  await fails(table(off().who,'draw',{gameId:made.gameId,turn:1}),'failed-precondition','not-your-turn');
  await fails(table(on().who,'draw',{gameId:made.gameId,turn:2}),'failed-precondition','stale');
  const used=new Set();
  const shalom=spell('שלומ',used), sefer=spell('ספר',used);
  const rest=TILES.filter(t=>!used.has(t.id) && !t.joker).slice(0,7).map(t=>t.id);
  await giveHand(made.gameId,on().handId,[...shalom,...sefer,...rest]);
  await fails(table(on().who,'play',{gameId:made.gameId,turn:1,board:[{id:'w1',tiles:shalom}]}),'failed-precondition','opening');

  // A good opening.
  const opener=on();
  await table(opener.who,'play',{gameId:made.gameId,turn:1,board:[{id:'w1',tiles:shalom},{id:'w2',tiles:sefer}]});
  g=await game(made.gameId);
  assert.equal(g.turn.number,2);
  assert.equal(g.board.length,2);
  assert.equal(g.seats.find(s=>s.id===id(opener.who.playerKey)).opened,true);
  assert.deepEqual(g.log.at(-1).words,['שלום','ספר']);
  assert.equal((await hand(made.gameId,opener.handId)).length,7);

  // The other draws one.
  const drawer=on();
  await table(drawer.who,'draw',{gameId:made.gameId,turn:2});
  assert.equal((await hand(made.gameId,drawer.handId)).length,15);

  // Back to the opener: a draft with a short word, then the clock runs out and someone else calls it.
  g=await game(made.gameId);
  const before=(await hand(made.gameId,opener.handId)).length;
  const loose=(await hand(made.gameId,opener.handId)).slice(0,2);
  await table(opener.who,'draft',{gameId:made.gameId,turn:3,board:[...g.board,{id:'w3',tiles:loose}]});
  assert.equal((await game(made.gameId)).draft.board.length,3);
  const early=await table(drawer.who,'timeout',{gameId:made.gameId,turn:3});
  assert.ok(early.retryInMs>0,'too early for the others');
  await db.doc(`tables/${env}/games/${made.gameId}`).update({'turn.endsAt':Date.now()-10_000});
  await table(drawer.who,'timeout',{gameId:made.gameId,turn:3});
  g=await game(made.gameId);
  assert.equal(g.log.at(-1).type,'penalty');
  assert.equal(g.board.length,2,'the broken board went back');
  assert.equal((await hand(made.gameId,opener.handId)).length,before+3);
  assert.equal(g.seats.find(s=>s.id===id(opener.who.playerKey)).missed,1);

  // Leaving with two at the table ends it, and the other wins.
  await table(drawer.who,'leave',{gameId:made.gameId});
  g=await game(made.gameId);
  assert.equal(g.state,'finished');
  assert.equal(g.result.reason,'left');
  assert.equal(g.seats[g.result.winner].id,id(opener.who.playerKey));

  // "עוד משחק": the first opens a lobby, the next joins it.
  const again=await table(opener.who,'again',{gameId:made.gameId});
  assert.equal((await game(made.gameId)).next,again.gameId);
  const second=await table(drawer.who,'again',{gameId:made.gameId});
  assert.equal(second.gameId,again.gameId);
  assert.equal((await game(again.gameId)).seats.length,2);
});

test('the player out of tiles wins and the others pay their hands',async()=>{
  const a=player(key('f'),'ארנב'), b=player(key('9'),'חתול');
  const made=await table(a,'create',{rackSize:12});
  const joined=await table(b,'join',{code:made.code});
  await startNow(a,b,made.gameId);
  let g=await game(made.gameId);
  const on=g.seats[g.turn.seat].id===id(a.playerKey) ? {who:a,handId:made.handId} : {who:b,handId:joined.handId};
  const used=new Set();
  const shalom=spell('שלומ',used), sefer=spell('ספר',used);
  await giveHand(made.gameId,on.handId,[...shalom,...sefer]);
  await table(on.who,'play',{gameId:made.gameId,turn:1,board:[{id:'w1',tiles:shalom},{id:'w2',tiles:sefer}]});
  g=await game(made.gameId);
  assert.equal(g.state,'finished');
  assert.equal(g.result.reason,'empty');
  assert.equal(g.seats[g.result.winner].id,id(on.who.playerKey));
  assert.ok(g.seats[g.result.winner].score>0);
  assert.ok(g.seats[1-g.result.winner].score<0);
});

test('asking the table: the clock stops, a majority accepts, and the word then plays',async()=>{
  const a=player(key('7'),'ינשוף'), b=player(key('8'),'עורב');
  const made=await table(a,'create',{});
  const joined=await table(b,'join',{code:made.code});
  await startNow(a,b,made.gameId);
  let g=await game(made.gameId);
  const on=g.seats[g.turn.seat].id===id(a.playerKey) ? {who:a,handId:made.handId} : {who:b,handId:joined.handId};
  const off=on.who===a ? b : a;
  const used=new Set();
  const word=spell('בבבבב',used), shalom=spell('שלומ',used), sefer=spell('ספר',used);
  await giveHand(made.gameId,on.handId,[...word,...shalom,...sefer]);
  const board=[{id:'w1',tiles:word},{id:'w2',tiles:shalom},{id:'w3',tiles:sefer}];
  await fails(table(on.who,'play',{gameId:made.gameId,turn:1,board}),'failed-precondition','unknown');
  await fails(table(on.who,'ask',{gameId:made.gameId,turn:1,words:[{key:'שלומ',text:'שלום'}]}),'invalid-argument');
  const asked=await table(on.who,'ask',{gameId:made.gameId,turn:1,words:[{key:'בבבבב',text:'בבבבב'}]});
  g=await game(made.gameId);
  assert.equal(g.vote.words[0].key,'בבבבב');
  assert.ok(g.turn.endsAt>=asked.endsAt,'the clock stands still for the vote');
  await fails(table(on.who,'ask',{gameId:made.gameId,turn:1,words:[{key:'גגגגג',text:'גגגגג'}]}),'failed-precondition');
  await fails(table(on.who,'play',{gameId:made.gameId,turn:1,board}),'failed-precondition','voting');
  await fails(table(on.who,'vote',{gameId:made.gameId,turn:1,accept:['בבבבב']}),'permission-denied');
  const voted=await table(off,'vote',{gameId:made.gameId,turn:1,accept:['בבבבב']});
  assert.equal(voted.settled,true,'the only voter voted: settled at once');
  g=await game(made.gameId);
  assert.equal(g.vote,null);
  assert.deepEqual(g.accepted,['בבבבב']);
  assert.equal(g.log.at(-1).type,'vote');
  assert.deepEqual(g.log.at(-1).accepted,['בבבבב']);
  const review=(await db.doc(`wordReviews/${env}/words/בבבבב`).get()).data();
  assert.equal(review.asks,1);
  assert.equal(review.accepted,1);
  await table(on.who,'play',{gameId:made.gameId,turn:1,board});
  g=await game(made.gameId);
  // Those were all of the player's letters: the voted word played, and the player went out.
  assert.equal(g.state,'finished');
  assert.equal(g.result.reason,'empty');
  assert.equal(g.board.length,3);
});

test("StageAdmin's lists: a denied word is refused, an allowed one plays",async()=>{
  await db.doc(`dictionaryLists/${env}`).set({allow:['דדדד'],deny:['שלומ']});
  const a=player(key('5'),'צבי'), b=player(key('6'),'איל');
  const made=await table(a,'create',{});
  const joined=await table(b,'join',{code:made.code});
  await startNow(a,b,made.gameId);
  const g=await game(made.gameId);
  const on=g.seats[g.turn.seat].id===id(a.playerKey) ? {who:a,handId:made.handId} : {who:b,handId:joined.handId};
  const used=new Set();
  const allowed=spell('דדדד',used), shalom=spell('שלומ',used), sefer=spell('ספר',used);
  await giveHand(made.gameId,on.handId,[...allowed,...shalom,...sefer]);
  await fails(table(on.who,'play',{gameId:made.gameId,turn:1,
    board:[{id:'w1',tiles:allowed},{id:'w2',tiles:shalom},{id:'w3',tiles:sefer}]}),'failed-precondition','unknown');
  await table(on.who,'play',{gameId:made.gameId,turn:1,board:[{id:'w1',tiles:allowed},{id:'w3',tiles:sefer}]});
  assert.equal((await game(made.gameId)).turn.number,2);
  await db.doc(`dictionaryLists/${env}`).delete();
});

test('friends: approval is mutual, decline grants nothing, and only approved friends can invite',async()=>{
  const a=player(key('3'),'דבורה'), b=player(key('4'),'נחליאלי'), c=player(key('2'),'זר');
  const aId=id(a.playerKey), bId=id(b.playerKey);
  const mine=async who=>(await db.doc(`tables/${env}/inboxes/${inboxOf(who.playerKey)}`).get()).data() ?? {};
  const met=await table(a,'create',{});
  await table(b,'join',{code:met.code});
  await fails(table(c,'requestFriend',{gameId:met.gameId,friend:bId}),'permission-denied');
  await fails(table(a,'requestFriend',{gameId:met.gameId,friend:aId}),'invalid-argument');
  await table(a,'requestFriend',{gameId:met.gameId,friend:bId});
  await table(a,'requestFriend',{gameId:met.gameId,friend:bId});
  let request=(await mine(b)).friendRequests[0];
  assert.equal((await mine(b)).friendRequests.length,1,'repeat presses do not duplicate a request');
  assert.equal(request.fromId,aId);
  assert.equal((await mine(a)).outgoingRequests[0].toId,bId);
  await table(b,'answerFriendRequest',{requestId:request.id,answer:'decline'});
  assert.deepEqual((await mine(a)).friends ?? [],[]);
  assert.deepEqual((await mine(b)).friends ?? [],[]);
  await table(a,'requestFriend',{gameId:met.gameId,friend:bId});
  request=(await mine(b)).friendRequests[0];
  await table(b,'answerFriendRequest',{requestId:request.id,answer:'accept'});
  assert.equal((await mine(a)).friends[0].id,bId);
  assert.equal((await mine(b)).friends[0].id,aId);
  assert.deepEqual((await mine(a)).outgoingRequests,[]);
  assert.deepEqual((await mine(b)).friendRequests,[]);
  await table(b,'leave',{gameId:met.gameId});
  const made=await table(a,'create',{});
  await fails(table(a,'inviteFriend',{gameId:made.gameId,friend:id(key('9').replace(/9/g,'1'))}),'not-found','unknown-friend');
  await fails(table(a,'inviteFriend',{gameId:made.gameId,friend:id(a.playerKey)}),'invalid-argument');
  await table(a,'inviteFriend',{gameId:made.gameId,friend:bId});
  const inbox=await mine(b);
  assert.equal(inbox.invites.length,1);
  assert.equal(inbox.invites[0].code,made.code);
  assert.equal(inbox.invites[0].from,'דבורה');
  assert.equal(inbox.invites[0].fromId,id(a.playerKey));
  assert.equal(JSON.stringify(inbox).includes(b.playerKey),false,'the key itself is never stored');
  // Someone not at the table cannot invite from it.
  await fails(table(c,'inviteFriend',{gameId:made.gameId,friend:id(b.playerKey)}),'permission-denied');
  await table(b,'join',{code:made.code});
  await fails(table(a,'inviteFriend',{gameId:made.gameId,friend:bId}),'failed-precondition','seated');
  await table(a,'removeFriend',{friend:bId});
  assert.deepEqual((await mine(a)).friends,[]);
  assert.deepEqual((await mine(b)).friends,[]);
  await table(b,'leave',{gameId:made.gameId});
  await fails(table(a,'inviteFriend',{gameId:made.gameId,friend:bId}),'permission-denied','not-friends');
  const g=await game(made.gameId);
  assert.ok(g.expireAt,'a table carries its expiry');
});

test('friends: nickname and leaderboard discovery use the existing inbox without opening a table',async()=>{
  const sender=player(lobbyKey('friend directory sender'),'Mika Sender');
  const recipient=player(lobbyKey('friend directory recipient'),'Mika Recipient');
  const otherDevice=player(lobbyKey('friend directory second device'),'Mika Recipient');
  const legacy=player(lobbyKey('legacy friend directory recipient'),'מיקה ותיקה');
  const android={...player(lobbyKey('android friend directory recipient'),'Mika Android'),platform:'android'};
  const boardKey=lobbyKey('friend directory icloud');
  const legacyProfile=id(lobbyKey('legacy friend directory icloud'));
  const senderId=id(sender.playerKey), recipientId=id(recipient.playerKey), androidId=id(android.playerKey);
  const legacyId=id(legacy.playerKey);
  const mine=async who=>(await db.doc(`tables/${env}/inboxes/${inboxOf(who.playerKey)}`).get()).data() ?? {};
  const register=(who,extra={})=>table(who,'presence',{mode:'open',session:'a'.repeat(32),...extra});
  await register(sender);
  await register(recipient,{profileKey:boardKey});
  await register(android);
  await db.doc(`tables/${env}/players/${legacyId}`).set({
    nickname:legacy.nickname,inbox:inboxOf(legacy.playerKey),profile:legacyProfile
  });

  const results=(await table(sender,'findFriends',{query:'mIKA'})).players;
  assert.deepEqual(results,[{id:androidId,nickname:android.nickname},{id:recipientId,nickname:recipient.nickname}]);
  assert.deepEqual((await table(sender,'findFriends',{query:'מיקה'})).players,[{id:legacyId,nickname:legacy.nickname}]);
  assert.deepEqual((await table(sender,'findFriends',{boardId:legacyProfile})).players,[{id:legacyId,nickname:legacy.nickname}]);
  assert.deepEqual((await table(sender,'findFriends',{boardId:id(boardKey)})).players,[{id:recipientId,nickname:recipient.nickname}]);
  assert.deepEqual((await table(sender,'findFriends',{boardId:androidId})).players,[{id:androidId,nickname:android.nickname}]);
  assert.deepEqual((await table(sender,'findFriends',{boardId:senderId})).players,[]);
  assert.deepEqual((await table(sender,'findFriends',{boardId:id(lobbyKey('unregistered friend'))})).players,[]);
  assert.deepEqual((await table(recipient,'findFriends',{boardId:recipientId,boardKey})).players,[]);
  await fails(table(sender,'findFriends',{query:'   '}),'invalid-argument');
  await fails(table(sender,'requestFriend',{directory:true,friend:senderId}),'invalid-argument');
  await fails(table(sender,'requestFriend',{directory:true,friend:id(lobbyKey('unregistered friend'))}),'not-found');
  await fails(table(sender,'requestFriend',{friend:recipientId}),'invalid-argument','Invalid table');

  await Promise.all([1,2].map(()=>table(sender,'requestFriend',{directory:true,friend:recipientId})));
  const requests=(await mine(recipient)).friendRequests;
  assert.equal(requests.length,1);
  assert.equal(requests[0].fromId,senderId);
  assert.deepEqual((await mine(sender)).outgoingRequests.map(request=>request.toId),[recipientId]);
  assert.equal((await table(recipient,'requestFriend',{directory:true,friend:senderId,boardKey})).sent,false);
  assert.deepEqual((await mine(sender)).friendRequests ?? [],[]);
  await table(recipient,'answerFriendRequest',{requestId:requests[0].id,answer:'accept'});
  assert.equal((await mine(sender)).friends[0].id,recipientId);
  assert.equal((await mine(recipient)).friends[0].id,senderId);
  assert.deepEqual((await mine(sender)).outgoingRequests,[]);

  await register(otherDevice,{boardKey});
  assert.deepEqual((await table(sender,'findFriends',{boardId:id(boardKey)})).players,[{id:recipientId,nickname:recipient.nickname}]);
  assert.deepEqual((await table(sender,'findFriends',{query:'mika recipient'})).players,[{id:recipientId,nickname:recipient.nickname}]);
  assert.deepEqual((await table(recipient,'findFriends',{query:'mika recipient',boardKey})).players,[]);
  await fails(table(recipient,'requestFriend',{directory:true,friend:id(otherDevice.playerKey),boardKey}),'invalid-argument');

  const renamed={...android,nickname:'Renamed Mika'};
  await table(renamed,'presence',{mode:'pulse',session:'a'.repeat(32)});
  assert.deepEqual((await table(sender,'findFriends',{query:'renamed'})).players,[{id:androidId,nickname:renamed.nickname}]);
  assert.equal((await table(sender,'findFriends',{query:'mika'})).players.some(result=>result.id===androidId),false);
});

test('friends: presence follows the foreground session and expires without a close',async()=>{
  const a=player(key('5'),'צופה'), b=player(key('6'),'חבר');
  const aId=id(a.playerKey), bId=id(b.playerKey);
  const first='1'.repeat(32), second='2'.repeat(32), late='3'.repeat(32);
  const online=async()=> (await table(a,'friendPresence',{friends:[bId,aId]})).online;
  assert.deepEqual(await online(),[]);
  await table(b,'presence',{mode:'open',session:first});
  assert.deepEqual(await online(),[bId]);
  await table(b,'presence',{mode:'pulse',session:first});
  await table(b,'presence',{mode:'close',session:first});
  assert.deepEqual(await online(),[]);
  await table(b,'presence',{mode:'pulse',session:first});
  await table(b,'presence',{mode:'open',session:first});
  assert.deepEqual(await online(),[],'a closed session cannot come back from an in-flight call');
  await table(b,'presence',{mode:'open',session:second});
  await table(b,'presence',{mode:'close',session:late});
  await table(b,'presence',{mode:'open',session:late});
  assert.deepEqual(await online(),[bId],'a delayed open after its close cannot replace the current session');
  await table(b,'presence',{mode:'close',session:first});
  assert.deepEqual(await online(),[bId],'an old close cannot hide a newer session');
  await db.doc(`tables/${env}/players/${bId}`).update({onlineUntilMs:Date.now()-1});
  assert.deepEqual(await online(),[],'a crashed phone goes offline when its lease ends');
  await fails(table(a,'friendPresence',{friends:['bad']}),'invalid-argument');
});

test('a pulse writes only near the end of its lease, or when it says something new',async()=>{
  const who=player(lobbyKey('quiet-pulse'),'שקט'), session='4'.repeat(32);
  const ref=db.doc(`tables/${env}/players/${id(who.playerKey)}`);
  const at=async()=>(await ref.get()).updateTime.toMillis();
  const app={session,randomInvites:1,balance:100};
  await table(who,'presence',{mode:'open',...app});
  await table(who,'lobbyPresence',{mode:'open',session});
  const opened=await at();
  assert.equal((await table(who,'presence',{mode:'pulse',...app})).online,true);
  assert.equal((await table(who,'lobbyPresence',{mode:'pulse',session})).online,true);
  assert.equal(await at(),opened,'both leases are fresh, so nothing is written');
  await table(who,'presence',{mode:'pulse',...app,busy:true});
  assert.equal((await ref.get()).get('randomBusy'),true,'a busy player is marked at once');
  await table(who,'presence',{mode:'pulse',...app,busy:true,balance:60});
  assert.equal((await ref.get()).get('balance'),60);
  const soon=Date.now()+60_000;
  await ref.update({onlineUntilMs:soon,lobbyUntilMs:soon});
  await table(who,'presence',{mode:'pulse',...app,busy:true,balance:60});
  await table(who,'lobbyPresence',{mode:'pulse',session});
  const renewed=(await ref.get()).data();
  assert.ok(renewed.onlineUntilMs>soon && renewed.lobbyUntilMs>soon,'a lease past its middle is renewed');
  await table(who,'presence',{mode:'close',session});
  await table(who,'lobbyPresence',{mode:'close',session});
  const closed=(await ref.get()).data();
  assert.deepEqual([closed.onlineUntilMs,closed.lobbyUntilMs],[0,0],'leaving the app takes effect at once');
});

test('one sweep closes the expired waiting rooms, across pages, and leaves the other tables',async()=>{
  const where='sweep-test', games=db.collection(`tables/${where}/games`);
  await db.recursiveDelete(db.doc(`tables/${where}`));
  const now=Date.now(), hour=60*60_000;
  const seat=name=>({id:name,nickname:name,ready:true});
  const lobby={state:'lobby',code:'AAAA',host:'a',seats:[seat('a')],discoverable:true};
  const playing={state:'playing',code:'BBBB',host:'a',seats:[seat('a'),seat('b')],log:[],settings:{turnSeconds:60}};
  await games.doc('old-lobby').set({...lobby,expiresMs:now-1});
  await games.doc('open-lobby').set({...lobby,expiresMs:now+hour});
  await games.doc('live').set({...playing,turn:{number:1,seat:0,endsAt:now+60_000}});
  await games.doc('done').set({...playing,state:'finished',turn:{number:1,seat:0,endsAt:now-hour}});
  // A page is 200 documents: more waiting rooms than that, so the sweep reads a second page.
  const batch=db.batch();
  for(let i=0;i<205;i++)batch.set(games.doc(`m${String(i).padStart(3,'0')}`),{...lobby,expiresMs:now+hour});
  await batch.commit();
  await games.doc('zz-old').set({...lobby,expiresMs:now-1});
  await sweepEnvironment(db,where);
  const state=async name=>(await games.doc(name).get()).get('state');
  assert.deepEqual(await Promise.all(['old-lobby','zz-old','open-lobby','live','done','m000'].map(state)),
    ['cancelled','cancelled','lobby','playing','finished','lobby']);
  await db.recursiveDelete(db.doc(`tables/${where}`));
});

test('statistics: one document a day, aggregated, with no player in it',async()=>{
  const {statsDay}=await import('../src/stats.js');
  const day=db.doc(`tableStats/${env}/days/${statsDay()}`);
  const before=(await day.get()).data() ?? {};
  const a=player(key('c'),'שחף'), b=player(key('d'),'עגור');
  const made=await table(a,'create',{rackSize:12,colors:2});
  const joined=await table(b,'join',{code:made.code});
  await table(a,'ready',{gameId:made.gameId,ready:true}).catch(()=>{});
  await table(b,'ready',{gameId:made.gameId,ready:true}).catch(()=>{});
  await table(a,'start',{gameId:made.gameId});
  let g=await game(made.gameId);
  await db.doc(`tables/${env}/games/${made.gameId}`).update({'turn.startedMs':0,colors:{}});
  const on=g.seats[g.turn.seat].id===id(a.playerKey) ? {who:a,handId:made.handId} : {who:b,handId:joined.handId};
  // A refused turn is counted by its reason.
  await fails(table(on.who,'play',{gameId:made.gameId,turn:1,board:[]}),'failed-precondition','nothing');
  const used=new Set();
  const shalom=spell('שלומ',used), sefer=spell('ספר',used);
  await giveHand(made.gameId,on.handId,[...shalom,...sefer]);
  await table(on.who,'play',{gameId:made.gameId,turn:1,board:[{id:'w1',tiles:shalom},{id:'w2',tiles:sefer}]});
  const after=(await day.get()).data();
  const grew=k=>(after[k] ?? 0)-(before[k] ?? 0);
  const grewIn=(m,k)=>(after[m]?.[k] ?? 0)-(before[m]?.[k] ?? 0);
  assert.equal(grew('tablesCreated'),1);
  assert.equal(grew('joins'),1);
  assert.equal(grew('gamesStarted'),1);
  assert.equal(grew('plays'),1);
  assert.equal(grew('tilesPlayed'),7);
  assert.equal(grew('wordsMade'),2);
  assert.equal(grew('openings'),1);
  assert.equal(grew('gamesFinished'),1);
  assert.equal(grewIn('ends','empty'),1);
  assert.equal(grewIn('players','2'),1);
  assert.equal(grewIn('rackSize','12'),1);
  assert.equal(grewIn('colors','2'),1);
  assert.equal(grewIn('platforms','ios'),2);
  assert.equal(grewIn('refusals','nothing'),1);
  assert.equal(after.day,statsDay());
  const text=JSON.stringify(after);
  assert.equal(text.includes(id(a.playerKey)) || text.includes('שחף'),false,'no player in the statistics');
});

test('prices: only players who can pay sit down, and the winner takes the pot less the cut',async()=>{
  const a={...player(key('e'),'נשר'),balance:60}, b=player(key('f'),'ינשוף');
  const made=await table(a,'create',{stake:100});
  let g=await game(made.gameId);
  assert.equal(g.settings.stake,50,'the dearest price the host can pay');
  await fails(table(b,'join',{code:made.code}),'failed-precondition','update');
  await fails(table({...b,balance:10},'join',{code:made.code}),'failed-precondition','diamonds');
  await table({...b,balance:500},'join',{code:made.code});
  await fails(table({...b,balance:30},'ready',{gameId:made.gameId,ready:true}),'failed-precondition','diamonds');
  await table({...b,balance:500},'ready',{gameId:made.gameId,ready:true});
  // A price the host cannot pay is refused; a cheaper one clears everyone's readiness.
  await fails(table(a,'settings',{gameId:made.gameId,stake:100}),'failed-precondition','diamonds');
  await table(a,'settings',{gameId:made.gameId,stake:20});
  g=await game(made.gameId);
  assert.equal(g.settings.stake,20);
  assert.equal(g.seats[1].ready,false);
  await table({...b,balance:500},'ready',{gameId:made.gameId,ready:true});
  await table(a,'ready',{gameId:made.gameId,ready:true});
  await table(a,'start',{gameId:made.gameId});
  g=await game(made.gameId);
  assert.equal(g.houseCut,10);
  await table(b,'leave',{gameId:made.gameId});
  g=await game(made.gameId);
  assert.equal(g.state,'finished');
  assert.equal(g.result.pot,40);
  assert.deepEqual(g.result.payouts,[36,0],'40 less 10%');
});

// Bots (README.md, "Bots"): the host's to add in the lobby; they play on the server when a phone calls `timeout`.
const handIdOf=async(gameId,seat)=>(await db.doc(`tables/${env}/games/${gameId}/private/state`).get()).get('handIds')[seat];
const putOnTurn=(gameId,seat)=>db.doc(`tables/${env}/games/${gameId}`)
  .update({'turn.seat':seat,'turn.startedMs':Date.now()-1,'turn.botAt':Date.now()-1,draft:null,colors:{}});

test('bots: the host seats them, they are always ready, play on the server, and a bot-only game costs its price',async()=>{
  const {statsDay}=await import('../src/stats.js');
  const day=db.doc(`tableStats/${env}/days/${statsDay()}`);
  const before=(await day.get()).data() ?? {};
  const a={...player(key('1'),'שועל'),balance:100}, b={...player(key('2'),'גמל'),balance:100};
  const made=await table(a,'create',{stake:20});
  const gameId=made.gameId;
  const first=await table(a,'addBot',{gameId,level:5});
  assert.match(first.bot,/^bot-[0-9a-f]{12}$/);
  let g=await game(gameId);
  assert.equal(g.seats.length,2);
  assert.deepEqual({bot:g.seats[1].bot,ready:g.seats[1].ready,level:g.seats[1].level,platform:g.seats[1].platform},
    {bot:true,ready:true,level:5,platform:'bot'});
  // Only the host; levels 1–5; a full table takes no more.
  await table(b,'join',{code:made.code});
  await fails(table(b,'addBot',{gameId}),'permission-denied');
  await fails(table(a,'botLevel',{gameId,bot:first.bot,level:6}),'invalid-argument');
  await table(b,'ready',{gameId,ready:true});
  await table(a,'botLevel',{gameId,bot:first.bot,level:1});
  g=await game(gameId);
  assert.equal(g.seats[2].level ?? g.seats.find(s=>s.bot).level,1);
  assert.equal(g.seats.find(s=>s.id===id(b.playerKey)).ready,false,'a change of bots asks for readiness again');
  const second=await table(a,'addBot',{gameId});
  await fails(table(a,'addBot',{gameId}),'failed-precondition','full');
  await table(a,'removeBot',{gameId,bot:second.bot});
  await table(b,'leave',{gameId});
  g=await game(gameId);
  assert.deepEqual(g.seats.map(s=>!!s.bot),[false,true]);
  assert.notEqual(g.seats[1].nickname,'');

  // The host and a bot only: StageAdmin's bot price (10 by default), whatever the seat's price.
  await fails(table({...a,balance:5},'ready',{gameId,ready:true}),'failed-precondition','diamonds');
  await table(a,'ready',{gameId,ready:true});
  await fails(table({...a,balance:5},'start',{gameId}),'failed-precondition','diamonds');
  await table(a,'start',{gameId});
  g=await game(gameId);
  assert.equal(g.state,'playing');
  assert.equal(g.botTable,true);
  assert.equal(g.price,10);
  if(g.turn.seat===1)assert.ok(g.turn.botAt>g.turn.startedMs,'a bot first: its moment is set');

  // The bot's turn: a phone calls `timeout`; first the bot's move is saved as its draft, with the window its letters
  // arrive in, one by one; then it is played.
  await putOnTurn(gameId,1);
  const used=new Set();
  await giveHand(gameId,await handIdOf(gameId,1),[...spell('שלומ',used),...spell('ספר',used),...spell('ביתא',used)]);
  g=await game(gameId);
  const shown=await table(a,'timeout',{gameId,turn:g.turn.number});
  assert.ok(shown.retryInMs>0);
  g=await game(gameId);
  assert.equal(g.draft.bot,true);
  assert.ok(g.draft.board.length>=1);
  assert.ok(g.draft.from<g.draft.until && g.draft.until<g.turn.botAt && g.turn.botAt<g.turn.endsAt,'letters, then the move');
  const early=await table(a,'timeout',{gameId,turn:g.turn.number});
  assert.ok(early.retryInMs>0,'not before the draft has shown');
  await db.doc(`tables/${env}/games/${gameId}`).update({'turn.botAt':Date.now()-1});
  await table(a,'timeout',{gameId,turn:g.turn.number});
  g=await game(gameId);
  const played=g.log.at(-1);
  assert.ok(['play','end'].includes(played.type),played.type);
  assert.equal(g.seats[1].opened,true);
  assert.ok(g.seats[1].count<11);
  assert.equal(g.seats[1].missed,0,'a bot never misses a turn');
  if(g.state==='playing')assert.equal(g.turn.seat,0,'then the human');

  // Nobody to ask against bots only.
  if(g.state==='playing')await fails(table(a,'ask',{gameId,turn:g.turn.number,words:[{key:'קקקק',text:'קקקק'}]}),
    'failed-precondition','no-voters');
  // The human leaves: the game ends, with no pot.
  await table(a,'leave',{gameId});
  g=await game(gameId);
  assert.equal(g.state,'finished');
  assert.equal(g.result.pot,0);
  assert.deepEqual(g.result.payouts,[0,0]);

  const after=(await day.get()).data();
  const grew=k=>(after[k] ?? 0)-(before[k] ?? 0);
  assert.equal(grew('botsAdded'),2);
  assert.equal(grew('botGames'),1);
  assert.equal(grew('botOnlyGames'),1);
  assert.equal((after.botLevels?.['1'] ?? 0)-(before.botLevels?.['1'] ?? 0),1);
  assert.equal(grew('botPlays'),1);
  assert.equal(grew('botTableDiamonds'),10);
  assert.equal((after.platforms?.bot ?? 0)-(before.platforms?.bot ?? 0),0,'bots are not a platform');
});

test('bots: at a priced table they neither pay nor collect, and a bot that wins leaves the pot to the house',async()=>{
  const a={...player(key('3'),'אייל'),balance:100}, b={...player(key('4'),'יעל'),balance:100};
  const made=await table(a,'create',{stake:50});
  const gameId=made.gameId;
  await table(b,'join',{code:made.code});
  await table(a,'addBot',{gameId,level:5});
  await table(b,'ready',{gameId,ready:true});
  await table(a,'ready',{gameId,ready:true});
  await table(a,'start',{gameId});
  let g=await game(gameId);
  assert.equal(g.botTable,false);
  assert.equal(g.price,50);
  // The bot goes out in one move: its hand is two words, worth the opening together.
  await putOnTurn(gameId,2);
  const botHand=(()=>{ const u=new Set(); return [...spell('שלומ',u),...spell('ספר',u)]; })();
  await giveHand(gameId,await handIdOf(gameId,2),botHand);
  g=await game(gameId);
  // The humans' hands: b's is the cheaper, yet nobody takes the pot.
  const used=new Set(botHand);
  const cheap=TILES.filter(t=>!used.has(t.id) && !t.joker && t.value===1).slice(0,2).map(t=>t.id);
  await giveHand(gameId,await handIdOf(gameId,1),cheap);
  await table(a,'timeout',{gameId,turn:g.turn.number});
  await db.doc(`tables/${env}/games/${gameId}`).update({'turn.botAt':Date.now()-1});
  await table(b,'timeout',{gameId,turn:g.turn.number});
  g=await game(gameId);
  assert.equal(g.state,'finished',JSON.stringify({log:g.log,seats:g.seats,turn:g.turn,draft:g.draft}));
  assert.equal(g.result.winner,2);
  assert.equal(g.result.pot,100,'two humans × 50');
  assert.equal(g.result.taker,null);
  assert.deepEqual(g.result.payouts,[0,0,0],'the house keeps it');
});

// The host removes a player from the lobby (README.md, "Removing a player").
test('removing a player: only the host, only in the lobby, and the code no longer lets them in',async()=>{
  const {statsDay}=await import('../src/stats.js');
  const day=db.doc(`tableStats/${env}/days/${statsDay()}`);
  const before=(await day.get()).data() ?? {};
  const a=player(key('5'),'פרפר'), b=player(key('6'),'דבורה'), c=player(key('7'),'חיפושית');
  const made=await table(a,'create',{});
  const gameId=made.gameId;
  await table(b,'join',{code:made.code});
  await table(c,'join',{code:made.code});
  await fails(table(b,'kick',{gameId,player:id(c.playerKey)}),'permission-denied','Only the host');
  await fails(table(a,'kick',{gameId,player:id(a.playerKey)}),'invalid-argument');
  assert.deepEqual(await table(a,'kick',{gameId,player:id(b.playerKey)}).then(r=>r.removed),true);
  let g=await game(gameId);
  assert.deepEqual(g.seats.map(s=>s.nickname),['פרפר','חיפושית']);
  assert.deepEqual(g.kicked,[id(b.playerKey)]);
  const secret=(await db.doc(`tables/${env}/games/${gameId}/private/state`).get()).data();
  assert.equal(secret.handIds.length,2,'the hand id goes with the seat');
  await fails(table(b,'join',{code:made.code}),'permission-denied','removed');
  await fails(table(b,'ready',{gameId,ready:true}),'permission-denied');
  // In a game, nobody is removed: leaving is the player's own.
  await table(c,'ready',{gameId,ready:true});
  await table(a,'ready',{gameId,ready:true});
  await table(a,'start',{gameId});
  await fails(table(a,'kick',{gameId,player:id(c.playerKey)}),'failed-precondition');
  g=await game(gameId);
  assert.equal(g.seats.length,2);
  const after=(await day.get()).data();
  assert.equal((after.kicks ?? 0)-(before.kicks ?? 0),1);
});

test('random invitations: who is asked, the host\'s rows, answers, limits and the full-room answer',async()=>{
  const p=name=>player(lobbyKey(`random-${name}`),name);
  const host=p('מזמין'), amit=p('עמית'), bar=p('בר'), gal=p('גל'), old=p('ישן'), browsing=p('גולש'), dana=p('דנה');
  const online=async(who,extra={randomInvites:1,balance:100})=>
    table(who,'presence',{mode:'open',session:createHash('md5').update(who.nickname).digest('hex'),...extra});
  for(const who of [host,amit,bar,gal,dana])await online(who);
  await online(old,{});
  await online(browsing);
  await table(browsing,'lobbyPresence',{mode:'open',session:'d'.repeat(32)});
  const made=await table(host,'create',{});
  const first=await table(host,'inviteRandom',{gameId:made.gameId});
  assert.equal(first.sent,3,'up to 3, as many as the free seats');
  let g=await game(made.gameId);
  assert.equal(g.randomInvites.length,3);
  assert.ok(g.randomInvites.every(r=>r.status==='pending' && r.expiresMs-r.sentMs===30_000));
  const asked=new Set(g.randomInvites.map(r=>r.nickname));
  assert.equal(asked.has('ישן') || asked.has('גולש') || asked.has('מזמין'),false,
    'never an old app, a lobby browser or the host');
  await fails(table(host,'inviteRandom',{gameId:made.gameId}),'failed-precondition','wait');
  const inbox=async who=>(await db.doc(`tables/${env}/inboxes/${inboxOf(who.playerKey)}`).get()).get('random');
  const invited=[amit,bar,gal,dana].filter(who=>asked.has(who.nickname));
  const [a,b,c]=await Promise.all(invited.map(inbox)).then(list=>list.map((inv,i)=>({who:invited[i],inv})));
  assert.equal(a.inv.from,'מזמין');
  assert.equal(a.inv.kind,'random');

  const joined=await table(a.who,'answerRandom',{gameId:made.gameId,slot:a.inv.slot,invite:a.inv.id,answer:'accept'});
  assert.equal(joined.joined,true);
  assert.equal((await game(made.gameId)).seats.length,2,'a private room seats the invited player');
  assert.equal(await inbox(a.who),undefined,'the answered invitation leaves the inbox');
  const rec=async who=>(await db.doc(`tables/${env}/players/${id(who.playerKey)}`).get()).data();
  assert.deepEqual([(await rec(a.who)).randomDayCount,(await rec(a.who)).randomLastMs],[0,0],'accepting resets the limits');
  await table(b.who,'answerRandom',{gameId:made.gameId,slot:b.inv.slot,invite:b.inv.id,answer:'decline'});
  await table(c.who,'answerRandom',{gameId:made.gameId,slot:c.inv.slot,invite:c.inv.id,answer:'snooze'});
  assert.ok((await rec(c.who)).randomOffUntilMs>Date.now()+23*60*60_000);
  g=await game(made.gameId);
  assert.deepEqual(g.randomInvites.map(r=>r.status).sort(),['declined','declined','joined']);
  assert.equal((await rec(b.who)).randomDayCount,1,'a decline keeps the count');

  // Try another player in a declined row: the one left is free; then nobody is.
  const bRow=g.randomInvites.find(r=>r.slot===b.inv.slot);
  const fourth=[amit,bar,gal,dana].find(who=>!asked.has(who.nickname));
  const retry=await table(host,'inviteRandom',{gameId:made.gameId,slot:bRow.slot});
  assert.equal(retry.sent,1);
  g=await game(made.gameId);
  assert.equal(g.randomInvites.find(r=>r.slot===bRow.slot).nickname,fourth.nickname,'the same row, another player');
  const cRow=g.randomInvites.find(r=>r.slot===c.inv.slot);
  await fails(table(host,'inviteRandom',{gameId:made.gameId,slot:cRow.slot}),'failed-precondition','nobody');
  // The old invitation in a reused row is no longer the receiver's to accept.
  const late=await table(b.who,'answerRandom',{gameId:made.gameId,slot:b.inv.slot,invite:b.inv.id,answer:'accept'});
  assert.equal(late.joined,false);

  // The full-room answer: the seat went to someone else before the join.
  await table(host,'settings',{gameId:made.gameId,maxPlayers:3});
  const d=await inbox(fourth);
  await table(old,'join',{code:made.code});
  const full=await table(fourth,'answerRandom',{gameId:made.gameId,slot:d.slot,invite:d.id,answer:'accept'});
  assert.deepEqual([full.joined,full.reason],[false,'full']);
  await db.doc(`tables/${env}/games/${made.gameId}`).update({randomInvitedMs:0});
  await fails(table(host,'inviteRandom',{gameId:made.gameId}),'failed-precondition','full');

  // The switch, and Home's line.
  assert.deepEqual((await table(c.who,'randomSetting',{enabled:true})).random,{off:false,untilMs:0});
  await table(c.who,'answerRandom',{gameId:made.gameId,slot:c.inv.slot,invite:c.inv.id,answer:'never'});
  assert.equal((await rec(c.who)).randomOff,true);
  const stats=(await db.doc(`tableStats/${env}/days/${new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jerusalem'}).format(new Date())}`).get()).get('randomInvites');
  assert.deepEqual([stats.sent,stats.accepted,stats.declined,stats.snoozed,stats.never,stats.unavailable,stats.presses,stats.retries],
    [4,1,1,1,1,2,1,1]);
  assert.equal(typeof (await table(host,'gamesToday')).games,'number');
});

test('looks: friend search, friends and public rooms carry what each player wears',async()=>{
  const owl=player(lobbyKey('look owl'),'Owl Look');
  const plain=player(lobbyKey('look plain'),'Plain Look');
  const owlId=id(owl.playerKey);
  const register=(who,extra={})=>table(who,'presence',{mode:'open',session:'b'.repeat(32),...extra});
  await register(owl,{look:{badge:'badge-owl',nameColor:'name-sea'}});
  await register(plain);
  const found=(await table(plain,'findFriends',{query:'Owl Look'})).players;
  assert.deepEqual(found,[{id:owlId,nickname:owl.nickname,badge:'badge-owl',nameColor:'name-sea'}]);
  const presence=await table(plain,'friendPresence',{friends:[owlId,id(plain.playerKey)]});
  assert.deepEqual(presence.looks,{[owlId]:{badge:'badge-owl',nameColor:'name-sea'}});
  // Taking a look off clears it; a build that sends none keeps it.
  await register(owl,{look:{badge:null,nameColor:'name-sea'}});
  assert.deepEqual((await table(plain,'findFriends',{query:'Owl Look'})).players[0],
    {id:owlId,nickname:owl.nickname,nameColor:'name-sea'});
  await register(owl);
  assert.equal((await table(plain,'findFriends',{query:'Owl Look'})).players[0].nameColor,'name-sea');
});

test('a finished game between people goes on both cards once; an older iPhone seat earns nothing',async()=>{
  const board='5e'.repeat(32);
  const a={...player('6f'.repeat(32),'צבי'),profileKey:board}, b={...player('7a'.repeat(32),'איל'),platform:'android'};
  const made=await table(a,'create',{rackSize:12});
  await table(b,'join',{code:made.code});
  await startNow(a,b,made.gameId);
  await table(b,'leave',{gameId:made.gameId});
  const g=await game(made.gameId);
  assert.equal(g.state,'finished');
  assert.equal(g.achievementsCredited,true);
  assert.deepEqual(g.seats.map(s=>s.profile),[id(board),id(b.playerKey)]);
  const card=async k=>(await db.doc(`profiles/${env}/players/${id(k)}`).get()).data();
  const winner=await card(board);
  assert.deepEqual([winner.c.tableWins,winner.c.tableGames],[1,1]);
  assert.deepEqual(g.achievements[id(a.playerKey)].map(e=>e.id),['tableWins'],'written under the seat id for the phone');
  const leaver=await card(b.playerKey);
  assert.equal(leaver?.c?.tableGames,undefined,'a player who left has not played to the end');
  await table(a,'again',{gameId:made.gameId});
  assert.equal((await card(board)).c.tableWins,1,'credited once');
  // The lobby says whose card each person is.
  const old=player('8b'.repeat(32),'יען');
  await table(old,'lobbyPresence',{mode:'open',session:'c'.repeat(32)});
  await table(b,'lobbyPresence',{mode:'open',session:'d'.repeat(32)});
  const seen=(await table(a,'browseLobby')).players;
  assert.equal(seen.find(p=>p.nickname==='איל')?.profile,id(b.playerKey));
  assert.equal(seen.find(p=>p.nickname==='יען')?.profile,null);
});
