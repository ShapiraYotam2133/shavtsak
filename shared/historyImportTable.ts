type ImportTableRow={task:string;person:string;start:string;end:string};
const dayMs=86400000;
const pad=(n:number)=>String(n).padStart(2,'0');

function calendarDate(value:unknown):string|null{
  if(typeof value==='number'){
    // Excel's ordinary 1900 date system (serial 60 is not a real date).
    if(!Number.isInteger(value)||value<61||value>2958465)return null;
    return new Date(Date.UTC(1899,11,30)+value*dayMs).toISOString().slice(0,10);
  }
  const s=String(value??'').trim();
  const iso=/^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  const local=/^(\d{1,2})[./](\d{1,2})[./](\d{4})$/.exec(s);
  if(!iso&&!local)return null;
  const y=Number(iso?iso[1]:local![3]),m=Number(iso?iso[2]:local![2]),d=Number(iso?iso[3]:local![1]);
  if(y<1900||y>9999)return null;
  const result=new Date(Date.UTC(y,m-1,d));
  if(result.getUTCFullYear()!==y||result.getUTCMonth()!==m-1||result.getUTCDate()!==d)return null;
  return y+'-'+pad(m)+'-'+pad(d);
}

function clock(value:unknown):string|null{
  if(typeof value==='number'){
    if(!Number.isFinite(value)||value<0||value>=1)return null;
    const minutes=Math.round(value*1440);
    if(minutes>=1440||Math.abs(value*1440-minutes)>1e-6)return null;
    return pad(Math.floor(minutes/60))+':'+pad(minutes%60);
  }
  const m=/^(\d{1,2}):(\d{2})(?::00)?$/.exec(String(value??'').trim());
  if(!m||Number(m[1])>23||Number(m[2])>59)return null;
  return pad(Number(m[1]))+':'+m[2];
}

export function parseHistoryImportTable(data:readonly (readonly unknown[])[]):ImportTableRow[]{
  const header=data[0]?.map(x=>String(x??'').trim())??[];
  const legacy=['משימה','שם','התחלה','סיום'];
  const split=['תאריך','שעת התחלה','שעת סיום','משימה','שם'];
  const hasSplit=split.every(k=>header.includes(k));
  const hasLegacy=legacy.every(k=>header.includes(k));
  if(!hasSplit&&!hasLegacy)throw new Error('כותרות נדרשות: תאריך, שעת התחלה, שעת סיום, משימה, שם (או הפורמט הקודם)');
  const value=(row:readonly unknown[],key:string)=>row[header.indexOf(key)];
  const stringValue=(row:readonly unknown[],key:string)=>String(value(row,key)??'').trim();
  return data.slice(1).flatMap((row,i)=>{
    if(!row.some(x=>String(x??'').trim()))return [];
    const task=stringValue(row,'משימה'),person=stringValue(row,'שם');
    if(!hasSplit)return [{task,person,start:stringValue(row,'התחלה').replace(' ','T'),end:stringValue(row,'סיום').replace(' ','T')}];
    const day=calendarDate(value(row,'תאריך')),start=clock(value(row,'שעת התחלה')),end=clock(value(row,'שעת סיום'));
    if(!day||!start||!end)throw new Error('שורה '+(i+2)+': יש להזין תאריך ושעות תקינים');
    // The date is the calendar date of the start; equal clocks represent a 24-hour interval.
    const endDay=end<=start?new Date(Date.parse(day+'T00:00:00Z')+dayMs).toISOString().slice(0,10):day;
    return [{task,person,start:day+'T'+start,end:endDay+'T'+end}];
  });
}
