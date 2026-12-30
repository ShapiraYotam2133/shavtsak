export type CellLine = { sourceText:string; person:string; position:number; external:boolean; explicitRole?:'lead'|'driver'; reviewNote?:string };

// Standalone time ranges inside merged cells take precedence over their visual extent.
export function explicitCellClock(line:string):[number,number]|null {
  const m=/^\s*(\d{1,2})(?::(\d{2}))?\s*[-–—−]\s*(\d{1,2})(?::(\d{2}))?\s*$/.exec(line);
  if(!m)return null;
  const h1=Number(m[1]),m1=Number(m[2]??0),h2=Number(m[3]),m2=Number(m[4]??0);
  if(h1>23||h2>23||m1>59||m2>59)return null;
  return [h1*60+m1,h2*60+m2];
}

export function cellClockRange(pair:[number,number],visualStart:number,visualEnd:number):{start:number;end:number}|null {
  let start=Math.floor(visualStart/1440)*1440+pair[0];
  if(start<visualStart)start+=1440;
  if(start>=visualEnd)return null;
  let end=Math.floor(start/1440)*1440+pair[1];
  if(end<=start)end+=1440;
  return {start,end};
}

const lineDriver=/(?:^|[\s\-–—])נהג(?:ת)?[\s\-–—]*קו(?:$|[\s\-–—])/;
const lead=/^מפקד(?:ת)?\s*[-–—:]\s*/;
const driver=/^נהג(?:ת)?\s*[-–—:]\s*/;
const externalPrefix=/^נהג(?:ת)?[\s\-–—]*קו\s*[-–—:]?\s*/;
const externalSuffix=/\s*[-–—:]\s*נהג(?:ת)?[\s\-–—]*קו\s*$/;

export function parseCellText(raw:string):{clock:[number,number]|null;lines:CellLine[]} {
  const text=raw.split(/\r?\n/).map(line=>line.trim()).filter(Boolean);
  const clock=text.length?explicitCellClock(text[0]):null;
  if(clock)text.shift();
  const splitPeriod=text.some(line=>/^(?:מאתמול|היום|מחר)\s*[:.-]?\s*$/.test(line));
  const lines:CellLine[]=[];
  let position=0;
  for(let i=0;i<text.length;i++){
    let sourceText=text[i];
    if(/^מפקד(?:ת)?\s*[-–—:]?$/.test(sourceText)&&i+1<text.length)sourceText+=' - '+text[++i];
    const external=lineDriver.test(sourceText);
    if(external){
      const person=sourceText.replace(externalPrefix,'').replace(externalSuffix,'').trim();
      lines.push({sourceText,person:person===sourceText&&!person.match(/\s/)?'':person,position,external:true,explicitRole:'driver'});
      continue;
    }
    const explicitRole=lead.test(sourceText)?'lead':driver.test(sourceText)?'driver':undefined;
    const person=sourceText.replace(lead,'').replace(driver,'').trim();
    // Keep free text visible for review; never invent a person or silently remove unknown text.
    const reviewNote=splitPeriod?'התא כולל כמה תקופות — יש לבדוק תאריך ושעות לכל שורה':explicitRole==='driver'?'יש לבחור תפקיד מתאים לנהיגה':/\d|^\*|[:]|^(?:מאתמול|היום|מחר)\s*$/.test(person)?'טקסט או שעות בתוך התא — יש לבדוק ידנית':undefined;
    lines.push({sourceText,person,position:/\d|^\*|[:]|^(?:מאתמול|היום|מחר)\s*$/.test(person)&&!explicitRole?position:position++,external:false,explicitRole,reviewNote});
  }
  return {clock,lines};
}
