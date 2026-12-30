import test from 'node:test';
import assert from 'node:assert/strict';
import {FieldValue} from 'firebase-admin/firestore';
import {onlineByLease,presenceLeaseMs,recordChanged,renewDue} from '../src/presence.js';

test('a phone that pulses every 20 seconds writes rarely and never drops offline',()=>{
  const pulse=20_000, hour=60*60_000;
  let until=presenceLeaseMs, writes=0, least=Infinity;
  for(let now=pulse;now<=hour;now+=pulse) {
    assert.equal(onlineByLease({onlineUntilMs:until},now),true);
    if(renewDue(until,now)) { until=now+presenceLeaseMs; writes++; }
    least=Math.min(least,until-now);
  }
  assert.equal(writes,hour/80_000,'one write in four pulses');
  assert.ok(least>=2*pulse,'two lost pulses are not enough to go offline');
  assert.equal(renewDue(undefined,0),true);
  assert.equal(renewDue(0,Date.now()),true,'a closed lease is renewed at once');
});

test('a pulse is written at once when it says something new, not for its times',()=>{
  const record={nickname:'דנה',badge:'owl',randomBusy:false,balance:40,seenMs:1,expireAt:1};
  assert.equal(recordChanged(record,{nickname:'דנה',randomBusy:false,balance:40,seenMs:2,expireAt:2}),false);
  assert.equal(recordChanged(record,{randomBusy:true}),true);
  assert.equal(recordChanged(record,{balance:39}),true);
  assert.equal(recordChanged(record,{nickname:'דנה כהן'}),true);
  assert.equal(recordChanged(record,{badge:FieldValue.delete()}),true,'taking a badge off');
  assert.equal(recordChanged(record,{nameColor:FieldValue.delete()}),false,'none was worn');
  assert.equal(recordChanged(undefined,{nickname:'דנה'}),true);
});
