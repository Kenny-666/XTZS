// 通过 CDP 真实渲染截图：node _shot.js <端口> <url> <输出png> [等待毫秒] [宽] [高]
const fs = require('fs');
const port = process.argv[2] || '9333';
const url = process.argv[3];
const out = process.argv[4] || './art/_shot.png';
const waitMs = parseInt(process.argv[5] || '2500', 10);
const evalJs = process.argv[8] || '';
const waitMs2 = parseInt(process.argv[9] || '1200', 10);
const W = parseInt(process.argv[6] || '1280', 10);
const H = parseInt(process.argv[7] || '720', 10);

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function discover(){
  for(let i = 0; i < 60; i++){
    try{
      const list = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
      const page = list.find(t => t.type === 'page' && t.webSocketDebuggerUrl);
      if(page) return page;
    }catch(e){}
    await sleep(300);
  }
  throw new Error('CDP not reachable');
}

async function main(){
  const page = await discover();
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  const pending = new Map();
  let seq = 0;
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if(m.id && pending.has(m.id)){ pending.get(m.id)(m); pending.delete(m.id); }
  });
  await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
  function call(method, params){
    const id = ++seq;
    return new Promise((res, rej) => {
      pending.set(id, m => m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result));
      ws.send(JSON.stringify({ id, method, params: params || {} }));
      setTimeout(() => { if(pending.has(id)){ pending.delete(id); rej(new Error('timeout ' + method)); } }, 60000);
    });
  }
  await call('Page.enable', {});
  await call('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1.5, mobile: true });
  await call('Page.navigate', { url });
  await sleep(waitMs);
  if(evalJs){
    try{ await call('Runtime.evaluate', { expression: evalJs, awaitPromise: true }); }catch(e){ console.log('eval err', e.message); }
    await sleep(waitMs2);
  }
  const r = await call('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(out, Buffer.from(r.data, 'base64'));
  console.log('saved ' + out + ' bytes=' + fs.statSync(out).size);
  ws.close();
  process.exit(0);
}
main().catch(e => { console.error('ERR', e.message); process.exit(1); });