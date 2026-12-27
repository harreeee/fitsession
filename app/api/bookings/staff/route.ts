import { PT_ROLES } from '@/lib/role';
import { bookingContext,fail,uuid,BookingError } from '@/lib/booking/server';
export async function GET(request:Request){try{
 const {admin,user,profile}=await bookingContext(request);const clientId=new URL(request.url).searchParams.get('clientId');
 if(clientId&&profile.role!=='admin')throw new BookingError('Access denied.',403);
 const [staff,hours]=await Promise.all([admin.from('profiles').select('id,full_name,role').in('role',PT_ROLES).order('full_name'),admin.from('trainer_availability').select('trainer_id')]);if(staff.error)throw staff.error;if(hours.error)throw hours.error;
 let main:string|undefined;
 if(profile.role==='client'||clientId){let query=admin.from('clients').select('assigned_trainer_id');query=clientId?query.eq('id',uuid(clientId)):query.eq('profile_id',user.id);const client=await query.single();if(client.error)throw new BookingError('Linked client account required.');main=client.data.assigned_trainer_id;}
 // Nutrition coaches appear once they set their hours, are this client's PT, or look at their own calendar.
 const open=new Set((hours.data||[]).map(h=>h.trainer_id));
 const shown=(staff.data||[]).filter(s=>s.role==='trainer'||open.has(s.id)||s.id===main||s.id===user.id||profile.role==='manager'||(profile.role==='admin'&&!clientId));
 return Response.json({staff:shown.map(s=>({id:s.id,full_name:s.full_name||'',is_main:s.id===main})).sort((a,b)=>Number(b.is_main)-Number(a.is_main)||a.full_name.localeCompare(b.full_name))},{headers:{'Cache-Control':'no-store'}});
}catch(e){return fail(e);}}
