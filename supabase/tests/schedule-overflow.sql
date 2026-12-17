begin;

create temp table overflow_fixture (period_id uuid, slot_ids uuid[], teacher_ids uuid[], leader_id uuid);
insert into overflow_fixture select gen_random_uuid(),
 array(select gen_random_uuid() from generate_series(1,4)),
 array(select gen_random_uuid() from generate_series(1,4)), gen_random_uuid();
grant select on overflow_fixture to authenticated;

insert into public.meeting_periods(id,year,month,title,status,default_capacity)
select period_id,2200,12,'每日补排测试','closed',2 from overflow_fixture;

insert into public.meeting_slots(id,period_id,meeting_date,start_time,end_time,capacity_override)
select slot_id,period_id,'2200-12-01',make_time(9+slot_number::int,0,0),make_time(9+slot_number::int,30,0),
 case when slot_number=4 then 0 else 1 end
from overflow_fixture,unnest(slot_ids) with ordinality as s(slot_id,slot_number);

insert into public.teachers(id,name)
select teacher_id,format('补排测试%L',teacher_number) from overflow_fixture,
 unnest(teacher_ids) with ordinality as t(teacher_id,teacher_number);

insert into public.period_teacher_status(period_id,teacher_id,name_snapshot)
select period_id,t.id,t.name from overflow_fixture join public.teachers t on t.id=any(teacher_ids);

insert into public.teacher_slot_permissions(period_id,teacher_id,slot_id)
select period_id,unnest(teacher_ids),slot_id from overflow_fixture,unnest(slot_ids) s(slot_id);

insert into public.teacher_availability(period_id,teacher_id,slot_id)
select p.period_id,p.teacher_id,p.slot_id from public.teacher_slot_permissions p
join overflow_fixture f using(period_id)
where (p.teacher_id,p.slot_id) is distinct from (f.teacher_ids[3],f.slot_ids[2]);

insert into public.leaders(id,name) select leader_id,'补排负责人' from overflow_fixture;
insert into public.period_leaders(period_id,leader_id,name_snapshot)
select period_id,leader_id,'补排负责人' from overflow_fixture;
insert into public.leader_availability(period_id,leader_id,slot_id)
select period_id,leader_id,unnest(slot_ids) from overflow_fixture;
insert into public.fixed_assignments(period_id,teacher_id,slot_id)
select period_id,teacher_ids[1],slot_ids[1] from overflow_fixture;

select set_config('request.jwt.claim.sub',(select id::text from public.profiles where role='admin' limit 1),true);
set local role authenticated;

do $$
declare
 f record;
 payload jsonb;
 assignments jsonb;
 saved_id uuid;
begin
 select * into f from overflow_fixture;
 assignments := jsonb_build_array(
  jsonb_build_object('teacher_id',f.teacher_ids[1],'slot_id',f.slot_ids[1],'is_fixed',true),
  jsonb_build_object('teacher_id',f.teacher_ids[2],'slot_id',f.slot_ids[2],'is_fixed',false),
  jsonb_build_object('teacher_id',f.teacher_ids[3],'slot_id',f.slot_ids[1],'is_fixed',false,'is_overflow',true)
 );
 payload := jsonb_build_object('period_id',f.period_id,'revision',0,'algorithm_version','legacy-matching-1.0',
  'assignments',assignments,'issues',jsonb_build_object('overflowTeacherIds',jsonb_build_array(f.teacher_ids[1])));

 begin
  perform public.admin_command('save_schedule',payload);
  raise exception 'overflow without opt-in accepted';
 exception when raise_exception then if sqlerrm<>'排期含无效安排，请重新生成' then raise; end if; end;

 begin
  perform public.admin_command('save_schedule',payload||jsonb_build_object('overflow_daily_limit',2));
  raise exception 'daily limit equal to the ordinary limit accepted';
 exception when raise_exception then if sqlerrm<>'每日补排名额上限无效' then raise; end if; end;

 payload := payload||jsonb_build_object('overflow_daily_limit',3);
 begin
  perform public.admin_command('save_schedule',jsonb_set(payload,'{assignments}', assignments||jsonb_build_array(
   jsonb_build_object('teacher_id',f.teacher_ids[4],'slot_id',f.slot_ids[1],'is_fixed',false,'is_overflow',true))));
  raise exception 'daily total exceeded';
 exception when raise_exception then if sqlerrm<>'排期超过每日人数上限' then raise; end if; end;

 begin
  perform public.admin_command('save_schedule',jsonb_set(payload,'{assignments}',
   jsonb_set(assignments,'{2,slot_id}',to_jsonb(f.slot_ids[4]))));
  raise exception 'overflow into closed slot accepted';
 exception when raise_exception then if sqlerrm<>'排期含无效安排，请重新生成' then raise; end if; end;

 begin
  perform public.admin_command('save_schedule',jsonb_set(payload,'{assignments}',
   jsonb_set(assignments,'{2,slot_id}',to_jsonb(f.slot_ids[2]))));
  raise exception 'overflow into unavailable slot accepted';
 exception when raise_exception then if sqlerrm<>'排期含无效安排，请重新生成' then raise; end if; end;

 begin
  perform public.admin_command('save_schedule',jsonb_set(payload,'{assignments}',
   jsonb_set(assignments,'{0,is_overflow}','true'::jsonb)));
  raise exception 'fixed overflow accepted';
 exception when raise_exception then if sqlerrm<>'排期含无效安排，请重新生成' then raise; end if; end;

 begin
  perform public.admin_command('save_schedule',jsonb_set(payload,'{assignments}',
   jsonb_set(jsonb_set(assignments,'{2,slot_id}',to_jsonb(f.slot_ids[3])),'{2,is_overflow}','false'::jsonb)));
  raise exception 'normal daily quota exceeded';
 exception when raise_exception then if sqlerrm<>'排期超过每日人数上限' then raise; end if; end;

 saved_id := (public.admin_command('save_schedule',payload)->>'id')::uuid;
 assert (select issues->'overflowTeacherIds'=jsonb_build_array(f.teacher_ids[3])
  from public.schedule_runs where id=saved_id), 'server overflow marker is wrong';
 assert (select count(*)=2 from public.meeting_assignments where run_id=saved_id and slot_id=f.slot_ids[1]),
  'per-slot overflow was not saved';

 saved_id := (public.admin_command('save_schedule',jsonb_set(payload-'overflow_daily_limit','{assignments}',
  jsonb_set(jsonb_set(assignments,'{2,slot_id}',to_jsonb(f.slot_ids[3])),'{2,is_overflow}','false'::jsonb)))->>'id')::uuid;
 assert (select not (issues ? 'overflowTeacherIds') from public.schedule_runs where id=saved_id),
  'legacy client submitted a forged overflow marker';
 assert (select count(*)=3 from public.meeting_assignments where run_id=saved_id), 'ordinary scheduling changed';
end $$;

rollback;
