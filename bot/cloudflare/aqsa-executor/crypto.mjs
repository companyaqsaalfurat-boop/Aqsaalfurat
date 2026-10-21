import {ApiError} from './validation.mjs';
const enc=new TextEncoder();
export async function sha256(input) {
 const bytes=typeof input==='string'?enc.encode(input):input;
 const b=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
 return [...b].map(n=>n.toString(16).padStart(2,'0')).join('');
}
export function stable(x) {
 if(x===null || typeof x==='string'||typeof x==='boolean'||(typeof x==='number'&&Number.isFinite(x)))return JSON.stringify(x);
 if(Array.isArray(x))return `[${x.map(stable).join(',')}]`;
 if(x && Object.getPrototypeOf(x)===Object.prototype) return `{${Object.keys(x).sort().map(k=>JSON.stringify(k)+':'+stable(x[k])).join(',')}}`;
 throw new ApiError('UNSERIALIZABLE_DATA');
}
export async function fingerprint(x){return sha256(stable(x));}
export async function hmacSign(secret, message) {
 const key=await crypto.subtle.importKey('raw',enc.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 return [...new Uint8Array(await crypto.subtle.sign('HMAC',key,enc.encode(message)))].map(n=>n.toString(16).padStart(2,'0')).join('');
}
export async function hmacVerify(secret,message,signature) {
 if(typeof signature!=='string'|| !/^[a-f0-9]{64}$/i.test(signature))return false;
 const key=await crypto.subtle.importKey('raw',enc.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['verify']);
 const bytes=Uint8Array.from(signature.match(/.{2}/g),v=>parseInt(v,16));
 return crypto.subtle.verify('HMAC',key,bytes,enc.encode(message));
}
export async function deviceMessage(method,path,body,timestamp,nonce) {
 return `${method.toUpperCase()}\n${path}\n${await sha256(body)}\n${timestamp}\n${nonce}`;
}
export async function signDevice({secret,method,path,body='',timestamp,nonce}){
 return hmacSign(secret,await deviceMessage(method,path,body,timestamp,nonce));
}
export function randomId(prefix) {return `${prefix}-${crypto.randomUUID()}`;}
