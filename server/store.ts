import pg from 'pg';
import {mkdir,readFile,rename,writeFile} from 'node:fs/promises';
import {dirname} from 'node:path';
export type Agent={id:string;name:string;company:string;voice:string;language:string;model:string;greeting:string;instructions:string;knowledge:string};
export type Contact={id:string;name:string;phone:string;consent:boolean;notes:string};
export type Call={id:string;agentId:string;provider:string;direction:string;status:string;startedAt:string;endedAt?:string;phone?:string;providerId?:string;transcript:{role:string;text:string}[];error?:string};
export const sample:Agent={id:'khushii',name:'Property Advisor',company:'Khushii Developer',voice:'Kore',language:'Hinglish',model:'',greeting:'Namaskar! Main Khushii Developer ki AI property assistant hoon. Aap Dholera mein investment dekh rahe hain?',instructions:'Speak naturally in Hindi, English, Hinglish or Gujarati as preferred. Ask one question at a time about project, budget, use, plot size and timeline. Identify yourself as AI. Respect opt-outs. Never invent prices, approvals, returns or availability; offer a human follow-up without claiming it was booked.',knowledge:'Khushii Developer: khushiideveloper.com. Projects: KD Terra Nova Luxury Farm Estates; KD Antriksh Residency in Dholera Activation Area; bulk land opportunities near Lothal. Unverified pricing and dates must not be supplied.'};
type Kind='agents'|'contacts'|'calls'; type Item={id:string};
export class Store {
 private pool:pg.Pool|undefined; private queue=Promise.resolve(); private data:Record<Kind,Item[]>={agents:[],contacts:[],calls:[]};
 constructor(url:string|undefined,private file:string){if(url)this.pool=new pg.Pool({connectionString:url});}
 async init(){if(this.pool){await this.pool.query('SELECT 1 FROM voice_agents LIMIT 1');}else{try{this.data=JSON.parse(await readFile(this.file,'utf8'));}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}} if(!(await this.list<Agent>('agents')).length)await this.put('agents',sample);}
 async list<T extends Item>(kind:Kind):Promise<T[]>{if(this.pool){const result=await this.pool.query('SELECT data FROM voice_'+kind);return result.rows.map(r=>r.data as T);}return structuredClone(this.data[kind]) as T[];}
 async get<T extends Item>(kind:Kind,id:string){return (await this.list<T>(kind)).find(x=>x.id===id);}
 async put<T extends Item>(kind:Kind,item:T){if(this.pool){await this.pool.query('INSERT INTO voice_'+kind+' (id,data) VALUES ($1,$2) ON CONFLICT (id) DO UPDATE SET data=EXCLUDED.data',[item.id,JSON.stringify(item)]);return item;}
 const operation=this.queue.then(async()=>{const next=structuredClone(this.data);next[kind]=next[kind].filter(x=>x.id!==item.id).concat(structuredClone(item));await mkdir(dirname(this.file),{recursive:true});await writeFile(this.file+'.tmp',JSON.stringify(next,null,2),{mode:0o600});await rename(this.file+'.tmp',this.file);this.data=next;});this.queue=operation.catch(()=>{});await operation;return item;}
 async close(){await this.pool?.end();}
}
