// Minimal local stdio JSON-RPC adapter for preview-only MCP tooling.
// No account access, network, persistent writes or applications.
const readline=require("node:readline");
const {triage}=require("./core.cjs");
const inputSchema={
  type:"object",properties:{
    listings:{type:"array",items:{type:"object"}},
    profile:{type:"object"},
    priorKeys:{type:"array",items:{type:"string"}}
  },required:["listings","profile"],additionalProperties:false
};
function respond(request) {
  const {id,method,params}=request;
  if (id===undefined) return null;
  const ok=result=>({jsonrpc:"2.0",id,result});
  const err=(code,message)=>({jsonrpc:"2.0",id,error:{code,message}});
  if (request.jsonrpc!=="2.0"||typeof method!=="string") return err(-32600,"Invalid request");
  if (method==="initialize") return ok({protocolVersion:"2025-03-26",capabilities:{tools:{}},serverInfo:{name:"ai-job-hunter",version:"0.1.0"}});
  if (method==="ping") return ok({});
  if (method==="tools/list") return ok({tools:[{name:"triage_jobs",description:"Preview structured job triage; returns reasons and a human review queue. Does not verify jobs or submit applications.",inputSchema,annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false}}]});
  if (method==="tools/call") {
    if (params?.name!=="triage_jobs") return err(-32602,"Unknown tool");
    try {
      const args=params.arguments;
      if (!args || (args.priorKeys!==undefined&&(!Array.isArray(args.priorKeys)||args.priorKeys.some(k=>typeof k!=="string")))) throw new Error("priorKeys must be an array of strings");
      return ok({content:[{type:"text",text:JSON.stringify(triage(args.listings,args.profile,args.priorKeys))}]});
    } catch(e) { return ok({isError:true,content:[{type:"text",text:e.message}]}); }
  }
  return err(-32601,"Method not found");
}
const rl=readline.createInterface({input:process.stdin,crlfDelay:Infinity});
rl.on("line",line=>{
  if (!line.trim()) return;
  let request;
  try { request=JSON.parse(line); } catch { process.stdout.write(JSON.stringify({jsonrpc:"2.0",id:null,error:{code:-32700,message:"Parse error"}})+"\n");return; }
  const reply=respond(request||{});
  if(reply) process.stdout.write(JSON.stringify(reply)+"\n");
});
