// Achievements, the player card and challenges (the iOS repo's ACHIEVEMENTS.md). Pure rules: no clock, no network.
// The callables and the scheduled settles turn what they record into events; `applyEvents` folds them into a player's
// public card (`profiles/{env}/players/{boardId}`) and says what was newly earned. The same file is copied into the
// patzekhna-word-table repository (codebase `table`), with the same tests: keep the two copies identical.

import {createHash} from 'node:crypto';

export const tierNames=['bronze','silver','gold','platinum','special'];
export const groups=['stages','weekly','allTime','daily','riddle','duel','table','vocab','special','challenges'];
// One achievement in each of these earns "בכל המשחקים" (metric `modes`). טריוויה עברית (`vocab`) joins when its families are
// switched on: adding it raises this achievement's first tier for everyone who doesn't hold it yet (VOCAB.md).
export const modeGroups=['stages','daily','riddle','duel','table'];
// What the server counts. `below`: met when the value is at most the threshold (a time), not at least.
export const metrics={
  stages:{},perfect:{},fullWeeks:{},caughtUp:{},
  weekTop10:{},weekPodium:{},weekChampion:{},boardRun:{},
  allTimeTop10:{},daysOnTop:{},
  dailySolved:{},dailyRun:{},dailyBestMs:{below:true},dailyFirst:{},dailyClean:{},
  riddleSolved:{},riddleWinner:{},
  duelWins:{},duelRun:{},tableWins:{},tableGames:{},
  vocabStages:{},vocabFlawless:{},vocabBest:{},vocabTop10:{},vocabPodium:{},vocabChampion:{},vocabRun:{},
  pioneer:{},modes:{},weeklyChallenges:{}
};

const ladder=(...ats)=>ats.map((at,i)=>({at,tier:ats.length===3 ? ['bronze','silver','gold'][i] : tierNames[i]}));
const once=tier=>[{at:1,tier}];
const family=(id,metric,group,name,emoji,about,tiers)=>({id,metric,group,name,emoji,about,tiers,active:true});
// Added switched off: the server counts the metric meanwhile, nobody is awarded it and the apps don't show it.
const off=(...args)=>({...family(...args),active:false});

// The launch set (ACHIEVEMENTS.md, section 3). StageAdmin publishes an edited copy in GameTuning `achievements`.
export const defaultFamilies=[
  family('firstStage','stages','stages','צעד ראשון','👣','השלב הראשון שפוצח',once('bronze')),
  family('stages','stages','stages','פיצוח שלבים','🧩','שלבים שפוצחו, בלי דילוגים',ladder(10,50,100,200)),
  family('perfectStages','perfect','stages','בלי רמזים','🎯','שלבים שפוצחו בלי אף רמז',ladder(10,30,75,150)),
  family('fullWeek','fullWeeks','stages','שבוע מלא','📅','שבועות שכל השלבים שלהם פוצחו',ladder(1,4,12,26)),
  family('caughtUp','caughtUp','stages','עד השלב האחרון','🏁','כל השלבים שיצאו פוצחו',once('gold')),
  family('weekTop10','weekTop10','weekly','בעשירייה הראשונה','🔟','שבועות שהסתיימו בעשירייה הראשונה',ladder(1,5,20)),
  family('weekPodium','weekPodium','weekly','על הפודיום','🏅','שבועות שהסתיימו בשלושת המקומות הראשונים',ladder(1,5,20)),
  family('weekChampion','weekChampion','weekly','אליפות השבוע','🏆','שבועות שהסתיימו במקום הראשון',ladder(1,3,10,25)),
  family('boardWeeks','boardRun','weekly','שבוע אחרי שבוע','🔥','שבועות ברצף עם נקודות בלוח השבועי',ladder(4,12,26,52)),
  family('allTimeTop10','allTimeTop10','allTime','בצמרת','⛰️','בעשירייה הראשונה של כל הזמנים',once('silver')),
  family('allTimeFirst','daysOnTop','allTime','בראש הטבלה','👑','במקום הראשון של כל הזמנים',once('gold')),
  family('daysOnTop','daysOnTop','allTime','ימים בפסגה','🌟','ימים במקום הראשון של כל הזמנים',
    [{at:7,tier:'silver'},{at:30,tier:'gold'},{at:100,tier:'platinum'}]),
  family('dailySolved','dailySolved','daily','חידה ביום','🗓️','חידות יומיות שנפתרו',ladder(1,10,50,150)),
  family('dailyStreak','dailyRun','daily','חידות יומיות ברצף','📆','כל חידה יומית שיוצאת, בלי לפספס אף אחת',ladder(3,7,30,100)),
  family('dailyFast','dailyBestMs','daily','כמו ברק','⚡','החידה היומית נפתרה מהר, כולל קנסות',ladder(90_000,45_000,20_000)),
  family('dailyFirst','dailyFirst','daily','ראשונים בחידה','🥇','ימים במקום הראשון בחידה היומית',ladder(1,5,25)),
  family('dailyClean','dailyClean','daily','בלי טעויות','✨','חידות יומיות בלי טעות ובלי רמז',ladder(10,50,150)),
  family('riddleSolved','riddleSolved','riddle','חידת השבוע','🔎','חידות שבועיות שנפתרו בזמן',ladder(1,10,25)),
  family('riddleWinner','riddleWinner','riddle','זכייה בחידה','🎖️','מקום ראשון בחידה השבועית',[{at:1,tier:'gold'},{at:5,tier:'platinum'}]),
  family('duelWins','duelWins','duel','ניצחונות 1 על 1','⚔️','ניצחונות על שחקנים אמיתיים',ladder(1,10,50,200)),
  family('duelStreak','duelRun','duel','רצף ניצחונות','💥','ניצחונות ברצף על שחקנים אמיתיים',ladder(3,5,10)),
  family('tableWins','tableWins','table','ניצחונות ברמילים','🃏','משחקים שנוצחו מול אנשים',ladder(1,10,50,200)),
  family('tableGames','tableGames','table','ליד השולחן','🪑','משחקים מול אנשים ששוחקו עד הסוף',ladder(10,50,200)),
  // טריוויה עברית (the iOS repo's VOCAB.md): switched off until their artwork is in.
  off('vocabStages','vocabStages','vocab','טריוויה עברית','📚','שלבים שעברו בטריוויה העברית',ladder(10,50,200,500)),
  off('vocabFlawless','vocabFlawless','vocab','בלי טעות אחת','✨','שלבים בטריוויה העברית בלי טעות ובלי שהזמן נגמר',
    ladder(10,50,150,400)),
  off('vocabClimb','vocabBest','vocab','טיפוס שבועי','🧗','הכי הרבה שלבים בטריוויה העברית בשבוע אחד',ladder(10,25,50,100)),
  off('vocabTop10','vocabTop10','vocab','בעשירייה של המילים','🔟','שבועות שהסתיימו בעשירייה הראשונה של הטריוויה העברית',
    ladder(1,5,20)),
  off('vocabPodium','vocabPodium','vocab','פודיום המילים','🏅','שבועות שהסתיימו בשלושת המקומות הראשונים של הטריוויה העברית',
    ladder(1,5,20)),
  off('vocabChampion','vocabChampion','vocab','אלוף הטריוויה העברית','👑','שבועות שהסתיימו במקום הראשון של הטריוויה העברית',
    ladder(1,3,10,25)),
  off('vocabWeeks','vocabRun','vocab','מילים בכל שבוע','🔥','שבועות ברצף עם שלב אחד לפחות בטריוויה העברית',ladder(4,12,26,52)),
  family('pioneer','pioneer','special','מהראשונים','🌱','שיחקו לפני שההישגים יצאו לאוויר',once('special')),
  family('allRounder','modes','special','בכל המשחקים','🌈','הישג בכל אחד מהמשחקים',once('gold')),
  family('weeklyChallenges','weeklyChallenges','challenges','אתגר השבוע','🎯','אתגרים שבועיים שהושלמו',ladder(1,5,15,40))
];
// The first `allRounder` tier is at the number of mode groups; kept in step with them.
defaultFamilies.find(f=>f.id==='allRounder').tiers[0].at=modeGroups.length;

// The weekly pool when StageAdmin has published none. No board places: a weekly challenge is within reach of anyone
// who plays that week (ACHIEVEMENTS.md 13.2).
export const defaultPool=[
  {id:'daily-3',emoji:'🗓️',weight:1,goal:{type:'daily',target:3,label:'3 חידות יומיות'}},
  {id:'stages-4',emoji:'🧩',weight:1,goal:{type:'stages',target:4,label:'4 שלבים'}},
  {id:'perfect-2',emoji:'🎯',weight:1,goal:{type:'stages',target:2,perfect:true,label:'2 שלבים בלי רמזים'}},
  {id:'wins-3',emoji:'⚔️',weight:1,goal:{type:'wins',target:3,game:'any',label:'3 ניצחונות ב־1 על 1 או ברמילים'}}
];
export const challengeRules={maxGoals:3,maxTarget:1000,maxPlace:100,maxSpecials:50,maxPool:30,maxLabel:60,maxName:40};

const slug=/^[a-zA-Z0-9-]{1,40}$/;
const text=(value,max)=>typeof value==='string' && value.trim().length>=1 && [...value.trim()].length<=max;
const int=(n,min,max)=>Number.isSafeInteger(n) && n>=min && n<=max;

function validFamily(f) {
  if(!f || typeof f!=='object' || !slug.test(f.id ?? '') || !(f.metric in metrics) || !groups.includes(f.group))return null;
  if(!text(f.name,challengeRules.maxName) || !text(f.emoji,8) || (f.about!=null && !text(f.about,120)))return null;
  if(!Array.isArray(f.tiers) || f.tiers.length<1 || f.tiers.length>6)return null;
  const below=metrics[f.metric].below===true;
  for(const [i,t] of f.tiers.entries()) {
    if(!t || !int(t.at,1,100_000_000) || !tierNames.includes(t.tier))return null;
    if(i && (below ? t.at>=f.tiers[i-1].at : t.at<=f.tiers[i-1].at))return null;
  }
  return {id:f.id,metric:f.metric,group:f.group,name:f.name.trim(),emoji:f.emoji.trim(),about:f.about?.trim() ?? '',
    tiers:f.tiers.map(t=>({at:t.at,tier:t.tier})),active:f.active!==false};
}

export function validGoal(g) {
  if(!g || typeof g!=='object' || !text(g.label,challengeRules.maxLabel) || !int(g.target,1,challengeRules.maxTarget))return null;
  const goal={type:g.type,target:g.target,label:g.label.trim()};
  switch(g.type) {
  case 'daily':
    if(g.maxMs!=null) { if(!int(g.maxMs,1000,3_600_000))return null; goal.maxMs=g.maxMs; }
    if(g.clean===true)goal.clean=true;
    return goal;
  case 'stages':
    if(g.perfect===true)goal.perfect=true;
    return goal;
  case 'wins':
    if(!['duel','table','any'].includes(g.game ?? 'any'))return null;
    goal.game=g.game ?? 'any';
    return goal;
  case 'place':
    if(!['week','daily'].includes(g.board) || !int(g.place,1,challengeRules.maxPlace))return null;
    goal.board=g.board; goal.place=g.place;
    return goal;
  }
  return null;
}

export function validChallenge(c,kind='special') {
  if(!c || typeof c!=='object' || !slug.test(c.id ?? '') || !text(c.name,challengeRules.maxName) || !text(c.emoji,8))return null;
  if(!int(c.startMs,0,8_640_000_000_000) || !int(c.endMs,0,8_640_000_000_000) || c.endMs<=c.startMs)return null;
  if(!Array.isArray(c.goals) || c.goals.length<1 || c.goals.length>challengeRules.maxGoals)return null;
  const goals=c.goals.map(validGoal);
  if(goals.some(g=>!g))return null;
  return {id:c.id,kind,name:c.name.trim(),emoji:c.emoji.trim(),startMs:c.startMs,endMs:c.endMs,goals};
}

function validTemplate(t) {
  if(!t || typeof t!=='object' || !slug.test(t.id ?? '') || !text(t.emoji,8))return null;
  const goal=validGoal(t.goal);
  if(!goal || goal.type==='place')return null;
  const weight=typeof t.weight==='number' && Number.isFinite(t.weight) && t.weight>0 && t.weight<=100 ? t.weight : 1;
  return {id:t.id,emoji:t.emoji.trim(),weight,goal};
}

// GameTuning's `achievements`, read leniently: a family, template or challenge that doesn't hold up is dropped on its
// own; a list that is missing falls back to the launch set. Off unless StageAdmin switched it on.
export function achievementSettings(tuning) {
  const raw=tuning?.achievements;
  const value=raw && typeof raw==='object' ? raw : {};
  const families=Array.isArray(value.families) ? value.families.map(validFamily).filter(Boolean) : defaultFamilies;
  const unique=families.filter((f,i)=>families.findIndex(g=>g.id===f.id)===i);
  const ch=value.challenges && typeof value.challenges==='object' ? value.challenges : {};
  const pool=Array.isArray(ch.pool) ? ch.pool.slice(0,challengeRules.maxPool).map(validTemplate).filter(Boolean) : defaultPool;
  const specials=Array.isArray(ch.specials)
    ? ch.specials.slice(0,challengeRules.maxSpecials).map(c=>validChallenge(c)).filter(Boolean) : [];
  const weeks={};
  if(ch.weeks && typeof ch.weeks==='object')for(const [week,c] of Object.entries(ch.weeks)) {
    const goals=Array.isArray(c?.goals) ? c.goals.map(validGoal) : [];
    if(/^\d{4}-\d{2}-\d{2}$/.test(week) && goals.length>=1 && goals.length<=challengeRules.maxGoals && goals.every(Boolean))
      weeks[week]={emoji:text(c.emoji,8) ? c.emoji.trim() : '🎯',goals};
  }
  return {enabled:value.enabled===true,families:unique,
    challenges:{perWeek:value.challenges?.perWeek===2 ? 2 : 1,pool,specials,weeks}};
}

// Israel's midnight at the start of [day] (YYYY-MM-DD), in epoch ms.
export function israelMidnightMs(day) {
  const [y,m,d]=day.split('-').map(Number);
  for(const offset of [2,3]) {
    const ms=Date.UTC(y,m-1,d)-offset*3_600_000;
    const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jerusalem',year:'numeric',month:'2-digit',day:'2-digit',
      hour:'2-digit',hourCycle:'h23'}).formatToParts(new Date(ms));
    const get=type=>parts.find(p=>p.type===type).value;
    if(`${get('year')}-${get('month')}-${get('day')}`===day && get('hour')==='00')return ms;
  }
  return Date.UTC(y,m-1,d)-2*3_600_000;
}
const addDays=(day,n)=>{ const t=new Date(day+'T12:00:00Z'); t.setUTCDate(t.getUTCDate()+n); return t.toISOString().slice(0,10); };

// The week's challenge: StageAdmin's for that week, or a pick from the pool that is the same on every call for the
// same week and pool (the scheduled start writes it down, so a pool edited mid-week changes nothing).
export function weeklyChallenge(settings,week) {
  const ch=settings.challenges;
  const base={id:`week-${week}`,kind:'weekly',name:'אתגר השבוע',startMs:israelMidnightMs(week),endMs:israelMidnightMs(addDays(week,7))};
  if(ch.weeks[week])return {...base,emoji:ch.weeks[week].emoji,goals:ch.weeks[week].goals};
  const pool=[...ch.pool];
  if(!pool.length)return null;
  const picked=[];
  let seed=createHash('sha256').update(`weekly-challenge:${week}`).digest().readUInt32BE(0);
  const next=()=>{ seed=(seed*1664525+1013904223)>>>0; return seed/2**32; };
  while(picked.length<Math.min(ch.perWeek,pool.length)) {
    const left=pool.filter(t=>!picked.includes(t));
    const total=left.reduce((s,t)=>s+t.weight,0);
    let r=next()*total;
    const choice=left.find(t=>(r-=t.weight)<0) ?? left[left.length-1];
    picked.push(choice);
  }
  return {...base,emoji:picked[0].emoji,goals:picked.map(t=>t.goal)};
}

// Places with ties sharing: rows sorted best first; `key` is what is compared.
// The daily puzzle before `date` in the catalog, or null: a run of dailies is puzzles in a row, not days in a row,
// because puzzles don't come every day (every other day since October 2026).
export function previousPuzzle(dates,date) {
  let previous=null;
  for(const d of dates ?? [])if(typeof d==='string' && d<date && (!previous || d>previous))previous=d;
  return previous;
}

export function ranked(rows,key) {
  return rows.map(row=>({row,place:1+rows.filter(other=>key(other)!==key(row) && rows.indexOf(other)<rows.indexOf(row)).length}));
}

const emptyProfile=()=>({c:{},run:{},best:{},wk:{},wf:[],e:{},ch:{},settled:{},show:[]});

export function normalizeProfile(raw) {
  const p=emptyProfile();
  if(!raw || typeof raw!=='object')return p;
  const map=v=>v && typeof v==='object' && !Array.isArray(v) ? structuredClone(v) : {};
  Object.assign(p,{c:map(raw.c),run:map(raw.run),best:map(raw.best),wk:map(raw.wk),e:map(raw.e),ch:map(raw.ch),
    settled:map(raw.settled),wf:Array.isArray(raw.wf) ? [...raw.wf] : [],show:Array.isArray(raw.show) ? [...raw.show] : []});
  for(const key of ['nickname','look','since','rv','gr','allTimePlace'])if(raw[key]!==undefined)p[key]=structuredClone(raw[key]);
  return p;
}

const add=(p,metric,n=1)=>{ p.c[metric]=(p.c[metric] ?? 0)+n; };
const raise=(p,metric,value)=>{ if(value>(p.c[metric] ?? 0))p.c[metric]=value; };
const monthOf=ms=>new Date(ms).toISOString().slice(0,7);

function goalMatches(goal,ev) {
  switch(goal.type) {
  case 'daily': return ev.type==='daily' && (goal.maxMs==null || ev.totalMs<=goal.maxMs) && (!goal.clean || ev.clean===true);
  case 'stages': return ev.type==='stage' && !ev.skipped && (!goal.perfect || ev.perfect===true);
  case 'wins': return ev.won===true && ((ev.type==='duel' && goal.game!=='table') || (ev.type==='table' && goal.game!=='duel'));
  case 'place': return ev.type==='place' && ev.board===goal.board && ev.place<=goal.place;
  }
  return false;
}

function progressChallenges(p,ev,challenges,now,earned) {
  for(const ch of challenges) {
    // A board place counts for the challenge whose window holds the week or day it was earned in, settled later.
    const at=ev.type==='place' ? ev.periodMs : now;
    if(typeof at!=='number' || !(ch.startMs<=at && at<ch.endMs))continue;
    const entry=p.ch[ch.id] ?? {g:ch.goals.map(()=>0),end:ch.endMs};
    if(entry.done)continue;
    let moved=false;
    ch.goals.forEach((goal,i)=>{
      if((entry.g[i] ?? 0)<goal.target && goalMatches(goal,ev)) { entry.g[i]=(entry.g[i] ?? 0)+1; moved=true; }
    });
    if(!moved)continue;
    p.ch[ch.id]=entry;
    if(ch.goals.every((goal,i)=>(entry.g[i] ?? 0)>=goal.target)) {
      entry.done=now;
      if(ch.kind==='weekly')add(p,'weeklyChallenges');
      else {
        p.e[`challenge-${ch.id}`]={t:1,at:[now],n:ch.name,m:ch.emoji};
        earned.push({id:`challenge-${ch.id}`,tier:'special',level:1,name:ch.name,emoji:ch.emoji});
      }
    }
  }
}

function applyOne(p,ev,now,challenges,earned) {
  switch(ev?.type) {
  case 'meta':
    if(typeof ev.nickname==='string' && ev.nickname)p.nickname=ev.nickname;
    if(ev.look && typeof ev.look==='object')p.look={...(ev.look.badge ? {badge:ev.look.badge} : {}),
      ...(ev.look.nameColor ? {nameColor:ev.look.nameColor} : {})};
    // The stage the boards show ("שלב 38"), the highest one seen: what another player's card shows until that
    // player's phone sends its history ("0 שלבים" otherwise, simulator run 2026-12-02). Display only; it earns nothing.
    if(Number.isSafeInteger(ev.stageReached) && ev.stageReached>0 && ev.stageReached>(p.best.stageReached ?? 0))
      p.best.stageReached=ev.stageReached;
    return;
  case 'stage': {
    if(ev.skipped)return;
    add(p,'stages');
    if(ev.perfect)add(p,'perfect');
    if(typeof ev.week==='string') {
      p.wk[ev.week]=(p.wk[ev.week] ?? 0)+1;
      if(ev.weekStages>0 && p.wk[ev.week]>=ev.weekStages && !p.wf.includes(ev.week))p.wf.push(ev.week);
    }
    p.c.fullWeeks=p.wf.length;
    if(ev.released>0 && p.c.stages>=ev.released)p.c.caughtUp=1;
    break;
  }
  // The phone's own list of cleared stages, once per install (ACHIEVEMENTS.md 6.5): never lowers anything.
  case 'history': {
    raise(p,'stages',ev.stageCount ?? 0);
    for(const [week,n] of Object.entries(ev.weeks ?? {})) {
      if(n>(p.wk[week] ?? 0))p.wk[week]=n;
      const total=ev.weekStages?.[week] ?? 0;
      if(total>0 && p.wk[week]>=total && !p.wf.includes(week))p.wf.push(week);
    }
    p.c.fullWeeks=p.wf.length;
    if(ev.released>0 && (p.c.stages ?? 0)>=ev.released)p.c.caughtUp=1;
    return;
  }
  // Weeks with points on the weekly board, from every score submission: each week newer than the last one seen
  // extends or restarts the run, so a submission that carries a player's whole history builds the run at once.
  case 'weeks': {
    for(const week of [...(ev.weeks ?? [])].sort()) {
      const last=p.run.boardLastWeek;
      if(last && week<=last)continue;
      p.run.board=last && week===addDays(last,7) ? (p.run.board ?? 0)+1 : 1;
      p.run.boardLastWeek=week;
      raise(p,'boardRun',p.run.board);
    }
    return;
  }
  case 'daily': {
    add(p,'dailySolved');
    if(ev.clean)add(p,'dailyClean');
    if(Number.isSafeInteger(ev.totalMs) && ev.totalMs>0 && (!p.c.dailyBestMs || ev.totalMs<p.c.dailyBestMs))p.c.dailyBestMs=ev.totalMs;
    const last=p.run.dailyLast;
    if(!last || ev.date>last) {
      // The run goes on when the last solve was the puzzle just before this one (`prev`, from the catalog), or the
      // day before when the caller sent no `prev`.
      const next=!!last && (ev.date===addDays(last,1) || (typeof ev.prev==='string' && ev.prev===last));
      p.run.daily=next ? (p.run.daily ?? 0)+1 : 1;
      p.run.dailyLast=ev.date;
      raise(p,'dailyRun',p.run.daily);
    }
    break;
  }
  case 'riddleSolved':
    add(p,'riddleSolved');
    return;
  // A stage of טריוויה עברית passed (VOCAB.md): `weekStage` is the stage reached this week, so the best week is a high
  // mark; a run is weeks in a row with a stage passed, as `boardRun` is.
  case 'vocabPassed': {
    add(p,'vocabStages');
    if(ev.flawless===true)add(p,'vocabFlawless');
    if(Number.isSafeInteger(ev.weekStage))raise(p,'vocabBest',ev.weekStage);
    const last=p.run.vocabLastWeek;
    if(typeof ev.week==='string' && (!last || ev.week>last)) {
      p.run.vocab=last && ev.week===addDays(last,7) ? (p.run.vocab ?? 0)+1 : 1;
      p.run.vocabLastWeek=ev.week;
      raise(p,'vocabRun',p.run.vocab);
    }
    break;
  }
  // A settled place on a board: `key` (the week, the day or the riddle) is counted once per board.
  case 'place': {
    const seen=p.settled[ev.board] ?? [];
    if(seen.includes(ev.key))return;
    p.settled[ev.board]=[...seen,ev.key].slice(-30);
    if(ev.board==='week') {
      if(ev.place<=10)add(p,'weekTop10');
      if(ev.place<=3)add(p,'weekPodium');
      if(ev.place===1)add(p,'weekChampion');
      if(!p.best.weekPlace || ev.place<p.best.weekPlace)p.best.weekPlace=ev.place;
    } else if(ev.board==='daily') {
      if(ev.place===1)add(p,'dailyFirst');
    } else if(ev.board==='riddle') {
      if(ev.place===1)add(p,'riddleWinner');
    } else if(ev.board==='vocab') {
      if(ev.place<=10)add(p,'vocabTop10');
      if(ev.place<=3)add(p,'vocabPodium');
      if(ev.place===1)add(p,'vocabChampion');
    } else if(ev.board==='allTime') {
      if(ev.place<=10)add(p,'allTimeTop10');
      if(ev.place===1)add(p,'daysOnTop');
      if(!p.best.allTimePlace || ev.place<p.best.allTimePlace)p.best.allTimePlace=ev.place;
      p.allTimePlace={place:ev.place,day:ev.key};
    }
    break;
  }
  case 'duel':
    if(ev.won) { add(p,'duelWins'); p.run.duel=(p.run.duel ?? 0)+1; raise(p,'duelRun',p.run.duel); }
    else p.run.duel=0;
    break;
  case 'table':
    if(!ev.left)add(p,'tableGames');
    if(ev.won)add(p,'tableWins');
    break;
  // The recount (scripts/recount-achievements.js): the month a player first appears, and their current runs as the
  // boards show them. A run only moves forward: one the card already holds that is newer stays.
  case 'since':
    if(typeof ev.month==='string' && /^\d{4}-\d{2}$/.test(ev.month) && (!p.since || ev.month<p.since))p.since=ev.month;
    return;
  case 'runs':
    for(const [kind,lastKey] of [['board','boardLastWeek'],['daily','dailyLast']]) {
      const r=ev[kind];
      if(!r || typeof r.last!=='string' || !Number.isSafeInteger(r.current))continue;
      if(!p.run[lastKey] || r.last>p.run[lastKey]) { p.run[lastKey]=r.last; p.run[kind]=r.current; }
      else if(r.last===p.run[lastKey])p.run[kind]=Math.max(p.run[kind] ?? 0,r.current);
    }
    return;
  // The recount and one-off grants: a counter is raised, never lowered.
  case 'set':
    if(ev.metric in metrics && Number.isSafeInteger(ev.value) && ev.value>=0) {
      if(metrics[ev.metric].below) { if(ev.value>0 && (!p.c[ev.metric] || ev.value<p.c[ev.metric]))p.c[ev.metric]=ev.value; }
      else raise(p,ev.metric,ev.value);
    }
    return;
  default:
    return;
  }
  progressChallenges(p,ev,challenges,now,earned);
}

function met(family,value) {
  const below=metrics[family.metric].below===true;
  let n=0;
  for(const t of family.tiers) {
    if(below ? (value>0 && value<=t.at) : value>=t.at)n++;
    else break;
  }
  return n;
}

function award(p,families,now,earned,pass) {
  for(const f of families) {
    if(!f.active || (pass==='modes')!==(f.metric==='modes'))continue;
    if(p.rv?.[f.id]) { delete p.e[f.id]; continue; }
    const granted=Number.isSafeInteger(p.gr?.[f.id]) ? Math.min(p.gr[f.id],f.tiers.length) : 0;
    const level=Math.max(met(f,p.c[f.metric] ?? 0),granted);
    const before=p.e[f.id]?.t ?? 0;
    if(level<=before)continue;
    const at=[...(p.e[f.id]?.at ?? [])].slice(0,before);
    while(at.length<level)at.push(now);
    p.e[f.id]={t:level,at};
    for(let k=before+1;k<=level;k++)earned.push({id:f.id,tier:f.tiers[k-1].tier,level:k});
  }
}

// Folds [events] into a card. Returns the new card, what was newly earned, and whether anything changed (an unchanged
// card is not written).
export function applyEvents(raw,events,settings,{now,challenges=[]}) {
  const p=normalizeProfile(raw);
  const before=JSON.stringify(p);
  if(!p.since)p.since=monthOf(now);
  const earned=[];
  const running=settings.enabled ? challenges : [];
  for(const ev of events)applyOne(p,ev,now,running,earned);
  award(p,settings.families,now,earned,'main');
  const groupOf=Object.fromEntries(settings.families.map(f=>[f.id,f.group]));
  p.c.modes=modeGroups.filter(g=>Object.entries(p.e).some(([id,e])=>groupOf[id]===g && e.t>=1)).length;
  award(p,settings.families,now,earned,'modes');
  // Old challenge progress goes a month after its window closed; completed specials stay in `e`.
  for(const [id,entry] of Object.entries(p.ch))if(!(entry?.end>now-30*86_400_000))delete p.ch[id];
  p.show=p.show.filter(id=>p.e[id]).slice(0,3);
  return {profile:p,earned,changed:JSON.stringify(p)!==before};
}

// The featured three: every id must be earned (and not revoked).
export function validShowcase(ids,profile) {
  if(!Array.isArray(ids) || ids.length>3 || new Set(ids).size!==ids.length)return null;
  const p=normalizeProfile(profile);
  return ids.every(id=>typeof id==='string' && p.e[id]?.t>=1 && !p.rv?.[id]) ? ids : null;
}

// Every challenge that can take an event now: the specials, and this week's and last week's weekly challenge (a
// board place of last week settles on Sunday morning). `stored` is what the scheduled start wrote, by week.
export function liveChallenges(settings,stored,week) {
  const previous=addDays(week,-7);
  const weekly=[previous,week].map(w=>stored?.[w] ? {...stored[w],kind:'weekly'} : weeklyChallenge(settings,w)).filter(Boolean);
  return [...settings.challenges.specials,...weekly];
}
