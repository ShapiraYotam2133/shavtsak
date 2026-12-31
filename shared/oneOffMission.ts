import type { Weekday } from './systemTypes.tsx';

// The normal mission definition stores the start day plus two clocks.
// Do not silently shorten a longer import or move the end to the wrong date.
export function oneOffMissionTiming(start:string,end:string):{
  startDate:string; endDate:string; weekdays:Weekday[]; startHour:string; endHour:string
}|null {
  const pattern=/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/;
  if(!pattern.test(start)||!pattern.test(end))return null;
  const s=new Date(start), e=new Date(end);
  if(!Number.isFinite(+s)||!Number.isFinite(+e)||+e<=+s)return null;
  const local=(d:Date)=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')+'T'+String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0');
  if(local(s)!==start||local(e)!==end)return null;
  const day=start.slice(0,10),startHour=start.slice(11),endHour=end.slice(11);
  const actualEnd=new Date(day+'T'+endHour);
  if(endHour<=startHour)actualEnd.setDate(actualEnd.getDate()+1);
  if(local(actualEnd)!==end)return null;
  return {startDate:day,endDate:day,weekdays:[s.getDay() as Weekday],startHour,endHour};
}
