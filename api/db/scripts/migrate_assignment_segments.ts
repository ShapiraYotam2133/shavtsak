// Run on a backup/test database first. No assignment is deleted.
import 'dotenv/config';
import mongoose from 'mongoose';
import { Assignments } from '../assignments.ts';
if(!process.env.MONGODB_URI)throw new Error('MONGODB_URI is required');
const apply=process.argv.includes('--apply');
mongoose.set('autoIndex',false);
await mongoose.connect(process.env.MONGODB_URI);
try{
  const indexes=await Assignments.collection.indexes();
  const old=indexes.filter(i=>i.unique&&i.name&&(
    ['day','jobId','memberId'].every(k=>i.key[k]===1)&&Object.keys(i.key).length===3 ||
    i.key.jobId===1&&i.key.memberId===1&&Object.keys(i.key).length===2 ||
    i.name==='assignment_segment_unique'));
  console.log({apply,oldIndexes:old.map(i=>i.name),legacyRows:await Assignments.countDocuments({cancelled:{$exists:false}})});
  if(apply){
    await Assignments.updateMany({cancelled:{$exists:false}},{$set:{cancelled:false}});
    await Assignments.collection.createIndex({jobId:1,day:1,memberId:1,segmentKey:1},{unique:true,name:'assignment_segment_active_unique',partialFilterExpression:{cancelled:false}});
    for(const i of old)await Assignments.collection.dropIndex(i.name!);
    console.log('Migration complete. Original rows retained.');
  }else console.log('Dry run only. Add --apply after taking a backup.');
}finally{await mongoose.disconnect()}
