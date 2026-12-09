(function repairEstimateCatalogModule(root,factory){
  'use strict';
  const api=factory(root);
  if(typeof module==='object'&&module.exports)module.exports=api;
  if(root)root.SlogiRepairEstimateCatalog=api;
})(typeof window!=='undefined'?window:globalThis,function repairEstimateCatalogFactory(root){
  'use strict';

  const sheetNames={
    budget:'Бюджет объекта',
    work:'Работа',
    materials:'Материлы',
    furniture:'Мебель и оснащение',
    technology:'Техника',
    teaching:'Стартовый ОК_ИиМ',
    supplies:'Стартовый ОК_ОР'
  };
  const categoryNames={furniture:'Мебель',equipment:'Оснащение',finishing:'Отделка',work:'Работа'};
  const sectionDefaults={
    cabinet:['Кабинет {n}','cabinet'],
    'cabinet-special':['Специализированное оснащение кабинета {n}','cabinet'],
    restroom:['Санузел {n}','restroom'],
    reception:['Ресепшен','fixed'],
    staff:['Помещение персонала','fixed'],
    finishing:['Общая отделка','fixed'],
    'shared-equipment':['Оборудование центра','fixed'],
    'teaching-sets':['Комплекты для специалистов','fixed'],
    supplies:['Общехозяйственные закупки','fixed'],
    costs:['Работы и общие расходы','fixed']
  };
  const text=value=>String(value??'').trim();
  const value=(sheet,column,row)=>sheet?.[column+row]?.v;
  const formula=(sheet,column,row)=>text(sheet?.[column+row]?.f).replace(/^[=+]/,'').replace(/\$/g,'').replace(/\s/g,'');

  function number(input){
    const raw=text(input).replace(/\s+/g,'').replace(',','.');
    if(!/^\d+(?:\.\d+)?$/.test(raw))return null;
    const parsed=Number(raw);
    return Number.isFinite(parsed)?parsed:null;
  }
  function url(input){
    try{
      const parsed=new URL(text(input));
      return ['https:','http:'].includes(parsed.protocol)?parsed.href:'';
    }catch(_error){return'';}
  }
  function link(sheet,row,columns){
    return links(sheet,row,columns)[0]||'';
  }
  function links(sheet,row,columns){
    return [...new Set(columns.flatMap(column=>{
      const cell=sheet?.[column+row];
      return [cell?.l?.Target,...(text(cell?.v).match(/https?:\/\/[^\s]+/g)||[])].map(url).filter(Boolean);
    }))];
  }
  function joinNotes(parts){
    return [...new Set(parts.map(text).filter(Boolean))].join(' · ');
  }
  function references(sheet,row){
    const name=text(value(sheet,'J',row));
    const quantity=text(value(sheet,'K',row));
    const price=text(value(sheet,'L',row));
    const room=text(value(sheet,'I',row));
    const primaryLink=link(sheet,row,['F']);
    const alternativeLinks=links(sheet,row,['F','G','H']).filter(target=>target!==primaryLink);
    const originalNotes=joinNotes([value(sheet,'G',row),value(sheet,'H',row),...alternativeLinks]);
    if(!name)return originalNotes;
    const reference=[name,room,quantity&&'Количество '+quantity,price&&'Цена '+price+' ₽'].filter(Boolean).join(', ');
    return joinNotes([originalNotes,'2-я точка — '+reference]);
  }
  function rowNumbers(sheet,column){
    const key=new RegExp('^'+column+'([1-9]\\d*)$');
    return Object.keys(sheet||{}).flatMap(address=>{
      const match=key.exec(address);
      return match?[Number(match[1])]:[];
    }).sort((a,b)=>a-b);
  }
  function item(sheet,source,row,options={}){
    return {
      id:'matrix-'+source+'-'+row,
      name:text(options.name??value(sheet,'A',row)),
      price:options.price===undefined?number(value(sheet,'B',row)):options.price,
      quantity:options.quantity===undefined?number(value(sheet,'C',row)):options.quantity,
      unit:options.unit||'шт.',
      link:options.link??link(sheet,row,['F']),
      customMade:Boolean(options.customMade),
      procurement:options.procurement!==false,
      notes:text(options.notes),
      ...(options.priceRule?{priceRule:options.priceRule}:{}),
      ...(options.quantityRule?{quantityRule:options.quantityRule}:{}),
      ...(options.roomIndex?{roomIndex:options.roomIndex}:{})
    };
  }
  function label(sheet,row){
    return text(value(sheet,'A',row));
  }
  function usefulPosition(sheet,row){
    const name=label(sheet,row);
    return name&&!/^(?:наименование|итого)(?:\s|$)/i.test(name)&&!name.toLowerCase().includes('итого')&&(
      number(value(sheet,'B',row))!==null||number(value(sheet,'C',row))!==null||formula(sheet,'C',row)
    );
  }
  function quantityAndUnit(input){
    const match=/^(\d+(?:[.,]\d+)?)(?:\s+([^\s]+))?(?:\s+.*)?$/.exec(text(input));
    const unit=match?.[2]?.toLowerCase();
    const knownUnits={уп:'уп.', 'уп.':'уп.', шт:'шт.', 'шт.':'шт.', штук:'шт.', штуки:'шт.', кг:'кг'};
    return {quantity:match?number(match[1]):null,unit:knownUnits[unit]||'шт.'};
  }

  function parseWorkbook(workbook){
    const byName=new Map((workbook?.SheetNames||[]).map(name=>[text(name).toLowerCase(),workbook.Sheets[name]]));
    const sheets=Object.fromEntries(Object.entries(sheetNames).map(([key,name])=>[key,byName.get(name.toLowerCase())]));
    sheets.materials??=byName.get('материалы');
    const missing=Object.entries(sheets).filter(([,sheet])=>!sheet).map(([key])=>sheetNames[key]);
    if(missing.length)throw new Error('В матрице сметы отсутствуют листы '+missing.join(', ')+'.');

    const sections=new Map();
    const previousNotesById={};
    function add(sectionId,kind,position,previousNotes=''){
      if(!position.name)return;
      if(!sections.has(sectionId)){
        const [name,scope]=sectionDefaults[sectionId];
        sections.set(sectionId,{id:sectionId,name,scope,...(sectionId==='cabinet-special'?{roomIndex:4}:{}),subsections:[]});
      }
      const section=sections.get(sectionId);
      let subsection=section.subsections.find(entry=>entry.kind===kind);
      if(!subsection){
        subsection={id:sectionId+'-'+kind,name:categoryNames[kind],kind,items:[]};
        section.subsections.push(subsection);
      }
      subsection.items.push(position);
      if(position.notes!==previousNotes)previousNotesById[position.id]=previousNotes;
    }

    const materials=sheets.materials;
    for(const row of rowNumbers(materials,'A')){
      if(row<7||!usefulPosition(materials,row))continue;
      const rawFormula=formula(materials,'C',row);
      const destination=text(value(materials,'G',row)||value(materials,'I',row)).toLowerCase();
      const cabinet=/^кабинет/.test(destination)||[11,14,37,38].includes(row);
      const restroom=/^(?:с\/у|санузел)/.test(destination)||[17,23,24,25,26,34].includes(row);
      const quantityRule=rawFormula==='D4'?'area':rawFormula==='D4-D5'?'areaMinusRestroom':
        /^D5\*2\*.+!D4$/.test(rawFormula)?'restroomArea':'';
      let quantity=number(value(materials,'C',row));
      if(quantityRule)quantity=quantityRule==='restroomArea'?2:1;
      else if(restroom&&/!D4$/.test(rawFormula))quantity=1;
      else if(cabinet&&[11,14].includes(row))quantity=1;
      else if(cabinet&&[37,38].includes(row)&&quantity!==null)quantity=quantity/5;
      const unit=quantityRule==='area'||quantityRule==='restroomArea'||[17,18,23,37,46].includes(row)?'м²':
        row===35?'пог. м':[9,11,26].includes(row)?'л':'шт.';
      add(restroom?'restroom':cabinet?'cabinet':'finishing','finishing',
        item(materials,'materials',row,{quantity,quantityRule,unit,notes:references(materials,row)}));
    }

    const furniture=sheets.furniture;
    let furnitureSection='reception';
    let customMade=false;
    for(const row of rowNumbers(furniture,'A')){
      if(row<7)continue;
      const name=label(furniture,row);
      const heading=name.toLowerCase();
      if(heading==='мебель на заказ')customMade=true;
      if(heading==='ресепшен')furnitureSection='reception';
      if(heading==='кабинеты')furnitureSection='cabinet';
      if(heading==='помещение персонала')furnitureSection='staff';
      if(heading==='санузел')furnitureSection='restroom';
      if((!usefulPosition(furniture,row)&&row!==72)||!name)continue;

      const rowFormula=formula(furniture,'C',row);
      const special=/\(кабинет 4\)/i.test(name);
      const perCabinet=rowFormula==='D3'||/!H2$/.test(rowFormula)||[61,62,64].includes(row);
      const perRestroom=rowFormula==='D4'||row===58;
      const section=special?'cabinet-special':perCabinet?'cabinet':perRestroom?'restroom':
        furnitureSection==='cabinet'?'shared-equipment':furnitureSection;
      const quantity=special||perRestroom||rowFormula==='D3'||/!H2$/.test(rowFormula)||[61,64].includes(row)?1:
        row===62?(number(value(furniture,'C',row))??0)/5:number(value(furniture,'C',row));
      const kind=row===76?'equipment':'furniture';
      add(section,kind,item(furniture,'furniture',row,{
        quantity,customMade:customMade&&kind==='furniture',roomIndex:special?4:null,
        notes:references(furniture,row)
      }));
    }

    const technology=sheets.technology;
    for(const row of rowNumbers(technology,'A')){
      if(!usefulPosition(technology,row))continue;
      const perCabinet=formula(technology,'C',row)==='G1';
      add(perCabinet?'cabinet':'shared-equipment','equipment',
        item(technology,'technology',row,{quantity:perCabinet?1:number(value(technology,'C',row))}));
    }

    const teaching=sheets.teaching;
    for(const row of rowNumbers(teaching,'C')){
      if(row===1||!text(value(teaching,'B',row)))continue;
      const input=text(value(teaching,'D',row));
      const wholeCenter=/центр/i.test(text(value(teaching,'M',row)))||/на школ/i.test(input);
      const supplier=text(value(teaching,'F',row));
      const perSchool=/^(\d+(?:[.,]\d+)?)\s+на школу$/i.exec(input);
      const quantity=perSchool?number(perSchool[1]):number(input);
      const rateText=text(value(teaching,'E',row));
      const previousNotes=[supplier,quantity===null?input:'',number(rateText)===null?rateText:''].filter(Boolean).join(' · ');
      const [primaryLink='',...moreLinks]=links(teaching,row,['G','H','I','J']);
      const comments=['G','H','I','J'].map(column=>text(value(teaching,column,row)))
        .filter(comment=>comment&&!url(comment)&&!['ссылка','товар','ссылка на товар'].includes(comment.toLowerCase()));
      const notes=joinNotes([previousNotes,...comments,...moreLinks]);
      add(wholeCenter?'teaching-sets':'cabinet','equipment',item(teaching,'teaching',row,{
        name:value(teaching,'C',row),quantity,price:number(rateText),notes,
        link:primaryLink
      }),previousNotes);
    }

    const supplies=sheets.supplies;
    for(const row of rowNumbers(supplies,'B')){
      if(row===1||!text(value(supplies,'A',row)))continue;
      const input=value(supplies,'D',row);
      const amount=number(value(supplies,'E',row));
      const {quantity,unit}=quantityAndUnit(input);
      // The source prices this list by line, including packaging quantities.
      // Keep a lot where a unit rate would alter the original line amount.
      const unitRate=quantity&&amount!==null?Number((amount/quantity).toFixed(2)):null;
      const lot=amount!==null&&(!quantity||Math.abs(quantity*unitRate-amount)>0.005);
      const previousNotes=typeof input==='string'?text(input):'';
      const notes=joinNotes([previousNotes,...links(supplies,row,['C']).slice(1)]);
      add('supplies','equipment',item(supplies,'supplies',row,{
        name:value(supplies,'B',row),quantity:lot?1:quantity,unit:lot?'компл.':unit,
        price:lot?amount:unitRate,notes,
        link:link(supplies,row,['C'])
      }),previousNotes);
    }

    const work=sheets.work;
    for(const row of rowNumbers(work,'A')){
      if(usefulPosition(work,row))add('costs','work',item(work,'work',row,{unit:'м²',procurement:false}));
    }
    const budget=sheets.budget;
    [[2,'Договор на ремонт',number(value(work,'G',5))],[8],[9],[10],[12,'Депозит',null],[13,'Первый месяц аренды',null]]
      .forEach(([row,name,price])=>{
        add('costs','work',item(budget,'budget',row,{
          name,price:price===undefined?number(value(budget,'C',row)??value(budget,'B',row)):price,
          unit:'компл.',quantity:1,procurement:false,priceRule:row===13?'monthlyRent':''
        }));
      });

    const ordered=Object.keys(sectionDefaults).flatMap(id=>sections.has(id)?[sections.get(id)]:[]);
    if(!ordered.length)throw new Error('В матрице сметы не найдено ни одной позиции.');
    return {catalogVersion:'slogi-matrix-v2',sections:ordered,previousNotesById};
  }

  async function importWorkbook(file){
    if(!/\.xlsx$/i.test(file?.name||''))throw new Error('Выберите матрицу сметы в формате XLSX.');
    if(!root.SlogiXlsx?.readWorkbook)throw new Error('Чтение Excel ещё не готово.');
    const catalog=parseWorkbook(await root.SlogiXlsx.readWorkbook(file));
    if(!root.crypto?.subtle)return catalog;
    const content=new TextEncoder().encode(JSON.stringify(catalog.sections));
    const digest=new Uint8Array(await root.crypto.subtle.digest('SHA-256',content));
    const fingerprint=Array.from(digest.subarray(0,12),byte=>byte.toString(16).padStart(2,'0')).join('');
    return {...catalog,catalogVersion:catalog.catalogVersion+'-'+fingerprint};
  }

  return {importWorkbook,parseWorkbook};
});
