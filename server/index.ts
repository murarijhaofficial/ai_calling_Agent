import 'dotenv/config';
import express from 'express';
import {createServer} from 'node:http';
import {randomUUID,timingSafeEqual} from 'node:crypto';
import {WebSocketServer,WebSocket} from 'ws';
import twilio from 'twilio';
import {z} from 'zod';
import {Store,type Agent,type Contact,type Call} from './store';
import {connectGemini} from './gemini';
import {dial,inboundAudio,outboundAudio,streamEvent,twiml,type Provider} from './telephony';
const token=process.env.ADMIN_TOKEN||'';
if(token.length<32||token.startsWith('replace-'))throw new Error('Set a unique ADMIN_TOKEN of at least 32 characters in .env');
const origin=process.env.APP_ORIGIN||'http://localhost:3000',base=(process.env.PUBLIC_BASE_URL||'').replace(/\/$/,'');
const phoneEnabled=process.env.ENABLE_PHONE_CALLS==='true';
const store=new Store(process.env.DATABASE_URL,process.env.DATA_FILE||'.data/store.json');await store.init();
const app=express();app.disable('x-powered-by');app.use(express.json({limit:'128kb'}),express.urlencoded({extended:false,limit:'32kb'}));
app.use((req,res,next)=>{if(req.headers.origin===origin){res.set('Access-Control-Allow-Origin',origin);res.set('Vary','Origin');res.set('Access-Control-Allow-Headers','Authorization, Content-Type');res.set('Access-Control-Allow-Methods','GET,POST,OPTIONS');}if(req.method==='OPTIONS'){res.sendStatus(req.headers.origin===origin?204:403);return;}next();});
const equal=(a:string,b:string)=>!!b&&Buffer.byteLength(a)===Buffer.byteLength(b)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
app.get('/health',(_req,res)=>res.json({ok:true}));
app.use('/api',(req,res,next)=>{if(!equal(req.headers.authorization||'','Bearer '+token)){res.status(401).json({error:'Unauthorized'});return;}next();});
const agentSchema=z.object({id:z.string().max(100).optional(),name:z.string().min(1).max(100),company:z.string().min(1).max(150),voice:z.string().regex(/^[A-Za-z]{2,30}$/),language:z.string().max(100),model:z.string().max(120),greeting:z.string().min(1).max(1000),instructions:z.string().max(12000),knowledge:z.string().max(24000)});
const contactSchema=z.object({id:z.string().optional(),name:z.string().min(1).max(150),phone:z.string().regex(/^\+[1-9]\d{7,14}$/),consent:z.boolean(),notes:z.string().max(2000)});
app.get('/api/state',async(_req,res)=>res.json({agents:await store.list('agents'),contacts:await store.list('contacts'),calls:await store.list('calls'),configured:!!process.env.GEMINI_API_KEY,phoneEnabled,model:process.env.GEMINI_MODEL||'gemini-live-1',storage:process.env.DATABASE_URL?'Neon/PostgreSQL':'Local file'}));
app.post('/api/agents',async(req,res)=>{const x=agentSchema.parse(req.body);res.json(await store.put('agents',{...x,id:x.id||randomUUID()}));});
app.post('/api/contacts',async(req,res)=>{const x=contactSchema.parse(req.body);const found=(await store.list<Contact>('contacts')).find(c=>c.phone===x.phone&&c.id!==x.id);if(found){res.status(409).json({error:'Phone already exists'});return;}res.json(await store.put('contacts',{...x,id:x.id||randomUUID()}));});
const tickets=new Map<string,{agent:Agent,expires:number}>();let active=0;
app.post('/api/ticket',async(req,res)=>{if(!process.env.GEMINI_API_KEY){res.status(503).json({error:'Configure GEMINI_API_KEY in backend .env'});return;}const agent=await store.get<Agent>('agents',String(req.body.agentId));if(!agent){res.sendStatus(404);return;}for(const [k,t] of tickets)if(t.expires<Date.now())tickets.delete(k);if(tickets.size>=30){res.sendStatus(429);return;}const ticket=randomUUID();tickets.set(ticket,{agent,expires:Date.now()+30000});res.json({ticket});});
let lastDial=0;
app.post('/api/dial',async(req,res)=>{const input=z.object({agentId:z.string(),contactId:z.string(),provider:z.enum(['twilio','exotel']),confirm:z.literal(true)}).parse(req.body);if(!phoneEnabled||!process.env.GEMINI_API_KEY){res.status(403).json({error:'Phone calls disabled or Gemini key missing'});return;}const contact=await store.get<Contact>('contacts',input.contactId),agent=await store.get<Agent>('agents',input.agentId);if(!contact?.consent||!agent){res.status(400).json({error:'A consented contact and agent are required'});return;}if(Date.now()-lastDial<10000){res.status(429).json({error:'Wait before another call'});return;}lastDial=Date.now();const call:Call={id:randomUUID(),agentId:agent.id,provider:input.provider,direction:'outbound',phone:contact.phone,status:'requesting',startedAt:new Date().toISOString(),transcript:[]};await store.put('calls',call);try{const sid=await dial(input.provider,contact.phone,call.id);const current=await store.get<Call>('calls',call.id)||call;res.json(await store.put('calls',{...current,providerId:sid,status:current.status==='requesting'?'submitted':current.status}));}catch(e){await store.put('calls',{...call,status:'request_failed',error:(e as Error).message});throw e;}});
function validTwilio(req:express.Request){const secret=process.env.TWILIO_AUTH_TOKEN;return !!secret&&!!base&&twilio.validateRequest(secret,req.header('x-twilio-signature')||'',base+req.originalUrl,req.body);}
app.post('/hooks/twilio/voice',(req,res)=>{if(!phoneEnabled||!validTwilio(req)){res.sendStatus(403);return;}res.type('text/xml').send(twiml(base));});
app.post('/hooks/twilio/status',async(req,res)=>{if(!phoneEnabled||!validTwilio(req)){res.sendStatus(403);return;}const call=(await store.list<Call>('calls')).find(c=>c.providerId===req.body.CallSid);if(call&&['busy','failed','no-answer','canceled','completed'].includes(req.body.CallStatus)&&!['completed','failed'].includes(call.status))await store.put('calls',{...call,status:req.body.CallStatus,endedAt:new Date().toISOString()});res.sendStatus(204);});
app.post('/hooks/exotel/status',async(req,res)=>{if(!phoneEnabled||!equal(String(req.query.secret||''),process.env.EXOTEL_STREAM_SECRET||'')||(process.env.EXOTEL_STREAM_SECRET||'').length<32){res.sendStatus(403);return;}const call=await store.get<Call>('calls',String(req.query.callId||''));if(call?.provider==='exotel'&&(!call.providerId||call.providerId===req.body.CallSid)&&['completed','failed','busy','no-answer'].includes(req.body.Status))await store.put('calls',{...call,providerId:req.body.CallSid,status:req.body.Status,endedAt:new Date().toISOString()});res.sendStatus(200);});
app.use((err:unknown,_req:express.Request,res:express.Response,_next:express.NextFunction)=>{const msg=err instanceof z.ZodError?'Invalid request: '+err.issues.map(i=>i.path.join('.')).join(', '):err instanceof Error?err.message:'Unexpected error';res.status(err instanceof z.ZodError?400:500).json({error:msg.slice(0,300)});});
const server=createServer(app),wss=new WebSocketServer({noServer:true,maxPayload:128*1024});
server.on('upgrade',(req,socket,head)=>{const url=new URL(req.url||'/','http://localhost');const path=url.pathname;const reject=()=>{socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');socket.destroy();};if(active>=8){reject();return;}
 if(path==='/live'){const key=url.searchParams.get('ticket')||'',t=tickets.get(key);if(!t||t.expires<Date.now()||req.headers.origin!==origin){reject();return;}tickets.delete(key);wss.handleUpgrade(req,socket,head,ws=>void run(ws,t.agent,'browser'));return;}
 if(!phoneEnabled){reject();return;}if(path==='/media/twilio'){const secret=process.env.TWILIO_AUTH_TOKEN;const sig=String(req.headers['x-twilio-signature']||'');const signed=!!secret&&!!base&&(twilio.validateRequest(secret,sig,base+path,{})||twilio.validateRequest(secret,sig,base.replace('https:','wss:')+path,{}));if(!signed){reject();return;}}
 else if(path==='/media/exotel'){if(!equal(url.searchParams.get('secret')||'',process.env.EXOTEL_STREAM_SECRET||'')||(process.env.EXOTEL_STREAM_SECRET||'').length<32){reject();return;}}else{reject();return;}
 const provider=path.endsWith('twilio')?'twilio':'exotel';wss.handleUpgrade(req,socket,head,ws=>void phoneSocket(ws,provider,url.searchParams.get('callId')||undefined));
});
async function phoneSocket(ws:WebSocket,provider:Provider,requested?:string){let started=false;const timer=setTimeout(()=>ws.close(1008,'No start event'),10000);ws.on('close',()=>clearTimeout(timer));ws.on('error',()=>ws.close());ws.on('message',async function first(raw){try{const m=JSON.parse(raw.toString());if(started||m.event!=='start')return;started=true;clearTimeout(timer);ws.off('message',first);const id=requested||m.start?.customParameters?.callId||m.start?.custom_parameters?.callId;const previous=id?await store.get<Call>('calls',id):undefined;if(id&&(!previous||previous.provider!==provider)){ws.close(1008,'Invalid call');return;}const agent=await store.get<Agent>('agents',previous?.agentId||process.env.PHONE_AGENT_ID||'khushii');if(!agent){ws.close(1008,'No agent');return;}const rate=provider==='twilio'?8000:Number(m.start?.media_format?.sample_rate||8000);if(![8000,16000,24000].includes(rate)){ws.close(1008,'Unsupported rate');return;}await run(ws,agent,provider,{streamId:String(m.start?.streamSid||m.streamSid||m.start?.stream_sid||m.stream_sid||''),rate,previous,providerId:m.start?.callSid||m.start?.call_sid,phone:m.start?.from});}catch{ws.close(1011,'Stream initialization failed');}});}
async function run(ws:WebSocket,agent:Agent,provider:'browser'|Provider,phone?:{streamId:string;rate:number;previous?:Call;providerId?:string;phone?:string}){
 if(ws.readyState!==WebSocket.OPEN)return;active++;let ended=false,ready=false;const call:Call={...(phone?.previous||{id:randomUUID(),agentId:agent.id,provider,direction:provider==='browser'?'test':'inbound',startedAt:new Date().toISOString(),transcript:[]}),status:'connecting',providerId:phone?.providerId||phone?.previous?.providerId,phone:phone?.previous?.phone||phone?.phone};let live:ReturnType<typeof connectGemini>|undefined;let timer:ReturnType<typeof setTimeout>;let pending=Buffer.alloc(0);
 const send=(v:unknown)=>{if(ws.readyState===WebSocket.OPEN&&ws.bufferedAmount<1024*1024)ws.send(JSON.stringify(v));};
 const finish=async(status:string,error?:string)=>{if(ended)return;ended=true;active--;clearTimeout(timer);live?.close();call.status=provider!=='browser'&&status==='completed'?'session_ended':status;call.endedAt=new Date().toISOString();if(error)call.error=error;try{const saved=await store.get<Call>('calls',call.id);if(saved&&['completed','busy','no-answer','canceled'].includes(saved.status)){call.status=saved.status;call.endedAt=saved.endedAt;}await store.put('calls',{...call,providerId:call.providerId||saved?.providerId});}catch(e){console.error('Call persistence failed',e instanceof Error?e.name:'error');}if(ws.readyState===WebSocket.OPEN)ws.close(1000);};
 ws.on('close',()=>void finish(ready?'completed':'failed'));ws.on('error',()=>void finish('failed','Client socket error'));timer=setTimeout(()=>void finish('completed'),Math.min(900,Math.max(15,Number(process.env.MAX_SESSION_SECONDS||300)))*1000);
 ws.on('message',(raw,isBinary)=>{
  if(ended)return;
  try{
   if(provider==='browser'&&isBinary){
    const pcm=Buffer.from(raw as Buffer);
    if(pcm.length>0&&pcm.length<=64000&&pcm.length%2===0)live?.audio(pcm);
    return;
   }
   const m=JSON.parse(raw.toString());
   if(m.type==='stop'||m.event==='stop'){
    void finish(provider==='browser'&&!ready?'canceled':'completed');
    return;
   }
   if(phone&&provider!=='browser'&&m.event==='media'&&typeof m.media?.payload==='string'){
    live?.audio(inboundAudio(provider,Buffer.from(m.media.payload,'base64'),phone.rate));
   }
  }catch{
   void finish('failed','Invalid media frame');
  }
 });
 try{await store.put('calls',call);if(ended)return;live=connectGemini(agent,{ready:()=>{if(ended)return;ready=true;call.status='connected';void store.put('calls',call).catch(()=>{});if(provider==='browser')send({type:'ready',callId:call.id});},audio:data=>{if(provider==='browser')send({type:'audio',data:data.toString('base64')});else if(phone){const audio=outboundAudio(provider,data,phone.rate);if(provider==='exotel'){pending=Buffer.concat([pending,audio]);const frame=phone.rate/50*2;const count=Math.floor(pending.length/frame)*frame;if(count){send(streamEvent(provider,phone.streamId,'media',pending.subarray(0,count)));pending=pending.subarray(count);}}else send(streamEvent(provider,phone.streamId,'media',audio));}},transcript:(role,text)=>{if(call.transcript.length<2000)call.transcript.push({role,text:text.slice(0,4000)});if(provider==='browser')send({type:'transcript',role,text});},interrupt:()=>{pending=Buffer.alloc(0);if(provider==='browser')send({type:'interrupt'});else if(phone)send(streamEvent(provider,phone.streamId,'clear'));},turn:()=>{if(provider==='exotel'&&phone&&pending.length){const frame=Buffer.alloc(phone.rate/50*2);pending.copy(frame);send(streamEvent(provider,phone.streamId,'media',frame));pending=Buffer.alloc(0);}},error:msg=>{if(provider==='browser')send({type:'error',message:msg});void finish('failed',msg);},closed:()=>void finish(ready?'completed':'failed')});
 }catch(e){const msg=(e as Error).message;send({type:'error',message:msg});void finish('failed',msg);}
}
server.listen(Number(process.env.PORT||8080),'0.0.0.0',()=>console.log('Voice backend ready'));
