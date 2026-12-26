'use client';
import {useState,useEffect,useRef} from 'react';
import {AudioLines,LayoutDashboard,Bot,Mic,Phone,Users,History,Settings,Plus,RefreshCw,LogOut,ArrowUpRight,PhoneOff,Database,Menu,ShieldCheck} from 'lucide-react';
import type {Agent,Contact,Call} from '../server/store';
const api=process.env.NEXT_PUBLIC_API_URL||'http://localhost:8080';
type State={agents:Agent[];contacts:Contact[];calls:Call[];configured:boolean;phoneEnabled:boolean;model:string;storage:string};
const nav=[['Overview',LayoutDashboard],['Agents',Bot],['Voice playground',Mic],['Contacts',Users],['Phone calls',Phone],['Call history',History],['Settings',Settings]] as const;
const blank:Agent={id:'',name:'',company:'',voice:'Kore',language:'English',model:'',greeting:'Hello, I am an AI assistant. How can I help?',instructions:'Identify yourself as AI. Be concise and truthful.',knowledge:''};
const empty:Contact={id:'',name:'',phone:'',consent:false,notes:''};
function bytes(b64:string){return Uint8Array.from(atob(b64),c=>c.charCodeAt(0));}
export default function Home(){
 const [token,setToken]=useState(''),[input,setInput]=useState(''),[state,setState]=useState<State|null>(null),[page,setPage]=useState('Overview'),[err,setErr]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false),[agent,setAgent]=useState<Agent>(blank),[contact,setContact]=useState<Contact>(empty),[agentId,setAgentId]=useState(''),[contactId,setContactId]=useState(''),[provider,setProvider]=useState('twilio'),[confirm,setConfirm]=useState(false),[status,setStatus]=useState('Idle'),[transcript,setTranscript]=useState<{role:string;text:string}[]>([]),[detail,setDetail]=useState<Call|null>(null),[mobile,setMobile]=useState(false);
 const conn=useRef<WebSocket|null>(null),ctx=useRef<AudioContext|null>(null),stream=useRef<MediaStream|null>(null),worklet=useRef<AudioWorkletNode|null>(null),sources=useRef(new Set<AudioBufferSourceNode>()),cursor=useRef(0),generation=useRef(0);
 async function request<T>(path:string,body?:unknown,key=token):Promise<T>{const res=await fetch(api+'/api/'+path,{method:body===undefined?'GET':'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});const data=await res.json().catch(()=>({error:'HTTP '+res.status}));if(!res.ok)throw new Error(data.error||'Request failed');return data;}
 async function refresh(key=token, preserveError=false){
  if(sessionStorage.getItem('voxa-token')!==key)return;
  try{
   const data=await request<State>('state',undefined,key);
   if(sessionStorage.getItem('voxa-token')!==key)return;
   setState(data);
   setAgentId(id=>data.agents.some(a=>a.id===id)?id:data.agents[0]?.id||'');
   setAgent(a=>a.id?a:data.agents[0]||blank);
   setDetail(call=>call?data.calls.find(c=>c.id===call.id)||null:null);
   if(!preserveError)setErr('');
  }catch(e){
   if(!preserveError&&sessionStorage.getItem('voxa-token')===key)setErr((e as Error).message);
  }
 }
 useEffect(()=>{const saved=sessionStorage.getItem('voxa-token');if(saved){setToken(saved);void refresh(saved);}},[]);
 function clearAudio(){for(const src of sources.current){try{src.stop();}catch{}}sources.current.clear();cursor.current=ctx.current?.currentTime||0;}
 const endTimer=useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
 function releaseAudio(){
  stream.current?.getTracks().forEach(track=>track.stop());
  stream.current=null;
  if(worklet.current){
   worklet.current.port.onmessage=null;
   worklet.current.disconnect();
   worklet.current=null;
  }
  clearAudio();
  void ctx.current?.close().catch(()=>{});
  ctx.current=null;
 }
 function stop(){
  generation.current++;
  clearTimeout(endTimer.current);
  endTimer.current=undefined;
  const ws=conn.current;
  conn.current=null;
  ws?.close();
  releaseAudio();
  setStatus('Idle');
 }
 function endSession(){
  const ws=conn.current;
  if(ws?.readyState!==WebSocket.OPEN){
   stop();
   return;
  }
  releaseAudio();
  setStatus('Ending');
  endTimer.current=setTimeout(()=>{
   setErr('Timed out waiting for the voice session to close. Refresh call history to check its status.');
   stop();
  },10000);
  ws.send(JSON.stringify({type:'stop'}));
 }
 useEffect(()=>()=>{stop();},[]);
 function play(data:string){const c=ctx.current;if(!c)return;const raw=bytes(data);if(!raw.length||raw.length%2)return;const view=new DataView(raw.buffer),buffer=c.createBuffer(1,raw.length/2,24000),samples=buffer.getChannelData(0);for(let i=0;i<samples.length;i++)samples[i]=view.getInt16(i*2,true)/32768;const source=c.createBufferSource();source.buffer=buffer;source.connect(c.destination);if(cursor.current<c.currentTime)cursor.current=c.currentTime+.035;if(cursor.current-c.currentTime>15)clearAudio();source.start(cursor.current);cursor.current+=buffer.duration;sources.current.add(source);source.onended=()=>sources.current.delete(source);}
 async function start(){
  setErr('');
  setTranscript([]);
  setStatus('Connecting');
  const run=++generation.current;
  try{
   if(!navigator.mediaDevices?.getUserMedia)throw new Error('Microphone requires HTTPS or localhost');
   const c=new AudioContext();
   ctx.current=c;
   await c.resume();
   if(run!==generation.current)return;
   const mic=await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,echoCancellation:true,noiseSuppression:true,autoGainControl:true}});
   if(run!==generation.current){
    mic.getTracks().forEach(track=>track.stop());
    return;
   }
   stream.current=mic;
   await c.audioWorklet.addModule('/mic-worklet.js');
   if(run!==generation.current)return;
   const node=new AudioWorkletNode(c,'mic-capture');
   worklet.current=node;
   const gain=c.createGain();
   gain.gain.value=0;
   c.createMediaStreamSource(mic).connect(node);
   node.connect(gain).connect(c.destination);
   const {ticket}=await request<{ticket:string}>('ticket',{agentId});
   if(run!==generation.current)return;
   const ws=new WebSocket(api.replace(/^http/,'ws').replace(/\/$/,'')+'/live?ticket='+encodeURIComponent(ticket));
   conn.current=ws;
   let ready=false;
   let failed=false;
   node.port.onmessage=e=>{
    if(ready&&ws.readyState===WebSocket.OPEN&&ws.bufferedAmount<256000)ws.send(e.data);
   };
   ws.onmessage=e=>{
    if(run!==generation.current||endTimer.current!==undefined)return;
    try{
     const msg=JSON.parse(e.data);
     if(msg.type==='ready'){ready=true;setStatus('Live');}
     if(msg.type==='audio')play(msg.data);
     if(msg.type==='interrupt')clearAudio();
     if(msg.type==='transcript')setTranscript(prev=>{
      const last=prev.at(-1);
      const entry={role:msg.role,text:msg.text};
      return last&&last.role===msg.role?[...prev.slice(0,-1),{...entry,text:last.text+entry.text}]:[...prev,entry];
     });
     if(msg.type==='error'){
      failed=true;
      setErr(msg.message);
      releaseAudio();
     }
    }catch{
     setErr('Invalid voice event');
     stop();
    }
   };
   ws.onerror=()=>{
    if(run===generation.current&&!failed){
     failed=true;
     setErr('Voice connection failed');
     releaseAudio();
    }
   };
   ws.onclose=event=>{
    if(run!==generation.current)return;
    if(!failed&&endTimer.current===undefined&&(!ready||!event.wasClean)){
     setErr(ready?'Voice connection was interrupted':'Voice session closed before it became ready');
    }
    stop();
    void refresh(token,true);
   };
  }catch(e){
   if(run===generation.current){setErr((e as Error).message);stop();}
  }
 }
 async function action(fn:()=>Promise<void>){setBusy(true);setErr('');setNotice('');try{await fn();}catch(e){setErr((e as Error).message);}finally{setBusy(false);}}
 const logout=()=>{
  stop();
  sessionStorage.removeItem('voxa-token');
  setToken('');
  setInput('');
  setState(null);
  setDetail(null);
  setTranscript([]);
  setContact(empty);
  setContactId('');
  setConfirm(false);
  setErr('');
  setNotice('');
  setPage('Overview');
  setMobile(false);
 };
 if(!state)return <main className="min-h-screen flex items-center justify-center p-5"><div className="panel w-full max-w-md !p-8"><div className="flex items-center gap-3 mb-7"><div className="bg-indigo-600 text-white rounded-xl p-3"><AudioLines/></div><h1 className="text-2xl font-bold">Voxa</h1></div><h2 className="text-xl font-bold">Voice workspace</h2><p className="muted text-sm mt-2 mb-5">Enter the administrator token from your backend environment.</p><form className="grid gap-4" onSubmit={e=>{e.preventDefault();void action(async()=>{const data=await request<State>('state',undefined,input);sessionStorage.setItem('voxa-token',input);setToken(input);setState(data);setAgent(data.agents[0]||blank);setAgentId(data.agents[0]?.id||'');});}}><label>Administrator token<input type="password" autoComplete="off" value={input} onChange={e=>setInput(e.target.value)} required/></label>{err&&<p role="alert" className="text-red-700 text-sm">{err}</p>}<button className="btn primary" disabled={busy}>Connect workspace <ArrowUpRight size={16}/></button></form><p className="muted text-xs mt-5">API endpoint: {api}</p></div></main>;
 const agentSelect=<select value={agentId} onChange={e=>setAgentId(e.target.value)} disabled={status!=='Idle'}>{state.agents.map(a=><option key={a.id} value={a.id}>{a.name} · {a.company}</option>)}</select>;
 const table=<div className="overflow-x-auto"><table><thead><tr><th>Agent</th><th>Channel</th><th>Status</th><th>Started</th><th></th></tr></thead><tbody>{[...state.calls].sort((a,b)=>b.startedAt.localeCompare(a.startedAt)).map(c=><tr key={c.id}><td>{state.agents.find(a=>a.id===c.agentId)?.name||c.agentId}</td><td>{c.provider}</td><td><span className="tag">{c.status}</span></td><td>{new Date(c.startedAt).toLocaleString()}</td><td><button className="btn" onClick={()=>{setDetail(c);setPage('Call history');}}>View</button></td></tr>)}</tbody></table>{!state.calls.length&&<p className="muted py-8 text-center text-sm">No calls yet. Start a voice test to create a session.</p>}</div>;
 return <div className="min-h-screen flex"><aside className={(mobile?'flex ':'hidden ')+'md:flex fixed md:sticky top-0 h-screen z-20 w-60 shrink-0 bg-[#161e36] text-white flex-col p-5'}><div className="flex gap-3 items-center px-2 py-4 mb-7"><div className="bg-indigo-500 p-2 rounded-xl"><AudioLines size={25}/></div><div><p className="font-bold text-xl">Voxa</p><p className="text-xs text-slate-400">Voice workspace</p></div></div><nav className="grid gap-1">{nav.map(([n,I])=><button key={n} className={'nav '+(page===n?'sel':'')} onClick={()=>{setPage(n);setMobile(false);setNotice('');}}><I size={18}/>{n}</button>)}</nav><div className="mt-auto"><div className="text-xs text-slate-400 px-2 py-4 flex items-center gap-2"><ShieldCheck size={16}/> Private workspace</div><button className="nav" onClick={logout}><LogOut size={18}/> Sign out</button></div></aside><main className="min-w-0 flex-1"><header className="h-[70px] bg-white border-b border-slate-200 flex items-center justify-between px-5 md:px-9"><div className="flex items-center gap-3"><button className="md:hidden btn" onClick={()=>setMobile(!mobile)}><Menu size={18}/></button><span className="text-sm muted">Workspace / {page}</span></div><div className="flex gap-2 items-center"><span className="tag hidden sm:flex">{state.configured?'Gemini key configured':'Gemini setup needed'}</span><button className="btn" onClick={()=>void refresh()} aria-label="Refresh"><RefreshCw size={16}/></button></div></header><div className="p-5 md:p-9 max-w-[1440px] mx-auto"><div className="mb-7"><h1 className="text-3xl font-bold tracking-tight">{page}</h1><p className="muted text-sm mt-2">{({Overview:'Manage your voice assistants and monitor real session activity.',Agents:'Configure agent behavior, voice and business knowledge.','Voice playground':'Talk with Gemini using your microphone.',Contacts:'Manage people and their permission to receive calls.','Phone calls':'Place individual, consented phone calls using your connected provider.','Call history':'Review actual call records and available transcripts.',Settings:'Review your backend configuration.'} as Record<string,string>)[page]}</p></div>{err&&<div role="alert" className="mb-4 p-3 rounded-lg bg-red-50 text-red-800 text-sm">{err}</div>}{notice&&<div className="mb-4 p-3 rounded-lg bg-emerald-50 text-emerald-800 text-sm">{notice}</div>}
 {page==='Overview'&&<><div className="grid grid-cols-2 xl:grid-cols-4 gap-4 mb-6">{[['Agents',state.agents.length,Bot],['Contacts',state.contacts.length,Users],['Recorded sessions',state.calls.length,History],['Completed sessions',state.calls.filter(c=>c.status==='completed').length,Phone]] .map(([title,value,Icon])=>{const I=Icon as typeof Bot;return <div className="panel" key={String(title)}><I size={20} className="text-indigo-600"/><p className="muted text-sm mt-4">{String(title)}</p><p className="text-3xl font-bold mt-2">{String(value)}</p></div>;})}</div><div className="panel !bg-[#252d50] !text-white mb-6 flex flex-wrap items-center justify-between gap-5"><div><h2 className="text-xl font-semibold">Launch your first voice session</h2><p className="text-sm text-slate-300 mt-2">Test a saved agent in real time before connecting your phone provider.</p></div><button className="btn primary" onClick={()=>setPage('Voice playground')}><Mic size={17}/> Open playground</button></div><div className="panel"><h2 className="font-bold text-lg mb-4">Session activity</h2>{table}</div></>}
 {page==='Agents'&&<div className="grid lg:grid-cols-[260px_1fr] gap-5"><div className="panel !p-3"><button className="btn primary w-full" onClick={()=>setAgent({...blank})}><Plus size={16}/> New agent</button><div className="grid gap-2 mt-3">{state.agents.map(a=><button className={'text-left p-3 rounded-lg border '+(agent.id===a.id?'border-indigo-300 bg-indigo-50':'border-transparent')} key={a.id} onClick={()=>setAgent(a)}><p className="font-semibold">{a.name}</p><p className="text-xs muted">{a.company}</p></button>)}</div></div><form className="panel grid gap-5" onSubmit={e=>{e.preventDefault();void action(async()=>{const saved=await request<Agent>('agents',agent);setAgent(saved);setAgentId(saved.id);await refresh();setNotice('Agent saved');});}}><h2 className="font-bold text-lg">Agent configuration</h2><div className="grid sm:grid-cols-2 gap-4">{(['name','company','voice','language','model'] as const).map(k=><label key={k}>{({name:'Agent name',company:'Company',voice:'Gemini voice',language:'Preferred language',model:'Model override (optional)'})[k]}{k==='language'?<select value={agent[k]} onChange={e=>setAgent({...agent,[k]:e.target.value})}>{['English','Hindi','Hinglish','Gujarati','Multilingual'].map(v=><option key={v}>{v}</option>)}</select>:<input required={k!=='model'} placeholder={k==='model'?state.model:''} value={agent[k]} onChange={e=>setAgent({...agent,[k]:e.target.value})}/>}</label>)}</div>{(['greeting','instructions','knowledge'] as const).map(k=><label key={k}>{({greeting:'Opening greeting',instructions:'System instructions',knowledge:'Business knowledge & FAQs'})[k]}<textarea value={agent[k]} onChange={e=>setAgent({...agent,[k]:e.target.value})}/></label>)}<div><button className="btn primary" disabled={busy}>Save agent</button></div></form></div>}
 {page==='Voice playground'&&<div className="grid lg:grid-cols-2 gap-5"><div className="panel flex flex-col items-center"><label className="w-full">Select agent{agentSelect}</label><div className="py-14"><div className="orb"><AudioLines size={50}/></div></div><div className={'wave '+(status==='Live'?'active':'')}>{[14,25,41,55,33,49,62,40,22,45,30,16].map((h,i)=><i key={i} style={{height:h,animationDelay:i*.07+'s'}}/>)}</div><p className="font-bold mt-3">{status}</p><p className="muted text-xs text-center mt-2 mb-5">Talk to Gemini directly through your microphone. Session transcripts are saved.</p>{!state.configured&&<p className="mb-4 max-w-sm rounded-lg bg-amber-50 p-3 text-sm text-amber-950">
  <a className="font-semibold underline" href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer">Get a Gemini API key</a>, set <code>GEMINI_API_KEY</code> in the backend <code>.env</code>, then restart the backend and refresh this page.
 </p>}{status==='Idle'?<button className="btn primary" disabled={!agentId||!state.configured} onClick={()=>void start()}><Mic size={17}/> Start voice test</button>:<button className="btn danger" disabled={status==='Ending'} onClick={endSession}><PhoneOff size={17}/> End session</button>}</div><div className="panel"><h2 className="font-bold mb-4">Live transcript</h2><div className="min-h-52 max-h-[550px] overflow-y-auto grid gap-3 content-start">{transcript.length?transcript.map((t,i)=><div key={i} className={'rounded-xl p-3 text-sm '+(t.role==='assistant'?'bg-indigo-50':'bg-slate-100')}><div className="text-xs font-bold muted mb-1">{t.role}</div>{t.text}</div>):<p className="muted text-sm">Transcript appears when Gemini returns speech transcription.</p>}</div></div></div>}
 {page==='Contacts'&&<div className="grid lg:grid-cols-[1fr_350px] gap-5"><div className="panel overflow-x-auto"><table><thead><tr><th>Name</th><th>Phone</th><th>Consent</th><th></th></tr></thead><tbody>{state.contacts.map(c=><tr key={c.id}><td>{c.name}</td><td>{c.phone}</td><td>{c.consent?'Granted':'No'}</td><td><button className="btn" onClick={()=>setContact(c)}>Edit</button></td></tr>)}</tbody></table>{!state.contacts.length&&<p className="muted text-sm mt-4">No contacts added.</p>}</div><form className="panel grid gap-4" onSubmit={e=>{e.preventDefault();void action(async()=>{await request('contacts',contact);setContact(empty);await refresh();setNotice('Contact saved');});}}><h2 className="font-bold">{contact.id?'Edit contact':'New contact'}</h2><label>Name<input required value={contact.name} onChange={e=>setContact({...contact,name:e.target.value})}/></label><label>Phone (E.164)<input required placeholder="+919876543210" value={contact.phone} onChange={e=>setContact({...contact,phone:e.target.value})}/></label><label>Consent notes<textarea value={contact.notes} onChange={e=>setContact({...contact,notes:e.target.value})}/></label><label className="!flex items-center"><input className="!w-auto" type="checkbox" checked={contact.consent} onChange={e=>setContact({...contact,consent:e.target.checked})}/> Contact has agreed to receive calls</label><button className="btn primary" disabled={busy}>Save contact</button><button type="button" className="btn" onClick={()=>setContact(empty)}>Clear</button></form></div>}
 {page==='Phone calls'&&<form className="panel max-w-2xl grid gap-5" onSubmit={e=>{e.preventDefault();void action(async()=>{await request('dial',{agentId,contactId,provider,confirm});setConfirm(false);await refresh();setNotice('Call request accepted by provider; consult history and provider dashboard for outcome.');});}}><span className="tag w-fit">{state.phoneEnabled?'Phone calling enabled':'Phone calling disabled'}</span>{!state.phoneEnabled&&<p className="muted text-sm">Calling real phone numbers requires a configured Twilio or Exotel connection in this version. For microphone calls with Gemini, open the <button type="button" className="font-semibold text-indigo-700 underline" onClick={()=>setPage('Voice playground')}>Voice playground</button>.</p>}<label>Agent{agentSelect}</label><label>Provider<select value={provider} onChange={e=>setProvider(e.target.value)}><option value="twilio">Twilio</option><option value="exotel">Exotel</option></select></label><label>Consented contact<select value={contactId} onChange={e=>setContactId(e.target.value)}><option value="">Select contact</option>{state.contacts.filter(c=>c.consent).map(c=><option key={c.id} value={c.id}>{c.name} · {c.phone}</option>)}</select></label><label className="!flex items-start"><input type="checkbox" className="!w-auto mt-1" checked={confirm} onChange={e=>setConfirm(e.target.checked)}/> I confirm permission and approve this one real, potentially billable call.</label><button className="btn primary" disabled={!state.phoneEnabled||!state.configured||!confirm||!contactId||busy}><Phone size={18}/> Place call</button></form>}
 {page==='Call history'&&<div className="grid gap-5"><div className="panel">{table}</div>{detail&&<div className="panel"><h2 className="font-bold">Session details</h2><p className="muted text-sm my-3">{detail.id} · {detail.status}{detail.endedAt?' · '+Math.max(0,Math.round((Date.parse(detail.endedAt)-Date.parse(detail.startedAt))/1000))+' seconds':''}</p>{detail.error&&<p className="text-red-700 text-sm">{detail.error}</p>}<div className="grid gap-2 mt-4">{detail.transcript.map((t,i)=><p key={i} className="text-sm"><b>{t.role}:</b> {t.text}</p>)}{!detail.transcript.length&&<p className="muted">No transcript received.</p>}</div><button className="btn mt-4" onClick={()=>setDetail(null)}>Close details</button></div>}</div>}
 {page==='Settings'&&<div className="panel max-w-2xl grid gap-4"><h2 className="font-bold flex gap-2 items-center"><Database size={19}/> Runtime configuration</h2>{[['Model default',state.model],['Gemini API key',state.configured?'Configured (not validated)':'Missing'],['Storage',state.storage],['Phone permissions',state.phoneEnabled?'Enabled':'Disabled'],['Backend',api]].map(([k,v])=><div key={k} className="flex justify-between gap-4 border-b border-slate-100 pb-3 text-sm"><span className="muted">{k}</span><strong className="break-all">{v}</strong></div>)}<p className="muted text-sm">Change backend credentials in .env and restart. No permanent Gemini or telephony credentials are sent to the browser.</p></div>}
 </div></main></div>;
}
