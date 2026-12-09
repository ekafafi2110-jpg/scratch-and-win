import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
const id='11111111-1111-4111-8111-111111111111';
const roleState={role:'manager',revoked:false}; let calls=[];
const mock=createServer(async(req,res)=>{
 const path=new URL(req.url,'http://fixture').pathname;
 calls.push(path); await sleep(30);
 res.setHeader('content-type','application/json');
 let data;
 if(path==='/auth/v1/user') data={id,aud:'authenticated',role:'authenticated',app_metadata:{},user_metadata:{}};
 else if(path.endsWith('/scr02_auth_context')) data=roleState.revoked?[]:[{user_id:id,session_id:id,role:roleState.role,must_change_password:false,can_issue:false,can_redeem:false}];
 else if(path.endsWith('/profiles')) data=[];
 else {res.statusCode=404;data={message:'unexpected fixture path: '+path};}
 res.end(JSON.stringify(data));
});
await new Promise(resolve=>mock.listen(3551,'127.0.0.1',resolve));
const app=spawn(process.execPath,['node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','--port','3552'],{env:{...process.env,SCRATCH_SUPABASE_URL:'http://127.0.0.1:3551',SCRATCH_SUPABASE_PUBLISHABLE_KEY:'fixture-test',SCRATCH_SUPABASE_SECRET_KEY:'fixture-test',SCRATCH_APP_ORIGIN:'http://127.0.0.1:3552'},stdio:'inherit'});
const b64=(o)=>Buffer.from(JSON.stringify(o)).toString('base64url');
const exp=Math.floor(Date.now()/1000)+3600;
const access_token=b64({alg:'HS256',typ:'JWT'})+'.'+b64({exp,sub:id,session_id:id})+'.fixture';
const cookie='scratch-and-win-auth=base64-'+b64({access_token,refresh_token:'fixture',expires_at:exp,user:{id}});
async function visit(path,c=cookie){
 calls=[]; const t=performance.now();
 const r=await fetch('http://127.0.0.1:3552'+path,{headers:c?{cookie:c}:{},redirect:'manual',signal:AbortSignal.timeout(8000)});
 const body=await r.text(); const ms=Math.round(performance.now()-t);
 return {status:r.status,location:r.headers.get('location'),ms,body,auth:calls.filter(x=>x==='/auth/v1/user').length,permissions:calls.filter(x=>x.endsWith('/scr02_auth_context')).length,reads:calls.filter(x=>x.endsWith('/profiles')).length};
}
try{
 for(let n=0;n<40;n++){try {await visit('/login','');break;}catch(e){if(n===39)throw e;await sleep(250);}}
 const result=[];
 for(let n=0;n<8;n++){const {body,...r}=await visit('/manager/staff');assert.equal(r.status,200,body.slice(0,500)); assert.ok(body.includes('إدارة الموظفين'));assert.equal(r.reads,1); assert.equal(r.auth,2); assert.equal(r.permissions,2); result.push(r);}
 const issue=await visit('/manager/issue');assert.equal(issue.status,200);
 for(const test of ['anonymous','employee','revoked','restored']){
  roleState.role=test==='employee'?'employee':'manager';roleState.revoked=test==='revoked';
  const r=await visit('/manager/staff',test==='anonymous'?'':cookie);
  if(test==='restored'){assert.equal(r.status,200);assert.equal(r.reads,1);}
  else {assert.equal(r.status,307);assert.ok(r.location.endsWith(test==='employee'?'/employee':'/login'));assert.equal(r.reads,0);}
 }
 const api=await visit('/api/staff'); assert.equal(api.status,200); assert.equal(api.auth,1); assert.equal(api.permissions,1);
 roleState.role='employee'; const denied=await visit('/api/staff'); assert.equal(denied.status,403); assert.equal(denied.reads,0);
 console.log(JSON.stringify({samples:result,issue:{auth:issue.auth,permissions:issue.permissions,ms:issue.ms}})); 
}finally{app.kill();mock.close();}
