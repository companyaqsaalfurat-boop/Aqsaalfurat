import test from 'node:test';
import assert from 'node:assert/strict';
import {toScreenItem,screenStart} from '../bot/cloudflare/suhail-app/src/tender-screen-core.mjs';

test('tender screen keeps server fields and never hides an unlisted governorate',()=>{
 const item=toScreenItem({id:'7',title:'عنوان',issuer:'جهة',governorate:'Kirkuk',closing_date:'2026-12-01',estimated_cost:'100',document_price:'5',pdf_url:'https://x.test/a.pdf'});
 assert.equal(item.gov,'كركوك');assert.equal(item.entity,'جهة');assert.equal(item.close,'2026-12-01');assert.equal(item.cost,'100');assert.equal(item.doc,'5');
 assert.equal(toScreenItem({governorate:'البصرة'}).gov,'المتبقي');
 assert.equal(toScreenItem({pdf_url:'javascript:alert(1)'}).pdf,'');
});
test('tender screen start reads the request from Suhail and ignores bad values',()=>{
 assert.deepEqual(screenStart('?gov='+encodeURIComponent('كركوك')+'&open=2'),{gov:'كركوك',open:2});
 assert.deepEqual(screenStart('?gov=x&open=-1'),{gov:'الكل',open:0});
});
