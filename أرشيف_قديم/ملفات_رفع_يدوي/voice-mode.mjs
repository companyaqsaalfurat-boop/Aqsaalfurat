// Preferences are local to this browser; browser audio capture always requires permission.
export const normalizeVoiceMode=value=>['manual','direct','wake'].includes(value)?value:'manual';
export function wakeCommand(transcript,armed=false){
 const text=String(transcript??'').trim();
 // Only accepts explicit Arabic wake words at the beginning of a recognized phrase.
 const m=/^(?:يا\s+)?س[ُو]?هيل(?:\s*[,،:!؟?؛.]\s*|\s+|$)/u.exec(text);
 if(m)return {wake:true,command:text.slice(m[0].length).trim().slice(0,1200)};
 return {wake:false,command:armed?text.slice(0,1200):''};
}
