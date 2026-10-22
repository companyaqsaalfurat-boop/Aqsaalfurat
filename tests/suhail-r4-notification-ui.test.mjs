import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const html=readFileSync(new URL('../bot/cloudflare/suhail-app/index.html',import.meta.url),'utf8');
const js=readFileSync(new URL('../bot/cloudflare/suhail-app/src/app.mjs',import.meta.url),'utf8');
test('R4: Suhail reads the authenticated in-app feed aloud, without deceiving or rendering HTML',()=>{
 // Voice-only Suhail: no notification panel; the server inbox is read and spoken on request («شنو الإشعارات»).
 assert.match(js,/const notificationApi='\/api\/aqsa\/v1\/suhail\/notifications'/);
 assert.match(js,/fetch\(notificationApi\+'\?limit=5'/);
 assert.match(js,/fetch\(notificationApi\+'\/unread-count'/);
 assert.match(js,/if\(response\.status===503\)\{say\('صندوق الإشعارات مو مفعّل على الخادم بعد\.'\)/);
 assert.match(js,/if\(response\.status===401\)\{lock\(\);return;\}/);
 assert.match(js,/x\.read_at===null/);
 assert.match(js,/String\(x\.text\|\|'إشعار عمل'\)\.slice\(0,160\)/);
 assert.doesNotMatch(js,/innerHTML\s*=/);
 assert.match(js,/textContent/);
 assert.doesNotMatch(html,/Telegram\/Push/,'no misleading delivery claim in the page');
});
