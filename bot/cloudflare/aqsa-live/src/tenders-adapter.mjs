import {createApi} from "./api.mjs";

// Only the same-origin authenticated API is used.
// The LIVE API deliberately returns a limited tender projection.
// Analysis, pricing, issuer, and unverified news are not manufactured here.
export function createTenderAdapter(api=createApi()) {
  return {
    async listTenders({signal}={}) {
      const data=await api.getTenders(signal);
      if (!data || !Array.isArray(data.items)) throw new Error("INVALID_TENDER_DATA");
      return {
        items:data.items.map(t=>({
          id:t.id, title:t.title, governorate:t.governorate,
          governmentEntity:t.issuer??t.governmentEntity??"",
          sector:t.sector, deadline:t.closing_date??null,
          tenderNumber:t.tenderNumber??t.number??"",
          sourceUrl:t.source_url??"",
          priority:false
        })),
        news:[], stale:false
      };
    }
  };
}
