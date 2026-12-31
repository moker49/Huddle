// Loaded only by the standalone CLI. PocketBase manages protected files and old poster removal.
$app.rootCmd.addCommand(new Command({
  use: "import-previews",
  run() {
    const app = $os.getenv("BACKFILL_APP");
    const work = $os.getenv("BACKFILL_WORK");
    const tiers = require(app+"/pb_hooks/previewTiers.js");
    const storage = require(app+"/pb_hooks/mediaCleanup.js");
    const jobs = JSON.parse(toString($os.readFile(work+"/jobs.json")));
    let used = storage.usage($app);
    let saved = 0;
    for (const job of jobs) {
      const record = $app.findRecordById("media",job.id);
      if (record.getString("instant") || record.getString("detail") ||
          record.getString("original") !== job.original || record.getString("preview") !== job.preview)
        throw Error("Media changed during import: "+job.id);
      const file = name => name ? $filesystem.fileFromPath(work+"/"+name) : null;
      record.set("preview","");
      const bytes = job.baseBytes + tiers.attach(record,job.instant,file(job.warm),file(job.detail));
      const delta = bytes - record.getInt("bytes");
      if (delta > 0 && used + delta > storage.limit) {
        console.log("Skipped for storage limit: "+job.id);
        continue;
      }
      record.set("bytes",bytes);
      if (!record.getInt("width")) record.set("width",job.width);
      if (!record.getInt("height")) record.set("height",job.height);
      $app.save(record);
      used += delta;
      saved++;
    }
    $os.writeFile(work+"/saved.txt",String(saved),384);
  }
}));
