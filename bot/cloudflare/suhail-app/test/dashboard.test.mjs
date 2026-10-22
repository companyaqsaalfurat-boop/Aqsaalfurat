import test from 'node:test';
import assert from 'node:assert/strict';
import {greeting,baghdadHour,summarize,closingSoon,barShare} from '../src/dashboard.mjs';
const at=iso=>new Date(iso);
test('greeting follows Baghdad time and names the right person',()=>{
 assert.equal(baghdadHour(at('2026-10-22T05:00:00Z')),8);
 assert.equal(greeting('owner',at('2026-10-22T05:00:00Z')),'صباح الخير حارث');
 assert.equal(greeting('director',at('2026-10-22T11:00:00Z')),'نهارك سعيد أستاذ حسين');
 assert.equal(greeting('owner',at('2026-10-22T18:00:00Z')),'مساء الخير حارث');
 assert.equal(greeting('',at('2026-10-21T23:30:00Z')),'مساء الخير');
});
const items=[
 {id:'A',title:'أ',governorate:'كركوك',closing_date:'2026-10-23'},
 {id:'B',title:'ب',governorate:'كركوك',closing_date:'2026-10-28'},
 {id:'C',title:'ج',governorate:'نينوى',closing_date:'2026-11-30'},
 {id:'D',title:'د',governorate:'بغداد',closing_date:'2026-10-01'},
 {id:'E',title:'هـ',governorate:'بغداد'}
];
test('summary counts only open tenders and groups by governorate',()=>{
 const s=summarize(items,at('2026-10-22T09:00:00Z'));
 assert.equal(s.total,5);assert.equal(s.open,4);assert.equal(s.urgent,1);assert.equal(s.week,2);
 assert.deepEqual(s.governorates.map(g=>[g.name,g.count]),[['كركوك',2],['بغداد',1],['نينوى',1]]);
});
test('closing soon is nearest first, without expired or undated tenders',()=>{
 assert.deepEqual(closingSoon(items,2,at('2026-10-22T09:00:00Z')).map(t=>t.id),['A','B']);
 assert.deepEqual(closingSoon(items,9,at('2026-10-22T09:00:00Z')).map(t=>t.id),['A','B','C']);
 assert.deepEqual(closingSoon([],3),[]);
});
test('bars stay visible for small counts and empty for none',()=>{
 assert.equal(barShare(0,10),0);assert.equal(barShare(1,100),6);assert.equal(barShare(5,10),50);assert.equal(barShare(3,0),0);
});
