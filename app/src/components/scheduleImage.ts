import { createWorker, PSM } from 'tesseract.js'
import { parseCellText, cellClockRange } from '@shared/importCellText.ts'
import { catalogSections } from '@shared/importMatching.ts'
import { axisRuleScores, tableLineCenters, estimateDeskew, findClockRun, type GrayImage, type ClockSpan } from '@shared/importTableGeometry.ts'

export type DetectedRow = { task: string; person: string; start: string; end: string; positionInCell?:number; sourceText?:string; excluded?:boolean; reviewNote?:string; explicitRole?:'lead'|'driver' }
type Cell = { x: number; y: number; w: number; h: number }

export function lineCenters(scores: number[], threshold: number): number[] {
  return tableLineCenters(scores,threshold)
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

export async function readScheduleImage(file:File,date:string,progress:(message:string)=>void,catalogNames:readonly string[]=[]):Promise<DetectedRow[]> {
  if(!date||file.size>15*1024*1024)throw new Error('יש לבחור תאריך ותמונה עד 15MB')
  const bitmap=await createImageBitmap(file)
  const canvas=document.createElement('canvas')
  const scale=Math.min(1,1800/Math.max(bitmap.width,bitmap.height))
  canvas.width=Math.round(bitmap.width*scale);canvas.height=Math.round(bitmap.height*scale)
  const ctx=canvas.getContext('2d')!
  ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);bitmap.close()
  const makeGray=():GrayImage=>{
    const {width,height}=canvas,pixels=ctx.getImageData(0,0,width,height).data
    const gray=new Uint8Array(width*height)
    for(let i=0;i<gray.length;i++)gray[i]=Math.round((pixels[i*4]+pixels[i*4+1]+pixels[i*4+2])/3)
    return {width,height,gray}
  }
  const angle=estimateDeskew(makeGray())
  if(angle){
    const previous=document.createElement('canvas')
    previous.width=canvas.width;previous.height=canvas.height
    previous.getContext('2d')!.drawImage(canvas,0,0)
    const rad=angle*Math.PI/180
    canvas.width=Math.ceil(previous.width*Math.cos(rad)+previous.height*Math.abs(Math.sin(rad)))
    canvas.height=Math.ceil(previous.height*Math.cos(rad)+previous.width*Math.abs(Math.sin(rad)))
    ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height)
    ctx.translate(canvas.width/2,canvas.height/2);ctx.rotate(-rad)
    ctx.drawImage(previous,-previous.width/2,-previous.height/2)
    ctx.setTransform(1,0,0,1,0,0)
  }
  const image=makeGray()
  const {width:w,height:h}=canvas
  const pixels=ctx.getImageData(0,0,w,h).data
  const dark=(x:number,y:number)=>{const i=(y*w+x)*4;return (pixels[i]+pixels[i+1]+pixels[i+2])/3<218}
  const fraction=(a:number,b:number,p:(n:number)=>boolean)=>{let n=0;for(let i=a;i<b;i++)if(p(i))n++;return n/Math.max(1,b-a)}
  let xs=lineCenters(axisRuleScores(image,'x'),0.40)
  if(xs.length<3)xs=lineCenters(Array.from({length:w},(_,x)=>fraction(0,h,y=>dark(x,y))),0.55)
  if(!xs.length)throw new Error('לא זוהו קווי טבלה')
  if(xs[0]>12)xs.unshift(0)
  if(xs.at(-1)!<w-13)xs.push(w-1)
  const cols=xs.slice(0,-1).map((x,i)=>({x,w:xs[i+1]-x})).filter(c=>c.w>30)
  if(cols.length<2||cols.length>16)throw new Error('לא זוהתה טבלה ברורה. יש לחתוך את התמונה לגבולות הטבלה או לייבא Excel.')
  const bounds=(c:{x:number;w:number})=>{
    let ys=lineCenters(axisRuleScores(image,'y',c.x+4,c.x+c.w-4),0.46)
    if(ys.length<2)ys=lineCenters(Array.from({length:h},(_,y)=>fraction(c.x+3,c.x+c.w-3,x=>dark(x,y))),0.75)
    if(!ys.length||ys[0]>10)ys.unshift(0)
    if(ys.at(-1)!<h-11)ys.push(h-1)
    return ys.filter((y,i)=>i===0||y-ys[i-1]>10)
  }
  const worker=await createWorker(['heb','eng'],1,{workerPath:'/ocr/worker.min.js',corePath:'/ocr/core',langPath:'/ocr/lang',cacheMethod:'none'})
  try {
    const read=async(c:Cell,line=false,numeric=false)=>{
      if(c.w<10||c.h<10)return ''
      const crop=document.createElement('canvas');crop.width=(c.w-6)*2;crop.height=(c.h-6)*2
      crop.getContext('2d')!.drawImage(canvas,c.x+3,c.y+3,c.w-6,c.h-6,0,0,crop.width,crop.height)
      await worker.setParameters({tessedit_pageseg_mode:line?PSM.SINGLE_LINE:PSM.SINGLE_BLOCK,tessedit_char_whitelist:numeric?'0123456789:.-–—− ':''})
      return (await worker.recognize(crop)).data.text.trim()
    }
    // Identify the time column from recognized clock ranges rather than assuming the direction.
    let timeCol=-1
    let timeBounds:number[]=[]
    let spans:ClockSpan[]=[]
    for(const ci of [...new Set([cols.length-1,cols.length-2,0,...cols.map((_,i)=>i).reverse()])]){
      const c=cols[ci],ys=bounds(c)
      if(ys.length<3||ys.length>40)continue
      const cells:{pair:[number,number]|undefined;y:number;bottom:number}[]=[]
      for(let k=1;k<ys.length-1;k++){
        const crop={x:c.x,y:ys[k],w:c.w,h:ys[k+1]-ys[k]}
        let pair=clockPair(await read(crop,true))
        if(!pair)pair=clockPair(await read(crop,true,true))
        cells.push({pair,y:ys[k],bottom:ys[k+1]})
      }
      const best=findClockRun(cells)
      const missing=best.filter(s=>s.inferred).length
      const priorMissing=spans.filter(s=>s.inferred).length
      if(best.length&&(!spans.length||missing<priorMissing||(missing===priorMissing&&best.length>spans.length))){
        timeCol=ci;spans=best
        const first=ys.indexOf(best[0].y),last=ys.indexOf(best.at(-1)!.bottom)
        timeBounds=ys.slice(Math.max(0,first-1),last+1)
        if(!missing)break
      }
    }
    // A partial clock run could silently omit historical rows; require the complete daily window.
    if(timeCol<0||spans.at(-1)!.end-spans[0].start!==1440)throw new Error('לא זוהו 24 שעות רצופות בטבלה. יש לנסות צילום ברור יותר או להזין שורות ידנית.')
    const out:DetectedRow[]=[]
    for(const [i,c] of [...cols.entries()].reverse()){
      if(i===timeCol)continue
      progress('מזהה עמודה '+(i+1)+' מתוך '+cols.length)
      const task=(await read({x:c.x,y:timeBounds[0],w:c.w,h:timeBounds[1]-timeBounds[0]})).replace(/\n/g,' ')
      const bottom=timeBounds.at(-1)!
      const ys=bounds(c).filter(y=>y>=timeBounds[1]-5&&y<=bottom+5)
      if(!ys.length||Math.abs(ys[0]-timeBounds[1])>8)ys.unshift(timeBounds[1])
      if(ys.at(-1)!<bottom-8)ys.push(bottom)
      for(let k=0;k<ys.length-1;k++){
        const covered=spans.filter(s=>s.y>=ys[k]-6&&s.bottom<=ys[k+1]+6)
        const raw=await read({x:c.x,y:ys[k],w:c.w,h:ys[k+1]-ys[k]})
        if(!raw){
          let ink=0,total=0
          for(let y=ys[k]+7;y<ys[k+1]-7;y+=2)for(let x=c.x+7;x<c.x+c.w-7;x+=2){
            const i=y*w+x,g=image.gray
            if(Math.max(g[i-3],g[i+3],g[i-w*3],g[i+w*3])-g[i]>=26)ink++
            total++
          }
          if(!total||ink/total<0.008)continue
        }
        const overlapping=spans.filter(s=>s.y<ys[k+1]-6&&s.bottom>ys[k]+6)
        if(!overlapping.length)continue
        const visualStart=overlapping[0].start,visualEnd=overlapping.at(-1)!.end
        const sections=catalogSections(raw||'טקסט לא זוהה',task,catalogNames)
        for(const section of sections){
        const parsed=parseCellText(section.text||section.heading||'טקסט לא זוהה')
        const override=parsed.clock?cellClockRange(parsed.clock,visualStart,visualEnd):null
        const range=override??{start:visualStart,end:visualEnd}
        for(const line of parsed.lines){
          out.push({task:section.task,person:line.person,sourceText:section.heading?section.heading+' · '+line.sourceText:line.sourceText,positionInCell:line.position,excluded:line.external,explicitRole:line.explicitRole,
            reviewNote:line.reviewNote??(section.heading?'משימה פרטנית — יש לאמת את השם ואת שעות העבודה מול הטקסט המקורי':!raw?'נראה שיש תוכן בתא שלא זוהה — יש לבדוק ידנית':overlapping.some(s=>s.inferred)?'שעת השורה הוסקה מהתאים הסמוכים — יש לאמת אותה מול המקור':covered.length!==overlapping.length?'גבולות התא אינם תואמים לשעות':parsed.clock&&!override?'השעות הכתובות בתא אינן תואמות — יש לבדוק ידנית':undefined),
            start:localDate(date,range.start),end:localDate(date,range.end)})
          if(out.length>400)throw new Error('זוהו יותר מ־400 שורות')
        }
        }
      }
    }
    if(!out.length)throw new Error('לא זוהו שמות בתמונה')
    return out
  } finally { await worker.terminate() }
}


