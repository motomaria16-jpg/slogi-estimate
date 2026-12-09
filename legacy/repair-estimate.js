(function repairEstimateModule(root,factory){
  'use strict';
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  if(root)root.SlogiRepairEstimate=api;
})(typeof window!=='undefined'?window:globalThis,function repairEstimateFactory(){
  'use strict';

  const SCHEMA_VERSION=1;
  const SUBSECTION_KINDS=Object.freeze(['furniture','equipment','finishing','work']);
  const SUBSECTION_LABELS=Object.freeze({
    furniture:'Мебель',
    equipment:'Оснащение',
    finishing:'Отделка',
    work:'Работа'
  });
  const SECTION_SCOPES=Object.freeze(['fixed','cabinet','restroom']);
  const QUANTITY_RULES=Object.freeze(['area','restroomArea','areaMinusRestroom','monthlyRent']);
  const METRIC_FIELDS=Object.freeze(['area','ceilingHeight','restroomArea','monthlyRent']);
  const DOCUMENT_KINDS=Object.freeze([
    'customOrders',
    'repairRoadmap',
    'purchaseSpecification',
    'paymentSchedule',
    'fullEstimate'
  ]);
  const DOCUMENT_TITLES=Object.freeze({
    customOrders:'Список заказных позиций',
    repairRoadmap:'ДК ремонта',
    purchaseSpecification:'Полная спецификация для закупок',
    paymentSchedule:'График и форма платежей',
    fullEstimate:'Полная смета ремонта'
  });
  const clone=value=>value==null?value:JSON.parse(JSON.stringify(value));
  const text=value=>String(value==null?'':value).trim();
  const has=(value,key)=>Object.prototype.hasOwnProperty.call(value,key);

  function number(value){
    if(value==null||text(value)==='')return null;
    const parsed=Number(String(value).replace(/\s+/g,'').replace(',','.'));
    return Number.isFinite(parsed)?parsed:null;
  }
  function nonNegative(value,fallback=0){
    const parsed=number(value);
    return parsed==null||parsed<0?fallback:Number(parsed.toFixed(2));
  }
  function count(value,fallback=0){
    const parsed=number(value);
    return parsed==null||parsed<0?fallback:Math.trunc(parsed);
  }
  function safeUrl(value){
    const raw=text(value);
    if(!raw)return'';
    try{
      const parsed=new URL(raw);
      return ['http:','https:'].includes(parsed.protocol)?parsed.toString():'';
    }catch(_error){return'';}
  }
  function nextId(items,prefix){
    const used=new Set((Array.isArray(items)?items:[]).map(item=>text(item&&item.id)));
    let index=1,id=`${prefix}-${index}`;
    while(used.has(id)){index+=1;id=`${prefix}-${index}`;}
    return id;
  }
  function persistentId(items,prefix){
    const used=new Set((Array.isArray(items)?items:[]).map(item=>text(item&&item.id)));
    const cryptoApi=typeof globalThis==='object'&&globalThis.crypto?globalThis.crypto:null;
    let id='';
    do{
      let token='';
      if(cryptoApi&&typeof cryptoApi.randomUUID==='function')token=cryptoApi.randomUUID();
      else if(cryptoApi&&typeof cryptoApi.getRandomValues==='function'){
        const values=new Uint32Array(4);cryptoApi.getRandomValues(values);
        token=Array.from(values,value=>value.toString(36)).join('-');
      }else token=`${Date.now().toString(36)}-${Math.random().toString(36).slice(2,12)}`;
      id=`${prefix}-${token}`;
    }while(used.has(id));
    return id;
  }
  function dateOnly(value){
    const raw=text(value);
    if(!raw)return'';
    if(/^\d{4}-\d{2}-\d{2}$/.test(raw)){
      const date=new Date(`${raw}T12:00:00Z`);
      return !Number.isNaN(date.getTime())&&date.toISOString().slice(0,10)===raw?raw:'';
    }
    const parsed=new Date(raw);
    return Number.isNaN(parsed.getTime())?'':parsed.toISOString().slice(0,10);
  }
  function addDays(value,days){
    const source=dateOnly(value);
    if(!source)return'';
    const parsed=new Date(`${source}T12:00:00.000Z`);
    parsed.setUTCDate(parsed.getUTCDate()+count(days));
    return parsed.toISOString().slice(0,10);
  }
  function daysBetween(start,end){
    const from=dateOnly(start),to=dateOnly(end);
    if(!from||!to)return 0;
    return Math.max(0,Math.round((new Date(`${to}T12:00:00.000Z`)-new Date(`${from}T12:00:00.000Z`))/86400000));
  }
  function atIso(date){return dateOnly(date)?`${dateOnly(date)}T09:00:00+03:00`:'';}

  function defaultSubsections(sectionId){
    return SUBSECTION_KINDS.map(kind=>({id:`${sectionId}-${kind}`,kind,name:SUBSECTION_LABELS[kind],items:[]}));
  }
  function defaultSettings(){
    const sections=[
      {id:'cabinet',name:'Кабинет {n}',scope:'cabinet'},
      {id:'restroom',name:'Санузел {n}',scope:'restroom'},
      {id:'reception',name:'Ресепшен',scope:'fixed'}
    ].map(section=>Object.assign({},section,{subsections:defaultSubsections(section.id)}));
    return{schemaVersion:SCHEMA_VERSION,sections,updatedAt:null,updatedById:null};
  }
  function subsectionKind(value){
    const raw=text(value).toLowerCase();
    if(SUBSECTION_KINDS.includes(raw))return raw;
    return SUBSECTION_KINDS.find(kind=>SUBSECTION_LABELS[kind].toLowerCase()===raw)||'';
  }
  function normalizeTemplateItem(source={},kind='',fallbackId='item-1'){
    const input=source&&typeof source==='object'?source:{};
    const item=Object.assign({},clone(input),{
      id:text(input.id)||fallbackId,
      name:text(input.name),
      price:nonNegative(input.price,null),
      link:safeUrl(input.link||input.url),
      quantity:nonNegative(input.quantity,has(input,'quantity')?null:1),
      unit:text(input.unit)||'шт.',
      customMade:kind==='furniture'&&Boolean(input.customMade!=null?input.customMade:input.madeToOrder)
    });
    if(has(input,'notes'))item.notes=text(input.notes);
    if(has(input,'procurement'))item.procurement=input.procurement!==false;
    if(has(input,'quantityRule'))item.quantityRule=QUANTITY_RULES.includes(input.quantityRule)?input.quantityRule:'';
    if(has(input,'priceRule'))item.priceRule=input.priceRule==='monthlyRent'?'monthlyRent':'';
    return item;
  }
  function normalizeSubsection(source={},sectionId='',fallbackKind=''){
    const input=source&&typeof source==='object'?source:{};
    const kind=subsectionKind(input.kind||input.name||fallbackKind);
    if(!kind)return null;
    const id=text(input.id)||`${sectionId}-${kind}`;
    const items=(Array.isArray(input.items)?input.items:[]).map((item,index)=>normalizeTemplateItem(item,kind,`${id}-item-${index+1}`));
    return Object.assign({},clone(input),{id,kind,name:text(input.name)||SUBSECTION_LABELS[kind],items});
  }
  function normalizeSection(source={},index=0){
    const input=source&&typeof source==='object'?source:{};
    const id=text(input.id)||`section-${index+1}`;
    const scope=SECTION_SCOPES.includes(text(input.scope))?text(input.scope):'fixed';
    const byKind=new Map();
    (Array.isArray(input.subsections)?input.subsections:[]).forEach(item=>{
      const subsection=normalizeSubsection(item,id);
      if(subsection)byKind.set(subsection.kind,subsection);
    });
    return Object.assign({},clone(input),{
      id,
      name:text(input.name)||'Новый раздел',
      scope,
      subsections:SUBSECTION_KINDS.flatMap(kind=>byKind.has(kind)?[byKind.get(kind)]:[])
    });
  }
  function normalizeSettings(source){
    if(source==null)return defaultSettings();
    const input=source&&typeof source==='object'?source:{};
    return Object.assign({},clone(input),{
      schemaVersion:SCHEMA_VERSION,
      sections:(Array.isArray(input.sections)?input.sections:[]).map(normalizeSection),
      updatedAt:text(input.updatedAt)||null,
      updatedById:text(input.updatedById)||null
    });
  }
  function settingsSignature(source){
    const settings=normalizeSettings(source);
    const serialized=JSON.stringify({schemaVersion:settings.schemaVersion,catalogVersion:text(settings.catalogVersion),sections:settings.sections});
    return `v2-${hashString(serialized,2166136261)}-${hashString(serialized,3335557771)}-${serialized.length}`;
  }
  function importCatalog(source,catalog={}){
    const settings=normalizeSettings(source),version=text(catalog.catalogVersion);
    if(!version||!Array.isArray(catalog.sections)||!catalog.sections.length)throw new Error('В таблице не найден шаблон сметы.');
    if(text(settings.catalogVersion)===version)return settings;
    const previousNotes=catalog.previousNotesById;
    const migratingNotes=/^slogi-matrix-v1(?:-|$)/.test(text(settings.catalogVersion))&&previousNotes&&typeof previousNotes==='object';
    const knownIds=new Set(Array.isArray(settings.importedCatalogIds)?settings.importedCatalogIds:[]);
    const nextIds=new Set(knownIds);
    for(const imported of normalizeSettings(catalog).sections){
      const sectionKey=JSON.stringify([imported.id]);
      nextIds.add(sectionKey);
      let section=settings.sections.find(item=>item.id===imported.id);
      if(!section&&!knownIds.has(sectionKey)){
        section=Object.assign({},imported,{subsections:[]});
        settings.sections.push(section);
      }
      for(const sourceSubsection of imported.subsections){
        const subsectionKey=JSON.stringify([imported.id,sourceSubsection.kind]);
        nextIds.add(subsectionKey);
        let subsection=section&&section.subsections.find(item=>item.kind===sourceSubsection.kind);
        if(section&&!subsection&&!knownIds.has(subsectionKey)){
          subsection=Object.assign({},sourceSubsection,{items:[]});
          section.subsections.push(subsection);
        }
        for(const row of sourceSubsection.items){
          const itemKey=JSON.stringify([imported.id,sourceSubsection.kind,row.id]);
          nextIds.add(itemKey);
          if(!subsection)continue;
          const existing=subsection.items.find(item=>item.id===row.id);
          if(!existing&&!knownIds.has(itemKey))subsection.items.push(row);
          if(existing&&migratingNotes&&has(previousNotes,row.id)){
            const prior=text(previousNotes[row.id]);
            const current=text(existing.notes);
            if(current===prior)existing.notes=row.notes;
            else{
              const knownNotes=new Set([prior,current].flatMap(notes=>notes.split(' · ')));
              const supplement=text(row.notes).split(' · ').filter(part=>!knownNotes.has(part));
              if(supplement.length)existing.notes=[current,...supplement].filter(Boolean).join(' · ');
            }
          }
        }
      }
    }
    settings.catalogVersion=version;
    settings.importedCatalogIds=Array.from(nextIds);
    return normalizeSettings(settings);
  }
  function stampSettings(settings,command,context){
    settings.updatedAt=text(context&&context.now)||new Date().toISOString();
    settings.updatedById=text(command&&command.actorId)||settings.updatedById||null;
    return settings;
  }
  function findSection(settings,sectionId){
    const section=settings.sections.find(item=>item.id===text(sectionId));
    if(!section)throw new Error('Раздел сметы не найден.');
    return section;
  }
  function findSubsection(section,subsectionIdOrKind){
    const requested=text(subsectionIdOrKind),kind=subsectionKind(requested);
    const subsection=section.subsections.find(item=>item.id===requested||(kind&&item.kind===kind));
    if(!subsection)throw new Error('Подраздел сметы не найден.');
    return subsection;
  }
  function addSection(source,command={},context={}){
    const settings=normalizeSettings(source),name=text(command.name);
    if(!name)throw new Error('Укажите название раздела.');
    const scope=SECTION_SCOPES.includes(text(command.scope))?text(command.scope):'fixed';
    const id=text(command.id)||persistentId(settings.sections,'section');
    if(settings.sections.some(item=>item.id===id))throw new Error('Раздел с таким идентификатором уже существует.');
    const subsections=Array.isArray(command.subsections)?command.subsections:defaultSubsections(id);
    settings.sections.push(normalizeSection({id,name,scope,subsections},settings.sections.length));
    return stampSettings(settings,command,context);
  }
  function updateSection(source,command={},context={}){
    const settings=normalizeSettings(source),section=findSection(settings,command.sectionId||command.id);
    if(Object.prototype.hasOwnProperty.call(command,'name')){
      const name=text(command.name);if(!name)throw new Error('Укажите название раздела.');section.name=name;
    }
    if(Object.prototype.hasOwnProperty.call(command,'scope')){
      const scope=text(command.scope);if(!SECTION_SCOPES.includes(scope))throw new Error('Неизвестный тип раздела.');section.scope=scope;
    }
    return stampSettings(settings,command,context);
  }
  function removeSection(source,command={},context={}){
    const settings=normalizeSettings(source),id=text(command.sectionId||command.id);
    if(!settings.sections.some(item=>item.id===id))throw new Error('Раздел сметы не найден.');
    settings.sections=settings.sections.filter(item=>item.id!==id);
    return stampSettings(settings,command,context);
  }
  function addSubsection(source,command={},context={}){
    const settings=normalizeSettings(source),section=findSection(settings,command.sectionId),kind=subsectionKind(command.kind||command.name);
    if(!kind)throw new Error('Выберите подраздел: мебель, оснащение, отделка или работа.');
    if(section.subsections.some(item=>item.kind===kind))throw new Error('Такой подраздел уже добавлен.');
    section.subsections.push(normalizeSubsection({id:text(command.id)||persistentId(section.subsections,`${section.id}-${kind}`),kind,name:text(command.name)||SUBSECTION_LABELS[kind],items:command.items},section.id,kind));
    section.subsections.sort((a,b)=>SUBSECTION_KINDS.indexOf(a.kind)-SUBSECTION_KINDS.indexOf(b.kind));
    return stampSettings(settings,command,context);
  }
  function removeSubsection(source,command={},context={}){
    const settings=normalizeSettings(source),section=findSection(settings,command.sectionId),subsection=findSubsection(section,command.subsectionId||command.kind);
    section.subsections=section.subsections.filter(item=>item.id!==subsection.id);
    return stampSettings(settings,command,context);
  }
  function addTemplateItem(source,command={},context={}){
    const settings=normalizeSettings(source),section=findSection(settings,command.sectionId),subsection=findSubsection(section,command.subsectionId||command.kind);
    const row=command.item&&typeof command.item==='object'?command.item:command;
    if(!text(row.name))throw new Error('Укажите название траты.');
    const id=text(row.id)||persistentId(subsection.items,`${subsection.id}-item`);
    if(subsection.items.some(item=>item.id===id))throw new Error('Строка с таким идентификатором уже существует.');
    subsection.items.push(normalizeTemplateItem(Object.assign({},row,{id}),subsection.kind,id));
    return stampSettings(settings,command,context);
  }
  function updateTemplateItem(source,command={},context={}){
    const settings=normalizeSettings(source),section=findSection(settings,command.sectionId),subsection=findSubsection(section,command.subsectionId||command.kind);
    const index=subsection.items.findIndex(item=>item.id===text(command.itemId||command.id));
    if(index<0)throw new Error('Строка сметы не найдена.');
    const patch=command.patch&&typeof command.patch==='object'?command.patch:command;
    const updated=normalizeTemplateItem(Object.assign({},subsection.items[index],clone(patch),{id:subsection.items[index].id}),subsection.kind,subsection.items[index].id);
    if(!updated.name)throw new Error('Укажите название траты.');
    subsection.items[index]=updated;
    return stampSettings(settings,command,context);
  }
  function removeTemplateItem(source,command={},context={}){
    const settings=normalizeSettings(source),section=findSection(settings,command.sectionId),subsection=findSubsection(section,command.subsectionId||command.kind),id=text(command.itemId||command.id);
    if(!subsection.items.some(item=>item.id===id))throw new Error('Строка сметы не найдена.');
    subsection.items=subsection.items.filter(item=>item.id!==id);
    return stampSettings(settings,command,context);
  }

  function workOf(project){
    const card=project&&project.phase0&&project.phase0.spaceCard||{};
    return card.work&&typeof card.work==='object'?card.work:{};
  }
  function metricsOf(project){
    const card=project&&project.phase0&&project.phase0.spaceCard||{},technical=card.technical&&typeof card.technical==='object'?card.technical:{};
    return{
      area:nonNegative(card.area??project?.area,null),
      ceilingHeight:nonNegative(card.ceilingHeight??technical.ceilingHeight??project?.ceilingHeight,null),
      restroomArea:nonNegative(card.restroomArea??technical.restroomArea,null),
      monthlyRent:nonNegative(card.rentMonthly??project?.rentMonthly??project?.phase0?.rent?.amount,null)
    };
  }
  function assertProject(project){
    const next=clone(project),card=next&&next.phase0&&next.phase0.spaceCard;
    if(!card)throw new Error('Карточка помещения не найдена.');
    card.work=Object.assign({},card.work||{});
    if(!card.work.approval||text(card.work.approval.status)!=='agreed')throw new Error('Сначала завершите согласование помещения.');
    if(!card.work.repair||typeof card.work.repair!=='object')throw new Error('Этап ремонта ещё не начат.');
    card.work.repair=Object.assign({},card.work.repair);
    if(!card.work.repair.stage)throw new Error('Этап ремонта ещё не начат.');
    return{next,card,work:card.work,repair:card.work.repair};
  }
  function assertDocumentsEditable(state){
    if(state.repair.documentPack&&text(state.repair.documentPack.status)==='agreed')throw new Error('Документы уже согласованы.');
    if(text(state.repair.stage)!=='documents')throw new Error('Подготовка документов для ремонта уже завершена.');
    return state;
  }
  function instanceName(section,index){
    if(section.scope==='fixed')return section.name;
    return section.name.includes('{n}')?section.name.replace(/\{n\}/g,String(index)):`${section.name} ${index}`;
  }
  function templateItemSnapshot(item){
    const snapshot={name:item.name,price:item.price,quantity:item.quantity,unit:item.unit,link:item.link,customMade:Boolean(item.customMade)};
    for(const field of ['notes','procurement','quantityRule','quantityFactor','priceRule'])if(has(item,field))snapshot[field]=item[field];
    return snapshot;
  }
  function calculatedQuantity(rule,factor,metrics){
    if(!QUANTITY_RULES.includes(rule))return factor;
    const restroomArea=metrics.restroomsCount===0?0:metrics.restroomArea;
    const base=rule==='areaMinusRestroom'
      ?(metrics.area==null||restroomArea==null?null:Math.max(0,metrics.area-restroomArea*metrics.restroomsCount))
      :metrics[rule];
    return base==null||factor==null?null:nonNegative(base*factor,null);
  }
  function estimateSections(settings,cabinetsCount,restroomsCount,metrics){
    const result=[];
    const bases=Object.assign({},metrics,{restroomsCount});
    settings.sections.forEach(section=>{
      const repetitions=section.scope==='cabinet'?cabinetsCount:(section.scope==='restroom'?restroomsCount:1);
      for(let index=1;index<=repetitions;index+=1){
        if(section.scope!=='fixed'&&count(section.roomIndex)&&index!==count(section.roomIndex))continue;
        const instanceId=section.scope==='fixed'?section.id:`${section.id}-${index}`;
        result.push({
          id:instanceId,
          templateSectionId:section.id,
          scope:section.scope,
          index:section.scope==='fixed'?null:index,
          name:instanceName(section,index),
          templateName:instanceName(section,index),
          subsections:section.subsections.map(subsection=>({
            id:`${instanceId}-${subsection.kind}`,
            templateSubsectionId:subsection.id,
            kind:subsection.kind,
            name:subsection.name,
            templateName:subsection.name,
            items:subsection.items.filter(item=>!count(item.roomIndex)||index===count(item.roomIndex)).map((item,itemIndex)=>{
              const materialized=normalizeTemplateItem(Object.assign({},item,{
                id:`${instanceId}-${subsection.kind}-${item.id||itemIndex+1}`,
                templateItemId:item.id
              }),subsection.kind,`${instanceId}-${subsection.kind}-item-${itemIndex+1}`);
              if(QUANTITY_RULES.includes(item.quantityRule)){
                materialized.quantityFactor=item.quantity;
                materialized.quantity=calculatedQuantity(item.quantityRule,item.quantity,bases);
              }
              if(item.priceRule==='monthlyRent')materialized.price=bases.monthlyRent;
              materialized.templateSnapshot=templateItemSnapshot(materialized);
              return materialized;
            })
          }))
        });
      }
    });
    return result;
  }
  function normalizeEstimateItem(source={},kind='',fallbackId='item-1'){
    return normalizeTemplateItem(source,kind,fallbackId);
  }
  function normalizeEstimate(source={}){
    const input=source&&typeof source==='object'?source:{};
    const sections=(Array.isArray(input.sections)?input.sections:[]).map((section,sectionIndex)=>{
      const sectionId=text(section&&section.id)||`section-${sectionIndex+1}`;
      return Object.assign({},clone(section),{
        id:sectionId,
        name:text(section&&section.name)||'Раздел',
        scope:SECTION_SCOPES.includes(text(section&&section.scope))?text(section.scope):'fixed',
        subsections:(Array.isArray(section&&section.subsections)?section.subsections:[]).map((subsection,subsectionIndex)=>{
          const kind=subsectionKind(subsection&&subsection.kind||subsection&&subsection.name)||'equipment';
          const subsectionId=text(subsection&&subsection.id)||`${sectionId}-${kind}-${subsectionIndex+1}`;
          return Object.assign({},clone(subsection),{
            id:subsectionId,kind,name:text(subsection&&subsection.name)||SUBSECTION_LABELS[kind],
            items:(Array.isArray(subsection&&subsection.items)?subsection.items:[]).map((item,itemIndex)=>normalizeEstimateItem(item,kind,`${subsectionId}-item-${itemIndex+1}`))
          });
        })
      });
    });
    return Object.assign({},clone(input),{
      schemaVersion:SCHEMA_VERSION,
      status:['draft','agreed'].includes(text(input.status))?text(input.status):'draft',
      cabinetsCount:count(input.cabinetsCount),
      restroomsCount:count(input.restroomsCount),
      area:number(input.area),
      ceilingHeight:number(input.ceilingHeight),
      restroomArea:number(input.restroomArea),
      monthlyRent:number(input.monthlyRent),
      sections,
      generatedAt:text(input.generatedAt)||null,
      generatedById:text(input.generatedById)||null,
      updatedAt:text(input.updatedAt)||null,
      updatedById:text(input.updatedById)||null
    });
  }
  function estimateOf(project){
    const estimate=workOf(project).repair&&workOf(project).repair.estimate;
    return estimate&&typeof estimate==='object'?normalizeEstimate(estimate):null;
  }
  function calculateEstimate(source){
    const estimate=source&&source.phase0?estimateOf(source):normalizeEstimate(source||{});
    if(!estimate)return{total:0,sections:[],subsections:{}};
    const subsectionTotals=Object.fromEntries(SUBSECTION_KINDS.map(kind=>[kind,0]));
    let total=0;
    const sections=estimate.sections.map(section=>{
      let sectionTotal=0;
      const subsections=section.subsections.map(subsection=>{
        let subsectionTotal=0;
        const items=subsection.items.map(item=>{
          const amount=item.price==null||item.quantity==null?null:Number((item.price*item.quantity).toFixed(2));
          subsectionTotal+=amount||0;
          return Object.assign({},clone(item),{amount});
        });
        subsectionTotal=Number(subsectionTotal.toFixed(2));
        subsectionTotals[subsection.kind]=Number((subsectionTotals[subsection.kind]+subsectionTotal).toFixed(2));
        sectionTotal+=subsectionTotal;
        return Object.assign({},clone(subsection),{items,total:subsectionTotal});
      });
      sectionTotal=Number(sectionTotal.toFixed(2));total+=sectionTotal;
      return Object.assign({},clone(section),{subsections,total:sectionTotal});
    });
    return{total:Number(total.toFixed(2)),sections,subsections:subsectionTotals};
  }
  function markDocumentsOutdated(repair,at){
    if(repair.documentPack&&typeof repair.documentPack==='object'){
      repair.documentPack=Object.assign({},repair.documentPack,{status:'outdated',updatedAt:at});
    }
  }
  function generateEstimate(project,settingsSource,command={},context={}){
    const settings=normalizeSettings(settingsSource),state=assertDocumentsEditable(assertProject(project)),metrics=metricsOf(project),at=text(context.now)||new Date().toISOString();
    for(const field of METRIC_FIELDS)if(has(command,field))metrics[field]=nonNegative(command[field],null);
    const cabinetsCount=count(command.cabinetsCount),restroomsCount=count(command.restroomsCount);
    state.repair.estimate=normalizeEstimate({
      status:'draft',cabinetsCount,restroomsCount,
      ...metrics,
      sections:estimateSections(settings,cabinetsCount,restroomsCount,metrics),
      templateSignature:settingsSignature(settings),templateUpdatedAt:settings.updatedAt,
      generatedAt:at,generatedById:text(command.actorId)||null,updatedAt:at,updatedById:text(command.actorId)||null
    });
    markDocumentsOutdated(state.repair,at);
    state.repair.updatedAt=at;
    return state.next;
  }
  function estimateLocation(project,command){
    const state=estimateSectionLocation(project,command),subsection=findSubsection(state.section,command.subsectionId||command.kind);
    return Object.assign(state,{subsection});
  }
  function estimateState(project){
    const state=assertDocumentsEditable(assertProject(project));
    const estimate=normalizeEstimate(state.repair.estimate||{});
    if(!estimate.generatedAt)throw new Error('Сначала сформируйте смету.');
    return Object.assign(state,{estimate});
  }
  function estimateSectionLocation(project,command){
    const state=estimateState(project),section=findSection(state.estimate,command.sectionId);
    return Object.assign(state,{section});
  }
  function requiredName(value,message){
    const name=text(value);
    if(!name)throw new Error(message);
    return name;
  }
  function appendRemoved(source,key,id){
    source[key]=Array.from(new Set((Array.isArray(source[key])?source[key]:[]).concat([id])));
  }
  function saveEstimateMutation(state,command,context){
    const at=text(context&&context.now)||new Date().toISOString();
    state.estimate.updatedAt=at;state.estimate.updatedById=text(command&&command.actorId)||state.estimate.updatedById||null;
    state.repair.estimate=normalizeEstimate(state.estimate);markDocumentsOutdated(state.repair,at);state.repair.updatedAt=at;
    return state.next;
  }
  function updateEstimate(project,command={},context={}){
    const state=estimateState(project),estimate=state.estimate;
    const patch=command.patch&&typeof command.patch==='object'?command.patch:command;
    if(Object.prototype.hasOwnProperty.call(patch,'cabinetsCount'))estimate.cabinetsCount=count(patch.cabinetsCount);
    if(Object.prototype.hasOwnProperty.call(patch,'restroomsCount'))estimate.restroomsCount=count(patch.restroomsCount);
    for(const field of METRIC_FIELDS)if(has(patch,field))estimate[field]=nonNegative(patch[field],null);
    return saveEstimateMutation(state,command,context);
  }
  function addEstimateSection(project,command={},context={}){
    const state=estimateState(project),name=requiredName(command.name,'Укажите название раздела.');
    const id=persistentId(state.estimate.sections,'estimate-section');
    const kinds=Array.isArray(command.kinds)?command.kinds:SUBSECTION_KINDS;
    const section=normalizeSection({id,name,subsections:defaultSubsections(id).filter(item=>kinds.includes(item.kind))});
    state.estimate.sections.push(section);
    return saveEstimateMutation(state,command,context);
  }
  function updateEstimateSection(project,command={},context={}){
    const state=estimateSectionLocation(project,command),patch=command.patch||command;
    state.section.name=requiredName(patch.name,'Укажите название раздела.');
    return saveEstimateMutation(state,command,context);
  }
  function removeEstimateSection(project,command={},context={}){
    const state=estimateSectionLocation(project,command);
    if(state.section.templateSectionId)appendRemoved(state.estimate,'removedTemplateSectionIds',state.section.id);
    state.estimate.sections=state.estimate.sections.filter(item=>item.id!==state.section.id);
    return saveEstimateMutation(state,command,context);
  }
  function addEstimateSubsection(project,command={},context={}){
    const state=estimateSectionLocation(project,command),kind=subsectionKind(command.kind);
    if(!kind)throw new Error('Выберите подраздел: мебель, оснащение, отделка или работа.');
    if(state.section.subsections.some(item=>item.kind===kind))throw new Error('Такой подраздел уже добавлен.');
    const id=persistentId(state.section.subsections,`${state.section.id}-${kind}`);
    state.section.subsections.push(normalizeSubsection({id,kind,name:command.name},state.section.id));
    return saveEstimateMutation(state,command,context);
  }
  function updateEstimateSubsection(project,command={},context={}){
    const state=estimateLocation(project,command),patch=command.patch||command;
    state.subsection.name=requiredName(patch.name,'Укажите название подраздела.');
    return saveEstimateMutation(state,command,context);
  }
  function removeEstimateSubsection(project,command={},context={}){
    const state=estimateLocation(project,command);
    if(state.subsection.templateSubsectionId)appendRemoved(state.section,'removedTemplateSubsectionIds',state.subsection.templateSubsectionId);
    state.section.subsections=state.section.subsections.filter(item=>item.id!==state.subsection.id);
    return saveEstimateMutation(state,command,context);
  }
  function addEstimateRow(project,command={},context={}){
    const state=estimateLocation(project,command),row=command.row&&typeof command.row==='object'?command.row:command;
    if(!text(row.name))throw new Error('Укажите название траты.');
    const id=text(row.id)||persistentId(state.subsection.items,`${state.subsection.id}-item`);
    if(state.subsection.items.some(item=>item.id===id))throw new Error('Строка с таким идентификатором уже существует.');
    const item=normalizeEstimateItem(Object.assign({},row,{id}),state.subsection.kind,id);
    applyQuantityEdit(item,row,state.estimate);
    applyPriceEdit(item,row,state.estimate);
    state.subsection.items.push(item);
    return saveEstimateMutation(state,command,context);
  }
  function updateEstimateRow(project,command={},context={}){
    const state=estimateLocation(project,command),index=state.subsection.items.findIndex(item=>item.id===text(command.itemId||command.id));
    if(index<0)throw new Error('Строка сметы не найдена.');
    const patch=command.patch&&typeof command.patch==='object'?command.patch:command;
    const row=normalizeEstimateItem(Object.assign({},state.subsection.items[index],clone(patch),{id:state.subsection.items[index].id}),state.subsection.kind,state.subsection.items[index].id);
    if(!row.name)throw new Error('Укажите название траты.');
    applyQuantityEdit(row,patch,state.estimate);
    applyPriceEdit(row,patch,state.estimate);
    state.subsection.items[index]=row;
    return saveEstimateMutation(state,command,context);
  }
  function applyQuantityEdit(row,patch,estimate){
    if(has(patch,'quantityRule'))row.quantityRule=QUANTITY_RULES.includes(patch.quantityRule)?patch.quantityRule:'';
    if(has(patch,'quantityFactor'))row.quantityFactor=nonNegative(patch.quantityFactor,null);
    if(has(patch,'quantity')){
      row.quantityOverride=true;
    }else if(has(patch,'quantityRule')||has(patch,'quantityFactor')){
      row.quantityOverride=false;
      if(row.quantityRule)row.quantity=calculatedQuantity(row.quantityRule,has(row,'quantityFactor')?row.quantityFactor:1,estimate);
    }
  }
  function applyPriceEdit(row,patch,estimate){
    if(has(patch,'price')){
      row.priceOverride=true;
    }else if(has(patch,'priceRule')){
      row.priceOverride=false;
      if(row.priceRule==='monthlyRent')row.price=estimate.monthlyRent;
    }
  }
  function refreshEstimateDerivedValues(project){
    const estimate=project?.phase0?.spaceCard?.work?.repair?.estimate;
    for(const section of estimate?.sections||[]){
      for(const subsection of section.subsections){
        for(const row of subsection.items){
          if(QUANTITY_RULES.includes(row.quantityRule)&&!row.quantityOverride
            &&(row.quantityOverride===false||!row.templateSnapshot||row.quantity===row.templateSnapshot.quantity)){
            row.quantity=calculatedQuantity(row.quantityRule,has(row,'quantityFactor')?row.quantityFactor:1,estimate);
            if(row.templateSnapshot)row.templateSnapshot.quantity=row.quantity;
          }
          if(row.priceRule==='monthlyRent'&&!row.priceOverride
            &&(row.priceOverride===false||!row.templateSnapshot||row.price===row.templateSnapshot.price)){
            row.price=estimate.monthlyRent;
            if(row.templateSnapshot)row.templateSnapshot.price=row.price;
          }
        }
      }
    }
    return project;
  }
  function removeEstimateRow(project,command={},context={}){
    const state=estimateLocation(project,command),id=text(command.itemId||command.id);
    const removed=state.subsection.items.find(item=>item.id===id);
    if(!removed)throw new Error('Строка сметы не найдена.');
    if(text(removed.templateItemId))appendRemoved(state.subsection,'removedTemplateItemIds',text(removed.templateItemId));
    state.subsection.items=state.subsection.items.filter(item=>item.id!==id);
    return saveEstimateMutation(state,command,context);
  }
  function flatEstimateRows(summary){
    return summary.sections.flatMap(section=>section.subsections.flatMap(subsection=>subsection.items.map(item=>({
      id:item.id,sectionId:section.id,sectionName:section.name,subsectionId:subsection.id,subsectionKind:subsection.kind,subsectionName:subsection.name,
      sourceKey:documentSourceKey(section,subsection,item),
      templateVariant:item.templateSnapshot&&(['name','price','unit','link','notes','customMade'].some(field=>item[field]!==item.templateSnapshot[field])
        ||(item.quantity==null)!==(item.templateSnapshot.quantity==null)),
      name:item.name,price:item.price,quantity:item.quantity,unit:item.unit,amount:item.amount,link:item.link,customMade:Boolean(item.customMade),
      ...(has(item,'notes')?{notes:item.notes}:{}),...(has(item,'procurement')?{procurement:item.procurement}:{})
    }))));
  }
  function keyPart(value){return encodeURIComponent(text(value));}
  function documentSourceKey(section={},subsection={},item={}){
    const templateSectionId=text(section.templateSectionId),templateSubsectionId=text(subsection.templateSubsectionId)||text(subsection.kind),templateItemId=text(item.templateItemId);
    if(templateSectionId&&templateSubsectionId&&templateItemId)return`template:${keyPart(templateSectionId)}:${keyPart(templateSubsectionId)}:${keyPart(templateItemId)}`;
    return`estimate:${keyPart(section.id)}:${keyPart(subsection.id)}:${keyPart(item.id)}`;
  }
  function hashString(source,seed){
    let hash=seed;
    for(let index=0;index<source.length;index+=1){hash^=source.charCodeAt(index);hash=Math.imul(hash,16777619);}
    return(hash>>>0).toString(36);
  }
  function stableRowId(sourceKey){return`spec-${hashString(text(sourceKey),2166136261)}`;}
  function aggregateRows(rows){
    const grouped=new Map();
    rows.forEach(row=>{
      const source=text(row.sourceKey)||documentSourceKey({id:row.sectionId},{id:row.subsectionId,kind:row.subsectionKind},{id:row.id});
      const difference=JSON.stringify([row.name,row.price,row.unit,row.link,row.customMade,row.quantity==null,row.notes]);
      const group=grouped.get(source)||new Map();
      grouped.set(source,group);
      if(!group.has(difference)){
        const key=row.templateVariant||Array.from(group.values()).some(item=>item.sourceKey===source)
          ?`${source}:variant:${stableRowId(difference)}`:source;
        const merged=Object.assign({},clone(row),{id:stableRowId(key),sourceKey:key,sections:[row.sectionName]});
        delete merged.templateVariant;
        group.set(difference,merged);
      }
      else{
        const target=group.get(difference);
        if(target.quantity!=null)target.quantity=Number((target.quantity+row.quantity).toFixed(2));
        if(target.amount!=null)target.amount=Number((target.amount+row.amount).toFixed(2));
        if(!target.sections.includes(row.sectionName))target.sections.push(row.sectionName);
      }
    });
    return Array.from(grouped.values()).flatMap(group=>Array.from(group.values()));
  }
  function customFurniture(source){
    const estimate=source&&source.phase0?estimateOf(source):normalizeEstimate(source||{});
    if(!estimate)return[];
    return aggregateRows(flatEstimateRows(calculateEstimate(estimate)).filter(row=>row.subsectionKind==='furniture'&&row.customMade));
  }
  function deriveLeaseStartDate(project,command={}){
    const approval=workOf(project).approval||{},signedLease=approval.documents&&approval.documents.signedLease||{};
    return dateOnly(command.startDate||command.signedLeaseDate||approval.leaseStartDate||approval.signedLeaseDate||signedLease.signedAt||signedLease.leaseStartDate);
  }
  function defaultMilestones(startDate,durationDays){
    const duration=Math.max(1,count(durationDays,60));
    const offsets=[0,.1,.35,.65,.85,1].map(ratio=>Math.min(duration,Math.max(0,Math.round(duration*ratio))));
    for(let index=1;index<offsets.length;index+=1)offsets[index]=Math.max(offsets[index-1],offsets[index]);
    const names=['Начало ремонта','Подготовка и закупка','Черновые работы','Чистовая отделка','Монтаж мебели и оснащения','Приёмка помещения'];
    return names.map((name,index)=>({id:`milestone-${index+1}`,name,date:addDays(startDate,offsets[index]),offsetDays:offsets[index],status:'planned',controlPoint:true}));
  }
  function normalizeDocumentRow(source={},fallbackId='row-1'){
    const input=source&&typeof source==='object'?source:{};
    const row=Object.assign({},clone(input),{id:text(input.id)||fallbackId});
    if(Object.prototype.hasOwnProperty.call(row,'name'))row.name=text(row.name);
    if(Object.prototype.hasOwnProperty.call(row,'link'))row.link=safeUrl(row.link);
    if(has(row,'price'))row.price=nonNegative(row.price,null);
    if(has(row,'quantity'))row.quantity=nonNegative(row.quantity,null);
    if(has(row,'amount'))row.amount=nonNegative(row.amount,null);
    if(has(row,'offsetDays'))row.offsetDays=count(row.offsetDays);
    if(Object.prototype.hasOwnProperty.call(row,'percent'))row.percent=nonNegative(row.percent);
    if(Object.prototype.hasOwnProperty.call(row,'date'))row.date=dateOnly(row.date);
    if(Object.prototype.hasOwnProperty.call(row,'sourceKey'))row.sourceKey=text(row.sourceKey);
    return row;
  }
  function documentRowSnapshot(source={}){
    const row=normalizeDocumentRow(source);
    const snapshot={};
    ['name','price','quantity','unit','amount','link','customMade','sectionId','sectionName','subsectionId','subsectionKind','subsectionName','sections','procurement','notes'].forEach(key=>{
      if(Object.prototype.hasOwnProperty.call(row,key))snapshot[key]=clone(row[key]);
    });
    return snapshot;
  }
  function stampGeneratedRows(rows){
    return(Array.isArray(rows)?rows:[]).map(row=>Object.assign({},row,{sourceSnapshot:documentRowSnapshot(row)}));
  }
  function normalizeGeneratedDocument(source={},kind=''){
    const input=source&&typeof source==='object'?source:{},resolvedKind=DOCUMENT_KINDS.includes(text(kind||input.kind))?text(kind||input.kind):'';
    if(!resolvedKind)return null;
    return Object.assign({},clone(input),{
      kind:resolvedKind,title:text(input.title)||DOCUMENT_TITLES[resolvedKind],
      rows:(Array.isArray(input.rows)?input.rows:[]).map((row,index)=>normalizeDocumentRow(row,`${resolvedKind}-row-${index+1}`)),
      meta:input.meta&&typeof input.meta==='object'?clone(input.meta):{},
      updatedAt:text(input.updatedAt)||null,updatedById:text(input.updatedById)||null
    });
  }
  function normalizeDocumentPack(source={}){
    const input=source&&typeof source==='object'?source:{},documents=input.documents&&typeof input.documents==='object'?input.documents:{};
    const normalized={};
    DOCUMENT_KINDS.forEach(kind=>{
      if(!Object.prototype.hasOwnProperty.call(documents,kind))return;
      const document=normalizeGeneratedDocument(documents[kind],kind);if(document)normalized[kind]=document;
    });
    return Object.assign({},clone(input),{
      schemaVersion:SCHEMA_VERSION,status:['draft','outdated','agreed'].includes(text(input.status))?text(input.status):'draft',
      startDate:dateOnly(input.startDate),documents:normalized,
      generatedAt:text(input.generatedAt)||null,generatedById:text(input.generatedById)||null,
      updatedAt:text(input.updatedAt)||null,updatedById:text(input.updatedById)||null
    });
  }
  function reconcileRoadmapPack(source,command={},context={}){
    const pack=normalizeDocumentPack(source||{}),roadmap=pack.documents.repairRoadmap;
    if(!roadmap)return pack;
    const startDate=dateOnly(pack.startDate),at=text(context.now)||new Date().toISOString(),actorId=text(command.actorId)||pack.updatedById||null;
    roadmap.rows=(Array.isArray(roadmap.rows)?roadmap.rows:[])
      .map((row,index)=>({row:normalizeDocumentRow(row,`repairRoadmap-row-${index+1}`),index}))
      .sort((left,right)=>{
        const leftDate=dateOnly(left.row.date),rightDate=dateOnly(right.row.date);
        if(leftDate&&rightDate&&leftDate!==rightDate)return leftDate.localeCompare(rightDate);
        if(leftDate&&!rightDate)return-1;
        if(!leftDate&&rightDate)return 1;
        return left.index-right.index;
      })
      .map(item=>{
        const row=item.row,rowDate=dateOnly(row.date);
        return Object.assign({},row,rowDate&&startDate?{offsetDays:daysBetween(startDate,rowDate)}:{});
      });
    const datedRows=roadmap.rows.filter(row=>dateOnly(row.date)),endDate=datedRows.length?dateOnly(datedRows[datedRows.length-1].date):startDate;
    roadmap.meta=Object.assign({},roadmap.meta,{
      startDate,
      endDate,
      durationDays:startDate&&endDate?Math.max(0,daysBetween(startDate,endDate)):0
    });
    pack.documents.repairRoadmap=normalizeGeneratedDocument(roadmap,'repairRoadmap');
    const payments=pack.documents.paymentSchedule;
    if(payments){
      const milestones=new Map(roadmap.rows.map(row=>[text(row.id),row]));
      payments.rows=(Array.isArray(payments.rows)?payments.rows:[]).map((sourceRow,index)=>{
        const row=normalizeDocumentRow(sourceRow,`paymentSchedule-row-${index+1}`),milestoneId=text(row.milestoneId),milestone=milestones.get(milestoneId);
        if(milestone)return normalizeDocumentRow(Object.assign({},row,{date:dateOnly(milestone.date),milestoneName:milestone.name}),row.id);
        return normalizeDocumentRow(Object.assign({},row,{milestoneId:'',milestoneName:''}),row.id);
      });
      if(command.touchLinkedPayments){payments.updatedAt=at;payments.updatedById=actorId;}
      pack.documents.paymentSchedule=normalizeGeneratedDocument(payments,'paymentSchedule');
    }
    return normalizeDocumentPack(pack);
  }
  function documentsOf(project){
    const pack=workOf(project).repair&&workOf(project).repair.documentPack;
    return pack&&typeof pack==='object'?normalizeDocumentPack(pack):null;
  }
  function paymentTerms(command,milestones){
    const source=Array.isArray(command.paymentTerms)&&(command.preview||command.paymentTerms.length)?command.paymentTerms:[
      {name:'Аванс',percent:30,milestoneId:'milestone-1'},
      {name:'После выполнения черновых работ',percent:40,milestoneId:'milestone-3'},
      {name:'После чистовой отделки',percent:20,milestoneId:'milestone-4'},
      {name:'После приёмки помещения',percent:10,milestoneId:'milestone-6'}
    ];
    const terms=source.map((item,index)=>Object.assign({},item,{
      id:text(item.id)||`payment-${index+1}`,name:text(item.name)||`Платёж ${index+1}`,
      percent:nonNegative(item.percent),milestoneId:text(item.milestoneId),date:dateOnly(item.date),paymentForm:text(item.paymentForm||command.paymentForm)||'Безналичный расчёт',status:text(item.status)||'planned'
    }));
    const percentTotal=Number(terms.reduce((sum,item)=>sum+item.percent,0).toFixed(2));
    if(!command.preview&&Math.abs(percentTotal-100)>.01)throw new Error('Сумма долей платежей должна составлять 100%.');
    return terms.map(item=>Object.assign({},item,{date:item.date||((milestones.find(milestone=>milestone.id===item.milestoneId)||{}).date||'')}));
  }
  function generateDocuments(project,command={},context={}){
    const state=assertDocumentsEditable(assertProject(project)),estimate=estimateOf(project);
    if(!estimate||!estimate.generatedAt)throw new Error('Сначала сформируйте смету ремонта.');
    const startDate=command.preview&&has(command,'startDate')?dateOnly(command.startDate):deriveLeaseStartDate(project,command);
    if(!startDate&&!command.preview)throw new Error('Укажите дату подписания договора аренды.');
    const at=text(context.now)||new Date().toISOString(),actorId=text(command.actorId)||null,summary=calculateEstimate(estimate);
    const rows=flatEstimateRows(summary),specification=aggregateRows(rows.filter(row=>row.procurement!==false));
    const ordered=aggregateRows(rows.filter(row=>row.subsectionKind==='furniture'&&row.customMade));
    rows.forEach(row=>delete row.templateVariant);
    const milestones=Array.isArray(command.milestones)&&(command.preview||command.milestones.length)?command.milestones.map((item,index)=>normalizeDocumentRow(Object.assign({id:`milestone-${index+1}`,status:'planned',controlPoint:true},item),`milestone-${index+1}`)):defaultMilestones(startDate,command.repairDurationDays);
    const terms=paymentTerms(command,milestones);
    const balanceLast=!terms.some(term=>term.amountOverride)&&Math.abs(terms.reduce((sum,term)=>sum+term.percent,0)-100)<=.001;
    let allocated=0;
    const payments=terms.map((term,index)=>{
      const amount=term.amountOverride?nonNegative(term.amount):balanceLast&&index===terms.length-1
        ?Number((summary.total-allocated).toFixed(2))
        :Number((summary.total*term.percent/100).toFixed(2));
      allocated+=amount;
      return Object.assign({},term,{amount});
    });
    const commonMeta={cabinetsCount:estimate.cabinetsCount,restroomsCount:estimate.restroomsCount,total:summary.total};
    for(const field of METRIC_FIELDS)commonMeta[field]=estimate[field];
    const documents={
      customOrders:{kind:'customOrders',title:DOCUMENT_TITLES.customOrders,rows:stampGeneratedRows(ordered),meta:Object.assign({},commonMeta,{total:Number(ordered.reduce((sum,item)=>sum+item.amount,0).toFixed(2))})},
      repairRoadmap:{kind:'repairRoadmap',title:DOCUMENT_TITLES.repairRoadmap,rows:milestones,meta:Object.assign({},commonMeta,{startDate,endDate:milestones.length?milestones[milestones.length-1].date:startDate,durationDays:count(command.repairDurationDays,60)})},
      purchaseSpecification:{kind:'purchaseSpecification',title:DOCUMENT_TITLES.purchaseSpecification,rows:stampGeneratedRows(specification),meta:Object.assign({},commonMeta,{total:Number(specification.reduce((sum,item)=>sum+item.amount,0).toFixed(2))})},
      paymentSchedule:{kind:'paymentSchedule',title:DOCUMENT_TITLES.paymentSchedule,rows:payments,meta:Object.assign({},commonMeta,{paymentForm:text(command.paymentForm)||'Безналичный расчёт'})},
      fullEstimate:{kind:'fullEstimate',title:DOCUMENT_TITLES.fullEstimate,rows:stampGeneratedRows(rows),meta:Object.assign({},commonMeta,{sectionTotals:summary.sections.map(section=>({id:section.id,name:section.name,total:section.total})),subsectionTotals:summary.subsections})}
    };
    DOCUMENT_KINDS.forEach(kind=>{documents[kind]=normalizeGeneratedDocument(Object.assign({},documents[kind],{updatedAt:at,updatedById:actorId}),kind);});
    state.repair.documentPack=reconcileRoadmapPack({
      status:'draft',startDate,startDateOverride:Boolean(command.startDateOverride),requestedDurationDays:count(command.repairDurationDays,60),
      defaultPaymentForm:text(command.paymentForm)||'Безналичный расчёт',documents,generatedAt:at,generatedById:actorId,updatedAt:at,updatedById:actorId
    },{actorId},{now:at});
    state.repair.updatedAt=at;
    return state.next;
  }
  function generateAll(project,settings,command={},context={}){
    return generateDocuments(generateEstimate(project,settings,command,context),command,context);
  }
  function documentState(project,command){
    const state=assertProject(project),pack=normalizeDocumentPack(state.repair.documentPack||{}),kind=text(command.kind),document=pack.documents[kind];
    if(!DOCUMENT_KINDS.includes(kind)||!document)throw new Error('Документ не найден.');
    if(pack.status==='agreed')throw new Error('Документы уже согласованы.');
    assertDocumentsEditable(state);
    return Object.assign(state,{pack,kind,document});
  }
  function saveDocumentMutation(state,command,context){
    const at=text(context&&context.now)||new Date().toISOString(),actorId=text(command&&command.actorId)||state.pack.updatedById||null;
    if(['customOrders','purchaseSpecification'].includes(state.kind)){
      const total=Number(state.document.rows.reduce((sum,row)=>sum+nonNegative(row.amount),0).toFixed(2));
      state.document.meta=Object.assign({},state.document.meta,{total});
    }
    state.document.updatedAt=at;state.document.updatedById=actorId;state.pack.documents[state.kind]=normalizeGeneratedDocument(state.document,state.kind);
    state.pack.status='draft';state.pack.updatedAt=at;state.pack.updatedById=actorId;state.repair.documentPack=normalizeDocumentPack(state.pack);state.repair.updatedAt=at;
    return state.next;
  }
  function updateDocument(project,command={},context={}){
    const state=documentState(project,command),patch=command.patch&&typeof command.patch==='object'?clone(command.patch):{};
    delete patch.kind;delete patch.rows;
    state.document=Object.assign({},state.document,patch,{kind:state.kind});
    return saveDocumentMutation(state,command,context);
  }
  function addDocumentRow(project,command={},context={}){
    const state=documentState(project,command),row=command.row&&typeof command.row==='object'?command.row:command,id=text(row.id)||nextId(state.document.rows,`${state.kind}-row`);
    if(state.document.rows.some(item=>item.id===id))throw new Error('Строка с таким идентификатором уже существует.');
    state.document.rows.push(normalizeDocumentRow(Object.assign({},row,{id}),id));
    if(state.kind==='repairRoadmap'||state.kind==='paymentSchedule'){
      state.pack.documents[state.kind]=state.document;
      state.pack=reconcileRoadmapPack(state.pack,Object.assign({},command,{touchLinkedPayments:true}),context);
      state.document=state.pack.documents[state.kind];
    }
    return saveDocumentMutation(state,command,context);
  }
  function updateDocumentRow(project,command={},context={}){
    const state=documentState(project,command),index=state.document.rows.findIndex(row=>row.id===text(command.rowId||command.id));
    if(index<0)throw new Error('Строка документа не найдена.');
    const patch=command.patch&&typeof command.patch==='object'?command.patch:command;
    const currentRow=state.document.rows[index],nextPatch=clone(patch);
    if(state.kind==='repairRoadmap'&&Object.prototype.hasOwnProperty.call(nextPatch,'offsetDays')&&!Object.prototype.hasOwnProperty.call(nextPatch,'date'))nextPatch.date=addDays(state.pack.startDate,nextPatch.offsetDays);
    if(state.kind==='repairRoadmap'&&Object.prototype.hasOwnProperty.call(nextPatch,'date')&&!Object.prototype.hasOwnProperty.call(nextPatch,'offsetDays'))nextPatch.offsetDays=daysBetween(state.pack.startDate,nextPatch.date);
    state.document.rows[index]=normalizeDocumentRow(Object.assign({},currentRow,nextPatch,{id:currentRow.id}),currentRow.id);
    if(currentRow.sourceSnapshot&&typeof currentRow.sourceSnapshot==='object'){
      const ignored=new Set(['id','kind','actorId','rowId','sourceSnapshot','manualOverrides']);
      const overrides=new Set(Array.isArray(currentRow.manualOverrides)?currentRow.manualOverrides:[]);
      Object.keys(nextPatch).filter(key=>!ignored.has(key)).forEach(key=>overrides.add(key));
      state.document.rows[index].manualOverrides=Array.from(overrides);
    }
    if(['customOrders','purchaseSpecification','fullEstimate'].includes(state.kind)&&(has(nextPatch,'price')||has(nextPatch,'quantity'))&&!has(nextPatch,'amount')){
      const row=state.document.rows[index];
      row.amount=row.price==null||row.quantity==null?null:Number((row.price*row.quantity).toFixed(2));
    }
    if(state.kind==='paymentSchedule'&&has(nextPatch,'paymentForm')){
      state.document.rows[index].paymentFormOverride=true;
      state.document.meta=Object.assign({},state.document.meta,{paymentForm:text(nextPatch.paymentForm)});
    }
    if(state.kind==='paymentSchedule'&&Object.prototype.hasOwnProperty.call(nextPatch,'date')&&!Object.prototype.hasOwnProperty.call(nextPatch,'milestoneId')&&text(currentRow.milestoneId)){
      state.document.rows[index].milestoneId='';
    }
    if(state.kind==='paymentSchedule'&&has(nextPatch,'amount'))state.document.rows[index].amountOverride=true;
    if(state.kind==='paymentSchedule'&&has(nextPatch,'percent')&&!currentRow.amountOverride){
      state.document.rows[index].amount=Number((nonNegative(state.document.meta.total)*state.document.rows[index].percent/100).toFixed(2));
    }
    if(state.kind==='repairRoadmap'&&(has(nextPatch,'date')||has(nextPatch,'offsetDays')))state.document.rows[index].scheduleOverride=true;
    if(state.kind==='repairRoadmap'||state.kind==='paymentSchedule'){
      state.pack.documents[state.kind]=state.document;
      state.pack=reconcileRoadmapPack(state.pack,Object.assign({},command,{touchLinkedPayments:true}),context);
      state.document=state.pack.documents[state.kind];
    }
    return saveDocumentMutation(state,command,context);
  }
  function removeDocumentRow(project,command={},context={}){
    const state=documentState(project,command),id=text(command.rowId||command.id);
    const removed=state.document.rows.find(row=>row.id===id);
    if(!removed)throw new Error('Строка документа не найдена.');
    if(removed.sourceSnapshot&&typeof removed.sourceSnapshot==='object'){
      const meta=state.document.meta&&typeof state.document.meta==='object'?state.document.meta:{};
      const patch={removedGeneratedRowIds:Array.from(new Set((Array.isArray(meta.removedGeneratedRowIds)?meta.removedGeneratedRowIds:[]).concat([id])))};
      if(text(removed.sourceKey))patch.removedGeneratedRowKeys=Array.from(new Set((Array.isArray(meta.removedGeneratedRowKeys)?meta.removedGeneratedRowKeys:[]).concat([text(removed.sourceKey)])));
      state.document.meta=Object.assign({},meta,patch);
    }
    state.document.rows=state.document.rows.filter(row=>row.id!==id);
    if(state.kind==='repairRoadmap'){
      state.pack.documents.repairRoadmap=state.document;
      state.pack=reconcileRoadmapPack(state.pack,Object.assign({},command,{touchLinkedPayments:true}),context);
      state.document=state.pack.documents.repairRoadmap;
    }
    return saveDocumentMutation(state,command,context);
  }
  function canAgreeDocuments(project){
    const work=workOf(project),pack=documentsOf(project),repair=work.repair||{};
    if(text(work.approval&&work.approval.status)!=='agreed'||!pack||pack.status!=='draft'||repair.stage!=='documents'||!DOCUMENT_KINDS.every(kind=>pack.documents[kind]))return false;
    const fullEstimate=pack.documents.fullEstimate,purchaseSpecification=pack.documents.purchaseSpecification;
    if(!(fullEstimate.rows||[]).length||!(purchaseSpecification.rows||[]).length||nonNegative(fullEstimate.meta&&fullEstimate.meta.total)<=0)return false;
    const roadmap=pack.documents.repairRoadmap.rows||[],payments=pack.documents.paymentSchedule.rows||[];
    if(!roadmap.some(row=>row.controlPoint!==false)||roadmap.some(row=>!text(row.name)||!dateOnly(row.date))||dateOnly(roadmap[0].date)!==dateOnly(pack.startDate))return false;
    const roadmapDates=roadmap.map(row=>dateOnly(row.date));
    if(roadmapDates.some((date,index)=>index>0&&date<roadmapDates[index-1]))return false;
    const roadmapMeta=pack.documents.repairRoadmap.meta||{},expectedDuration=Math.max(0,daysBetween(pack.startDate,roadmapDates[roadmapDates.length-1]));
    if(dateOnly(roadmapMeta.startDate)!==dateOnly(pack.startDate)||dateOnly(roadmapMeta.endDate)!==roadmapDates[roadmapDates.length-1]||count(roadmapMeta.durationDays)!==expectedDuration)return false;
    if(!payments.length||payments.some(row=>!text(row.name)||!dateOnly(row.date)))return false;
    const milestones=new Map(roadmap.map(row=>[text(row.id),row]));
    if(payments.some(row=>text(row.milestoneId)&&(!milestones.has(text(row.milestoneId))||dateOnly(row.date)!==dateOnly(milestones.get(text(row.milestoneId)).date))))return false;
    const percentTotal=Number(payments.reduce((sum,row)=>sum+nonNegative(row.percent),0).toFixed(2));
    const paymentTotal=Number(payments.reduce((sum,row)=>sum+nonNegative(row.amount),0).toFixed(2));
    const estimateTotal=Number(nonNegative(pack.documents.fullEstimate.meta&&pack.documents.fullEstimate.meta.total).toFixed(2));
    return Math.abs(percentTotal-100)<=.01&&Math.abs(paymentTotal-estimateTotal)<=.01;
  }
  function agreeDocuments(project,command={},context={}){
    if(!canAgreeDocuments(project))throw new Error('Сформируйте актуальный комплект документов для ремонта.');
    const state=assertProject(project),pack=normalizeDocumentPack(state.repair.documentPack),at=text(context.now)||new Date().toISOString(),actorId=text(command.actorId)||null;
    pack.status='agreed';pack.agreedAt=at;pack.agreedById=actorId;pack.updatedAt=at;pack.updatedById=actorId;
    const roadmap=pack.documents.repairRoadmap.rows;
    state.repair.documentPack=pack;
    state.repair.estimate=Object.assign({},normalizeEstimate(state.repair.estimate),{status:'agreed',updatedAt:at,updatedById:actorId});
    state.repair.stage='repair';state.repair.documentsAgreedAt=at;state.repair.documentsAgreedById=actorId;state.repair.updatedAt=at;
    state.repair.transitions=(Array.isArray(state.repair.transitions)?state.repair.transitions:[]).concat([{from:'documents',to:'repair',at,actorId,reason:'documents_agreed'}]);
    const address=text(state.next&&state.next.address)||text(state.card.address)||'Помещение';
    state.repair.calendarEvents=roadmap.filter(row=>row.controlPoint!==false&&dateOnly(row.date)).map((row,index)=>({
      id:`repair-control-${text(state.next&&state.next.id)||text(state.card.id)||'project'}-${row.id||index+1}`,
      projectId:text(state.next&&state.next.id)||text(state.card.id),source:'repair-control-point',type:'Контроль ремонта',
      title:text(row.name)||`Контрольная точка ${index+1}`,description:address,date:dateOnly(row.date),at:atIso(row.date),startsAt:atIso(row.date),
      responsible:text(command.responsible)||'Ответственный по ремонту',reminderMinutesBefore:count(command.reminderMinutesBefore,1440),status:'planned'
    }));
    state.work.status='closed';state.work.stage='repair';state.work.pipeline=Object.assign({},state.work.pipeline||{},{status:'repair_process',updatedAt:at,repairDocumentsAgreedAt:at,repairDocumentsAgreedById:actorId});
    return state.next;
  }

  return Object.freeze({
    SCHEMA_VERSION,SUBSECTION_KINDS,SUBSECTION_LABELS,SECTION_SCOPES,QUANTITY_RULES,DOCUMENT_KINDS,DOCUMENT_TITLES,
    defaultSettings,normalizeSettings,settingsSignature,importCatalog,normalizeSection,normalizeSubsection,normalizeTemplateItem,
    addSection,updateSection,removeSection,addSubsection,removeSubsection,addTemplateItem,updateTemplateItem,removeTemplateItem,
    normalizeEstimate,estimateOf,estimateMetrics:metricsOf,generateEstimate,generateAll,updateEstimate,addEstimateRow,updateEstimateRow,removeEstimateRow,calculateEstimate,customFurniture,
    addEstimateSection,updateEstimateSection,removeEstimateSection,addEstimateSubsection,updateEstimateSubsection,removeEstimateSubsection,refreshEstimateDerivedValues,
    deriveLeaseStartDate,defaultMilestones,addDays,normalizeGeneratedDocument,normalizeDocumentPack,documentsOf,generateDocuments,updateDocument,addDocumentRow,updateDocumentRow,removeDocumentRow,
    canAgreeDocuments,agreeDocuments
  });
});
