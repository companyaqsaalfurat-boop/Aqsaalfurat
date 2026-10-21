import {BusinessError,ensure,id,validArgs,utcToday,evidence} from './shared.mjs';
import {validateTender} from './knowledge/records.mjs';
import {deduplicateTenders,searchTenders,analyzeTender,documentRequirements} from './tenders/engine.mjs';
import {estimateCost} from './costing/engine.mjs';
import {supplierShortlist,compareSupplierQuotes} from './suppliers/engine.mjs';
import {draftDocumentSpec} from './documents/engine.mjs';
import {referencePriceMatches,deductionsOnEstimate} from './costing/references.mjs';
export {suggestIntent,normalizeArabic,PHRASE_DATASET} from './knowledge/iraqi.mjs';
export {stageKnowledgeCandidate,filterKnowledgeEntries} from './knowledge/curation.mjs';
export {createMemoryPorts} from './adapters/memory.mjs';
export {createD1ReadPorts} from './adapters/d1.mjs';
export {createReferencePorts} from './adapters/reference.mjs';
export {decimal,format,multiply,divide,roundPlaces} from './costing/decimal.mjs';
export {comparePrices,convertUnits as convertBoqUnits} from './costing/engine.mjs';

const TOOLS=new Set(['search_tenders','get_tender_details','analyze_tender','estimate_cost',
  'search_suppliers','get_document_requirements','prepare_document_draft_spec']);
function failed(e) {
  return {success:false,data:null,evidence:[],requires_human_review:true,
    error:{code:e instanceof BusinessError?e.code:'internal_error',
      details:e instanceof BusinessError?e.details:{}}};
}
export async function runBusinessTool(request,ports,{clock=()=>new Date()}={}) {
  try {
    ensure(request && typeof request==='object'&&!Array.isArray(request),'invalid_request');
    ensure(TOOLS.has(request.tool),'unsupported_business_tool');
    validArgs(request.args);
    ensure(request.context && typeof request.context==='object' && !Array.isArray(request.context),'trusted_context_required');
    id(request.context.user_id,'user_id');id(request.context.request_id,'request_id');
    ensure(ports&&typeof ports==='object','ports_required');
    const args=request.args,asOf=utcToday(clock);
    let data=null,review=true;
    const companyId=()=>{
      const selected=id(request.context.company_id,'company_scope');
      ensure(!args.company_id || args.company_id===selected,'company_scope_mismatch');
      return selected;
    };
    const getTender=async()=>{
      ensure(typeof ports.getTender==='function','tender_port_missing');
      const t=await ports.getTender(id(args.tender_id,'tender_id'));
      ensure(t,'tender_not_found');validateTender(t);return t;
    };
    const getCompany=async()=>{
      ensure(typeof ports.getCompany==='function','company_port_missing');
      const c=await ports.getCompany(companyId());
      ensure(c,'company_not_found');return c;
    };
    switch(request.tool){
      case 'search_tenders':{
        ensure(typeof ports.listTenders==='function','tender_list_port_missing');
        data=searchTenders(await ports.listTenders(),{governorate:args.governorate??null,
          sector:args.sector??null,query:args.query??null,include_expired:args.include_expired??false,as_of:asOf});
        review=data.items.some(t=>t.validation_status!=='verified') || data.duplicate_warnings.length>0;
        break;
      }
      case 'get_tender_details':{
        const t=await getTender();
        data={tender:t, assessment:'stored_record_not_complete_document_review',
          entry_decision:'management_required'};
        review=true;break;
      }
      case 'analyze_tender':{
        data=analyzeTender(await getTender(),await getCompany(),asOf);
        break;
      }
      case 'estimate_cost':{
        const t=await getTender();
        ensure(typeof ports.listPrices==='function' && typeof ports.getCostInputs==='function','cost_ports_required');
        if(!Array.isArray(t.boq)||!t.boq.length){
          // Announcement-only tenders have no bill of quantities: show references and gaps, never a total.
          const refs=typeof ports.listReferencePrices==='function'?referencePriceMatches(t,await ports.listReferencePrices()):[];
          const facts=typeof ports.referenceFacts==='function'?await ports.referenceFacts():{};
          data={tender_id:t.id,as_of:asOf,currency:args.currency??'IQD',completeness:'incomplete',
            missing_inputs:['boq','selected_prices','labor','transport','overhead_percent','contingency_percent','profit_margin_percent'],
            materials_subtotal:null,estimated_bid_total:null,breakdown:null,lines:[],risk_flags:[{code:'missing_boq'}],
            reference_prices:refs,deductions:deductionsOnEstimate(t.estimated_cost,t.currency,facts),
            fx_reference:facts.usd_iqd?{usd_iqd:facts.usd_iqd,source:facts.source}:null,
            requires_management_review:true,can_submit:false,evidence:[evidence(t,'tender_fields')]};
          break;
        }
        const [prices,inputs]=await Promise.all([
          ports.listPrices((t.boq??[]).map(b=>b.item_id)),ports.getCostInputs(t.id)]);
        data=estimateCost({tender:t,prices,inputs:inputs??{},asOf,currency:args.currency??'IQD'});
        break;
      }
      case 'search_suppliers':{
        ensure(typeof ports.listSuppliers==='function','supplier_port_missing');
        let itemId=args.item_id??null,related=null;
        if(!itemId&&args.tender_id){
          // Suppliers only for items this tender's text matches in recorded prices; otherwise say none recorded.
          const t=await getTender();
          const refs=typeof ports.listReferencePrices==='function'?referencePriceMatches(t,await ports.listReferencePrices()):[];
          related=new Set(refs.map(r=>r.item_id));
        }
        data=supplierShortlist(await ports.listSuppliers(),
          {item_id:itemId,spec:args.spec??null,country:args.country??null,as_of:asOf});
        if(related){
          data.results=data.results.filter(s=>s.matched_products.some(p=>related.has(p.item_id)));
          data.scope='suppliers_recorded_for_matched_reference_items';
          if(!data.results.length)data.missing=['no_recorded_supplier_for_this_tender'];
        }
        if(args.item_id&&typeof ports.listQuotes==='function'){
          data.quotation_comparison=compareSupplierQuotes(await ports.listQuotes(),
            {item_id:args.item_id,spec:args.spec??'',unit:args.unit??'pcs',currency:args.currency??'IQD'});
        }
        break;
      }
      case 'get_document_requirements':{
        data=documentRequirements(await getTender(),await getCompany(),asOf);
        break;
      }
      case 'prepare_document_draft_spec':{
        ensure(typeof ports.getTemplate==='function','template_port_missing');
        ensure(!Object.hasOwn(args,'authorization'), 'authorization_must_be_verified_by_backend');
        const company=await getCompany();
        const type=id(args.document_type,'document_type');
        const template=await ports.getTemplate(type,company.id);
        ensure(template,'template_not_found');
        const tender=args.tender_id?await getTender():null;
        data=draftDocumentSpec({type,template,company,tender,fields:args.fields??{},
          authorization:(type==='tender_package'&&typeof ports.verifyPackageAuthorization==='function')?
          await ports.verifyPackageAuthorization({tender_id:tender?.id??null,company_id:company.id,
            user_id:request.context.user_id,request_id:request.context.request_id}):null,asOf});
        break;
      }
    }
    const result={success:true,data,evidence:data.evidence??[],requires_human_review:review,error:null};
    if(typeof ports.onMetric==='function'){
      // Metadata only: Builder 2 owns actual metering, billing and alert thresholds.
      try {await ports.onMetric({schema_version:1,request_id:request.context.request_id,
        tool:request.tool,result:'success',paid_provider_calls_by_core:0});}
      catch { /* observability hook is best effort; no paid action was started here */ }
    }
    return result;
  } catch(e){return failed(e);}
}
