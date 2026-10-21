import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const html=readFileSync(new URL('../bot/cloudflare/suhail-app/index.html',import.meta.url),'utf8');
const js=readFileSync(new URL('../bot/cloudflare/suhail-app/src/app.mjs',import.meta.url),'utf8');
test('R4: authenticated Suhail screen exposes a non-deceptive in-app feed',()=>{
 for(const id of ['notificationItems','notificationStatus','notificationCount','refreshNotifications'])
  assert.match(html,new RegExp('id="'+id+'"'));
 assert.match(html,/مو تنفيذ جديد أو رسالة Telegram\/Push/);
 assert.match(js,/notificationApi\+'\?limit=15'/);
 assert.match(js,/notificationItems'\)\.replaceChildren\(\)/);
 assert.match(js,/textContent/);
 assert.doesNotMatch(js,/innerHTML\s*=/);
 assert.match(js,/if\(response\.status===503\)/);
 assert.match(js,/fetch\(notificationApi\+'\/'\+encodeURIComponent\(id\)\+'\/read'/);
});
