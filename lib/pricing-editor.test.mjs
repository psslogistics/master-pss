import test from "node:test";
import assert from "node:assert/strict";
import { readPricingSnapshot, buildSharedPricing, initialValues, sourceMatches, isApprovedFallback, sameRates, requireVersionAck, verifyCurrentPricingHistory, canonicalRateAccount } from "./pricing-editor.ts";
const zones=["N1","N2","N3","N4","C1","C2","W1","W2","S1","S2","S3","S4","E1","E2","NE1","NE2"];
const matrix = (value=6) => zones.flatMap((origin_zone,i)=>zones.map((destination_zone,j)=>({origin_zone,destination_zone,rate_per_kg:value+(i*16+j)/100})));
const version={id:"b-active",client_id:"b",provider:"delhivery",service_level:"b2b",status:"active",minimum_weight_kg:31,volumetric_divisor:2832,gst_percent:18,source_rate_card_id:"b-source",source_rate_card_uploaded_at:"2026-12-24T09:00:00Z"};
const rules=[
 {code:"fuel",label:"Fuel agreed",calculation_type:"percent",basis:"freight",value:15,minimum_value:2,maximum_value:500,enabled:1,display_order:22},
 {code:"fm",label:"First-mile disabled",calculation_type:"per_kg",basis:"chargeable_weight",value:1,enabled:0,display_order:33},
 {code:"minimum_freight",label:"Freight plus LR and FSC",calculation_type:"minimum",basis:"freight_plus_docket",value:350,enabled:1,display_order:65},
 {code:"packing",label:"Packing",calculation_type:"fixed",basis:"freight",value:4,enabled:0,display_order:77}
];
const detail={version,rate_matrices:{other:matrix(),TEST_COURIER:matrix(16),"04":[]},charge_rules:rules,oda_minimum_override:null};
function api(list=[version],data=detail) {
 return async(path,init)=>{assert.equal(init.cache,"no-store"); return {data:path.includes("?")?list:data};};
}
test("saved exact client rates, native weight/divisor and enabled flags round-trip without synthesizing absent charges",async()=>{
 const saved=await readPricingSnapshot(api(),"b");
 assert.equal(saved.values.docket,""); assert.equal(saved.values.minimumWeight,"31"); assert.equal(saved.values.divisor,"2832");
 const output=buildSharedPricing({...saved.values,fuel:"17"},saved.customRules,saved.rules,saved.override,saved.matrices);
 assert.equal(output.minimum_weight_kg,31); assert.equal(output.volumetric_divisor,2832); assert.equal(output.charge_rules.length,4);
 assert.deepEqual(output.rate_matrices.TEST_COURIER,matrix(16)); assert.deepEqual(output.rate_matrices.other,matrix());
 const fuel=output.charge_rules.find(row=>row.code==="fuel");
 assert.equal(fuel.basis,"freight"); assert.equal(fuel.value,17); assert.equal(fuel.minimum,2); assert.equal(fuel.maximum,500); assert.equal(fuel.display_order,22);
 assert.equal(output.charge_rules.find(row=>row.code==="fm").enabled,false); assert.equal(output.charge_rules.find(row=>row.code==="minimum_freight").basis,"freight_plus_docket"); assert.equal(output.charge_rules.find(row=>row.code==="packing").display_order,77);
});
test("failed history and failed detail are errors, never a new tariff initialized with defaults",async()=>{
 await assert.rejects(readPricingSnapshot(async()=>{throw Error("offline")},"b"),/offline/);
 await assert.rejects(readPricingSnapshot(api([version],undefined /* default detail */).bind(null),"a"),/exact client/);
 await assert.rejects(readPricingSnapshot(api([version],null),"b"),/missing/);
 await assert.rejects(readPricingSnapshot(api([version],{...detail,version:{...version,client_id:"a"}}),"b"),/does not match/);
 await assert.rejects(readPricingSnapshot(api([version],{...detail,version:{...version,volumetric_divisor:undefined}}),"b"),/missing/);
 await assert.rejects(readPricingSnapshot(async(path)=>({data:path.includes("?")?[version]:undefined}),"b"),/missing/);
 const empty=await readPricingSnapshot(api([]),"b");
 assert.equal(empty.version,null); assert.equal(empty.values.minimumWeight,""); assert.equal(empty.values.divisor,""); assert(Object.values(empty.values).every(v=>v===""));
});
test("source revision mismatch or another client cannot become the approved fallback",()=>{
 const card={id:"b-source",client_id:"b",account_code:"other",original_filename:"test.xlsx",updated_at:version.source_rate_card_uploaded_at,normalization_status:"normalized",normalized_matrix_json:matrix()};
 assert.equal(isApprovedFallback(card,"b"),true); assert.equal(isApprovedFallback(card,"a"),false);
 assert.equal(sourceMatches(card,{id:card.id,updatedAt:card.updated_at}),true); assert.equal(sourceMatches({...card,updated_at:"2026-12-25T01:00:00Z"},{id:card.id,updatedAt:card.updated_at}),false);
 assert.equal(isApprovedFallback({...card,normalized_matrix_json:matrix().slice(0,255)},"b"),false);
 assert.equal(isApprovedFallback({...card,normalized_matrix_json:matrix(0)},"b"),false);
 assert.equal(sameRates(matrix(),matrix().reverse()),true); assert.equal(sameRates(matrix(),matrix(7)),false);
 assert.equal(canonicalRateAccount(" sample  b2bc "),"SAMPLE B2BC");
});
test("invalid shared amounts, empty rate cell, duplicate and incomplete matrix rejected",()=>{
 for(const update of [{gst:""},{gst:"101"},{minimumWeight:"0"},{divisor:"Infinity"},{fuel:"-5"},{fov:""},{docket:""}]) assert.throws(()=>buildSharedPricing({...initialValues,...update},[],[{code:"fov",label:"FOV",calculation_type:"percent",basis:"invoice_value",value:.3},{code:"docket",label:"Docket",calculation_type:"fixed",basis:"freight",value:50}], "", {other:matrix()}));
 for(const rows of [matrix().slice(1),[...matrix().slice(1),matrix()[1]],matrix().map((row,i)=>i===0?{...row,rate_per_kg:NaN}:row),matrix(0)]) assert.throws(()=>buildSharedPricing(initialValues,[],[],"",{other:rows}),/256/);
});
test("version and courier mutations need exact acknowledged identity",()=>{
 const result={ok:true,data:{id:"saved",client_id:"b",status:"active",account_scope:"EXACT"}};
 requireVersionAck(result,"b","active","saved","EXACT");
 for(const args of [[{},"b","active"],[result,"a","active"],[result,"b","draft"],[result,"b","active","other"],[result,"b","active",undefined,"WRONG"]]) assert.throws(()=>requireVersionAck(...args),/not confirm/);
});
test("stale histories prevent a later publish",async()=>{
 await verifyCurrentPricingHistory(api([version]),"b",[version]);
 await assert.rejects(verifyCurrentPricingHistory(api([{...version,id:"new"}]),"b",[version]),/changed/);
 await assert.rejects(verifyCurrentPricingHistory(api([{...version,client_id:"a"}]),"b",[version]),/could not be verified/);
});
test("server effective legacy floor is retained when replacing shared legacy tariff",async()=>{
 const legacy={...version,source_rate_card_id:null,source_rate_card_ids_json:"{}",minimum_weight_kg:20};
 const old={code:"minimum_freight",label:"Minimum",calculation_type:"minimum",basis:"subtotal",value:0,enabled:1};
 const saved=await readPricingSnapshot(api([legacy],{...detail,version:legacy,charge_rules:[old],default_client_charge_rules:[{...old,value:350,basis:"freight_plus_docket"}]}),"b");
 assert.equal(saved.values.minFreight,"350"); assert.equal(saved.rules[0].basis,"freight_plus_docket");
});
test("unsupported persisted shared conditions can be read but cannot be silently erased by the legacy publish route",async()=>{
 const saved=await readPricingSnapshot(api([version],{...detail,charge_rules:[{...rules[0],condition:"delivery_delhi"}]}),"b");
 assert.throws(()=>buildSharedPricing(saved.values,saved.customRules,saved.rules,saved.override,saved.matrices),/unsupported/);
});

test("new baseline demands explicit values and respects manually entered ODA minimum",()=>{const matrixSet={other:matrix()};assert.throws(()=>buildSharedPricing({...initialValues,odaMin:""},[],[],"",matrixSet),/new client/i);const result=buildSharedPricing({...initialValues,odaMin:"650",fovMin:"0"},[],[],"",matrixSet);assert.equal(result.charge_rules.find(r=>r.code==="oda").minimum,650);assert.equal(result.charge_rules.find(r=>r.code==="fov").minimum,0);});
