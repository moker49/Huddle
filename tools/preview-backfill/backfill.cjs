const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const [, , app, data, mode] = process.argv;
const sharp = require(path.join(app, 'push', 'node_modules', 'sharp'));
sharp.cache(false);
const pb = path.join(app, 'pocketbase.exe');
for (const file of [pb, path.join(app,'pb_hooks','previewTiers.js'), path.join(app,'pb_hooks','mediaCleanup.js')])
  fs.accessSync(file);

const eligible = "original <> '' AND bytes > 0 AND instant = '' AND detail = '' AND kind IN ('photo','video','remix')";
const db = new DatabaseSync(path.join(data,'data.db'), {readOnly:true});
const collection = db.prepare("SELECT id FROM _collections WHERE name='media'").get().id;
const counts = db.prepare('SELECT kind,count(*) AS n FROM media WHERE '+eligible+' GROUP BY kind').all();
const total = counts.reduce((n,row) => n + row.n,0);
if (mode !== '--apply' || !total) {
  console.log('Eligible uploads:',total, ...counts.map(r => r.kind+'='+r.n));
  db.close();
  process.exit(0);
}

async function prepare(row, work) {
  const {id,original,preview,kind} = row;
  const dir = path.join(data,'storage',collection,id);
  const source = path.join(dir,original);
  const bytes = fs.statSync(source).size;
  const baseBytes = bytes + (row.strokes ? fs.statSync(path.join(dir,row.strokes)).size : 0);
  const fit = {fit:'inside',withoutEnlargement:true};
  const decode = file => sharp(file).autoOrient().resize(1080,1080,fit).raw().toBuffer({resolveWithObject:true});
  let frame, fallback = kind === 'video';
  if (!fallback) {
    try { frame = await decode(source); }
    catch (error) {
      if (!preview) throw error;
      fallback = true;
    }
  }
  if (fallback) {
    if (!preview) throw Error('No saved poster');
    frame = await decode(path.join(dir,preview));
  }
  const {width,height,channels} = frame.info;
  const job = {id,original,preview,baseBytes,width,height};
  async function encode(size, budget, quality) {
    for (let i=0;i<8;i++) {
      const buffer = await sharp(frame.data,{raw:{width,height,channels}})
        .resize(size,size,fit).webp({quality}).toBuffer();
      if (buffer.length <= budget) return buffer;
      if (i === 0) quality -= 18;
      else size = Math.max(1,Math.floor(size*Math.min(.8,Math.sqrt(budget/buffer.length)*.92)));
    }
    throw Error('Cannot fit preview in byte budget');
  }
  job.instant = 'data:image/webp;base64,'+(await encode(80,2048,47)).toString('base64');
  const longest = Math.max(width,height,row.width,row.height);
  const reuse = !fallback && /\.(jpe?g|png)$/i.test(original) && bytes <= 180*1024 &&
    longest <= 1080 && Math.max(width,height) < 1080;
  if (!(reuse && longest <= 360 && bytes <= 20*1024)) {
    job.warm = id+'-warm.webp';
    fs.writeFileSync(path.join(work,job.warm),await encode(360,20*1024,76));
  }
  // A flattened canvas is already the display image, just as on new uploads.
  if (!reuse && longest > 360 && kind !== 'remix') {
    job.detail = id+'-detail.webp';
    fs.writeFileSync(path.join(work,job.detail),await encode(1080,180*1024,86));
  }
  return job;
}

async function run() {
  const select = db.prepare('SELECT id,kind,original,preview,strokes,width,height FROM media WHERE '+eligible+
    ' AND id > ? ORDER BY id LIMIT 32');
  let after = '', processed = 0, saved = 0;
  while (true) {
    const rows = select.all(after);
    if (!rows.length) break;
    after = rows.at(-1).id;
    const work = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'huddle-previews-'));
    try {
      const jobs = [];
      for (const row of rows) {
        try { jobs.push(await prepare(row,work)); }
        catch (error) { console.warn('Skipped',row.id,error.message); }
      }
      if (jobs.length) {
        fs.writeFileSync(path.join(work,'jobs.json'),JSON.stringify(jobs));
        execFileSync(pb,['import-previews','--dir='+data,'--hooksDir='+__dirname,
          '--migrationsDir='+path.join(app,'pb_migrations'),'--hooksWatch=false','--dev=false'],{
          stdio:'inherit',windowsHide:true,
          env:{...process.env,BACKFILL_WORK:work.replaceAll('\\','/'),BACKFILL_APP:app.replaceAll('\\','/')}
        });
        saved += Number(fs.readFileSync(path.join(work,'saved.txt'),'utf8'));
      }
      processed += rows.length;
      console.log(processed+'/'+total,'saved',saved,'skipped',processed-saved);
    } finally {
      fs.rmSync(work,{recursive:true,force:true,maxRetries:3});
    }
  }
}
run().finally(() => db.close()).catch(error => { console.error(error); process.exitCode = 1; });
