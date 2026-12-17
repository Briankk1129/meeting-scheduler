import {card,h,table,input,select,button,bindForm,bindActions,nameOf,classOf,leaderName} from './shared.js';
import {$,busy,labelSlot,notify} from '../utils.js';
import {generateSchedule,ALGORITHM_VERSION} from '../scheduler/core.js';
import {toScheduler,toSave} from '../scheduler/adapter.js';

function overflowSettings(normalLimit,canGenerate){
 if(normalLimit>=100)return '';
 return `<fieldset>
  <legend>补排设置</legend>
  <label class="check-row"><input type="checkbox" id="enable-overflow" aria-controls="overflow-limit" ${canGenerate?'':'disabled'}>允许补排未安排的班主任</label>
  <div id="overflow-limit" class="schedule-overflow-limit" hidden>
   ${input('overflow_daily_limit','补排后每天最多安排（含正常排期）','number',normalLimit+1,`min="${normalLimit+1}" max="100" step="1" required disabled`)}
  </div>
  <p class="footer-note">开启后，先按每天最多 ${normalLimit} 位班主任排期，再为仍未安排的老师补排。补排只使用老师和负责人都能参加的时间。关闭时按各时间段的人数上限排期。</p>
 </fieldset>`;
}

export function render(ctx){
 const {root,data:d,period:p}=ctx;if(!p)return ctx.needPeriod();
 const run=d.runs[0];
 const canGenerate=['closed','scheduled'].includes(p.status);
 root.innerHTML=card('自动排期',`<p>固定安排优先。每位班主任只安排一次；至少一位负责人可参加的时间才会使用。</p>${run&&run.source_revision!==p.revision?'<div class="warning">基础数据已改变，下面的结果已过期，请重新生成。</div>':''}
 <form id="schedule-form">
  ${overflowSettings(Number(p.default_capacity),canGenerate)}
  <div class="row"><button type="submit" id="generate" ${canGenerate?'':'disabled'}>生成并保存排期</button>${run?'<button type="button" id="clear-schedule" class="danger">清空所有排期</button>':''}${p.status==='collecting'?'<button type="button" id="close-period" class="light">关闭填写</button>':''}<a href="#/calendar">查看会议日历 →</a></div>
 </form>
 <p class="footer-note">先在月份管理中关闭填写。重新生成会替换当前结果；清空会删除当前月份全部历史排期，但保留老师填写和固定安排。</p>`)+
 card('固定安排',`<form id="fixed-form" class="form-grid">${select('teacher_id','班主任',d.members.filter(m=>!m.excluded&&!d.leaders.some(l=>l.teacher_id===m.teacher_id)).map(m=>[m.teacher_id,m.name_snapshot+' '+m.class_snapshot]))}${select('slot_id','时间段',d.slots.map(s=>[s.id,labelSlot(s)]))}<button ${d.members.length&&d.slots.length?'':'disabled'}>保存固定安排</button></form><div style="margin-top:16px">${table(['班主任','指定时间','操作'],d.fixed.map(f=>[h(nameOf(d,f.teacher_id)),h(labelSlot(d.slots.find(s=>s.id===f.slot_id))),button('remove-fixed',f.teacher_id,'取消指定')]))}</div>`)+
 card('本月不安排',table(['班主任','班级','是否参与排期','操作'],d.members.map(m=>[h(m.name_snapshot),h(m.class_snapshot),m.excluded?'不安排':'参与',button(m.excluded?'include':'exclude',m.teacher_id,m.excluded?'恢复参与':'本月不安排')])));
 if(run){
  const issues=run.issues||{};
  const overflowTeachers=new Set(issues.overflowTeacherIds||[]);
  const overflowCount=d.assignments.filter(a=>overflowTeachers.has(a.teacher_id)).length;
  const summary=`<p>已安排 ${d.assignments.length} 位班主任，其中补排 ${overflowCount} 位。</p>`;
  const rows=d.assignments.map(a=>[
   h(labelSlot(d.slots.find(s=>s.id===a.slot_id))),
   d.assignmentLeaders.filter(l=>l.slot_id===a.slot_id).map(l=>h(leaderName(d,l.leader_id))).join('、'),
   h(nameOf(d,a.teacher_id)),h(classOf(d,a.teacher_id)),
   overflowTeachers.has(a.teacher_id)?'<span class="badge warn schedule-overflow-badge">补排</span>':a.is_fixed?'指定':'自动'
  ]);
  root.innerHTML+=card('已保存的会议安排',summary+table(['日期时间','负责人','班主任','班级','类型'],rows));
  root.innerHTML+=`<div class="grid">${card('没有可用时间',table(['姓名'],(issues.noAvailability||[]).map(x=>[h(x.name)])))}${card('未能安排及原因',table(['姓名','原因'],(issues.unscheduled||[]).map(x=>[h(x.name),h(x.reason)])))}</div>`;
 }
 const overflowToggle=$('#enable-overflow');
 if(overflowToggle){
  const limitControl=$('#overflow-limit');
  const limitInput=$('[name="overflow_daily_limit"]',limitControl);
  overflowToggle.onchange=()=>{
   limitControl.hidden=!overflowToggle.checked;
   limitInput.disabled=!overflowToggle.checked;
  };
 }
 bindForm('#schedule-form',async f=>{
  if(!canGenerate)return;
  if(run&&!confirm('生成新的排期批次并替换当前结果？'))return;
  const overflowDailyLimit=f.overflow_daily_limit===undefined?null:Number(f.overflow_daily_limit);
  const result=generateSchedule({...toScheduler(d,p),overflowDailyLimit});
  await ctx.mutate('save_schedule',{...toSave(result,d),algorithm_version:ALGORITHM_VERSION});
  if(overflowDailyLimit!==null)notify(`排期已保存。共安排 ${result.scheduledCount} 位班主任，其中补排 ${result.overflowTeacherIds.length} 位。`);
 });
 $('#clear-schedule')?.addEventListener('click',()=>busy($('#clear-schedule'),async()=>{if(!confirm('确定清空当前月份的所有排期？会议日历会清空，老师填写和固定安排会保留。'))return;await ctx.mutate('clear_schedule');}));
 $('#close-period')?.addEventListener('click',()=>busy($('#close-period'),()=>ctx.mutate('period_update',{status:'closed'})));
 bindForm('#fixed-form',f=>ctx.mutate('fixed_save',f));bindActions((action,id)=>action==='remove-fixed'?ctx.mutate('fixed_delete',{teacher_id:id}):ctx.mutate('member_set',{teacher_id:id,excluded:action==='exclude'}));
}
