'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

const ROOT=path.resolve(__dirname,'..');
const read=file=>fs.readFileSync(path.join(ROOT,file),'utf8');
const servicesSource=read('phase0-services.js');
const workspaceSource=read('cian-workspace.js');
const cardModel=require(path.join(ROOT,'search-space-card.js'));
const approval=require(path.join(ROOT,'approval-stage.js'));
const proposal=require(path.join(ROOT,'proposal-stage.js'));
const repair=require(path.join(ROOT,'repair-stage.js'));
const calendar=require(path.join(ROOT,'work-calendar.js'));

function readyProject(){
  return{
    id:'space-stable-1',address:'Москва, Тестовая улица, 1',area:120,ceilingHeight:3.4,
    clusterId:'cluster-1',clusterName:'Кластер 1',geo:{lat:55.75,lng:37.61},
    phase0:{revision:1,source:'manual',listingUrl:'https://example.test/listing/1',rent:{amount:360000,period:'month',currency:'RUB'},spaceCard:{
      id:'space-stable-1',source:'manual',listingUrl:'https://example.test/listing/1',address:'Москва, Тестовая улица, 1',geo:{lat:55.75,lng:37.61,resolutionSource:'manual'},
      cluster:{id:'cluster-1',name:'Кластер 1',status:'inside',matched:true,hasSlogiCenter:false,resolutionSource:'manual'},
      competitive:{rating:12,rank:12,isTop30:true,isTop35:true,averageRentPerSqm:3000,resolutionSource:'manual'},
      rentMonthly:360000,area:120,areaConfirmed:true,separateEntrance:true,hasWindows:true,windowsOpen:true,ceilingHeight:3.4,ceilingHeightConfirmed:true,repair:'finished',work:{}
    }}
  };
}

function harness(projects){
  let locations=JSON.parse(JSON.stringify(projects));
  const sharedState={settings:{}},writes=[],activity=[];
  const window={
    SlogiPro:{readLocations:()=>JSON.parse(JSON.stringify(locations)),writeLocations:(items,reason)=>{locations=JSON.parse(JSON.stringify(items));writes.push(reason);},read:()=>sharedState,write:()=>{},actor:()=>({id:'lifecycle-test'}),uid:prefix=>`${prefix}-test`,activity:(...args)=>activity.push(args)},
    SlogiWorkflow:{},SlogiSearchSpaceCard:cardModel,SLOGI_PHASE0_CONFIG:{competitiveAnalysis:{provider:'none',cacheSchemaVersion:1}},SLOGI_CLUSTERS_GEOJSON:{type:'FeatureCollection',features:[]}
  };
  vm.runInNewContext(servicesSource,{window,URL,AbortController,setTimeout,clearTimeout,console},{filename:'phase0-services.js'});
  return{api:window.SlogiPhase0,locations:()=>JSON.parse(JSON.stringify(locations)),writes,activity};
}

test('one canonical project moves from search to active work without copying or changing its id',()=>{
  const initial=readyProject(),h=harness([initial]),repo=h.api.projectRepository;
  assert.deepEqual(repo.listSearchCandidates().map(item=>item.id),['space-stable-1']);
  assert.deepEqual(repo.listInWork().map(item=>item.id),[]);

  const moved=h.api.phase0Service.takeSpaceIntoWork(initial.id);

  assert.equal(moved.id,initial.id);
  assert.equal(moved.phase0.spaceCard.id,initial.id);
  assert.equal(moved.address,initial.address);
  assert.equal(moved.phase0.listingUrl,initial.phase0.listingUrl);
  assert.equal(moved.phase0.spaceCard.work.status,'in_work');
  assert.deepEqual(repo.listSearchCandidates().map(item=>item.id),[]);
  assert.deepEqual(repo.listInWork().map(item=>item.id),['space-stable-1']);
  assert.equal(h.locations().length,1,'transition must mutate the canonical project instead of creating a copy');
});

test('terminal work states never leak back into search or the active work list',()=>{
  const rejected=readyProject();rejected.id='rejected-1';rejected.phase0.spaceCard.id=rejected.id;rejected.phase0.spaceCard.work={status:'closed',stage:'rejected',takenAt:'2026-09-20T10:00:00.000Z',pipeline:{status:'rejected'}};
  const proposal=readyProject();proposal.id='proposal-1';proposal.phase0.spaceCard.id=proposal.id;proposal.phase0.spaceCard.work={status:'closed',stage:'proposal_handoff',takenAt:'2026-09-20T10:00:00.000Z',pipeline:{status:'proposal_started'}};
  const h=harness([rejected,proposal]);
  assert.deepEqual(h.api.projectRepository.listSearchCandidates(),[]);
  assert.deepEqual(h.api.projectRepository.listInWork(),[]);
  assert.equal(h.api.spaceLifecycle.hasLeftSearch(rejected),true);
  assert.equal(h.api.spaceLifecycle.hasLeftSearch(proposal),true);
});

test('adding a property directly into work preserves the saved cluster answer',()=>{
  const initial=readyProject();
  Object.assign(initial.phase0.spaceCard.cluster,{status:'outside',matched:false,resolutionSource:'manual'});
  const h=harness([initial]);
  const saved=h.api.phase0Service.takeSpaceIntoWork(initial.id,{useSavedContext:true});
  assert.equal(saved.phase0.spaceCard.cluster.status,'outside');
  assert.equal(saved.phase0.spaceCard.cluster.matched,false);
  assert.equal(saved.clusterName,initial.clusterName);
  assert.deepEqual(cardModel.accompanimentMissingFields(saved.phase0.spaceCard),[]);
});

test('one archive action records free text and keeps the full dossier while cancelling outstanding viewings',()=>{
  const initial=readyProject();
  const draftProposal={status:'prepared',docxName:'КП.docx'};
  const draftApproval={status:'pending',documents:{signedLease:{name:'ДА.pdf'}}};
  const repairHistory={stage:'documents',documents:[{kind:'technicalTask',name:'ТЗ.pdf'}],calendarEvents:[{id:'milestone'}]};
  const completed={id:'done',status:'completed',attachments:[{id:'photo',status:'uploaded'}]};
  const scheduled={id:'next',status:'scheduled',attachments:[{id:'video',status:'uploaded'}],reminders:[
    {status:'pending',id:'pending-reminder'}, {status:'acknowledged',id:'read-reminder'}
  ]};
  initial.phase0.spaceCard.work={
    status:'closed',stage:'repair',pipeline:{status:'repair',retained:'metadata'},activeViewingId:'next',
    proposal:draftProposal,approval:draftApproval,repair:repairHistory,viewings:[completed,scheduled]
  };
  const h=harness([initial]),{phase0Service,projectRepository,spaceLifecycle}=h.api;
  assert.throws(()=>phase0Service.archiveProject(initial.id,'   '),{code:'ARCHIVE_REASON_REQUIRED'});
  phase0Service.archiveProject(initial.id,'  Арендодатель изменил условия.  ');
  const [saved]=h.locations();
  assert.equal(saved.id,initial.id);
  assert.equal(saved.phase0.revision,2);
  assert.equal(saved.deletedAt,undefined);
  assert.deepEqual(h.writes,['phase0-project-archive']);
  assert.equal(h.activity[0][1],'phase0-project-archive');
  assert.equal(saved.archive.reason,'Арендодатель изменил условия.');
  assert.equal(saved.archive.actorId,'lifecycle-test');
  assert.equal(saved.archive.previousStage,'documents');
  const work=saved.phase0.spaceCard.work;
  assert.equal(work.status,'closed');
  assert.equal(work.pipeline.status,'archived');
  assert.equal(work.pipeline.retained,'metadata');
  assert.equal(work.activeViewingId,null);
  assert.deepEqual(work.proposal,draftProposal);
  assert.deepEqual(work.approval,draftApproval);
  assert.deepEqual(work.repair,repairHistory);
  assert.deepEqual(work.viewings[0],completed);
  assert.equal(work.viewings[1].status,'cancelled');
  assert.deepEqual(work.viewings[1].attachments,scheduled.attachments);
  assert.deepEqual(work.viewings[1].reminders.map(reminder=>reminder.status),['cancelled','acknowledged']);
  assert.equal(spaceLifecycle.isArchivedProject(saved),true);
  assert.equal(repair.isRepairProject(saved),false);
  assert.equal(approval.isApprovalProject(saved),false);
  assert.equal(proposal.isProposalProject(saved),false);
  assert.equal(calendar.pipelineStatus(saved),'archived');
  assert.deepEqual(projectRepository.listInWork(),[]);
  assert.deepEqual(projectRepository.listSearchCandidates(),[]);
  assert.deepEqual(projectRepository.listArchived().map(project=>project.id),[initial.id]);
  assert.throws(()=>phase0Service.archiveProject(initial.id,'Вторая причина'),{code:'PROJECT_ARCHIVED'});
  assert.throws(()=>projectRepository.mutate(initial.id, project=>project,2),{code:'PROJECT_ARCHIVED'});
  assert.equal(h.locations().length,1);
});

test('archive includes manual SLOGI centres and reads reasons from legacy rejection flows',()=>{
  const center={id:'center',entityType:'slogi_center',address:'Москва, Центр',clusterName:'Кластер 1',slogiCenter:{isOpen:true,createdAt:'2026-10-01'}};
  const rejectedInWork=readyProject();
  rejectedInWork.phase0.spaceCard.work={status:'closed',stage:'rejected',pipeline:{status:'rejected'},rejection:{reasonCode:'not_suitable_tu',comment:'Нет второго выхода',at:'2026-10-01',actorId:'user'}};
  const rejectedInApproval=readyProject();
  rejectedInApproval.id='approval-rejected';
  rejectedInApproval.phase0.spaceCard.work={stage:'archived',pipeline:{status:'archived'},approval:{status:'rejected',rejectionReason:'other',rejectionComment:'Решение владельца',decidedAt:'2026-10-02'}};
  const formerCenter={id:'former-center',entityType:'slogi_center',status:'Архив',rejectionReason:'Переезд'};
  const h=harness([center,rejectedInWork,rejectedInApproval,formerCenter]);
  const {phase0Service,projectRepository,spaceLifecycle}=h.api;
  assert.equal(phase0Service.openCentersInCluster('',center.clusterName).length,1);
  phase0Service.archiveProject(center.id,'Объект закрыт');
  const [archived]=h.locations();
  assert.equal(archived.phase0,undefined);
  assert.deepEqual(archived.slogiCenter,center.slogiCenter);
  assert.equal(archived.archive.previousStage,'slogi_center');
  assert.equal(phase0Service.openCentersInCluster('',center.clusterName).length,0);
  assert.equal(spaceLifecycle.archiveInfo(rejectedInWork).reason,'Не подходят ТУ — Нет второго выхода');
  assert.equal(spaceLifecycle.archiveInfo(rejectedInApproval).reason,'Решение владельца');
  assert.equal(spaceLifecycle.archiveInfo(formerCenter).reason,'Переезд');
  assert.equal(projectRepository.listArchived().length,4);
});

test('search list, map and background geocoding share the search-candidate selector and rerender on storage events',()=>{
  assert.match(workspaceSource,/function searchableFeedListings\(\)/);
  assert.match(workspaceSource,/function eligibleStoredProjects\(\)/);
  assert.match(workspaceSource,/collectProjectGeocodeTargets\(searchableFeedListings\(\),eligibleStoredProjects\(\)/);
  assert.match(workspaceSource,/if\(isSearchCandidateProject\(project\)&&matchesFixedCriteria\(candidate\)\)items\.push\(candidate\)/);
  assert.match(workspaceSource,/function render\(\)[\s\S]*updateMap\(items\)/);
  assert.match(workspaceSource,/takeSpaceIntoWork\(saved\.id\)[\s\S]*render\(\)/);
  assert.match(workspaceSource,/addEventListener\('slogi:locations-updated',[^\n]+render\(\)/);
  assert.doesNotMatch(workspaceSource,/location\.reload\s*\(/);
});
