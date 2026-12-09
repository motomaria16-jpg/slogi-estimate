'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const model=require('../search-space-card.js');

function ready(overrides={}){
  return{
    id:'space-1',source:'manual',address:'Москва, Тверская улица, 1',
    cluster:{id:'tverskoy',name:'Тверской',status:'inside',hasSlogiCenter:false},
    competitive:{rating:92,rank:12,averageRentPerSqm:3000},
    rentMonthly:360000,area:120,areaConfirmed:'yes',separateEntrance:'yes',
    hasWindows:'yes',windowsOpen:'yes',ceilingHeight:3.4,ceilingHeightConfirmed:'yes',repair:'finished',
    ...overrides,
  };
}

test('browser and CommonJS API expose the agreed normalize/evaluate contract',()=>{
  assert.equal(globalThis.SlogiSearchSpaceCard,model);
  assert.equal(typeof model.normalize,'function');
  assert.equal(typeof model.evaluate,'function');
});

test('manual and parsed payloads use one canonical field and derived-value model',()=>{
  const manual=model.normalize(ready());
  const parsed=model.normalize({
    id:'space-1',source:'cian',address:'  Москва,   Тверская улица, 1  ',
    cluster_id:'tverskoy',cluster_name:'Тверской',cluster_status:'inside',has_slogi_center:false,
    competitive_rating:'92',cluster_rank:'12',average_rent_per_sqm:'3000',
    rent_monthly:'360000',area_sqm:'120',area_confirmed:true,separate_entrance:true,
    has_windows:true,windows_open:true,ceiling_height:'3,4',ceiling_height_confirmed:'да',repair_type:'чистовая',
  });
  assert.equal(manual.source,'manual');assert.equal(parsed.source,'parsed');assert.equal(parsed.sourceProvider,'cian');
  const withoutOrigin=value=>{const copy=structuredClone(value);delete copy.source;delete copy.sourceProvider;return copy;};
  assert.deepEqual(withoutOrigin(parsed),withoutOrigin(manual));
});

test('rent per square metre supports a persisted manual override and competitive comparison',()=>{
  const card=model.normalize(ready({pricePerSqm:999999,competitive:{rating:92,rank:12,averageRentPerSqm:3200}}));
  assert.equal(card.pricePerSqm,3000);
  assert.deepEqual(card.competitive,{rating:92,rank:12,isTop30:true,isTop35:true,resolutionSource:null,averageRentPerSqm:3200,comparisonPercentOverride:null,deltaRentPerSqm:-200,deltaPercent:-6.25,priceDirection:'lower'});
  const higher=model.normalize(ready({rentMonthly:420000,competitive:{rank:30,averageRentPerSqm:3000}}));
  assert.equal(higher.pricePerSqm,3500);assert.equal(higher.competitive.priceDirection,'higher');assert.equal(higher.competitive.deltaPercent,16.67);
  const overridden=model.normalize(ready({pricePerSqmOverride:2800,competitive:{rank:30,averageRentPerSqm:3000,comparisonPercentOverride:-8}}));
  assert.equal(overridden.calculatedPricePerSqm,3000);assert.equal(overridden.pricePerSqm,2800);assert.equal(overridden.competitive.deltaPercent,-8);
});

test('an address outside all clusters is explicit and can never be taken to work',()=>{
  const card=model.normalize(ready({cluster:{status:'outside',hasSlogiCenter:false}}));
  assert.equal(card.cluster.status,'outside');assert.equal(card.cluster.matched,false);
  assert.equal(card.canTakeToWork,false);assert.deepEqual(card.eligibility.reasons,['cluster_outside']);
});

test('take-to-work is allowed only for an inside, free, top-35 and exactly completed card',()=>{
  const card=model.normalize(ready());
  assert.equal(card.cluster.hasSlogiCenter,false);assert.equal(card.competitive.isTop35,true);
  assert.deepEqual(card.eligibility.checks,{clusterInside:true,clusterFree:true,clusterTop35:true,requiredComplete:true});
  assert.equal(card.canTakeToWork,true);assert.deepEqual(card.eligibility.reasons,[]);
});

test('accompaniment treats an explicit answer about the ceiling as complete without a measurement',()=>{
  const saved=ready({listingUrl:'',ceilingHeight:null,ceilingHeightConfirmed:'yes',repair:'concrete'});
  assert.deepEqual(model.accompanimentMissingFields(saved),[]);
  assert.equal(model.evaluate(saved).canTakeToWork,false);
  assert.equal(model.normalize(saved).repair,'none');
  assert.deepEqual(model.accompanimentMissingFields({...saved,ceilingHeightConfirmed:'unknown'}),['ceilingHeight']);
});

test('accompaniment accepts negative answers and skips cluster and window details when inapplicable',()=>{
  const outside=ready({
    cluster:{status:'outside'},competitive:{},areaConfirmed:'no',
    hasWindows:'no',windowsOpen:'unknown',separateEntrance:'no',ceilingHeight:null,ceilingHeightConfirmed:'no'
  });
  assert.deepEqual(model.accompanimentMissingFields(outside),[]);
  assert.deepEqual(model.accompanimentMissingFields({...outside,rentMonthly:0,area:null}),['rentMonthly','area']);
  assert.deepEqual(model.accompanimentMissingFields({...outside,cluster:{status:'not_computed'}}),['clusterMembership']);
});

test('an existing SLOGI center and unknown occupancy both block take-to-work',()=>{
  const occupied=model.evaluate(ready({cluster:{id:'tverskoy',name:'Тверской',status:'inside',hasSlogiCenter:true,centerDetails:'Центр на Тверской'}}));
  assert.equal(occupied.eligible,false);assert.ok(occupied.reasons.includes('cluster_occupied'));
  const unknown=model.evaluate(ready({cluster:{id:'tverskoy',name:'Тверской',status:'inside'}}));
  assert.equal(unknown.eligible,false);assert.ok(unknown.reasons.includes('cluster_occupancy_unknown'));
});

test('rank 35 is admitted while rank 36 and a missing rank are blocked',()=>{
  assert.equal(model.normalize(ready({competitive:{rank:35,averageRentPerSqm:3000}})).canTakeToWork,true);
  const rank36=model.normalize(ready({competitive:{rank:36,averageRentPerSqm:3000}}));
  assert.equal(rank36.top35,false);assert.ok(rank36.eligibility.reasons.includes('cluster_not_top35'));
  assert.ok(model.evaluate(ready({competitive:{averageRentPerSqm:3000}})).reasons.includes('cluster_rank_unknown'));
});

test('every required technical value is validated and windows-open is conditional',()=>{
  const incomplete=model.normalize(ready({address:'',rentMonthly:null,area:null,areaConfirmed:'no',separateEntrance:'unknown',hasWindows:'yes',windowsOpen:'unknown',ceilingHeight:null,ceilingHeightConfirmed:'no',repair:'unknown',competitive:{rank:12}}));
  assert.equal(incomplete.canTakeToWork,false);
  assert.deepEqual(incomplete.eligibility.missingFields,['address','rentMonthly','area','areaConfirmed','pricePerSqm','separateEntrance','windowsOpen','ceilingHeight','ceilingHeightConfirmed','repair','competitiveAverage']);
  const noWindows=model.normalize(ready({hasWindows:'no',windowsOpen:'yes'}));
  assert.equal(noWindows.windowsOpen,'unknown');assert.equal(noWindows.eligibility.required.windowsOpen,true);assert.equal(noWindows.canTakeToWork,true);
});

test('area decision is prefilled from the range but a saved manual decision wins',()=>{
  const automaticYes=model.normalize(ready({area:120,areaConfirmed:undefined,areaConfirmedSource:undefined}));
  assert.equal(automaticYes.areaConfirmed,'yes');assert.equal(automaticYes.areaConfirmedSource,'automatic');
  const automaticNo=model.normalize(ready({area:160,areaConfirmed:undefined,areaConfirmedSource:undefined}));
  assert.equal(automaticNo.areaConfirmed,'no');assert.equal(automaticNo.areaConfirmedSource,'automatic');
  const manualNo=model.normalize(ready({area:120,areaConfirmed:'no',areaConfirmedSource:'manual'}));
  assert.equal(manualNo.areaConfirmed,'no');assert.equal(manualNo.canTakeToWork,false);
  const manualYes=model.normalize(ready({area:160,areaConfirmed:'yes',areaConfirmedSource:'manual'}));
  assert.equal(manualYes.areaConfirmed,'yes');assert.equal(manualYes.canTakeToWork,true);
});

test('nested technical input and Russian option labels normalize deterministically',()=>{
  const card=model.normalize({
    ...ready(),
    areaConfirmed:undefined,separateEntrance:undefined,hasWindows:undefined,windowsOpen:undefined,
    ceilingHeight:undefined,ceilingHeightConfirmed:undefined,repair:undefined,
    technical:{areaConfirmed:'да',separateEntrance:'нет',windows:'да',windowsOpen:'нет',ceilingHeight:'4,25',ceilingHeightConfirmed:'да',repair:'черновой'},
  });
  assert.equal(card.areaConfirmed,'yes');assert.equal(card.separateEntrance,'no');assert.equal(card.hasWindows,'yes');assert.equal(card.windowsOpen,'no');
  assert.equal(card.ceilingHeight,4.25);assert.equal(card.ceilingHeightConfirmed,'yes');assert.equal(card.repair,'rough');assert.equal(card.canTakeToWork,true);
});

test('manual cluster and competitive fallbacks preserve provenance and participate in the strict gate',()=>{
  const card=model.normalize(ready({
    cluster:{name:'Лефортово',status:'inside',hasSlogiCenter:false,resolutionSource:'manual'},
    competitive:{rank:18,averageRentPerSqm:4100,resolutionSource:'manual'},
  }));
  assert.equal(card.cluster.resolutionSource,'manual');
  assert.equal(card.competitive.resolutionSource,'manual');
  assert.equal(card.competitive.isTop35,true);
  assert.equal(card.canTakeToWork,true);

  const automatic=model.normalize(ready({
    cluster:{id:'cluster-1',status:'inside',hasSlogiCenter:false,resolution_source:'automatic'},
    competitive:{rank:4,averageRentPerSqm:3900,resolution_source:'automatic'},
  }));
  assert.equal(automatic.cluster.resolutionSource,'automatic');
  assert.equal(automatic.competitive.resolutionSource,'automatic');
});

test('listing URL, coordinates and manual overrides survive normalization',()=>{
  const card=model.normalize(ready({
    listingUrl:'https://www.cian.ru/rent/commercial/123456789',
    geo:{lat:'55,7558',lng:'37,6176',resolutionSource:'manual'},
    pricePerSqmOverride:'3500',
    competitive:{rank:33,averageRentPerSqm:3200,comparisonPercentOverride:'9,4',resolutionSource:'manual'},
  }));
  assert.equal(card.listingUrl,'https://www.cian.ru/rent/commercial/123456789');
  assert.deepEqual(card.geo,{lat:55.7558,lng:37.6176,resolutionSource:'manual'});
  assert.equal(card.pricePerSqm,3500);assert.equal(card.competitive.deltaPercent,9.4);assert.equal(card.competitive.isTop35,true);
  assert.equal(model.normalize({...ready(),listingUrl:'javascript:alert(1)'}).listingUrl,'');
});
