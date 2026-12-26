import './globals.css';
import type {Metadata} from 'next';
export const metadata:Metadata={title:'Voxa | AI Voice Workspace',description:'Configure and test Gemini Live voice agents'};
export default function Layout({children}:{children:React.ReactNode}){return <html lang="en"><body>{children}</body></html>;}
