export const draftTargets = {
  workflow: ["ticket-sla","booking-retry","provider-references","billing-deferred","provider-weight","tracking-refresh","pickup-refresh","new-process"],
  notifications: ["shipments","operations","finance","support","other-event"],
  channels: ["email","whatsapp","sms"],
  settings: ["retention-policy","report-timezone","wallet-approval","operational-alerts","other-settings"],
} as const;
export type DraftModule = keyof typeof draftTargets;
export type DraftInput={title:string;target:string;proposal:string};
export type DraftRecord={id:string;title:string;status:"draft"|"archived";target:string;proposal:string};
export function validateDraft(module:DraftModule,input:DraftInput) {
  const title=input.title.trim(),proposal=input.proposal.trim();
  if(!title||title.length>100) throw new Error("Enter a title of up to 100 characters.");
  if(!(draftTargets[module] as readonly string[]).includes(input.target)) throw new Error("Select a supported target.");
  if(!proposal||proposal.length>500) throw new Error("Describe the proposal in up to 500 characters.");
  // Do not store credential-looking material in a general administrative draft.
  if(/(?:bearer\s+\S+|-----BEGIN[^-]*PRIVATE KEY|(?:password|api[_ -]?key|secret|token)\s*[:=]\s*\S+)/i.test(title+" "+proposal)) throw new Error("Do not include credentials, access tokens, or secrets.");
  return {title,target:input.target,proposal};
}
export function parseDraft(module:DraftModule,raw:unknown):DraftRecord|null {
  try {
    if(!raw||typeof raw!=="object") return null;
    const row=raw as Record<string,unknown>;
    if(typeof row.id!=="string"||!row.id||row.kind!=="ops.draft."+module||row.client_id!==null||typeof row.title!=="string"||typeof row.payload_json!=="string"||(row.status!=="draft"&&row.status!=="archived")) return null;
    const payload=JSON.parse(row.payload_json);
    if(payload?.version!==1||payload.enabled!==false||typeof payload.target!=="string"||typeof payload.proposal!=="string")return null;
    return {id:row.id,status:row.status,...validateDraft(module,{title:row.title,target:payload.target,proposal:payload.proposal})};
  }catch{return null;}
}
export function draftPayload(module:DraftModule,id:string,input:DraftInput,status:"draft"|"archived"="draft"){
  const data=validateDraft(module,input);
  return {id,kind:"ops.draft."+module,client_id:null,title:data.title,detail:"Disabled configuration proposal; not a runtime rule.",status,payload:{version:1,target:data.target,proposal:data.proposal,enabled:false}};
}
