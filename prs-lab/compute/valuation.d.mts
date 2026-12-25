export interface ShareFact {
  coverDate:string; filedDate:string; shares:number; source:string;
}
export type PriceFact = {
  date:string; close:number; source:string; currency:string;
} & ({basis:"as-traded"; adjustedThrough?:never} | {basis:"split-adjusted"; adjustedThrough:string});
export interface Split { date:string; ratio:number; source:string }
export interface SplitCoverage { from:string; through:string; source:string }
export interface ValuationInput {
  asOf:string; prices:PriceFact[]; shareFacts:ShareFact[]; splits:Split[];
  splitCoverage?:SplitCoverage; maxAgeDays?:number;
}
export interface ValuationSuccess {
  status:"ok"; asOf:string; marketCap:number; enterpriseValue:null; currency:string;
  shares:number; asTradedClose:number;
  provenance:{
    shares:ShareFact; price:PriceFact; shareSplitFactor:number; priceSplitFactor:number;
    shareSplits:Split[]; priceSplits:Split[]; splitCoverage:SplitCoverage|null;
    maxAgeDays:number; availability:string;
  };
}
export interface ValuationUnavailable {
  status:"unavailable"; asOf:string|null; reason:string; marketCap:null; enterpriseValue:null;
  priceDate?:string; coverDate?:string; filedDate?:string; requiredCoverage?:{from:string; through:string};
}
export function valuationSnapshot(input:ValuationInput):ValuationSuccess|ValuationUnavailable;
