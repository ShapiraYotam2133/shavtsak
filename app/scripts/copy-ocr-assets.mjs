import { mkdir, copyFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
const out = resolve('public/ocr');
await mkdir(out+'/core',{recursive:true});
await mkdir(out+'/lang',{recursive:true});
await copyFile('node_modules/tesseract.js/dist/worker.min.js',out+'/worker.min.js');
for(const name of await readdir('node_modules/tesseract.js-core')){
  if(name.endsWith('.wasm')||name.endsWith('.wasm.js'))await copyFile('node_modules/tesseract.js-core/'+name,out+'/core/'+name);
}
for(const lang of ['heb','eng'])await copyFile('node_modules/@tesseract.js-data/'+lang+'/4.0.0_best_int/'+lang+'.traineddata.gz',out+'/lang/'+lang+'.traineddata.gz');
