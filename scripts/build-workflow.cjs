const fs=require("node:fs");
const path=require("node:path");
const root=path.join(__dirname,"..");
const fixture=JSON.parse(fs.readFileSync(path.join(root,"fixtures/listings.json"),"utf8"));
const profile=JSON.parse(fs.readFileSync(path.join(root,"fixtures/profile.json"),"utf8"));
const core=fs.readFileSync(path.join(root,"src/core.cjs"),"utf8").replace(/\nmodule\.exports\s*=.*;\s*$/,"");
const node=(id,name,type,typeVersion,position,parameters)=>({id,name,type,typeVersion,position,parameters});
const nodes=[
 node("d9b40a0a-5e10-45bb-ae67-b0b69d6af117","Manual Trigger","n8n-nodes-base.manualTrigger",1,[0,0],{}),
 node("b9604d32-adf8-45d7-87f2-4cffc9c1e770","Synthetic input","n8n-nodes-base.code",2,[240,0],{jsCode:"return [{json:"+JSON.stringify({listings:fixture,profile,priorKeys:[]})+"}];"}),
 node("b48eba3a-98eb-4bc8-9034-dbb8c52cb033","Triage preview","n8n-nodes-base.code",2,[480,0],{jsCode:'const URL = typeof globalThis.URL === "function" ? globalThis.URL : require("url").URL;\n'+core+"\nconst batch=$input.first().json;\nreturn [{json:triage(batch.listings,batch.profile,batch.priorKeys||[])}];"})
];
const connections={};
for(let i=0;i<nodes.length-1;i++)connections[nodes[i].name]={main:[[{node:nodes[i+1].name,type:"main",index:0}]]};
const workflow={id:"jobHunterDemo01",name:"AI Job Hunter — synthetic preview",active:false,nodes,connections,settings:{executionOrder:"v1"},pinData:{}};
fs.writeFileSync(path.join(root,"workflow/ai-job-hunter.json"),JSON.stringify(workflow,null,2)+"\n");
