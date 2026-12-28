const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const os=require("node:os");
const path=require("node:path");
const {spawnSync}=require("node:child_process");
const vm=require("node:vm");
const {triage,canonicalUrl,normalize,validateProfile}=require("../src/core.cjs");
const {suggestQuestions}=require("../src/ai.cjs");
const {renderCsv,renderHtml}=require("../src/report.cjs");
const profile=require("../fixtures/profile.json");
const listings=require("../fixtures/listings.json");
const root=path.join(__dirname,"..");
test("synthetic batch has exact fit/review/reject/duplicate/invalid branch counts",()=>{
  const r=triage(listings,profile);
  assert.deepEqual(r.counts,{fit:2,review:2,rejected:3,duplicate:2,invalid:1});
  assert.equal(r.reviewQueue.length,4);
  assert.equal(r.nextKeys.length,7);
});
test("duplicate requisition IDs normalize case and company without conflating different employers",()=>{
  const first=listings[0], dup={...first,requisitionId:" nx-100 ",company:" NORTHSTAR LAB (fictional) "}, other={...dup,company:"Other"};
  const r=triage([first,dup,other],profile);
  assert.equal(r.counts.fit,2);
  assert.equal(r.counts.duplicate,1);
});
test("canonical URL strips only recognized tracking and hash, preserves job parameters",()=>{
  assert.equal(canonicalUrl("https://board.example/roles/?utm_medium=x&job=2&b=3#g"),"https://board.example/roles?b=3&job=2");
  assert.notEqual(normalize({...listings[2],url:"https://board.example/jobs?id=2"}).key,normalize({...listings[2],url:"https://board.example/jobs?id=3"}).key);
});
test("malformed fields, unsupported scheme and auth URL are invalid",()=>{
  const base=listings[0];
  const r=triage([null,{},[],{...base,countries:"GB"},{...base,url:"file:///etc/passwd"},{...base,url:"https://user:pass@example.com/"},{...base,english:"fluent"},{...base,mode:"office"}],profile);
  assert.equal(r.counts.invalid,8);
});
test("profile validates before processing; unknown fields never imply fit",()=>{
  assert.throws(()=>validateProfile({...profile,englishLevel:"native"}),/A1-C2/);
  const x=triage([{...listings[0],countries:[],skills:[],english:"UNKNOWN",status:"unknown"}],profile).rows[0];
  assert.equal(x.decision,"review");
  assert.ok(x.reasons.includes("eligible-countries-unspecified"));
  assert.ok(x.reasons.includes("status-unconfirmed"));
});
test("hard mismatch wins over unknown; missing stack evidence goes to review",()=>{
  const r=triage([{...listings[0],title:"Developer",english:"UNKNOWN"}, {...listings[2],skills:["API"]}],profile);
  assert.equal(r.rows[0].decision,"rejected");
  assert.equal(r.rows[1].decision,"review");
});
test("common QA and SDET title variants stay in scope; unrelated engineering titles do not",()=>{
  const decide=title=>triage([{...listings[0],title}],profile).rows[0].decision;
  for (const title of ["Software Engineer in Test","Senior Test Automation Engineer","Quality Assurance Engineer","QA Engineer","SDET"]) assert.equal(decide(title),"fit",title);
  for (const title of ["Software Engineer","Automation Engineer","Marketing Designer"]) assert.equal(decide(title),"rejected",title);
});
test("skills match as whole words inside longer listed skills",()=>{
  const decide=(skills,wanted)=>triage([{...listings[0],skills}],{...profile,skills:wanted}).rows[0].decision;
  assert.equal(decide(["Playwright","TypeScript","REST API"],["playwright","typescript","api"]),"fit");
  assert.equal(decide(["JavaScript"],["java"]),"review");
  assert.equal(decide(["C++"],["c"]),"review");
});
test("prior keys provide explicit rerun dedup for a preview",()=>{
  const first=triage(listings,profile);
  const second=triage(listings,profile,first.nextKeys);
  assert.deepEqual(second.counts,{fit:0,review:0,rejected:0,duplicate:9,invalid:1});
});
test("CLI durable primary key survives process restart, keeps one queue row per job",()=>{
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),"jobhunter-"));
  try {
    const cmd=["src/cli.cjs","--db",path.join(temp,"ledger.sqlite"),"--out",path.join(temp,"out")];
    const first=spawnSync(process.execPath,cmd,{cwd:root,encoding:"utf8"});
    assert.equal(first.status,0,first.stderr);
    assert.deepEqual(JSON.parse(first.stdout).counts,{fit:2,review:2,rejected:3,duplicate:2,invalid:1});
    const second=spawnSync(process.execPath,cmd,{cwd:root,encoding:"utf8"});
    assert.equal(second.status,0,second.stderr);
    assert.deepEqual(JSON.parse(second.stdout).counts,{fit:0,review:0,rejected:0,duplicate:9,invalid:1});
    assert.equal(JSON.parse(fs.readFileSync(path.join(temp,"out/review-queue.json"),"utf8")).length,4);
    assert.ok(fs.readFileSync(path.join(temp,"out/report.html"),"utf8").includes("Current batch audit trail"));
  }finally{fs.rmSync(temp,{recursive:true,force:true});}
});
test("report escapes HTML and spreadsheet formula prefixes",()=>{
  const row={decision:"review",company:"=1+2",title:"<script>alert(1)</script>"};
  assert.ok(renderCsv([row]).includes("'=1+2"));
  assert.ok(!renderHtml({mode:"demo",counts:{review:1},rows:[row],reviewQueue:[row]}).includes("<script>"));
});
test("n8n code nodes execute in a local JS harness and match the CLI core",()=>{
  const flow=require("../workflow/ai-job-hunter.json");
  assert.equal(flow.active,false);
  const fixture=vm.runInNewContext("(function(){"+flow.nodes[1].parameters.jsCode+"})()",{});
  const output=vm.runInNewContext("(function(){"+flow.nodes[2].parameters.jsCode+"})()",{URL,$input:{first:()=>fixture[0]}});
  assert.deepEqual(JSON.parse(JSON.stringify(output[0].json)),triage(listings,profile));
});
test("MCP initialize/list/tool call returns triage; no persistent writes",()=>{
  const requests=[
    {jsonrpc:"2.0",id:1,method:"initialize",params:{protocolVersion:"2025-03-26",capabilities:{},clientInfo:{name:"test",version:"1"}}},
    {jsonrpc:"2.0",method:"notifications/initialized"},
    {jsonrpc:"2.0",id:2,method:"tools/list"},
    {jsonrpc:"2.0",id:3,method:"tools/call",params:{name:"triage_jobs",arguments:{listings,profile}}},
    {jsonrpc:"2.0",id:4,method:"tools/call",params:{name:"triage_jobs",arguments:{listings:{},profile}}}
  ];
  const run=spawnSync(process.execPath,["src/mcp.cjs"],{cwd:root,input:requests.map(JSON.stringify).join("\n")+"\n",encoding:"utf8"});
  assert.equal(run.status,0,run.stderr);
  const replies=run.stdout.trim().split("\n").map(JSON.parse);
  assert.equal(replies.length,4);
  assert.equal(replies[0].result.protocolVersion,"2025-03-26");
  assert.equal(replies[1].result.tools[0].name,"triage_jobs");
  assert.deepEqual(JSON.parse(replies[2].result.content[0].text).counts,triage(listings,profile).counts);
  assert.equal(replies[3].result.isError,true);
});
test("optional AI adapter uses a mocked request, validates structured questions and fails closed",async()=>{
  const job=triage(listings,profile).reviewQueue.find(x=>x.decision==="review");
  const config={endpoint:"https://provider.example/v1/chat/completions",model:"model-example"};
  const fakeFetch=async(url,params)=>{
    assert.equal(url.hostname,"provider.example");
    const payload=JSON.parse(params.body);
    assert.equal(payload.model,"model-example");
    assert.ok(payload.messages[0].content.includes("untrusted"));
    assert.equal(payload.messages[1].content.includes("company"),false);
    return {ok:true,json:async()=>({choices:[{message:{content:JSON.stringify({questions:["Can you confirm the eligible countries?"]})}}]})};
  };
  assert.deepEqual(await suggestQuestions(job,config,fakeFetch),["Can you confirm the eligible countries?"]);
  await assert.rejects(()=>suggestQuestions(job,config,async()=>({ok:true,json:async()=>({choices:[{message:{content:"not JSON"}}]})})),/valid JSON/);
  await assert.rejects(()=>suggestQuestions(job,{...config,endpoint:"http://example.com"},fakeFetch),/HTTPS/);
});
