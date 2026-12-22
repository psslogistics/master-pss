"use client";
import { useRef,useState } from "react";
import { pssApi } from "@/lib/pss-api";
import { providerPdfCopies } from "@/lib/master-operations";
type Kind="label"|"lr-copy"|"document";
export default function MasterShipmentArtifacts({shipmentId,status}:{shipmentId:string;status:string}){
 const [kind,setKind]=useState<Kind>("label");const [pending,setPending]=useState(false);const [notice,setNotice]=useState("");const [files,setFiles]=useState<Uint8Array[]>([]);const [busy,setBusy]=useState(false);const lock=useRef(false);
 async function request(next:Kind,wait=false){
  if(lock.current)return;lock.current=true;setBusy(true);setNotice("");setKind(next);setFiles([]);
  try{
   const query=next==="label"?`?size=a4&download=1${wait?"&wait=1":""}`:next==="document"?"?doc_type=LM_POD":"";
   const r=await pssApi<{data?:{artifact?:unknown;pending?:boolean;status?:string}}>(`/v1/shipments/${encodeURIComponent(shipmentId)}/${next}${query}`,{cache:"no-store"});
   const pdf=providerPdfCopies(r.data?.artifact);setFiles(pdf);
   const isPending=next==="label"&&!pdf.length&&(r.data?.pending===true||r.data?.status==="pending");setPending(isPending);
   setNotice(pdf.length?`${pdf.length} valid PDF file(s) received from courier.`:isPending?"Courier label is pending. Check its status without issuing a new label request.":"No valid PDF returned yet. No document was fabricated.");
  }catch(e){setNotice(e instanceof Error?e.message:"Courier document unavailable.");if(!wait)setPending(false)}
  finally{lock.current=false;setBusy(false)}
 }
 function save(bytes:Uint8Array,i:number){const blob=new Blob([Uint8Array.from(bytes).buffer],{type:"application/pdf"});const url=URL.createObjectURL(blob);const a=document.createElement("a");a.href=url;a.download=`PSS-${kind}-${shipmentId}-${i+1}.pdf`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
 return <section className="rounded-xl border border-border bg-card p-4 space-y-3"><h2 className="font-semibold">Courier documents</h2><p className="text-xs text-muted-foreground">Only authenticated provider PDF responses can be downloaded. Labels and LR copy require an issued LR; POD becomes available after delivery. No carrier cancellation action is exposed here without a verified cancellation route.</p><div className="flex flex-wrap gap-2"><button type="button" disabled={busy||pending} onClick={()=>void request("label")} className="rounded border px-3 py-2 text-xs disabled:opacity-50">Request A4 label PDF</button><button type="button" disabled={busy||pending} onClick={()=>void request("lr-copy")} className="rounded border px-3 py-2 text-xs disabled:opacity-50">Request LR copy</button><button type="button" disabled={busy||pending||status!=="Delivered"} onClick={()=>void request("document")} className="rounded border px-3 py-2 text-xs disabled:opacity-50">Request POD</button>{pending&&<button disabled={busy} onClick={()=>void request("label",true)} className="rounded border px-3 py-2 text-xs">Check pending label</button>}</div>{notice&&<p role="status" className="text-xs">{notice}</p>}{files.map((file,i)=><button type="button" className="border rounded px-3 py-2 text-xs mr-2" key={i} onClick={()=>save(file,i)}>Download PDF {i+1}</button>)}</section>
}
