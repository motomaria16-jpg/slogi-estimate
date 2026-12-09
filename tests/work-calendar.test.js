'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const test=require('node:test');
const calendar=require('../work-calendar.js');
const cardModel=require('../search-space-card.js');

const ROOT=path.join(__dirname,'..');
const AT='2026-09-27T10:00:00.000Z';
const START='2026-09-27T12:00:00.000Z';

function project(id='space-1',work={status:'in_work',takenAt:'2026-09-20T10:00:00.000Z'}){
  return{id,address:'Москва, Тверская улица, 1',phase0:{revision:3,spaceCard:{id,work}}};
}

function command(operationId,overrides={}){
  return{operationId,actorId:'employee-1',...overrides};
}

function schedule(source=project(),overrides={}){
  return calendar.schedule(source,command('op-schedule',{assignedToId:'employee-1',startsAt:START,durationMinutes:60,...overrides}),{now:AT,projects:[source]});
}

test('browser/CommonJS API exposes the pure domain and repository adapter contract',()=>{
  assert.equal(globalThis.SlogiWorkCalendar,calendar);
  ['normalizeProject','pipelineStatus','isInWork','findOverlaps','getInAppReminders','schedule','reschedule','cancel','reject','complete','removeAttachment','startProposal','createService'].forEach(name=>assert.equal(typeof calendar[name],'function',name));
  assert.equal(calendar.TIME_ZONE,'Europe/Moscow');
  assert.deepEqual(calendar.PIPELINE_STATUSES,['contact_pending','contacted','viewing_scheduled','viewing_completed','proposal_started','rejected','archived']);
  assert.equal(calendar.moscowLocalToIso('2026-09-27T15:00'),'2026-09-27T12:00:00.000Z');
});

test('legacy in_work cards migrate without copying the canonical card or changing its id',()=>{
  const legacy=project('stable-id');
  legacy.phase0.spaceCard.id='stale-id';
  const normalized=calendar.normalizeProject(legacy);
  assert.equal(normalized.id,'stable-id');
  assert.equal(normalized.phase0.spaceCard.id,'stable-id');
  assert.equal(normalized.phase0.spaceCard.work.status,'in_work');
  assert.equal(normalized.phase0.spaceCard.work.stage,'contact_pending');
  assert.equal(normalized.phase0.spaceCard.work.pipeline.status,'contact_pending');
  assert.deepEqual(normalized.phase0.spaceCard.work.viewings,[]);
  assert.equal(normalized.phase0.spaceCard.work.activeViewingId,null);
  assert.equal(legacy.phase0.spaceCard.id,'stale-id','normalization is pure');
});

test('schedule creates one active Moscow viewing and deterministic in-app reminders',()=>{
  const saved=schedule(project(),{assignedToName:'Мария Козлова'});
  const work=saved.phase0.spaceCard.work,viewing=work.viewings[0];
  assert.equal(work.pipeline.status,'viewing_scheduled');
  assert.equal(work.stage,'viewing_scheduled');
  assert.equal(work.activeViewingId,'viewing-op-schedule');
  assert.deepEqual({spaceCardId:viewing.spaceCardId,assignedToId:viewing.assignedToId,timeZone:viewing.timeZone,status:viewing.status},{spaceCardId:'space-1',assignedToId:'employee-1',timeZone:'Europe/Moscow',status:'scheduled'});
  assert.equal(viewing.assignedToName,'Мария Козлова');
  assert.equal(viewing.endsAt,'2026-09-27T13:00:00.000Z');
  assert.deepEqual(viewing.reminders.map(item=>[item.minutesBefore,item.remindAt]),[[1440,'2026-09-26T12:00:00.000Z'],[60,'2026-09-27T11:00:00.000Z']]);
  assert.throws(()=>calendar.schedule(saved,command('second',{assignedToId:'employee-1',startsAt:'2026-09-28T12:00:00Z'})),error=>error.code==='ACTIVE_VIEWING_EXISTS');
});

test('overlap is blocked only for the same employee and touching intervals are allowed',()=>{
  const existing=schedule();
  const candidate=project('space-2');
  assert.throws(()=>calendar.schedule(candidate,command('conflict',{assignedToId:'employee-1',startsAt:'2026-09-27T12:30:00Z',endsAt:'2026-09-27T13:30:00Z'}),{now:AT,projects:[existing,candidate]}),error=>error.code==='VIEWING_OVERLAP'&&error.details.conflicts[0].projectId==='space-1');
  const otherEmployee=calendar.schedule(candidate,command('other',{assignedToId:'employee-2',startsAt:'2026-09-27T12:30:00Z',endsAt:'2026-09-27T13:30:00Z'}),{now:AT,projects:[existing,candidate]});
  assert.equal(otherEmployee.phase0.spaceCard.work.activeViewingId,'viewing-other');
  const touching=project('space-3');
  assert.doesNotThrow(()=>calendar.schedule(touching,command('touching',{assignedToId:'employee-1',startsAt:'2026-09-27T13:00:00Z',endsAt:'2026-09-27T14:00:00Z'}),{now:AT,projects:[existing,touching]}));
});

test('reschedule preserves the viewing id, checks conflicts, and cancel clears the only active id',()=>{
  const initial=schedule();
  const moved=calendar.reschedule(initial,command('op-move',{startsAt:'2026-09-28T09:00:00+03:00',durationMinutes:30}),{now:'2026-09-27T10:05:00Z',projects:[initial]});
  assert.equal(moved.phase0.spaceCard.work.activeViewingId,'viewing-op-schedule');
  assert.equal(moved.phase0.spaceCard.work.viewings[0].startsAt,'2026-09-28T06:00:00.000Z');
  assert.equal(moved.phase0.spaceCard.work.viewings[0].endsAt,'2026-09-28T06:30:00.000Z');
  const cancelled=calendar.cancel(moved,command('op-cancel',{reason:'Арендодатель перенёс показ'}),{now:'2026-09-27T10:10:00Z'});
  assert.equal(cancelled.phase0.spaceCard.work.activeViewingId,null);
  assert.equal(cancelled.phase0.spaceCard.work.pipeline.status,'contacted');
  assert.equal(cancelled.phase0.spaceCard.work.viewings[0].status,'cancelled');
});

test('schedule, reschedule, cancel and schedule again preserve one project and append viewing history',()=>{
  const initial=schedule(project('stable-space'));
  const firstId=initial.phase0.spaceCard.work.activeViewingId;
  const moved=calendar.reschedule(initial,command('move-first',{viewingId:firstId,startsAt:'2026-09-28T09:00:00+03:00'}),{now:'2026-09-27T10:05:00Z',projects:[initial]});
  const cancelled=calendar.cancel(moved,command('cancel-first',{viewingId:firstId}),{now:'2026-09-27T10:10:00Z'});
  const next=calendar.schedule(cancelled,command('schedule-second',{viewingId:'viewing-second',assignedToId:'employee-1',startsAt:'2026-09-29T09:00:00+03:00'}),{now:'2026-09-27T10:15:00Z',projects:[cancelled]});
  const work=next.phase0.spaceCard.work;
  assert.equal(next.id,'stable-space');
  assert.equal(next.phase0.spaceCard.id,'stable-space');
  assert.equal(work.activeViewingId,'viewing-second');
  assert.deepEqual(work.viewings.map(item=>[item.id,item.status]),[[firstId,'cancelled'],['viewing-second','scheduled']]);
  assert.equal(work.operations.filter(item=>item.type==='schedule').length,2);
});

test('completion is explicit, after startsAt, requires media, and permits a repeat viewing with a new id',()=>{
  const scheduled=schedule();
  const media=[
    {id:'photo-1',kind:'photo',status:'uploaded',mimeType:'image/jpeg'},
    {id:'video-1',kind:'video',status:'uploaded',mimeType:'video/mp4'}
  ];
  assert.throws(()=>calendar.complete(scheduled,command('too-early',{confirmed:true,attachments:media}),{now:'2026-09-27T11:59:59Z'}),error=>error.code==='VIEWING_NOT_STARTED');
  assert.throws(()=>calendar.complete(scheduled,command('not-explicit',{attachments:media}),{now:'2026-09-27T12:01:00Z'}),error=>error.code==='COMPLETION_CONFIRMATION_REQUIRED');
  assert.throws(()=>calendar.complete(scheduled,command('photo-only',{confirmed:true,attachments:[media[0]]}),{now:'2026-09-27T12:01:00Z'}),error=>error.code==='VIEWING_MEDIA_REQUIRED'&&error.details.hasPhoto&&!error.details.hasVideo);
  const completed=calendar.complete(scheduled,command('complete',{confirmed:true,attachments:media}),{now:'2026-09-27T12:01:00Z'});
  assert.equal(completed.phase0.spaceCard.work.pipeline.status,'viewing_completed');
  assert.equal(completed.phase0.spaceCard.work.activeViewingId,null);
  assert.equal(completed.phase0.spaceCard.work.viewings[0].status,'completed');
  assert.equal(completed.phase0.spaceCard.work.viewings[0].attachments.filter(item=>item.status==='uploaded').length,2);
  const repeated=calendar.schedule(completed,command('second-viewing',{viewingId:'viewing-repeat',assignedToId:'employee-1',startsAt:'2026-09-28T12:00:00Z'}),{now:'2026-09-27T12:02:00Z',projects:[completed]});
  assert.equal(repeated.id,'space-1');
  assert.equal(repeated.phase0.spaceCard.id,'space-1');
  assert.equal(repeated.phase0.spaceCard.work.activeViewingId,'viewing-repeat');
  assert.deepEqual(repeated.phase0.spaceCard.work.viewings.map(item=>[item.id,item.status]),[['viewing-op-schedule','completed'],['viewing-repeat','scheduled']]);
  assert.equal(repeated.phase0.spaceCard.work.viewings[0].attachments.length,2,'completed viewing history stays intact');
});

test('removeAttachment tombstones only matching metadata and is idempotent by operation id',()=>{
  const scheduled=schedule();
  const completed=calendar.complete(scheduled,command('complete-with-media',{confirmed:true,attachments:[
    {id:'photo-1',kind:'photo',status:'uploaded',mimeType:'image/jpeg',attachmentType:'work-viewing/viewing-op-schedule/photo/photo-1'},
    {id:'video-1',kind:'video',status:'uploaded',mimeType:'video/mp4',attachmentType:'work-viewing/viewing-op-schedule/video/video-1'}
  ]}),{now:'2026-09-27T12:10:00Z'});
  const removed=calendar.removeAttachment(completed,command('remove-photo',{viewingId:'viewing-op-schedule',attachmentId:'photo-1'}),{now:'2026-09-27T12:11:00Z'});
  assert.equal(removed.id,'space-1');
  assert.equal(removed.phase0.spaceCard.id,'space-1');
  const attachments=removed.phase0.spaceCard.work.viewings[0].attachments;
  assert.deepEqual(attachments.map(item=>[item.id,item.status]),[['photo-1','removed'],['video-1','uploaded']]);
  assert.equal(attachments[0].removedAt,'2026-09-27T12:11:00.000Z');
  assert.throws(()=>calendar.startProposal(removed,command('proposal-without-photo',{proposalId:'kp-missing-media'}),{now:'2026-09-27T12:11:30Z'}),error=>error.code==='VIEWING_MEDIA_REQUIRED'&&!error.details.hasPhoto&&error.details.hasVideo);
  assert.equal(calendar.canStartProposal(completed),true);
  assert.equal(calendar.canStartProposal(removed),false);
  const replay=calendar.removeAttachment(removed,command('remove-photo',{viewingId:'viewing-op-schedule',attachmentId:'photo-1'}),{now:'2026-09-27T12:12:00Z'});
  assert.deepEqual(replay,removed);
  assert.equal(replay.phase0.spaceCard.work.operations.filter(item=>item.id==='remove-photo').length,1);
});

test('proposal readiness checks media on the linked completed viewing',()=>{
  const uploadedPhoto={id:'photo',mimeType:'image/jpeg',uploaded:true};
  const uploadedVideo={id:'video',kind:'video',status:'uploaded'};
  const selected={id:'selected',status:'completed',attachments:[{...uploadedPhoto,status:'removed'},uploadedVideo]};
  const newer={id:'newer',status:'completed',attachments:[uploadedPhoto,uploadedVideo]};
  const source=project('linked-viewing',{
    status:'in_work',pipeline:{status:'viewing_completed',viewingId:selected.id},viewings:[selected,newer]
  });
  assert.equal(calendar.canStartProposal(source),false);
  assert.throws(()=>calendar.startProposal(source,command('proposal')),error=>error.code==='VIEWING_MEDIA_REQUIRED'&&!error.details.hasPhoto);
  source.phase0.spaceCard.work.pipeline.viewingId=newer.id;
  assert.equal(calendar.canStartProposal(source),true);
  newer.status='scheduled';
  assert.equal(calendar.canStartProposal(source),false);
  assert.throws(()=>calendar.startProposal(source,command('proposal')),error=>error.code==='VIEWING_MEDIA_REQUIRED');
});

test('proposal handoff and rejection close work without changing or deleting the project id',()=>{
  const scheduled=schedule();
  const completed=calendar.complete(scheduled,command('complete-terminal',{confirmed:true,attachments:[{id:'p',mimeType:'image/jpeg',status:'uploaded'},{id:'v',mimeType:'video/mp4',status:'uploaded'}]}),{now:'2026-09-27T12:10:00Z'});
  const proposal=calendar.startProposal(completed,command('proposal',{proposalId:'kp-42'}),{now:'2026-09-27T12:11:00Z'});
  assert.equal(proposal.id,'space-1');assert.equal(proposal.phase0.spaceCard.id,'space-1');
  assert.equal(proposal.phase0.spaceCard.work.status,'closed');
  assert.equal(proposal.phase0.spaceCard.work.stage,'proposal_handoff');
  assert.equal(proposal.phase0.spaceCard.work.pipeline.status,'proposal_started');
  assert.equal(calendar.isInWork(proposal),false);

  const rejected=calendar.reject(project('space-rejected'),command('reject',{reason:'not_suitable_da',comment:'Не подходит по конкурентному анализу'}),{now:AT});
  assert.equal(rejected.id,'space-rejected');assert.equal(rejected.phase0.spaceCard.id,'space-rejected');
  assert.equal(rejected.phase0.spaceCard.work.status,'closed');assert.equal(rejected.phase0.spaceCard.work.stage,'rejected');
  assert.deepEqual(rejected.phase0.spaceCard.work.rejection,{reasonCode:'not_suitable_da',comment:'Не подходит по конкурентному анализу',at:AT,actorId:'employee-1'});
  assert.deepEqual(calendar.listInWork([proposal,rejected]),[]);
});

test('proposal accompaniment is opt-in, preserves proposal data, and keeps the project on the KP stage',()=>{
  const scheduled=schedule();
  const completed=calendar.complete(scheduled,command('complete-for-proposal',{confirmed:true,attachments:[
    {id:'initial-photo',kind:'photo',status:'uploaded',mimeType:'image/jpeg'},
    {id:'initial-video',kind:'video',status:'uploaded',mimeType:'video/mp4'}
  ]}),{now:'2026-09-27T12:10:00Z'});
  const started=calendar.startProposal(completed,command('start-proposal-safe',{proposalId:'kp-safe'}),{now:'2026-09-27T12:11:00Z'});
  const proposalData={status:'prepared',terms:{baseRentRate:1500,rentHolidayDays:30},pdfName:'KP-safe.pdf',email:{subject:'КП'}};
  started.phase0.spaceCard.work.proposal=structuredClone(proposalData);
  const assertProposalPreserved=value=>{
    const work=value.phase0.spaceCard.work;
    assert.equal(work.status,'closed');
    assert.equal(work.stage,'proposal_handoff');
    assert.equal(work.pipeline.status,'proposal_started');
    assert.equal(work.pipeline.proposalId,'kp-safe');
    assert.equal(work.pipeline.viewingId,'viewing-op-schedule','the original proposal viewing link must not be replaced');
    assert.deepEqual(work.proposal,proposalData);
  };

  assert.throws(()=>calendar.markContacted(started,command('unsafe-contact',{contact:{email:'new@example.test'}}),{now:'2026-09-27T12:12:00Z'}),error=>error.code==='PROJECT_NOT_IN_WORK');
  assert.throws(()=>calendar.schedule(started,command('unsafe-repeat',{assignedToId:'employee-1',startsAt:'2026-09-28T12:00:00Z'}),{now:'2026-09-27T12:12:00Z',projects:[started]}),error=>error.code==='PROJECT_NOT_IN_WORK');

  const contacted=calendar.markContacted(started,command('proposal-contact',{preserveProposalStage:true,contact:{email:'new@example.test'}}),{now:'2026-09-27T12:12:00Z'});
  assertProposalPreserved(contacted);
  assert.equal(contacted.phase0.spaceCard.work.landlordContact.email,'new@example.test');
  assert.equal(contacted.phase0.spaceCard.work.pipeline.accompanimentStatus,'contacted');

  const repeated=calendar.schedule(contacted,command('proposal-repeat',{preserveProposalStage:true,viewingId:'proposal-repeat-viewing',assignedToId:'employee-2',startsAt:'2026-09-28T12:00:00Z',reminderMinutesBefore:[60]}),{now:'2026-09-27T12:13:00Z',projects:[contacted]});
  assertProposalPreserved(repeated);
  assert.equal(repeated.phase0.spaceCard.work.activeViewingId,'proposal-repeat-viewing');
  assert.equal(repeated.phase0.spaceCard.work.pipeline.accompanimentViewingId,'proposal-repeat-viewing');
  assert.equal(repeated.phase0.spaceCard.work.pipeline.accompanimentStatus,'viewing_scheduled');

  const moved=calendar.reschedule(repeated,command('proposal-reschedule',{preserveProposalStage:true,viewingId:'proposal-repeat-viewing',startsAt:'2026-09-28T13:00:00Z'}),{now:'2026-09-27T12:14:00Z',projects:[repeated]});
  assertProposalPreserved(moved);
  assert.equal(moved.phase0.spaceCard.work.viewings.at(-1).startsAt,'2026-09-28T13:00:00.000Z');

  const cancelled=calendar.cancel(moved,command('proposal-cancel',{preserveProposalStage:true,viewingId:'proposal-repeat-viewing'}),{now:'2026-09-27T12:15:00Z'});
  assertProposalPreserved(cancelled);
  assert.equal(cancelled.phase0.spaceCard.work.activeViewingId,null);
  assert.equal(cancelled.phase0.spaceCard.work.pipeline.accompanimentViewingId,null);

  const next=calendar.schedule(cancelled,command('proposal-repeat-two',{preserveProposalStage:true,viewingId:'proposal-repeat-two',assignedToId:'employee-2',startsAt:'2026-09-29T12:00:00Z'}),{now:'2026-09-27T12:16:00Z',projects:[cancelled]});
  const repeatedMedia=[
    {id:'repeat-photo',kind:'photo',status:'uploaded',mimeType:'image/jpeg'},
    {id:'repeat-video',kind:'video',status:'uploaded',mimeType:'video/mp4'}
  ];
  const repeatCompleted=calendar.complete(next,command('proposal-complete-repeat',{preserveProposalStage:true,viewingId:'proposal-repeat-two',confirmed:true,attachments:repeatedMedia}),{now:'2026-09-29T12:01:00Z'});
  assertProposalPreserved(repeatCompleted);
  assert.equal(repeatCompleted.phase0.spaceCard.work.viewings.at(-1).status,'completed');
  assert.equal(repeatCompleted.phase0.spaceCard.work.pipeline.accompanimentStatus,'viewing_completed');

  const removed=calendar.removeAttachment(repeatCompleted,command('proposal-remove-media',{preserveProposalStage:true,viewingId:'proposal-repeat-two',attachmentId:'repeat-photo'}),{now:'2026-09-29T12:02:00Z'});
  assertProposalPreserved(removed);
  assert.equal(removed.phase0.spaceCard.work.viewings.at(-1).attachments.find(item=>item.id==='repeat-photo').status,'removed');

  const rejected=calendar.reject(removed,command('proposal-reject',{preserveProposalStage:true,reasonCode:'not_suitable_tu',comment:'Не прошёл повторную проверку'}),{now:'2026-09-29T12:03:00Z'});
  assert.equal(rejected.phase0.spaceCard.work.status,'closed');
  assert.equal(rejected.phase0.spaceCard.work.stage,'rejected');
  assert.equal(rejected.phase0.spaceCard.work.pipeline.status,'rejected');
  assert.deepEqual(rejected.phase0.spaceCard.work.proposal,proposalData,'explicit rejection keeps the generated proposal record in history');
});

test('landlord contact and contacted state are saved in one canonical work object',()=>{
  const contacted=calendar.markContacted(project(),command('contact',{contact:{name:'Иван Петров',phone:'+7 999 000-00-00'}}),{now:AT});
  assert.equal(contacted.phase0.spaceCard.work.pipeline.status,'contacted');
  assert.deepEqual(contacted.phase0.spaceCard.work.landlordContact,{name:'Иван Петров',phone:'+7 999 000-00-00',contactedAt:AT});
  assert.equal(contacted.phase0.spaceCard.work.operations.filter(item=>item.id==='contact').length,1);

  const scheduled=schedule(contacted);
  const updated=calendar.markContacted(scheduled,command('contact-update',{contact:{email:'owner@example.test'}}),{now:'2026-09-27T10:30:00.000Z'});
  assert.equal(updated.phase0.spaceCard.work.pipeline.status,'viewing_scheduled');
  assert.equal(updated.phase0.spaceCard.work.activeViewingId,scheduled.phase0.spaceCard.work.activeViewingId);
  assert.equal(updated.phase0.spaceCard.work.landlordContact.email,'owner@example.test');
});

test('every command is idempotent by operationId',()=>{
  const first=schedule();
  const replay=calendar.schedule(first,command('op-schedule',{assignedToId:'someone-else',startsAt:'2027-01-01T10:00:00Z'}),{now:'2027-01-01T00:00:00Z',projects:[first]});
  assert.deepEqual(replay,first);
  assert.equal(replay.phase0.spaceCard.work.viewings.length,1);
  assert.equal(replay.phase0.spaceCard.work.operations.filter(item=>item.id==='op-schedule').length,1);
});

test('due reminders are in-app records linked to the same project and can be acknowledged',()=>{
  const saved=schedule(project(),{reminderMinutesBefore:[60]});
  assert.deepEqual(calendar.getInAppReminders([saved],'2026-09-27T10:59:59Z'),[]);
  const due=calendar.getInAppReminders([saved],'2026-09-27T11:00:00Z');
  assert.equal(due.length,1);assert.equal(due[0].projectId,'space-1');assert.equal(due[0].spaceCardId,'space-1');
  const acknowledged=calendar.acknowledgeReminder(saved,command('ack',{reminderId:due[0].id}),{now:'2026-09-27T11:01:00Z'});
  assert.deepEqual(calendar.getInAppReminders([acknowledged],'2026-09-27T11:02:00Z'),[]);
});

test('service adapter writes through ProjectRepository.mutate once and skips replay writes',()=>{
  let stored=project(),writes=0;
  const repository={
    get:id=>String(id)===stored.id?structuredClone(stored):null,
    listAll:()=>[structuredClone(stored)],
    mutate:(id,mutator,expected,reason)=>{
      assert.equal(id,stored.id);assert.equal(expected,3);assert.equal(reason,'work-calendar-schedule');writes++;
      stored=mutator(structuredClone(stored));stored.phase0.revision++;return structuredClone(stored);
    }
  };
  const service=calendar.createService({projectRepository:repository,now:()=>AT,idFactory:()=> 'viewing-service'});
  const cmd=command('service-op',{assignedToId:'employee-1',startsAt:START});
  const first=service.schedule('space-1',cmd),replay=service.schedule('space-1',cmd);
  assert.equal(writes,1);assert.equal(first.phase0.spaceCard.work.activeViewingId,'viewing-service');assert.deepEqual(replay,first);
});

test('closed and terminal cards cannot be selected again and takeSpaceIntoWork has a terminal guard',()=>{
  const closed=project('closed',{status:'closed',stage:'proposal_handoff',takenAt:'2026-09-20T10:00:00Z',pipeline:{status:'proposal_started'}});
  const rejected=project('rejected',{status:'closed',stage:'rejected',takenAt:'2026-09-20T10:00:00Z',pipeline:{status:'rejected'}});
  assert.equal(cardModel.evaluate({address:'x',work:closed.phase0.spaceCard.work}).reasons.includes('already_in_work'),true);
  assert.equal(cardModel.evaluate({address:'x',work:rejected.phase0.spaceCard.work}).reasons.includes('already_in_work'),true);
  assert.deepEqual(calendar.listInWork([closed,rejected]),[]);
  const source=fs.readFileSync(path.join(ROOT,'phase0-services.js'),'utf8');
  const start=source.indexOf('  takeSpaceIntoWork(projectId');
  const end=source.indexOf('\n  readiness(project)',start);
  const body=source.slice(start,end);
  assert.match(body,/existingWork\.takenAt/);
  assert.match(body,/\['in_work','closed'\]\.includes\(existingWork\.status\)/);
  assert.match(body,/\['proposal_handoff','rejected'\]\.includes\(existingWork\.stage\)/);
  assert.match(body,/\['proposal_started','rejected'\]\.includes\(existingPipeline\)/);
});

test('calendar domain never reuses the unrelated measurement model',()=>{
  const source=fs.readFileSync(path.join(ROOT,'work-calendar.js'),'utf8');
  assert.doesNotMatch(source,/measurement/i);
});
