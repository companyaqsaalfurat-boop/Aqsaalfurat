/** AQSA SUHAIL backend integration contract. Timestamps use Unix milliseconds. */
export type SuhailEventType =
 'new_tender'|'high_priority_tender'|'tender_closing_soon'|'tender_deadline_changed'|
 'tender_awaiting_manager_review'|'participation_decision_recorded'|'approval_pending'|
 'job_queued'|'job_completed'|'job_failed'|'laptop_offline'|'laptop_reconnected'|
 'document_ready'|'printing_result_confirmed'|'company_system_error';
export type Severity='info'|'important'|'urgent';
export type Classification='company'|'sensitive'|'owner';
export type Role='owner'|'director';
export interface VerifiedSession {verified:true;userId:string;companyId:string;role:Role;csrfVerified?:boolean;}
export interface VerifiedSource {system:'d1'|'legacy-telegram'|'laptop-agent'|'tender-feed'|
 'decision-gate'|'document-store'|'system-monitor';reference:string;verifiedAt:number;}
export interface VerifiedRecipient {userId:string;companyId:string;role:Role;}
export interface VerifiedEventRecord {
 id:string;kind:'tender'|'participation'|'approval'|'job'|'device'|'document'|'printing'|'system';
 companyId:string;revision:string;state:string;source:VerifiedSource;recipients:VerifiedRecipient[];
 classification?:Classification;
 deadline?:string;previousDeadline?:string;deadlineChanged?:boolean;governorate?:string;sector?:string;
 priority?:'high'|'normal';duplicateOf?:string;lastHeartbeatAt?:number;
 reconnectedAt?:number;offlineSince?:number;artifactConfirmed?:boolean;
 printEvidence?:{verified:boolean;actualState:string};
 completionEvidence?:{verified:boolean;actualState:string;reference:string};
 mock?:boolean;failureCount?:number;requiresAttention?:boolean;
}
export interface PublicNotification {
 id:string;event_id:string;type:SuhailEventType;subject_id:string|null;created_at:number;
 severity:Severity;text:string;classification:Classification;read_at:number|null;
 delivery:Record<'telegram'|'push',string>|{};
}
export interface NotificationStore {
 insert(e:unknown,recipients:VerifiedRecipient[]):Promise<{inserted:boolean;event:unknown}>;
 list(who:VerifiedSession,filters:unknown):Promise<PublicNotification[]>;
 markRead(who:VerifiedSession,eventId:string,nowMs:number):Promise<boolean>;
 unread(who:VerifiedSession):Promise<number>;
 reconcileExpiredLeases(nowMs:number):Promise<number>;
}
export interface SuhailNotificationEngine {
 publishSuhailEvent(x:{type:SuhailEventType;subjectId:string}):Promise<{inserted:boolean;event_id?:string;type?:SuhailEventType;recipients?:number;suppressed?:string}>;
 listUserNotifications(who:VerifiedSession,filters?:{type?:SuhailEventType;unread?:boolean;after?:number;limit?:number}):Promise<PublicNotification[]>;
 markNotificationRead(who:VerifiedSession,eventId:string):Promise<{read:boolean}>;
 getUnreadCount(who:VerifiedSession):Promise<{unread:number}>;
 setPreferences(who:VerifiedSession,patch:Record<string,unknown>):Promise<unknown>;
 getPreferences(who:VerifiedSession):Promise<unknown>;
 store:NotificationStore;
 now():number;
}
export declare function createSuhailNotificationEngine(opts:{
 store:NotificationStore;resolveVerifiedRecord:(type:SuhailEventType,subjectId:string)=>Promise<VerifiedEventRecord>;
 now?:()=>number;importance?:{governorates?:string[];sectors?:string[]};
}):SuhailNotificationEngine;
export declare function publishSuhailEvent(engine:SuhailNotificationEngine,args:{type:SuhailEventType;subjectId:string}):ReturnType<SuhailNotificationEngine['publishSuhailEvent']>;
export declare function listUserNotifications(engine:SuhailNotificationEngine,who:VerifiedSession,filters?:Parameters<SuhailNotificationEngine['listUserNotifications']>[1]):Promise<PublicNotification[]>;
export declare function markNotificationRead(engine:SuhailNotificationEngine,who:VerifiedSession,id:string):Promise<{read:boolean}>;
export declare function getUnreadCount(engine:SuhailNotificationEngine,who:VerifiedSession):Promise<{unread:number}>;
export declare class MemoryNotificationStore implements NotificationStore {
 insert(e:unknown,recipients:VerifiedRecipient[]):Promise<{inserted:boolean;event:unknown}>;
 list(who:VerifiedSession,filters:unknown):Promise<PublicNotification[]>;
 markRead(who:VerifiedSession,eventId:string,nowMs:number):Promise<boolean>;
 unread(who:VerifiedSession):Promise<number>;
 reconcileExpiredLeases(nowMs:number):Promise<number>;
}
export declare class D1NotificationStore implements NotificationStore {
 constructor(db:unknown);
 insert(e:unknown,recipients:VerifiedRecipient[]):Promise<{inserted:boolean;event:unknown}>;
 list(who:VerifiedSession,filters:unknown):Promise<PublicNotification[]>;
 markRead(who:VerifiedSession,eventId:string,nowMs:number):Promise<boolean>;
 unread(who:VerifiedSession):Promise<number>;
 reconcileExpiredLeases(nowMs:number):Promise<number>;
}
export declare function createSuhailNotificationApi(opts:{engine:SuhailNotificationEngine;verifySession:(request:Request,options:{mutation:boolean;requireCsrf:boolean})=>Promise<VerifiedSession>}):{fetch(request:Request):Promise<Response|null>};
export declare function deliverTelegramNotification(opts:{engine:SuhailNotificationEngine;identity:VerifiedSession;eventId:string;
 resolveExistingChat:(identity:VerifiedSession)=>Promise<string|null>;
 sendViaExistingBot:(payload:{chatId:string;text:string;parseMode:'HTML'})=>Promise<unknown>}):Promise<{status:string}>;
export declare function deliverWebPushNotification(opts:{engine:SuhailNotificationEngine;identity:VerifiedSession;eventId:string;subscriptionId:string;
 sendViaWebPush:(request:{endpoint:string;keys:{auth:string;p256dh:string};payload:string})=>Promise<unknown>}):Promise<{status:string}>;

export declare function createExecutorJobResolver(opts:{executorStore:{readJob(jobId:string):Promise<unknown>};
 resolveCompanyForUser(userId:string):Promise<string>;
 resolveJobRecipients(args:{job:unknown;companyId:string}):Promise<VerifiedRecipient[]>;
 now?:()=>number;}):(type:SuhailEventType,subjectId:string)=>Promise<VerifiedEventRecord>;
export declare function notifyJobTransition(opts:{engine:SuhailNotificationEngine;job:{state:string;jobId:string}}):Promise<unknown>;
export declare function subscribeWebPush(opts:{engine:SuhailNotificationEngine;identity:VerifiedSession;
 subscription:{endpoint:string;keys:{auth:string;p256dh:string}};permission:string}):Promise<{id:string;subscribed:boolean}>;
export declare function unsubscribeWebPush(opts:{engine:SuhailNotificationEngine;identity:VerifiedSession;subscriptionId:string}):Promise<{revoked:boolean}>;
export declare function getSuhailAudioAlerts(opts:{engine:SuhailNotificationEngine;identity:VerifiedSession;limit?:number}):
 Promise<Array<{id:string;text:string;requiresAuthorizedSession:true}>>;
