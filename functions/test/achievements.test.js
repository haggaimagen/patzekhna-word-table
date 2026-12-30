import test from 'node:test';
import assert from 'node:assert/strict';
import {achievementSettings,applyEvents,previousPuzzle,defaultFamilies,weeklyChallenge,liveChallenges,ranked,israelMidnightMs,
  validShowcase,normalizeProfile,modeGroups} from '../src/achievements.js';

const now=Date.parse('2026-12-02T10:00:00Z');
const off=achievementSettings(null);
const on=achievementSettings({achievements:{enabled:true}});
const run=(events,raw=null,settings=off,challenges=[])=>applyEvents(raw,events,settings,{now,challenges});
const ids=earned=>earned.map(e=>`${e.id}.${e.level}`);

test('settings: off with the launch set when GameTuning has none',()=>{
  assert.equal(off.enabled,false);
  assert.equal(off.families.length,defaultFamilies.length);
  assert.equal(off.challenges.pool.length,4);
  assert.equal(on.enabled,true);
});

test('settings: a broken family or template is dropped on its own',()=>{
  const s=achievementSettings({achievements:{enabled:true,families:[
    {id:'stages',metric:'stages',group:'stages',name:'שלבים',emoji:'🧩',tiers:[{at:5,tier:'bronze'},{at:10,tier:'silver'}]},
    {id:'bad',metric:'nope',group:'stages',name:'x',emoji:'x',tiers:[{at:1,tier:'bronze'}]},
    {id:'down',metric:'stages',group:'stages',name:'x',emoji:'x',tiers:[{at:5,tier:'bronze'},{at:3,tier:'silver'}]},
    {id:'fast',metric:'dailyBestMs',group:'daily',name:'x',emoji:'⚡',tiers:[{at:60000,tier:'bronze'},{at:30000,tier:'silver'}]}
  ],challenges:{pool:[{id:'p',emoji:'x',goal:{type:'place',board:'week',place:3,target:1,label:'x'}},
    {id:'ok',emoji:'x',goal:{type:'daily',target:3,label:'3 חידות'}}],
  specials:[{id:'hanukkah',name:'חנוכה',emoji:'🕎',startMs:1,endMs:2,goals:[{type:'daily',target:8,label:'8'}]},
    {id:'broken',name:'x',emoji:'x',startMs:5,endMs:2,goals:[]}]}}});
  assert.deepEqual(s.families.map(f=>f.id),['stages','fast']);
  assert.deepEqual(s.challenges.pool.map(t=>t.id),['ok'],'no board places in the weekly pool');
  assert.deepEqual(s.challenges.specials.map(c=>c.id),['hanukkah']);
});

test('stages: first stage, the ladder, perfect clears; a skip counts for nothing',()=>{
  const stage=(extra={})=>({type:'stage',stageID:'s',week:null,weekStages:0,released:200,perfect:false,skipped:false,...extra});
  let r=run([stage()]);
  assert.deepEqual(ids(r.earned),['firstStage.1']);
  r=run([stage({skipped:true})]);
  assert.deepEqual(r.earned,[]);
  assert.equal(r.profile.c.stages,undefined);
  r=run(Array.from({length:10},()=>stage({perfect:true})));
  assert.deepEqual(ids(r.earned),['firstStage.1','stages.1','perfectStages.1']);
  assert.equal(r.profile.c.perfect,10);
  // Earned stays earned: a later card at the same counts earns nothing twice.
  assert.deepEqual(run([stage()],r.profile).earned,[]);
});

test('stages: a full week counts once, and caught up is the first time all released stages are cleared',()=>{
  const stage=week=>({type:'stage',week,weekStages:2,released:3,perfect:false,skipped:false});
  let r=run([stage('2026-11-22'),stage('2026-11-22')]);
  assert.equal(r.profile.c.fullWeeks,1);
  assert.ok(ids(r.earned).includes('fullWeek.1'));
  r=run([stage('2026-11-22')],r.profile);
  assert.equal(r.profile.c.fullWeeks,1,'more clears of a full week add nothing');
  assert.equal(r.profile.c.caughtUp,1);
  assert.ok(ids(r.earned).includes('caughtUp.1'));
});

test('history raises counts from the phone list and never lowers them',()=>{
  let r=run([{type:'history',stageCount:55,weeks:{'2026-11-22':4},weekStages:{'2026-11-22':4},released:60}]);
  assert.equal(r.profile.c.stages,55);
  assert.equal(r.profile.c.fullWeeks,1);
  assert.deepEqual(ids(r.earned),['firstStage.1','stages.1','stages.2','fullWeek.1']);
  r=run([{type:'history',stageCount:3,weeks:{},weekStages:{},released:60}],r.profile);
  assert.equal(r.profile.c.stages,55);
});

test('weeks on the board: a run grows week by week and restarts after a gap',()=>{
  const weeks=['2026-10-04','2026-10-11','2026-10-18','2026-10-25','2026-11-08'];
  let r=run([{type:'weeks',weeks}]);
  assert.equal(r.profile.c.boardRun,4);
  assert.equal(r.profile.run.board,1);
  assert.deepEqual(ids(r.earned),['boardWeeks.1']);
  r=run([{type:'weeks',weeks:[...weeks,'2026-11-15']}],r.profile);
  assert.equal(r.profile.run.board,2,'weeks already seen are not counted again');
});

test('daily: solves, the run, the best time and clean solves',()=>{
  const daily=(date,totalMs,clean=false)=>({type:'daily',date,totalMs,clean});
  let r=run([daily('2026-11-28',100_000),daily('2026-11-29',40_000,true),daily('2026-11-30',95_000)]);
  assert.equal(r.profile.c.dailySolved,3);
  assert.equal(r.profile.c.dailyRun,3);
  assert.equal(r.profile.c.dailyBestMs,40_000);
  assert.equal(r.profile.c.dailyClean,1);
  assert.deepEqual(ids(r.earned),['dailySolved.1','dailyStreak.1','dailyFast.1','dailyFast.2']);
  r=run([daily('2026-12-02',50_000)],r.profile);
  assert.equal(r.profile.run.daily,1,'a missed day restarts the run');
  assert.equal(r.profile.c.dailyRun,3,'the longest run is kept');
});

test('places: ties share, each week or day counts once, all-time nights add up',()=>{
  let r=run([{type:'place',board:'week',key:'2026-11-22',place:1,periodMs:0}]);
  assert.deepEqual(ids(r.earned),['weekTop10.1','weekPodium.1','weekChampion.1']);
  r=run([{type:'place',board:'week',key:'2026-11-22',place:1,periodMs:0}],r.profile);
  assert.deepEqual(r.earned,[],'a settle run twice counts once');
  r=run([{type:'place',board:'allTime',key:'2026-12-01',place:1},{type:'place',board:'allTime',key:'2026-12-02',place:4}]);
  assert.equal(r.profile.c.daysOnTop,1);
  assert.equal(r.profile.c.allTimeTop10,2);
  assert.deepEqual(r.profile.allTimePlace,{place:4,day:'2026-12-02'});
  assert.equal(r.profile.best.allTimePlace,1);
  assert.deepEqual(ranked([{s:9},{s:9},{s:7},{s:5}],x=>x.s).map(x=>x.place),[1,1,3,4]);
});

test('duel and Remilim: wins, runs that a loss or draw ends, games left early',()=>{
  const duel=won=>({type:'duel',won});
  let r=run([duel(true),duel(true),duel(true),duel(false),duel(true)]);
  assert.equal(r.profile.c.duelWins,4);
  assert.equal(r.profile.c.duelRun,3);
  assert.equal(r.profile.run.duel,1);
  r=run([{type:'table',won:true,left:false},{type:'table',won:false,left:true}]);
  assert.equal(r.profile.c.tableWins,1);
  assert.equal(r.profile.c.tableGames,1);
});

test('all-rounder: one achievement in every mode',()=>{
  const r=run([{type:'stage',released:99},{type:'daily',date:'2026-12-01',totalMs:200_000},{type:'riddleSolved'},
    {type:'duel',won:true},{type:'table',won:true}]);
  assert.equal(r.profile.c.modes,modeGroups.length);
  assert.ok(ids(r.earned).includes('allRounder.1'));
});

test('revoke removes an achievement; grant gives one; recount sets never lower',()=>{
  let r=run([{type:'set',metric:'stages',value:60}]);
  assert.equal(r.profile.e.stages.t,2);
  r=run([{type:'set',metric:'stages',value:5}],{...r.profile,rv:{stages:true}});
  assert.equal(r.profile.e.stages,undefined);
  assert.equal(r.profile.c.stages,60);
  r=run([],{gr:{pioneer:1}});
  assert.equal(r.profile.e.pioneer.t,1);
  r=run([{type:'set',metric:'dailyBestMs',value:30_000},{type:'set',metric:'dailyBestMs',value:50_000}]);
  assert.equal(r.profile.c.dailyBestMs,30_000);
});

test('an unchanged card is not rewritten',()=>{
  const first=run([{type:'meta',nickname:'דנה'}]);
  assert.equal(first.changed,true);
  assert.equal(run([{type:'meta',nickname:'דנה'}],first.profile).changed,false);
});

test('showcase: up to three, all earned',()=>{
  const p=run([{type:'set',metric:'stages',value:60}]).profile;
  assert.deepEqual(validShowcase(['stages','firstStage'],p),['stages','firstStage']);
  assert.equal(validShowcase(['stages','weekChampion'],p),null);
  assert.equal(validShowcase(['a','b','c','d'],p),null);
  assert.equal(validShowcase(['stages','stages'],p),null);
});

test('weekly challenge: the same pick for the same week, Sunday to Sunday in Israel',()=>{
  const a=weeklyChallenge(on,'2026-11-29');
  assert.deepEqual(a,weeklyChallenge(on,'2026-11-29'));
  assert.equal(a.id,'week-2026-11-29');
  assert.equal(a.goals.length,1);
  assert.equal(new Date(a.startMs).toISOString(),'2026-11-28T22:00:00.000Z');
  assert.equal(a.endMs-a.startMs,7*86_400_000);
  assert.equal(new Date(israelMidnightMs('2026-07-05')).toISOString(),'2026-07-04T21:00:00.000Z','summer time');
  const two=achievementSettings({achievements:{challenges:{perWeek:2}}});
  assert.equal(weeklyChallenge(two,'2026-11-29').goals.length,2);
  const set=achievementSettings({achievements:{challenges:{weeks:{'2026-11-29':{emoji:'🕎',goals:[{type:'daily',target:7,label:'7'}]}}}}});
  assert.equal(weeklyChallenge(set,'2026-11-29').goals[0].target,7,'StageAdmin\'s pick wins');
});

test('challenges: progress inside the window, completion once, nothing while switched off',()=>{
  const special={id:'hanukkah',kind:'special',name:'חנוכה',emoji:'🕎',startMs:now-1000,endMs:now+1000,
    goals:[{type:'daily',target:2,label:'2'},{type:'wins',target:1,game:'any',label:'1'}]};
  const daily=date=>({type:'daily',date,totalMs:99_000});
  assert.deepEqual(run([daily('2026-12-01')],null,off,[special]).profile.ch,{},'off: no progress');
  let r=run([daily('2026-12-01'),daily('2026-12-02')],null,on,[special]);
  assert.deepEqual(r.profile.ch.hanukkah.g,[2,0]);
  r=run([{type:'table',won:true}],r.profile,on,[special]);
  assert.ok(r.profile.ch.hanukkah.done);
  assert.deepEqual(r.earned.filter(e=>e.tier==='special').map(e=>e.id),['challenge-hanukkah']);
  assert.equal(r.profile.e['challenge-hanukkah'].n,'חנוכה');
  r=run([{type:'table',won:true}],r.profile,on,[special]);
  assert.deepEqual(r.earned,[],'completed once');
  const outside={...special,id:'later',startMs:now+5000,endMs:now+9000};
  assert.deepEqual(run([daily('2026-12-01')],null,on,[outside]).profile.ch,{});
});

test('challenges: a weekly completion counts toward the ladder; a board place counts by its week',()=>{
  const week=weeklyChallenge(achievementSettings({achievements:{enabled:true,challenges:{weeks:{'2026-11-22':
    {emoji:'🏆',goals:[{type:'place',board:'week',place:10,target:1,label:'עשירייה'}]}}}}}),'2026-11-22');
  const r=run([{type:'place',board:'week',key:'2026-11-22',place:7,periodMs:week.startMs}],null,on,[week]);
  assert.equal(r.profile.c.weeklyChallenges,1);
  assert.ok(ids(r.earned).includes('weeklyChallenges.1'));
  const live=liveChallenges(on,{},'2026-11-29');
  assert.deepEqual(live.map(c=>c.id),['week-2026-11-22','week-2026-11-29']);
});

test('a card read back from Firestore normalizes',()=>{
  const p=normalizeProfile({c:{stages:3},e:{stages:{t:1,at:[1]}},nickname:'x',updatedAt:{seconds:1}});
  assert.equal(p.c.stages,3);
  assert.equal(p.updatedAt,undefined);
  assert.deepEqual(p.show,[]);
});

test('recount: the first month only moves back, runs only move forward',()=>{
  let r=run([{type:'since',month:'2026-09'},{type:'runs',board:{last:'2026-11-22',current:3},daily:{last:'2026-11-30',current:4}}]);
  assert.equal(r.profile.since,'2026-09');
  assert.deepEqual([r.profile.run.board,r.profile.run.boardLastWeek,r.profile.run.daily],[3,'2026-11-22',4]);
  r=run([{type:'since',month:'2026-10'},{type:'runs',board:{last:'2026-11-15',current:9},daily:{last:'2026-11-30',current:2}}],r.profile);
  assert.equal(r.profile.since,'2026-09');
  assert.deepEqual([r.profile.run.board,r.profile.run.daily],[3,4],'an older or shorter run changes nothing');
});

test('settings with artwork (StageAdmin, ACHIEVEMENTS.md "As built") read the same: the server ignores the links',()=>{
  const s=achievementSettings({achievements:{enabled:true,artwork:{stages:'https://cdn.example.com/stages.png',bad:'http://x'},
    families:defaultFamilies.map(f=>({...f,artwork:'https://cdn.example.com/x.png'})),
    challenges:{specials:[{id:'purim',name:'פורים',emoji:'🎭',startMs:1,endMs:2,artwork:'http://insecure.example.com/p.png',
      goals:[{type:'daily',target:3,label:'3'}]}]}}});
  assert.equal(s.families.length,defaultFamilies.length,'an artwork key on a family drops nothing');
  assert.deepEqual(s.challenges.specials.map(c=>c.id),['purim'],'nor a broken link on a special');
  assert.equal('artwork' in s.challenges.specials[0],false,'the rules never carry the link');
});

test('the card keeps the highest stage the boards showed, for other players to see; it earns nothing',()=>{
  let r=run([{type:'meta',nickname:'דנה',stageReached:38}]);
  assert.equal(r.profile.best.stageReached,38);
  assert.deepEqual(r.earned,[]);
  r=run([{type:'meta',stageReached:12},{type:'meta',stageReached:'40'},{type:'meta',stageReached:-3}],r.profile);
  assert.equal(r.profile.best.stageReached,38,'never lower, and only whole positive numbers');
  assert.equal(r.profile.c.stages,undefined,'the stage achievements still count clears only');
});

test('the live daily run follows the catalog: every other day keeps it, a missed puzzle ends it',()=>{
  const settings=achievementSettings(null);
  const dates=['2026-11-25','2026-11-27','2026-11-29','2026-12-01'];
  assert.equal(previousPuzzle(dates,'2026-11-29'),'2026-11-27');
  assert.equal(previousPuzzle(dates,'2026-11-25'),null);
  let p=null;
  for(const date of ['2026-11-25','2026-11-27','2026-11-29'])
    p=applyEvents(p,[{type:'daily',date,prev:previousPuzzle(dates,date),totalMs:30_000}],settings,{now:1}).profile;
  assert.equal(p.c.dailyRun,3);
  assert.ok(p.e.dailyStreak?.t>=1,'three puzzles in a row earn the first tier');
  const after=applyEvents(p,[{type:'daily',date:'2026-12-03',prev:'2026-12-01',totalMs:30_000}],settings,{now:2}).profile;
  assert.equal(after.run.daily,1,'missed 12-01');
  const old=applyEvents(null,[{type:'daily',date:'2026-11-25',totalMs:1},{type:'daily',date:'2026-11-26',totalMs:1}],settings,{now:1}).profile;
  assert.equal(old.c.dailyRun,2,'without prev, days in a row still count');
});

test('אוצר מילים: counted while switched off, awarded once switched on; places count once per week',()=>{
  const vocab=defaultFamilies.filter(f=>f.group==='vocab');
  assert.deepEqual(vocab.map(f=>f.id),['vocabStages','vocabFlawless','vocabClimb','vocabTop10','vocabPodium','vocabChampion',
    'vocabWeeks']);
  assert.ok(vocab.every(f=>f.active===false),'added switched off');
  assert.equal(modeGroups.includes('vocab'),false,'not in the all-rounder while off');
  const passes=[];
  for(let s=1;s<=10;s++)passes.push({type:'vocabPassed',week:'2026-11-29',flawless:s<=3,weekStage:s});
  let r=run(passes,null,on);
  assert.equal(r.profile.c.vocabStages,10);
  assert.equal(r.profile.c.vocabFlawless,3);
  assert.equal(r.profile.c.vocabBest,10);
  assert.equal(r.profile.c.vocabRun,1);
  assert.deepEqual(ids(r.earned),[],'nobody is awarded a family that is off');
  // A later week with fewer stages keeps the best; the run grows week by week and restarts after a gap.
  r=run([{type:'vocabPassed',week:'2026-12-06',flawless:false,weekStage:4}],r.profile,on);
  assert.deepEqual([r.profile.c.vocabBest,r.profile.c.vocabRun,r.profile.run.vocab],[10,2,2]);
  r=run([{type:'vocabPassed',week:'2026-12-06',flawless:false,weekStage:5}],r.profile,on);
  assert.equal(r.profile.c.vocabRun,2,'the same week twice is one week');
  r=run([{type:'vocabPassed',week:'2026-12-20',flawless:false,weekStage:1}],r.profile,on);
  assert.deepEqual([r.profile.c.vocabRun,r.profile.run.vocab],[2,1],'a missed week restarts the run, the best stays');
  const place=(week,n)=>({type:'place',board:'vocab',key:week,place:n,periodMs:israelMidnightMs(week)});
  r=run([place('2026-11-29',1),place('2026-11-29',1),place('2026-12-06',3),place('2026-12-13',8),place('2026-12-20',11)],r.profile,on);
  assert.deepEqual([r.profile.c.vocabTop10,r.profile.c.vocabPodium,r.profile.c.vocabChampion],[3,2,1]);
  // Switched on (StageAdmin, then Re-evaluate): every tier already reached is awarded.
  const live=achievementSettings({achievements:{enabled:true,families:defaultFamilies.map(f=>({...f,active:true}))}});
  r=run([],r.profile,live);
  assert.deepEqual(ids(r.earned).filter(id=>id.startsWith('vocab')).sort(),
    ['vocabChampion.1','vocabClimb.1','vocabPodium.1','vocabStages.1','vocabTop10.1']);
});
