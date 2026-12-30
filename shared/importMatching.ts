export const normalizeImportText = (value:string) => value.normalize('NFKC').replace(/[\u0591-\u05BD\u05BF\u05C1-\u05C2\u05C4-\u05C5\u05C7\u200E\u200F"'״׳]/g,'').replace(/\s+/g,' ').trim();

// OCR may interchange periods, quotation marks and gershayim in Hebrew task abbreviations.
// Keep this separate from person matching and preserve all ordinary word boundaries.
export function normalizeTaskName(value:string):string {
  return normalizeImportText(value.normalize('NFKC')
    .replace(/(?<=[א-ת])\s*[."״׳'‘’“”]\s*(?=[א-ת])/gu,'')
    .replace(/(?<=[א-ת])\.(?=\s|$)/gu,''));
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

