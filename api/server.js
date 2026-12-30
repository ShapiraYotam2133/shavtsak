import path from 'node:path';
import { createHash, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { MilitaryRanks } from './db/militaryRanks.ts';
import express from 'express';
import cors from 'cors';
import CONFIG from './config.js';
import { openConnection, shutdown } from './db/connect.ts';
import { sendError } from './globals.ts';
import { initializeDemoData } from './db/initializeDemoData.js';
import userRoutes from './routes/userRoutes.tsx';
import scheduleRoutes from './routes/scheduleRoutes.tsx';
import missionRoutes from './routes/missionRoutes.tsx';
import qualificationRoutes from './routes/qualificationRoutes.tsx';
import rankRoutes from './routes/rankRoutes.tsx';

// Create the express app
const app = express();

// Middleware
const accessPassword = process.env.APP_ACCESS_PASSWORD;
const accessUsername = process.env.APP_ACCESS_USERNAME || 'operator';
const digest = value => createHash('sha256').update(value).digest();
app.get('/health', (_req,res) => res.status(200).send('ok'));
app.use((req,res,next)=>{
  if(!accessPassword){
    if(CONFIG.isProduction && req.method==='POST' && ['/api/users/import','/api/users/statuses','/api/schedule/import'].includes(req.path))
      return sendError(res,403,'access_required','יש להגדיר סיסמת גישה לשרת לפני שימוש בייבוא');
    return next();
  }
  res.set('Cache-Control','no-store');
  const authorization=req.get('Authorization') || '';
  let supplied='';
  if(authorization.startsWith('Basic '))supplied=Buffer.from(authorization.slice(6),'base64').toString('utf8');
  if(!timingSafeEqual(digest(supplied),digest(accessUsername+':'+accessPassword))){
    res.set('WWW-Authenticate','Basic realm="Shavtsak", charset="UTF-8"');
    return res.status(401).send('Authentication required');
  }
  if(!['GET','HEAD','OPTIONS'].includes(req.method)){
    const origin=req.get('Origin');
    if(req.get('Sec-Fetch-Site')==='cross-site'||(origin&&new URL(origin).host!==req.get('host')))
      return sendError(res,403,'access_denied','בקשה ממקור לא מורשה');
  }
  return next();
});
if (!accessPassword) app.use(cors());
app.use(express.json());

// Serialize mutations in the single API process so scheduler runs and live edits cannot race.
let writeQueue = Promise.resolve();
app.use((req,res,next)=>{
  if(['GET','HEAD','OPTIONS'].includes(req.method))return next();
  const ready=writeQueue;
  let release;
  writeQueue=new Promise(resolve=>{release=resolve;});
  res.once('finish',()=>void ready.then(release));res.once('close',()=>{if(!res.headersSent)void ready.then(release);});
  void ready.then(()=>{if(!res.destroyed)next();else release();});
});

// Routes
app.use('/api/users', userRoutes);
app.use('/api/schedule', scheduleRoutes);
app.use('/api/missions', missionRoutes);
app.use('/api/qualifications', qualificationRoutes);
app.use('/api/ranks', rankRoutes);

// Production mode
if (CONFIG.isProduction) {
  app.use(express.static(CONFIG.clientDir));
  app.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      next();
      return;
    }
    // Missing scripts and OCR assets must return 404, not the HTML application shell.
    if (req.path.startsWith('/api/') || req.path.startsWith('/assets/') || req.path.startsWith('/ocr/')) {
      next();
      return;
    }
    res.sendFile(path.join(CONFIG.clientDir, 'index.html'), (error) => {
      if (error) next();
    });
  });
}

// Error handling
app.use((_req, res) => {
  sendError(res, 404, 'not_found', 'הנתיב לא נמצא');
});
app.use((error, _req, res, next) => {
  if (res.headersSent) {
    next(error);
    return;
  }
  if (error instanceof SyntaxError && error.status === 400) {
    sendError(res, 400, 'invalid_json', 'הבקשה אינה תקינה');
    return;
  }
  console.error(error instanceof Error ? error.stack : error);
  sendError(res, 500, 'internal_error', 'אירעה שגיאה. נסו שוב');
});

let server;
try {
  console.log(" -".repeat(10))
  console.log("Starting server...");

  // Check if MongoDB URI is set
  if (!CONFIG.mongodbUri) throw new Error('MONGODB_URI is not set');

  // Open MongoDB connection
  console.log("Connecting to MongoDB...");
  await openConnection(CONFIG.mongodbUri);
  console.log('Connected to MongoDB\n');

  // Optional, one-time seed of an empty test database. Never touches production data.
  await initializeDemoData();
  // Bootstrap the existing rank catalog only if it is empty; never seed people or missions.
  if (!(await MilitaryRanks.exists({}))) {
    const ranks = JSON.parse(await readFile(new URL('./db/seed/militaryRanks.json', import.meta.url),'utf8'));
    for (const {_id, ...rank} of ranks) await MilitaryRanks.updateOne({name:rank.name},{$setOnInsert:rank},{upsert:true});
  }

  // Start the HTTP server
  console.log("Starting HTTP server...");
  server = app.listen(CONFIG.port, () => {
    console.log(`Server is running on port ${CONFIG.port}`);
  });

  // Catch shutdown signals
  process.on('SIGINT', () => {
    void shutdown(server);
  });
  process.on('SIGTERM', () => {
    void shutdown(server);
  });

} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
