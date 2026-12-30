// Expand a single fixed-duration shift into a complete 24-hour cycle.
export function expandDailyShifts(start:string,end:string):{startHour:string;endHour:string}[] {
    const parse=(value:string)=>{
        if(!/^([01]\d|2[0-3]):(00|15|30|45)$/.test(value))return NaN
        return Number(value.slice(0,2))*60+Number(value.slice(3))
    }
    const a=parse(start),b=parse(end)
    const duration=(b-a+1440)%1440||1440
    if(!Number.isFinite(a)||!Number.isFinite(b)||1440%duration!==0||duration===1440||duration<60)return []
    const clock=(v:number)=>String(Math.floor((v%1440)/60)).padStart(2,'0')+':'+String(v%60).padStart(2,'0')
    return Array.from({length:1440/duration},(_,i)=>({startHour:clock(a+i*duration),endHour:clock(a+(i+1)*duration)}))
}
