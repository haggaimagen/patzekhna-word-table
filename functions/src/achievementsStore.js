// Writing achievements (the iOS repo's ACHIEVEMENTS.md, section 6). Each callable records its events here after its
// own transaction has settled what is new, in a transaction of its own on the player's card: a failure here is
// logged and swallowed, so it can never cost a score, a daily time or a match. The rules are in achievements.js.
// Copied into patzekhna-word-table with achievements.js: keep the two copies identical.

import {getFirestore,FieldValue} from 'firebase-admin/firestore';
import {achievementSettings,applyEvents,liveChallenges} from './achievements.js';

const cache=new Map();
async function cachedPayload(db,path,parse) {
  const hit=cache.get(path);
  if(hit && Date.now()-hit.at<60_000)return hit.value;
  const doc=await db.doc(path).get();
  let value;
  try { value=parse(doc.exists ? JSON.parse(doc.get('payload')) : null); } catch { value=parse(null); }
  cache.set(path,{at:Date.now(),value});
  return value;
}

// The week (an Israel Sunday, YYYY-MM-DD) that holds [ms].
export function weekOf(ms) {
  const local=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jerusalem',year:'numeric',month:'2-digit',day:'2-digit'})
    .format(new Date(ms));
  const d=new Date(local+'T12:00:00Z');
  d.setUTCDate(d.getUTCDate()-d.getUTCDay());
  return d.toISOString().slice(0,10);
}

export const profilePath=(env,id)=>`profiles/${env}/players/${id}`;
export const challengesPath=env=>`challenges/${env}`;
const validID=id=>typeof id==='string' && /^[0-9a-f]{64}$/.test(id);

// The definitions and the challenges that can take events now.
export async function achievementContext(env,now=Date.now(),db=getFirestore()) {
  const settings=await cachedPayload(db,`gameTuning/${env}`,achievementSettings);
  const stored=await cachedPayload(db,challengesPath(env),payload=>payload?.weeks && typeof payload.weeks==='object' ? payload.weeks : {});
  return {settings,challenges:liveChallenges(settings,stored,weekOf(now))};
}

// Records [events] on the card of [profileId]. Returns what was newly earned, or [] (also on any failure).
// `strict` throws instead (the history call, whose tally must not be dropped when the write fails).
export async function recordAchievements(env,profileId,events,{now=Date.now(),db=getFirestore(),strict=false}={}) {
  if(!validID(profileId) || !['development','production'].includes(env) || !events.length)return [];
  try {
    const {settings,challenges}=await achievementContext(env,now,db);
    const ref=db.doc(profilePath(env,profileId));
    return await db.runTransaction(async tx=>{
      const doc=await tx.get(ref);
      const {profile,earned,changed}=applyEvents(doc.exists ? doc.data() : null,events,settings,{now,challenges});
      if(changed)tx.set(ref,{...profile,updatedAt:FieldValue.serverTimestamp()});
      return earned;
    });
  } catch(e) {
    console.error('achievements: recording failed',env,e);
    if(strict)throw e;
    return [];
  }
}

// A reply's extra field: only present when something was earned, so older builds see the reply they know.
export const earnedField=earned=>earned?.length ? {achievements:earned} : {};
