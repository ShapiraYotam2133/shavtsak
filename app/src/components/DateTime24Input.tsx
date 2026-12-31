type ClockProps={value:string;onChange:(value:string)=>void;disabled?:boolean;required?:boolean;className?:string;label?:string};
const digit=(text:string)=>text.replace(/[^0-9]/g,'').slice(0,2);
const field='rounded-lg border border-stone-300 bg-white p-2 text-center tabular-nums';

export function Clock24Input({value,onChange,disabled,required,className='',label='שעה'}:ClockProps){
 const [hours='',minutes='']=value.split(':');
 const setHour=(v:string)=>{if(v.length<2||Number(v)<=23)onChange(v||minutes?v+':'+minutes:'')};
 const setMinute=(v:string)=>{if(v.length<2||Number(v)<=59)onChange(hours||v?hours+':'+v:'')};
 return <div dir="ltr" className={'flex items-center gap-1 '+className}>
  <input aria-label={label+' – שעות (00–23)'} type="text" inputMode="numeric" autoComplete="off" maxLength={2} pattern="([01][0-9]|2[0-3])" placeholder="HH"
   className={field+' w-14 min-w-0'} value={hours} disabled={disabled} required={required||Boolean(minutes)} onChange={e=>setHour(digit(e.target.value))}
   onBlur={()=>{if(hours.length===1)setHour('0'+hours)}}/>
  <span aria-hidden="true">:</span>
  <input aria-label={label+' – דקות (00–59)'} type="text" inputMode="numeric" autoComplete="off" maxLength={2} pattern="[0-5][0-9]" placeholder="MM"
   className={field+' w-14 min-w-0'} value={minutes} disabled={disabled} required={required||Boolean(hours)} onChange={e=>setMinute(digit(e.target.value))}
   onBlur={()=>{if(minutes.length===1)setMinute('0'+minutes)}}/>
 </div>
}

type DateTimeProps=ClockProps;
export function DateTime24Input({value,onChange,disabled,required,label,className=''}:DateTimeProps){
 const [date='',clock='']=value.split('T');
 return <div className={className+' min-w-0'}>
  {label&&<span className="block">{label}</span>}
  <div dir="ltr" className="flex flex-wrap items-center gap-1">
   <input aria-label={(label??'מועד')+' – תאריך'} type="date" value={date} disabled={disabled} required={required}
    className={field+' min-w-0 flex-1'} onChange={e=>onChange(e.target.value+'T'+clock)}/>
   <Clock24Input label={label??'מועד'} value={clock} disabled={disabled} required={required} onChange={v=>onChange(date+'T'+v)}/>
  </div>
 </div>
}
