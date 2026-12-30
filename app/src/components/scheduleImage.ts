import { createWorker, PSM } from 'tesseract.js'

export type DetectedRow = { task: string; person: string; start: string; end: string; positionInCell?:number }
type Cell = { x: number; y: number; w: number; h: number }

export function lineCenters(scores: number[], threshold: number): number[] {
  const result: number[] = []
  for (let i = 0; i < scores.length; i++) {
    if (scores[i] < threshold) continue
    const first = i
    while (i + 1 < scores.length && scores[i + 1] >= threshold) i++
    result.push(Math.round((first + i) / 2))
  }
  return result
}

export function clockPair(text:string): [number,number] | undefined {
  const matches = [...text.matchAll(/(\d{1,2})\s*[:.]\s*(\d{2})/g)]
  if(matches.some(m=>Number(m[1])>23||Number(m[2])>59))return
  const times=matches.map(m=>Number(m[1])*60+Number(m[2]))
  if(times.length!==2||times.some(t=>t<0||t>=1440)||times[0]===times[1]) return
  return [times[0],times[1]]
}

function localDate(date: string, minutes: number): string {
  const d = new Date(date+'T00:00:00')
  d.setDate(d.getDate()+Math.floor(minutes/1440))
  d.setHours(Math.floor(minutes%1440/60),minutes%60,0,0)
  const two=(n:number)=>String(n).padStart(2,'0')
  return d.getFullYear()+'-'+two(d.getMonth()+1)+'-'+two(d.getDate())+'T'+two(d.getHours())+':'+two(d.getMinutes())
}

export async function readScheduleImage(file:File,date:string,progress:(message:string)=>void):Promise<DetectedRow[]> {
  if(!date||file.size>15*1024*1024)throw new Error('יש לבחור תאריך ותמונה עד 15MB')
  const bitmap=await createImageBitmap(file)
  const canvas=document.createElement('canvas')
  const scale=Math.min(1,1800/Math.max(bitmap.width,bitmap.height))
  canvas.width=Math.round(bitmap.width*scale);canvas.height=Math.round(bitmap.height*scale)
  const ctx=canvas.getContext('2d')!
  ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);bitmap.close()
  const {width:w,height:h}=canvas
  const pixels=ctx.getImageData(0,0,w,h).data
  const dark=(x:number,y:number)=>{const i=(y*w+x)*4;return (pixels[i]+pixels[i+1]+pixels[i+2])/3<218}
  const fraction=(a:number,b:number,p:(n:number)=>boolean)=>{let n=0;for(let i=a;i<b;i++)if(p(i))n++;return n/Math.max(1,b-a)}
  const xs=lineCenters(Array.from({length:w},(_,x)=>fraction(0,h,y=>dark(x,y))),0.55)
  if(!xs.length)throw new Error('לא זוהו קווי טבלה')
  if(xs[0]>12)xs.unshift(0)
  if(xs.at(-1)!<w-13)xs.push(w-1)
  const cols=xs.slice(0,-1).map((x,i)=>({x,w:xs[i+1]-x})).filter(c=>c.w>30)
  if(cols.length<2||cols.length>16)throw new Error('לא זוהתה טבלה ברורה. יש לחתוך את התמונה לגבולות הטבלה או לייבא Excel.')
  const bounds=(c:{x:number;w:number})=>{
    const ys=lineCenters(Array.from({length:h},(_,y)=>fraction(c.x+3,c.x+c.w-3,x=>dark(x,y))),0.75)
    if(!ys.length||ys[0]>10)ys.unshift(0)
    if(ys.at(-1)!<h-11)ys.push(h-1)
    return ys.filter((y,i)=>i===0||y-ys[i-1]>10)
  }
  const worker=await createWorker(['heb','eng'],1,{workerPath:'/ocr/worker.min.js',corePath:'/ocr/core',langPath:'/ocr/lang',cacheMethod:'none'})
  try {
    const read=async(c:Cell,line=false)=>{
      if(c.w<10||c.h<10)return ''
      const crop=document.createElement('canvas');crop.width=(c.w-6)*2;crop.height=(c.h-6)*2
      crop.getContext('2d')!.drawImage(canvas,c.x+3,c.y+3,c.w-6,c.h-6,0,0,crop.width,crop.height)
      await worker.setParameters({tessedit_pageseg_mode:line?PSM.SINGLE_LINE:PSM.SINGLE_BLOCK})
      return (await worker.recognize(crop)).data.text.trim()
    }
    // Identify the time column from recognized clock ranges rather than assuming the direction.
    let timeCol=-1
    let timeBounds:number[]=[]
    let spans:{start:number;end:number;y:number;bottom:number}[]=[]
    for(const ci of [cols.length-1,0,...cols.map((_,i)=>i).filter(i=>i!==0&&i!==cols.length-1)]){
      const c=cols[ci],ys=bounds(c)
      if(ys.length<3||ys.length>40)continue
      const candidate:typeof spans=[]
      let previousEnd=-1
      for(let k=1;k<ys.length-1;k++){
        const pair=clockPair(await read({x:c.x,y:ys[k],w:c.w,h:ys[k+1]-ys[k]},true))
        if(!pair)break
        let [start,end]=pair
        while(start<previousEnd)start+=1440
        end+=Math.floor(start/1440)*1440
        if(end<=start)end+=1440
        if(end-start>1440||start>2880)break
        candidate.push({start,end,y:ys[k],bottom:ys[k+1]});previousEnd=end
      }
      if(candidate.length===ys.length-2){timeCol=ci;timeBounds=ys;spans=candidate;break}
    }
    if(timeCol<0)throw new Error('לא זוהו כל שעות הטבלה. יש לנסות צילום ברור יותר או להזין שורות ידנית.')
    const out:DetectedRow[]=[]
    for(const [i,c] of [...cols.entries()].reverse()){
      if(i===timeCol)continue
      progress('מזהה עמודה '+(i+1)+' מתוך '+cols.length)
      const task=await read({x:c.x,y:timeBounds[0],w:c.w,h:timeBounds[1]-timeBounds[0]})
      const ys=bounds(c).filter(y=>y>=timeBounds[1]-5)
      if(!ys.length||Math.abs(ys[0]-timeBounds[1])>8)ys.unshift(timeBounds[1])
      for(let k=0;k<ys.length-1;k++){
        const covered=spans.filter(s=>s.y>=ys[k]-6&&s.bottom<=ys[k+1]+6)
        if(!covered.length)throw new Error('גבולות התאים אינם תואמים לשעות; יש לבדוק את התמונה')
        const raw=await read({x:c.x,y:ys[k],w:c.w,h:ys[k+1]-ys[k]})
        const names=raw.split('\n').map(t=>t.trim()).filter(Boolean)
        for(const [position,person] of (names.length?names:['']).entries()){
          out.push({task:task.replace(/\n/g,' '),person,positionInCell:position,start:localDate(date,covered[0].start),end:localDate(date,covered.at(-1)!.end)})
          if(out.length>400)throw new Error('זוהו יותר מ־400 שורות')
        }
      }
    }
    if(!out.length)throw new Error('לא זוהו שמות בתמונה')
    return out
  } finally { await worker.terminate() }
}

