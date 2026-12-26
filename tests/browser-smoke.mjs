// Local browser integration test. Uses Chromium's synthetic microphone and a fixture
// WebSocket, never Google or a real telephone provider. Run after npm run build.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const temp=await mkdtemp(join(tmpdir(),'voxa-browser-'));
const token='browser-fixture-token-at-least-32-characters';
const env={...process.env,ADMIN_TOKEN:token,GEMINI_API_KEY:'fixture-never-sent',DATABASE_URL:'',DATA_FILE:join(temp,'data.json'),ENABLE_PHONE_CALLS:'false',PORT:'8080',APP_ORIGIN:'http://localhost:3000'};
const backend=spawn(process.execPath,['--import','tsx','server/index.ts'],{env,stdio:'ignore'});
const web=spawn(process.execPath,['node_modules/next/dist/bin/next','start','-H','127.0.0.1','-p','3000'],{env,stdio:'ignore'});
let browser;
async function wait(url){for(let i=0;i<30;i++){try{if((await fetch(url,{signal:AbortSignal.timeout(700)})).ok)return;}catch{}await new Promise(r=>setTimeout(r,100));}throw Error('Server did not start');}
try{
 console.log('Waiting for local services');await Promise.all([wait('http://127.0.0.1:8080/health'),wait('http://127.0.0.1:3000')]);console.log('Local services up');
 browser=await chromium.launch({headless:true,timeout:15000,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),args:['--no-sandbox','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
 console.log('Chromium launched');const context=await browser.newContext({permissions:['microphone'],viewport:{width:1366,height:900}});
 const page=await context.newPage();
 await page.addInitScript(()=>{window.audioStarts=0;window.audioStops=0;const s=AudioBufferSourceNode.prototype.start,t=AudioBufferSourceNode.prototype.stop;AudioBufferSourceNode.prototype.start=function(...a){window.audioStarts++;return s.apply(this,a);};AudioBufferSourceNode.prototype.stop=function(...a){window.audioStops++;return t.apply(this,a);};});
 let frames=0;
 const stopping=Promise.withResolvers();
 // Do not connect to the real backend's WS route (which would contact Gemini).
 await page.routeWebSocket(/^ws:\/\/localhost:8080\/live\?/,socket=>{
   socket.send(JSON.stringify({type:'ready',callId:'local-fixture'}));
   socket.onMessage(msg=>{
     if(typeof msg==='string'){
       assert.deepEqual(JSON.parse(msg),{type:'stop'});
       stopping.resolve(()=>socket.close({code:1000}));
       return;
     }
     assert.equal(msg.length,640);
     frames++;
     if(frames===2){
       socket.send(JSON.stringify({type:'transcript',role:'assistant',text:'Local audio fixture'}));
       socket.send(JSON.stringify({type:'audio',data:Buffer.alloc(24000*2).toString('base64')}));
       setTimeout(()=>socket.send(JSON.stringify({type:'interrupt'})),150);
     }
   });
 });
 await page.goto('http://localhost:3000',{timeout:15000});console.log('Page loaded');await page.getByLabel('Administrator token').fill(token);await page.getByRole('button',{name:'Connect workspace'}).click();await page.getByRole('heading',{name:'Overview'}).waitFor();
 await page.getByRole('button',{name:'Agents',exact:true}).click();await page.getByLabel('Agent name').fill('Test property agent');await page.getByRole('button',{name:'Save agent'}).click();await page.getByText('Agent saved').waitFor();
 await page.getByRole('button',{name:'Contacts',exact:true}).click();await page.getByLabel('Name',{exact:true}).fill('Fixture contact');await page.getByLabel('Phone (E.164)').fill('+919876543210');await page.getByRole('button',{name:'Save contact'}).click();await page.getByText('Contact saved').waitFor();
 await page.getByRole('button',{name:'Voice playground',exact:true}).click();
 await page.getByRole('button',{name:'Start voice test'}).click();
 try{
   await page.getByText('Local audio fixture').waitFor({timeout:12000});
   await page.waitForFunction(()=>window.audioStarts>0&&window.audioStops>0);
   assert.ok(frames>=2);
 }catch(error){
   const workspace=await page.locator('main').innerText();
   throw new Error(`Voice fixture received ${frames} PCM frames. Workspace showed:\n${workspace}`,{cause:error});
 }
 const endSession=page.getByRole('button',{name:'End session'});
 await endSession.click();
 await page.getByText('Ending',{exact:true}).waitFor();
 assert.ok(await endSession.isDisabled());
 const finishSession=await Promise.race([
   stopping.promise,
   new Promise((_,reject)=>setTimeout(()=>reject(new Error('Browser did not send a stop message')),3000).unref()),
 ]);
 await finishSession();
 await page.getByRole('button',{name:'Start voice test'}).waitFor();
 await page.getByRole('button',{name:'Phone calls',exact:true}).click();assert.ok(await page.getByRole('button',{name:'Place call'}).isDisabled());await page.getByRole('button',{name:'Overview',exact:true}).click();
 await page.setViewportSize({width:390,height:844});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
 console.log('PASS: browser sign-in, agent save, contact save, synthetic getUserMedia capture (640-byte PCM frames), Web Audio playback scheduling and interruption stop, call-disabled guard, mobile width.');
}finally{await browser?.close();backend.kill();web.kill();await rm(temp,{recursive:true,force:true});}
