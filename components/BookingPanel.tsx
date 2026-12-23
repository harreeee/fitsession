'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { bookingFetch } from '@/lib/booking/client';
import { addDays, businessDate, BUSINESS_TIME_ZONE } from '@/lib/businessTime';
import { canClientCancel, type Interval } from '@/lib/booking/time';
import { useI18n } from '@/lib/i18n';
import PageTitle from '@/components/ui/PageTitle';
type Staff={id:string;full_name:string;is_main:boolean};
type Booking={id:string;trainer_name:string;starts_at:string;ends_at:string;status:string;google_sync_status:string;can_cancel:boolean};
export default function BookingPanel({adminMode=false}:{adminMode?:boolean}){
 const {t,locale}=useI18n();
 const label=(value:string)=>new Date(value).toLocaleString(locale,{timeZone:BUSINESS_TIME_ZONE,weekday:'short',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
 const time=(value:string)=>new Date(value).toLocaleTimeString(locale,{timeZone:BUSINESS_TIME_ZONE,hour:'numeric',minute:'2-digit'});
 const [clients,setClients]=useState<{id:string;full_name:string}[]>([]),[clientId,setClientId]=useState('');
 const [staff,setStaff]=useState<Staff[]>([]),[trainer,setTrainer]=useState(''),[date,setDate]=useState(businessDate()),[slots,setSlots]=useState<Interval[]>([]),[selected,setSelected]=useState(''),[bookings,setBookings]=useState<Booking[]>([]),[loading,setLoading]=useState(true),[saving,setSaving]=useState(false),[message,setMessage]=useState(''),[refresh,setRefresh]=useState(0),[now,setNow]=useState(()=>Date.now()),[offset,setOffset]=useState(0);
 const operation=useRef(false),requestId=useRef('');
 const [slotError,setSlotError]=useState(false);
 const loadBookings=useCallback(async()=>{if(adminMode&&!clientId){setBookings([]);return;}const r=await bookingFetch<{bookings:Booking[];serverTime:string}>(`/api/bookings/upcoming${adminMode?`?clientId=${clientId}`:''}`);setBookings(r.bookings);setOffset(Date.parse(r.serverTime)-Date.now());},[adminMode,clientId]);
 useEffect(()=>{let alive=true; if(adminMode)bookingFetch<{clients:{id:string;full_name:string}[]}>('/api/bookings/clients').then(r=>{if(alive){setClients(r.clients);setClientId(r.clients[0]?.id||'');}}).catch(e=>setMessage(e.message)); const t=setInterval(()=>setNow(Date.now()),30000);return()=>{alive=false;clearInterval(t);};},[adminMode]);
 useEffect(()=>{if(adminMode&&!clientId)return;let alive=true;
 bookingFetch<{staff:Staff[]}>(`/api/bookings/staff${adminMode?`?clientId=${clientId}`:''}`).then(r=>{if(alive){setStaff(r.staff);setTrainer(r.staff[0]?.id||'');}}).catch(e=>{if(alive){setMessage(e.message);setLoading(false);}});void Promise.resolve().then(loadBookings).catch(e=>{if(alive)setMessage(e.message);});return()=>{alive=false;};},[adminMode,clientId,loadBookings]);
 useEffect(()=>{if(!trainer||(adminMode&&!clientId))return;let alive=true;requestId.current='';
 Promise.resolve().then(()=>{if(alive){setLoading(true);setSlotError(false);setSlots([]);setSelected('');}});
 bookingFetch<{slots:Interval[]}>(`/api/bookings/availability?trainerId=${encodeURIComponent(trainer)}&date=${date}${adminMode?`&clientId=${clientId}`:''}`).then(r=>{if(alive)setSlots(r.slots);}).catch(e=>{if(alive){setSlotError(true);setMessage(e.message);}}).finally(()=>{if(alive)setLoading(false);});return()=>{alive=false;};},[trainer,date,refresh,adminMode,clientId]);
 async function confirm(){if(operation.current||!selected)return;operation.current=true;setSaving(true);setMessage('');requestId.current ||= crypto.randomUUID();
 try{const r=await bookingFetch<{booking:Booking}>('/api/bookings/create','POST',{trainerId:trainer,startsAt:selected,requestId:requestId.current,...(adminMode?{clientId}:{})});setMessage(r.booking.status==='booked'?t('book.confirmed'):t('book.alreadyCancelled'));setSelected('');requestId.current='';setRefresh(v=>v+1);await loadBookings();}
 catch(e){setMessage(e instanceof Error?e.message:t('book.failed'));}
 finally{operation.current=false;setSaving(false);}}
 async function cancel(b:Booking){if(operation.current||!window.confirm(t('book.cancelAsk',{when:label(b.starts_at)})))return;operation.current=true;setSaving(true);
 try{const reason=adminMode?window.prompt(t('book.cancelReason'))||'':'';if(adminMode&&!reason)return;await bookingFetch('/api/bookings/cancel','POST',{bookingId:b.id,reason});setMessage(t('book.cancelled'));await loadBookings();setRefresh(v=>v+1);}catch(e){setMessage(e instanceof Error?e.message:t('book.cancelFailed'));}finally{operation.current=false;setSaving(false);}}
 const field='mt-2 min-h-12 w-full rounded-xl border border-white/10 bg-black px-3 text-base text-white outline-none focus:border-yellow-400';
 const content=<div>
  {adminMode?<Link href="/admin" className="mb-3 inline-block text-sm font-semibold text-yellow-300">← {t('book.backAdmin')}</Link>:null}
  <PageTitle eyebrow={t('nav.book')} title={t('book.title')} subtitle={t('book.subtitle')}/>
  {message&&<p role="status" className="mb-4 rounded-2xl border border-yellow-400/30 bg-yellow-400/10 p-3 text-sm text-yellow-100">{message}</p>}
  <section className="rounded-3xl border border-white/[0.08] bg-[#0e0e0e] p-4">
   {adminMode&&<label className="mb-4 block text-sm font-semibold text-zinc-300">{t('book.client')}<select aria-label={t('book.client')} value={clientId} disabled={saving} onChange={e=>{setClientId(e.target.value);setSelected('');setSlots([]);setMessage('');}} className={field}>{clients.map(c=><option key={c.id} value={c.id}>{c.full_name}</option>)}</select></label>}
   <label className="block text-sm font-semibold text-zinc-300">{t('book.trainer')}<select aria-label={t('book.trainer')} value={trainer} disabled={saving} onChange={e=>{setTrainer(e.target.value);setSelected('');setSlots([]);setLoading(true);requestId.current='';setMessage('');}} className={field}>{staff.map(s=><option key={s.id} value={s.id}>{s.full_name}{s.is_main?` · ${t('book.main')}`:''}</option>)}</select></label>
   <label className="mt-4 block text-sm font-semibold text-zinc-300">{t('book.date')}<input aria-label={t('book.date')} type="date" value={date} min={businessDate()} max={addDays(businessDate(),13)} disabled={saving} onChange={e=>{setDate(e.target.value);setSelected('');setSlots([]);setLoading(true);requestId.current='';setMessage('');}} className={`${field} [color-scheme:dark]`}/></label>
   <h2 className="mt-5 text-sm font-semibold text-white">{t('book.times')}</h2><p className="mt-0.5 text-xs text-zinc-500">{t('book.timesHint')}</p>
   <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-4">{slots.map(s=><button type="button" key={s.starts_at} disabled={saving} aria-pressed={selected===s.starts_at} onClick={()=>{setSelected(s.starts_at);requestId.current='';}} className={`min-h-12 rounded-xl border text-sm font-semibold transition-colors disabled:opacity-50 ${selected===s.starts_at?'border-yellow-400 bg-yellow-400 text-black':'border-white/15 text-yellow-300'}`}>{time(s.starts_at)}</button>)}</div>
   {loading?<p role="status" className="mt-3 text-sm text-zinc-500">{t('book.checking')}</p>:!slots.length&&!slotError?<p className="mt-3 text-sm text-zinc-500">{t('book.noSlots')}</p>:null}
   {!loading&&slotError&&<button type="button" onClick={()=>setRefresh(v=>v+1)} className="mt-3 min-h-10 rounded-xl border border-yellow-400/40 px-4 text-sm text-yellow-300">{t('book.retry')}</button>}
   {selected&&<div className="mt-5 rounded-2xl border border-yellow-400/30 bg-yellow-400/[0.06] p-4"><h2 className="text-sm font-semibold text-yellow-300">{t('book.summary')}</h2><p className="mt-2 font-semibold">{staff.find(s=>s.id===trainer)?.full_name}</p><p className="text-sm text-zinc-300">{label(selected)} – {time(new Date(Date.parse(selected)+3600000).toISOString())}</p><p className="mt-2 text-xs text-zinc-500">{t('book.cancelRule')}</p><button type="button" onClick={confirm} disabled={saving} className="mt-4 min-h-12 w-full rounded-2xl bg-yellow-400 text-sm font-bold text-black disabled:opacity-50">{saving?t('book.saving'):t('book.confirm')}</button></div>}
  </section>
  <section className="mt-4 rounded-3xl border border-white/[0.08] bg-[#0e0e0e] p-4"><div className="flex items-center justify-between"><h2 className="text-base font-semibold">{t('book.mine')}</h2><button type="button" disabled={saving} onClick={()=>{void Promise.resolve().then(loadBookings).catch(e=>setMessage(e.message));}} className="text-sm text-yellow-300">{t('history.refresh')}</button></div>
   {!bookings.length&&<p className="mt-2 text-sm text-zinc-500">{t('book.none')}</p>}{bookings.map(b=><article key={b.id} className="mt-3 rounded-2xl bg-black/40 p-3"><p className="font-semibold text-yellow-300">{label(b.starts_at)}</p><p className="mt-0.5 text-sm">{b.trainer_name}</p><p className="mt-0.5 text-xs text-zinc-500">{b.google_sync_status==='synced'?t('book.synced'):t('book.syncPending')}</p>{b.can_cancel&&(adminMode?Date.parse(b.starts_at)>now+offset:canClientCancel(b.starts_at,now+offset))?<button type="button" disabled={saving} onClick={()=>cancel(b)} className="mt-2 min-h-10 rounded-xl border border-white/15 px-4 text-sm">{t('book.cancel')}</button>:<p className="mt-2 text-xs text-zinc-500">{t('book.cannotCancel')}</p>}</article>)}
  </section>
 </div>;
 return adminMode?<main className="min-h-screen bg-black px-4 py-6 text-white"><div className="mx-auto max-w-xl">{content}</div></main>:content;
}
