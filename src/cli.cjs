const fs = require("node:fs");
const path = require("node:path");
const {DatabaseSync} = require("node:sqlite");
const {parseArgs} = require("node:util");
const {triage, validateProfile} = require("./core.cjs");
const {suggestQuestions} = require("./ai.cjs");
const {renderCsv, renderHtml} = require("./report.cjs");
const readJson = p => JSON.parse(fs.readFileSync(p,"utf8"));
const fixtures=path.join(__dirname,"../fixtures");
async function main() {
  const {values:v} = parseArgs({options:{
    input:{type:"string",default:path.join(fixtures,"listings.json")},
    profile:{type:"string",default:path.join(fixtures,"profile.json")},
    db:{type:"string",default:"results/jobs.sqlite"},
    out:{type:"string",default:"results"},
    ai:{type:"boolean",default:false},
    help:{type:"boolean",default:false}
  }});
  if (v.help) { console.log("Usage: node src/cli.cjs [--input listings.json] [--profile profile.json] [--db jobs.sqlite] [--out results] [--ai]");return; }
  const input = readJson(v.input), profile=readJson(v.profile);
  validateProfile(profile);
  if (!Array.isArray(input)) throw new Error("listings input must be an array");
  if (v.ai && (!process.env.AI_ENDPOINT || !process.env.AI_MODEL)) throw new Error("--ai requires AI_ENDPOINT and AI_MODEL");
  fs.mkdirSync(path.dirname(v.db),{recursive:true}); fs.mkdirSync(v.out,{recursive:true});
  const db=new DatabaseSync(v.db);
  db.exec("PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS jobs (key TEXT PRIMARY KEY, payload TEXT NOT NULL)");
  let result, queue;
  try {
    db.exec("BEGIN IMMEDIATE");
    const keys=db.prepare("SELECT key FROM jobs").all().map(row=>row.key);
    result=triage(input,profile,keys);
    const insert=db.prepare("INSERT INTO jobs (key,payload) VALUES (?,?)");
    for (const row of result.rows.filter(r=>["fit","review","rejected"].includes(r.decision))) insert.run(row.key,JSON.stringify(row));
    db.exec("COMMIT");
    queue=db.prepare("SELECT payload FROM jobs ORDER BY key").all().map(row=>JSON.parse(row.payload)).filter(r=>["fit","review"].includes(r.decision));
  } catch (error) {
    if (db.isTransaction) db.exec("ROLLBACK");
    throw error;
  } finally { db.close(); }
  if (v.ai) {
    for (const entry of queue.filter(r=>r.decision==="review")) {
      try { entry.aiQuestions=await suggestQuestions(entry,{endpoint:process.env.AI_ENDPOINT,model:process.env.AI_MODEL,apiKey:process.env.AI_API_KEY}); }
      catch { entry.aiWarning="AI suggestion unavailable; human review required"; }
    }
  }
  const summary={mode:v.ai?"ai-opt-in":"deterministic-demo",counts:result.counts,rows:result.rows,reviewQueue:queue};
  fs.writeFileSync(path.join(v.out,"report.json"),JSON.stringify(summary,null,2)+"\n");
  fs.writeFileSync(path.join(v.out,"report.csv"),renderCsv(result.rows));
  fs.writeFileSync(path.join(v.out,"review-queue.json"),JSON.stringify(queue,null,2)+"\n");
  fs.writeFileSync(path.join(v.out,"report.html"),renderHtml(summary));
  console.log(JSON.stringify({counts:result.counts,queueSize:queue.length},null,2));
}
main().catch(e=>{console.error("Error: "+e.message);process.exitCode=1;});
