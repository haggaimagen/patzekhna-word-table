// Who is online now (README.md, "Random invitations"). Today that is the app-wide presence lease (`presence` in
// tableCallable.js, `onlineUntilMs` on tables/{env}/players/{id}). Every check goes through here, so the planned
// Realtime Database presence (the game's FIRESTORE_READS.md, Phase 2) replaces one file.
import {isDeepStrictEqual} from 'node:util';
import {FieldValue} from 'firebase-admin/firestore';

// The phones pulse every 20 s, but a pulse is written only once half the lease has passed, about every 80 s. A lease
// always has at least 50 s left after a pulse, so two lost pulses in a row do not take a player offline. A phone that
// dies without a `close` looks online until its lease ends, at most 150 s.
export const presenceLeaseMs=150_000;
export const renewDue=(untilMs,now)=>(untilMs ?? 0)-now<=presenceLeaseMs/2;

// Times that move with every pulse: no reason to write by themselves.
const clocks=new Set(['seenMs','expireAt']);
/** True when a pulse's `fields` would change what the player's record says, its times aside. */
export const recordChanged=(record,fields)=>Object.entries(fields).some(([key,value])=>!clocks.has(key) &&
  (value instanceof FieldValue ? record?.[key]!==undefined : !isDeepStrictEqual(record?.[key],value)));

/** True when this player record's lease says the app is in front right now. */
export const onlineByLease=(record,now)=>(record?.onlineUntilMs ?? 0)>now;

/** Up to `limit` player records whose lease is current, as `{id, ...data}`: one query, `limit` reads at most. */
export async function onlinePlayers(root,now,limit) {
  const page=await root.collection('players').where('onlineUntilMs','>',now).orderBy('onlineUntilMs','desc')
    .limit(limit).get();
  return page.docs.map(doc=>({id:doc.id,...doc.data()}));
}
