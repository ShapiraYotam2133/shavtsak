export const normalizeImportText = (value:string) => value.normalize('NFKC').replace(/[\u0591-\u05BD\u05BF\u05C1-\u05C2\u05C4-\u05C5\u05C7\u200E\u200F"'״׳]/g,'').replace(/\s+/g,' ').trim();

// OCR may interchange periods, quotation marks and gershayim in Hebrew task abbreviations.
// Keep this separate from person matching and preserve all ordinary word boundaries.
export function normalizeTaskName(value:string):string {
  const key=normalizeImportText(value.normalize('NFKC')
    .replace(/(?<=[א-ת])\s*[."״׳'‘’“”]\s*(?=[א-ת])/gu,'')
    .replace(/(?<=[א-ת])\.(?=\s|$)/gu,''));
  // Command roles are distinct from the underlying task, but their grammatical and layout variants are equivalent.
  return key.replace(/^מפקד(?:ת)?[\s:–—-]+(.+)$/u,'מפקד $1')
    .replace(/^(.+?)\s*[-–—:(]\s*מפקד(?:ת)?\s*\)?$/u,'מפקד $1');
}

export function commandBase(name:string):string|undefined {
  const key=normalizeTaskName(name);
  return key.startsWith('מפקד ')?key.slice('מפקד '.length):undefined;
}

export function importedTaskName(source:string,position:number|undefined,explicitRole:string|undefined,names:readonly string[]):string {
  if(explicitRole==='lead'&&!commandBase(source))return 'מפקד '+normalizeTaskName(source);
  return orderedTaskName(source,position,names);
}


export function personCandidates<T extends {name:string}>(people:readonly T[], source:string):T[] {
  const key=normalizeImportText(source);
  if(!key)return [];
  if(key.includes(' '))return people.filter(person=>normalizeImportText(person.name)===key);
  // Match only a literal first name; partial and ambiguous identities are never guessed.
  // A literal surname can also be used, provided the resulting candidates are unique.
  return people.filter(person=>{const parts=normalizeImportText(person.name).split(' ');return parts[0]===key||parts.at(-1)===key});
}

/** Position is supplied only by the image reader, never by structured row imports. */
export function orderedTaskName(source:string,position:number|undefined,names:readonly string[]):string {
  if(position===undefined)return source;
  const key=normalizeTaskName(source);
  const catalog=[...new Set(names.map(normalizeTaskName))];
  const paired=catalog.filter(name=>name&&!name.startsWith('מפקד ')&&catalog.includes('מפקד '+name));
  const exact=paired.filter(name=>name===key);
  if(catalog.includes(key)&&!exact.length)return source;
  const matches=exact.length?exact:paired.filter(name=>key.startsWith(name+' '));
  if(matches.length!==1)return source;
  return position===0?'מפקד '+matches[0]:matches[0];
}


// Match generic catalog column headings, including harmless trailing descriptions.
// Multiple equally plausible labels remain unresolved.
export function catalogHeading(source:string,names:readonly string[]):string|undefined {
  const key=normalizeTaskName(source).replace(/\s*[:–—-]+\s*$/,'');
  const pairs=[...new Set(names)].map(name=>({name,key:normalizeTaskName(name)}))
    .filter(entry=>entry.key&&(key===entry.key||key.startsWith(entry.key+' ')||key.startsWith(entry.key+':')||key.startsWith(entry.key+'-')));
  if(!pairs.length)return;
  const length=Math.max(...pairs.map(entry=>entry.key.length));
  const matches=pairs.filter(entry=>entry.key.length===length);
  return matches.length===1?matches[0].name:undefined;
}

export function catalogSections(raw:string,column:string,names:readonly string[]):{task:string;text:string;heading?:string}[] {
  const result:{task:string;text:string;heading?:string}[]=[];
  if(catalogHeading(column,names))return [{task:catalogHeading(column,names)!,text:raw}];
  let section:{task:string;text:string;heading?:string}={task:column,text:''};
  for(const line of raw.split(/\r?\n/).map(s=>s.trim()).filter(Boolean)){
    const task=catalogHeading(line,names);
    if(task){
      if(section.text||section.heading)result.push(section);
      section={task,text:'',heading:line};
    }else section.text+=(section.text?'\n':'')+line;
  }
  if(section.text||section.heading)result.push(section);
  return result;
}
