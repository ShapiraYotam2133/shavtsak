export type GrayImage={width:number;height:number;gray:Uint8Array};
export type Axis='x'|'y';
export type ClockSpan={start:number;end:number;y:number;bottom:number;inferred?:boolean};

export function tableLineCenters(scores:readonly number[],threshold:number):number[]{
  const result:number[]=[];
  for(let i=0;i<scores.length;i++){
    if(scores[i]<threshold)continue;
    const first=i;
    while(i+1<scores.length&&scores[i+1]>=threshold)i++;
    result.push(Math.round((first+i)/2));
  }
  return result;
}

// Local contrast distinguishes a thin rule from a solid coloured header or grey photograph.
export function axisRuleScores(image:GrayImage,axis:Axis,from=0,to=axis==='x'?image.height:image.width):number[]{
  const {width,height,gray}=image;
  const length=axis==='x'?width:height;
  const across=axis==='x'?height:width;
  const a=Math.max(0,Math.floor(from)),b=Math.min(across,Math.ceil(to));
  const pixel=(p:number,q:number)=>axis==='x'?gray[q*width+p]:gray[p*width+q];
  return Array.from({length},(_,p)=>{
    let count=0;
    for(let q=a;q<b;q++){
      const center=pixel(p,q);
      const left=p>=4?pixel(p-4,q):255,right=p+4<length?pixel(p+4,q):255;
      if(Math.min(left,right)-center>=13)count++;
    }
    return count/Math.max(1,b-a);
  });
}

// Find a small deskew angle from the concentration of horizontal contrast edges.
// Refuse a weak estimate, since arbitrary rotations can worsen a clean screenshot.
export function estimateDeskew(image:GrayImage):number{
  const {width,height,gray}=image,points:[number,number][]=[];
  for(let y=4;y<height-4;y+=2)for(let x=4;x<width-4;x+=5){
    const center=gray[y*width+x];
    if(Math.min(gray[(y-3)*width+x],gray[(y+3)*width+x])-center>=24)points.push([x,y]);
  }
  if(points.length<100)return 0;
  const score=(angle:number)=>{
    const bins=new Uint32Array(height+Math.ceil(width*.18)+8),offset=Math.ceil(width*.09)+4;
    const slope=Math.tan(angle*Math.PI/180);
    for(const [x,y] of points){const i=Math.round(y-slope*x)+offset;if(i>=0&&i<bins.length)bins[i]++;}
    return bins.reduce((sum,n)=>sum+n*n,0);
  };
  const baseline=score(0);let best=baseline,angle=0;
  for(let a=-4;a<=4;a+=.25){if(a===0)continue;const s=score(a);if(s>best){best=s;angle=a;}}
  return best>baseline*1.12?angle:0;
}

export function findClockRun(cells:readonly {pair:[number,number]|undefined;y:number;bottom:number}[]):ClockSpan[]{
  let best:ClockSpan[]=[];
  for(let first=0;first<cells.length;first++){
    const initial=cells[first].pair;if(!initial)continue;
    const output:ClockSpan[]=[];
    let end=-1;
    for(let i=first;i<cells.length;i++){
      const row=cells[i];
      if(!row.pair){
        // Recover only a single interior unreadable row between two readable cells.
        const next=cells[i+1]?.pair;
        if(end<0||!next||i===first||output.some(s=>s.inferred))break;
        let boundary=next[0];while(boundary<end)boundary+=1440;
        if(boundary<=end||boundary-end>=1440)break;
        output.push({start:end,end:boundary,y:row.y,bottom:row.bottom,inferred:true});end=boundary;continue;
      }
      let [start,finish]=row.pair;
      while(start<end)start+=1440;
      if(end>=0&&start!==end)break;
      finish+=Math.floor(start/1440)*1440;
      if(finish<=start)finish+=1440;
      if(output.length&&finish-output[0].start>1440)break;
      output.push({start,end:finish,y:row.y,bottom:row.bottom});end=finish;
      if(end-output[0].start===1440){
        const inferred=output.filter(s=>s.inferred).length;
        const bestInferred=best.filter(s=>s.inferred).length;
        if(!best.length||inferred<bestInferred||(inferred===bestInferred&&output.length>best.length))best=[...output];
        break;
      }
    }
  }
  return best;
}
