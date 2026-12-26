import twilio from 'twilio';
import {decodeMulaw,encodeMulaw,resample} from './audio';
export type Provider='twilio'|'exotel';
export const toWs=(base:string)=>base.replace(/^https:/,'wss:').replace(/^http:/,'ws:').replace(/\/$/,'');
export function inboundAudio(provider:Provider,data:Buffer,rate:number){return resample(provider==='twilio'?decodeMulaw(data):data,rate,16000);}
export function outboundAudio(provider:Provider,data:Buffer,rate:number){const pcm=resample(data,24000,rate);return provider==='twilio'?encodeMulaw(pcm):pcm;}
export function streamEvent(provider:Provider,id:string,event:'media'|'clear',audio?:Buffer){return {event,[provider==='twilio'?'streamSid':'stream_sid']:id,...(audio?{media:{payload:audio.toString('base64')}}:{})};}
export function twiml(base:string,callId?:string){const result=new twilio.twiml.VoiceResponse();const stream=result.connect().stream({url:toWs(base)+'/media/twilio'});if(callId)stream.parameter({name:'callId',value:callId});return result.toString();}
function required(name:string){const v=process.env[name];if(!v)throw new Error(name+' is not configured');return v;}
export async function dial(provider:Provider,phone:string,callId:string){
 if(process.env.ENABLE_PHONE_CALLS!=='true')throw new Error('Telephone calling is disabled');
 const base=required('PUBLIC_BASE_URL');if(!base.startsWith('https://'))throw new Error('PUBLIC_BASE_URL must use HTTPS');
 if(provider==='twilio'){const client=twilio(required('TWILIO_ACCOUNT_SID'),required('TWILIO_AUTH_TOKEN'));const call=await client.calls.create({to:phone,from:required('TWILIO_FROM'),twiml:twiml(base,callId),timeLimit:Number(process.env.MAX_SESSION_SECONDS||300),statusCallback:base+'/hooks/twilio/status',statusCallbackEvent:['initiated','ringing','answered','completed']});return call.sid;}
 const region=process.env.EXOTEL_REGION==='sg'?'api.exotel.com':'api.in.exotel.com';const secret=required('EXOTEL_STREAM_SECRET');
 const url=new URL(toWs(base)+'/media/exotel');url.searchParams.set('secret',secret);url.searchParams.set('callId',callId);url.searchParams.set('sample-rate','16000');
 const form=new URLSearchParams({From:phone,CallerId:required('EXOTEL_CALLER_ID'),StreamUrl:url.toString(),StreamType:'bidirectional',Record:'false',TimeLimit:process.env.MAX_SESSION_SECONDS||'300',CustomField:callId,StatusCallback:base+'/hooks/exotel/status?secret='+encodeURIComponent(secret)+'&callId='+encodeURIComponent(callId)});form.append('StatusCallbackEvents[]','terminal');
 const response=await fetch('https://'+region+'/v1/Accounts/'+encodeURIComponent(required('EXOTEL_ACCOUNT_SID'))+'/Calls/connect.json',{method:'POST',headers:{Authorization:'Basic '+Buffer.from(required('EXOTEL_API_KEY')+':'+required('EXOTEL_API_TOKEN')).toString('base64'),'Content-Type':'application/x-www-form-urlencoded'},body:form,signal:AbortSignal.timeout(20000)});
 if(!response.ok)throw new Error('Exotel rejected request (HTTP '+response.status+')');const result=await response.json();const sid=result.Call?.Sid||result.call?.sid;if(!sid)throw new Error('Exotel response missing call SID; verify provider before retrying');return String(sid);
}
