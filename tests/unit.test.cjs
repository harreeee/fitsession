require('./register.cjs');const {test}=require('node:test'),assert=require('node:assert/strict');
const t=require('../lib/businessTime.ts'),b=require('../lib/booking/time.ts'),d=require('../lib/dataIntegrity.ts');
test('Toronto business dates do not jump at UTC midnight',()=>{assert.equal(t.businessDate('2026-09-08T01:00:00Z'),'2026-09-07');});
test('Toronto summer and winter offsets',()=>{assert.equal(t.torontoInstant('2026-09-07',540),'2026-09-07T13:00:00.000Z');assert.equal(t.torontoInstant('2026-01-07',540),'2026-01-07T14:00:00.000Z');});
test('DST nonexistent spring time rejected',()=>assert.equal(t.torontoInstant('2026-03-08',150),null));
test('DST ambiguous autumn time rejected',()=>assert.equal(t.torontoInstant('2026-11-01',90),null));
test('Toronto monthly boundary excludes prior local evening',()=>assert.deepEqual(t.businessMonthRange('2026-09'),{reportDate:'2026-09-01',startIso:'2026-09-01T04:00:00.000Z',endIso:'2026-10-01T04:00:00.000Z'}));
test('Invalid dates rejected, leap day accepted',()=>{assert.throws(()=>t.addDays('2026-02-30',0));assert.equal(t.addDays('2028-02-28',1),'2028-02-29');});
test('Exact 8-hour cancellation boundary',()=>{const n=Date.parse('2026-09-07T12:00:00Z');assert.equal(b.canClientCancel('2026-09-07T20:00:00Z',n),true);assert.equal(b.canClientCancel('2026-09-07T19:59:59.999Z',n),false);});
test('Back-to-back appointments do not overlap',()=>{assert.equal(b.overlaps({starts_at:'2026-09-07T12:00:00Z',ends_at:'2026-09-07T13:00:00Z'},{starts_at:'2026-09-07T13:00:00Z',ends_at:'2026-09-07T14:00:00Z'}),false);});
test('Weekly windows cannot overlap or contain fractional minutes',()=>{assert.equal(b.validWindows([{weekday:1,start_minute:420,end_minute:720},{weekday:1,start_minute:600,end_minute:840}]),false);assert.equal(b.validWindows([{weekday:1,start_minute:420.5,end_minute:720}]),false);});
test('Slots exclude confirmed FXA, blocked and client-overlap intervals',()=>{const now=Date.parse('2026-09-07T10:00:00Z');const result=b.slotsForDay('2026-09-08',[{weekday:2,start_minute:420,end_minute:720}],[{starts_at:'2026-09-08T12:00:00Z',ends_at:'2026-09-08T14:00:00Z'},{starts_at:'2026-09-08T14:30:00Z',ends_at:'2026-09-08T15:00:00Z'}],now);assert.deepEqual(result.map(s=>s.starts_at),['2026-09-08T11:00:00.000Z','2026-09-08T15:00:00.000Z']);});
test('No invented hours for an unpublished day',()=>assert.deepEqual(b.slotsForDay('2026-09-08',[],[],Date.parse('2026-09-07T10:00:00Z')),[]));
test('Payment states match real DB enum, not unsupported unpaid',()=>{assert.equal(t.paymentStatus(100,100),'paid');assert.equal(t.paymentStatus(100,50),'partial');assert.equal(t.paymentStatus(100,0),'pending');assert.throws(()=>t.paymentStatus(100,101));});
test('No-show and late-cancel remain chargeable',()=>{for(const s of ['success','completed','no_show','late_cancel'])assert.equal(t.isChargeableStatus(s),true);assert.equal(t.isChargeableStatus('cancelled'),false);});
test('Package choice prioritizes active then newest',()=>assert.equal(t.currentPackage([{id:'old',status:'expired',created_at:'2026-09-07'},{id:'active',status:'active',created_at:'2026-09-01'}]).id,'active'));
test('History includes content even with a distinct note',()=>assert.equal(d.sessionText({session_topic:'Legs',session_content:'Squat 4 x 10',trainer_note:'Reduce load'}),'Legs\n\nSquat 4 x 10\n\nReduce load'));
test('Legacy duplicate content is not repeated',()=>assert.equal(d.sessionText({session_content:'A',trainer_note:'A'}),'A'));
test('Ledger pagination includes rows beyond 1000',async()=>{const rows=Array.from({length:1251},(_,i)=>i);const r=await d.allRows({range:async(a,z)=>({data:rows.slice(a,z+1),error:null})});assert.equal(r.data.length,1251);});
test('Ledger error returns no misleading partial total',async()=>{const r=await d.allRows({range:async(a)=>a?({data:null,error:{message:'Offline'}}):({data:Array(500).fill(1),error:null})});assert.equal(r.data,null);assert.equal(r.error.message,'Offline');});

test('Half-hour choices include 6:30 PM Toronto without shortening the session',()=>{
 const day='2026-10-29',now=Date.parse('2026-10-28T12:00:00Z');
 const all=b.slotsForDay(day,[{weekday:4,start_minute:1080,end_minute:1260}],[],now);
 assert.ok(all.some(x=>x.starts_at==='2026-10-29T22:30:00.000Z'&&x.ends_at==='2026-10-29T23:30:00.000Z'));
 assert.equal(all.length,5);
});
test('Overlapping FXA time blocks exclude :00 and :30 starts but keep adjacent slots',()=>{
 const day='2026-10-29',now=Date.parse('2026-10-28T12:00:00Z');
 const busy=[{starts_at:'2026-10-29T22:45:00.000Z',ends_at:'2026-10-29T23:15:00.000Z'}];
 const starts=b.slotsForDay(day,[{weekday:4,start_minute:1080,end_minute:1260}],busy,now).map(x=>x.starts_at);
 assert.deepEqual(starts,['2026-10-29T23:30:00.000Z','2026-10-30T00:00:00.000Z']);
});

test('calendar dates keep their day in Toronto; instants are unchanged', () => {
  const { toCalendarDate } = require('../lib/businessTime.ts');
  const show = (v) => toCalendarDate(v).toLocaleDateString('en-CA', { timeZone: 'America/Toronto' });
  for (const day of ['2027-01-31', '2026-07-01', '2026-03-08', '2026-11-01']) assert.equal(show(day), day);
  assert.equal(show('2026-12-25T02:00:00Z'), '2026-12-24');
  assert.equal(toCalendarDate('nope'), null);
  assert.equal(toCalendarDate(null), null);
});
