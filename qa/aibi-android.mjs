// Disposable Android integration test. Only the public UI and its assets are fetched.
// There is no account. A local fixture supplies synthetic messages and receipt responses.
import {execFileSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {setTimeout as pause} from 'node:timers/promises';
import assert from 'node:assert/strict';
process.chdir(mkdtempSync(tmpdir()+'/mobile-check-'));
const run=(bin,...args)=>execFileSync(bin,args,{encoding:'utf8',timeout:90000}).trim();
const adb=(...args)=>run('adb',...args);
const sdk=process.env.ANDROID_HOME, jar=sdk+'/platforms/android-35/android.jar';
const build=(tool,...args)=>run(sdk+'/build-tools/35.0.0/'+tool,...args);
const main='https://www.reson8.life', other='https://www.aibi.reson8.life';
writeFileSync('AndroidManifest.xml',`<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="qa.sandbox.chat">
  <uses-sdk android:minSdkVersion="29" android:targetSdkVersion="34"/>
  <uses-permission android:name="android.permission.INTERNET"/>
  <uses-permission android:name="android.permission.CAMERA"/>
  <application android:usesCleartextTraffic="false" android:allowBackup="false" android:theme="@android:style/Theme.Material.Light.NoActionBar">
    <activity android:name=".Lab" android:exported="true" />
  </application>
</manifest>`);
writeFileSync('Lab.java',`package qa.sandbox.chat;
import android.webkit.*;
import android.app.Activity;
import android.view.WindowManager;
public class Lab extends Activity {
  // Move real Android window focus away from the visible WebView during the last check.
  @Override public boolean dispatchKeyEvent(android.view.KeyEvent e){
    if(e.getKeyCode()!=android.view.KeyEvent.KEYCODE_F1)return super.dispatchKeyEvent(e);
    if(e.getAction()==android.view.KeyEvent.ACTION_UP){
      android.app.Dialog cover=new android.app.Dialog(this);
      cover.setTitle("Focus test");
      cover.show();
      cover.getWindow().setLayout(1,1);
      cover.getWindow().setDimAmount(0);
    }
    return true;
  }
  public void onCreate(android.os.Bundle state){
    super.onCreate(state);
    getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    WebView w=new WebView(this);
    WebView.setWebContentsDebuggingEnabled(true);
    w.getSettings().setJavaScriptEnabled(true);
    w.getSettings().setDomStorageEnabled(true);
    w.getSettings().setMediaPlaybackRequiresUserGesture(false);
    w.getSettings().setAllowFileAccess(false);
    w.setWebViewClient(new WebViewClient(){
      public WebResourceResponse shouldInterceptRequest(WebView v,WebResourceRequest r){
        android.net.Uri uri=r.getUrl();
        if(!"https".equals(uri.getScheme()))return null;
        if("GET".equals(r.getMethod()) && ("www.reson8.life".equals(uri.getHost()) || "www.aibi.reson8.life".equals(uri.getHost())) && !uri.getPath().startsWith("/api/"))return null;
        return new WebResourceResponse("text/plain","UTF-8",new java.io.ByteArrayInputStream(new byte[0]));
      }
    });
    w.setWebChromeClient(new WebChromeClient(){
      public void onPermissionRequest(PermissionRequest r){
        if(java.util.Arrays.asList("https://www.reson8.life","https://www.aibi.reson8.life").contains(r.getOrigin().toString().replaceAll("/$","")) && java.util.Arrays.asList(r.getResources()).contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE))
          r.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
        else r.deny();
      }
    });
    w.setFocusable(true);
    w.setFocusableInTouchMode(true);
    setContentView(w);
    w.requestFocus();
    w.loadUrl("about:blank");
  }
}`);
mkdirSync('classes');
run('javac','-source','8','-target','8','-classpath',jar,'-d','classes','Lab.java');
run('jar','cf','lab.jar','-C','classes','.');
build('d8','--lib',jar,'--min-api','29','--output','.','lab.jar');
build('aapt2','link','--manifest','AndroidManifest.xml','-I',jar,'-o','lab.apk');
run('zip','-q','lab.apk','classes.dex');
build('zipalign','-f','4','lab.apk','aligned.apk');
const pin='disposable-test-only';
run('keytool','-genkeypair','-keystore','temp.p12','-alias','test','-keyalg','RSA','-keysize','2048','-validity','2','-storepass',pin,'-keypass',pin,'-dname','CN=Disposable Emulator');
build('apksigner','sign','--ks','temp.p12','--ks-pass','pass:'+pin,'aligned.apk');
console.log(adb('install','-g','aligned.apk'));
adb('shell','wm','dismiss-keyguard');
adb('shell','am','start','-W','-n','qa.sandbox.chat/.Lab');
await pause(1500);
console.log("Android",adb("shell","getprop","ro.build.version.release"));
const pid=adb('shell','pidof','qa.sandbox.chat');
assert.match(pid,/^\d+$/);
adb('forward','tcp:9231','localabstract:webview_devtools_remote_'+pid);
const pages=await (await fetch('http://127.0.0.1:9231/json/list')).json();
const debuggerURL=pages.find(p=>p.type==='page').webSocketDebuggerUrl;
assert(globalThis.WebSocket,"This check needs Node 22 or newer");
const socket=new WebSocket(debuggerURL);
const requests=new Map();let sequence=0;
socket.onmessage=({data})=>{
  const m=JSON.parse(data);
  if(m.id&&requests.has(m.id)){requests.get(m.id)(m);requests.delete(m.id)}
};
await new Promise((ok,bad)=>{socket.onopen=ok;socket.onerror=bad});
function send(method,params={}){
  const id=++sequence;
  return new Promise((ok,bad)=>{
    const deadline=setTimeout(()=>bad(Error('Timeout '+method)),95000);
    requests.set(id,m=>{clearTimeout(deadline);m.error?bad(Error(m.error.message)):ok(m.result)});
    socket.send(JSON.stringify({method,id,params}));
  });
}
async function js(fn){
  const r=await send('Runtime.evaluate',{expression:'('+fn.toString()+')()',returnByValue:true,userGesture:true,awaitPromise:true});
  if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description?.slice(0,320)||r.exceptionDetails.text);
  return r.result.value;
}
async function openSite(url){
  await send('Page.navigate',{url});
  for(let i=0;i<85;i++){
    await pause(350);
    const state=await js(()=>[location.href,document.readyState]).catch(()=>[]);
    if(state[0]?.startsWith(url.split('?')[0])&&state[1]==='complete')return;
  }
  throw Error('Navigation failed: '+url);
}
await send('Page.enable');
console.log('Device',await js(()=>navigator.userAgent));
const results=[],releases=new Map();
for(const host of [main,other]){
 const {version,id}=await (await fetch(host+'/app-release.json',{cache:'no-store'})).json();
 assert.match(id,/^[0-9a-f]{16}$/);
 assert.match(version,host===main?/^v[0-9]+$/:/^independent-[0-9]+$/);
 releases.set(host,id);
 console.log('RELEASE',host,version,id);
}
async function test(name,body){
 try{
   const result=await body();
   results.push({name,result});console.log('RESULT',name,JSON.stringify(result));
 }catch(e){results.push({name,failed:true});console.error('FAILED',name,String(e.message).slice(0,420));}
}

await test('Six built-in playback checks',async()=>{
 await openSite(main+'/avatar-check');
 const rows=await js(async()=>{
   const q=s=>document.querySelector(s),sleep=t=>new Promise(f=>setTimeout(f,t));
   const until=async f=>{for(let i=0;i<120;i++){if(f())return true;await sleep(70)}return false};
   if(!await until(()=>q('#run')&&!q('#run').disabled))throw Error('Playback tools unavailable');
   const output=[];
   for(const o of q('#presenter').options){
     q('#presenter').value=o.value;q('#run').click();
     if(!await until(()=>q('dialog[open] [data-talk]:enabled')))throw Error('No player '+o.value);
     const canvas=q('dialog[open] canvas'),ctx=canvas.getContext('2d');
     const pixels=()=>ctx.getImageData(.36*canvas.width,.45*canvas.height,.3*canvas.width,.26*canvas.height).data;
     const still=pixels();
     q('[data-talk]').click();
     let peak=0,moving=0;
     for(let n=0;n<78;n++){
       await sleep(85);
       const frame=pixels();let changed=0;
       for(let i=0;i<frame.length;i+=16)if(Math.abs(frame[i]-still[i])>8)changed++;
       if(changed>30)moving++;
       peak=Math.max(peak,changed);
       if(!q('[data-check-result]').hidden)break;
     }
     const stats=q('[data-stats]')?.innerText||'';
     output.push({id:o.value,name:o.textContent,peak,moving,stats:stats.slice(0,270)});
     q('[data-close]').click();await sleep(160);
   }
   return output;
 });
 console.log('PLAYBACK',JSON.stringify(rows));
 assert.equal(rows.length,6);
 assert(rows.every(r=>r.moving>2&&r.stats.includes('played')&&r.stats.match(/\b0 buffering events\b/)),'Missing playback or motion');
 return rows.length;
});
await test('Device voice inventory',async()=>js(async()=>{
 if(!window.speechSynthesis)return {supported:false};
 await new Promise(f=>setTimeout(f,650));return {supported:true,localVoices:speechSynthesis.getVoices().filter(v=>v.localService).length};
}));
await test('Independent guest',async()=>{
 await openSite(other+'/app?local=1');
 return js(async()=>{
   const q=s=>document.querySelector(s),sleep=ms=>new Promise(ok=>setTimeout(ok,ms));
   if(q('#guest')?.offsetWidth)q('#guest').click();
   for(let i=0;i<50&&!q('#message')?.offsetWidth;i++)await sleep(100);
   if(!q('#message')?.offsetWidth)throw Error('No composer');
   const labels=new Map([['general','Ask Vega'],['ambassador','Ask Ambassador · Business'],['wisdom','Ask Knowledge-2-Wisdom'],
     ['legal','Ask Legal-Eagle'],['marketing','Ask Ambassador · Sales'],['clarity','Ask Clarity']]);
   const mode=q('#mode'),choices=[];
   for(const pick of mode.options){
     mode.value=pick.value;mode.dispatchEvent(new Event('change',{bubbles:true}));choices.push(q('#ask-device').textContent);
     if(choices.at(-1)!==labels.get(pick.value))throw Error('Wrong guest assistant for '+pick.value);
   }
   if(new Set(choices).size!==6)throw Error('Missing role '+choices.join(','));
   const times=[];
   for(let i=0;i<30;i++){
      const input=q('#message'),start=performance.now();
      input.value='Local sample '+i;input.dispatchEvent(new Event('input',{bubbles:true}));
      q('#compose').requestSubmit();
      for(let n=0;n<55&&input.value;n++)await sleep(50);
      if(input.value)throw Error('Guest submission blocked');
      await new Promise(requestAnimationFrame);times.push(Math.round(performance.now()-start));
   }
   times.sort((a,b)=>a-b);
   return {choices,localMessages:times.length,median:Math.round((times[14]+times[15])/2),p95:times[28],camera:!!q('#take-chat-photo'),ask:q('#ask-device')?.innerText};
 });
});
await test("Independent camera, review, cancellation",cameraTest);
await test("Store synthetic picture in local guest chat",async()=>{
 const result=await js(async()=>{
   if(location.origin!=='https://www.aibi.reson8.life'||!location.search.includes('local=1'))throw Error("Not in local guest session");
   const q=s=>document.querySelector(s),wait=t=>new Promise(done=>setTimeout(done,t));
   const click=async s=>{for(let i=0;i<145;i++){const b=q(s);if(b&&b.offsetWidth&&!b.disabled){b.click();return}await wait(100)}throw Error("Unavailable "+s)};
   await click('#take-chat-photo');
   await click('#capture-photo');
   await click('#file-review[open] #send-files');
   for(let i=0;i<100&&!q('.bubble .download-file:enabled');i++)await wait(100);
   return {localAttachments:document.querySelectorAll('.bubble .download-file:enabled').length,dialogClosed:!q('#file-review[open]')};
 });
 console.log("PHOTO guest",JSON.stringify(result));
 assert(result.localAttachments===1&&result.dialogClosed);
 return result;
});
function fixture(){
 if(location.origin!=='https://www.reson8.life'||location.pathname!=='/app')return;
 history.replaceState(null,'','/app#device-qa');
 window.EventSource=class extends EventTarget {static OPEN=1;static CLOSED=2;readyState=1;constructor(){super();queueMicrotask(()=>this.onopen?.(new Event('open')))} close(){this.readyState=2}};
 const profile={id:'synthetic',email:'nobody@example.invalid',username:'sampleuser',full_name:'Synthetic QA',age_range:'18-plus',profile_completed:1,pilot_access:'adult'};
 const roles=['general','wisdom','legal','ambassador','marketing','clarity'];
 const stamp=()=>new Date().toISOString();
 const rooms=Array.from({length:60},(_,i)=>({id:'x'+i,name:'Test '+i,assistant_key:roles[i%6],kind:'direct',member_count:2,status:'active',history_revision:1,question:'Sample',direct_contact_id:'p'+i,direct_contact_name:'Test '+i,updated_at:stamp()}));
 const stats=window.bench={read:0,shared:0,receipt:0,writes:0,limits:[],errors:[],voices:[],probes:[]};
 addEventListener('error',e=>{if(e.message)stats.errors.push(e.message.slice(0,140))});
 const get=window.fetch.bind(window);
 const reply=o=>new Response(JSON.stringify(o),{headers:{'Content-Type':'application/json'}});
 window.fetch=async(url,options={})=>{
   const u=new URL(url.url||url,location.origin),s=u.pathname;
   if(u.origin===location.origin&&s.startsWith('/assets/')&&(!options.method||options.method==='GET'))return get(url,options);
   if(s==='/api/me')return reply({authenticated:true,me:profile,rooms,workspace:{blocks:[],contacts:[],config:{ai_configured:false,ai_providers:[]},memory:{enabled:false,predictive_enabled:false}}});
   if(s==='/api/rooms')return reply({rooms});
   if(s==='/api/activity'){
     const marks=JSON.parse(u.searchParams.get('receipts')||'[]');stats.receipt+=marks.length;
     return reply({owner:profile.id,people:[],epoch:1,visible:true,receipt_epoch:1,share_receipts:true,receipts:marks.map(id=>({id,count:1,version:0}))});
   }
   if(s.endsWith('/read')){stats.read++;const b=JSON.parse(options.body);if(b.share_receipts===true&&b.receipt_epoch===1&&b.messages.length)stats.shared++;return reply({room:s.split('/')[3],count:0})}
   if(s.includes('/attachments')){
     stats.writes++;
     const file=options.body.get('file'),caption=options.body.get('caption'),room=s.split('/')[3];
     const data=new Uint8Array(await file.slice(0,3).arrayBuffer());
     stats.photo={jpeg:file.type==='image/jpeg'&&data[0]===255&&data[1]===216&&data[2]===255,nonempty:file.size>200,caption:caption==='Local camera check',correctRoom:room==='x5'};
     return reply({message:{room_id:room,id:'samplephoto',author_kind:'human',author_user_id:profile.id,message_kind:'file',file_name:'sample.jpg',file_type:file.type,file_size:file.size,body:'Photo',caption,created_at:stamp()}});
   }
   if(s==='/api/reply-speech'){
     const {room,voice,message}=JSON.parse(options.body);
     stats.voices.push([room,voice,message]);
     const a=new Uint8Array(32044),view=new DataView(a.buffer);
     const str=(i,s)=>a.set(new TextEncoder().encode(s),i);
     str(0,'RIFF');view.setUint32(4,32036,true);str(8,'WAVEfmt ');
     [16,1,1,16000,32000,2,16].forEach((v,i)=>{const k=[16,20,22,24,28,32,34][i];if(i===0||i===3||i===4)view.setUint32(k,v,true);else view.setUint16(k,v,true)});
     str(36,'data');view.setUint32(40,32000,true);
     for(let i=0;i<16000;i++)view.setInt16(44+2*i,Math.sin(.09*i)*3600*Math.sin(i/140)**2,true);
     return new Response(a,{headers:{'Content-Type':'audio/wav'}})
   }
   const room=rooms.find(r=>s==='/api/rooms/'+r.id);
   if(room){
     const count=Number(u.searchParams.get('limit')||80);stats.limits.push(count);
     const owner={user_id:profile.id,role:'owner',full_name:'Synthetic QA',auto_reply:0};
     const peer={user_id:room.direct_contact_id,full_name:room.name,role:'member'};
     const messages=Array.from({length:count},(_,i)=>({id:room.id+'q'+i,room_id:room.id,author_user_id:i%2?peer.user_id:profile.id,author_kind:'human',author_name:i%2?peer.full_name:profile.full_name,created_at:new Date(Date.now()-1000*(count-i)).toISOString(),reactions:[],body:'Synthetic line '+i,my_read:false}));
     Object.assign(messages[count-3],{author_user_id:null,author_kind:'ai',assistant_key:room.assistant_key,body:'Synthetic test reply'});
     await new Promise(done=>setTimeout(done,100));
     return reply({room,my_membership:owner,members:[owner,peer],contact:{id:peer.user_id,full_name:peer.full_name},messages,ai_jobs:[],history:{next_before:'200'}});
   }
   return reply({changed:false,messages:[],contacts:[],people:[]});
 };
}
await send('Page.addScriptToEvaluateOnNewDocument',{source:'('+fixture.toString()+')()'});
await test('Main mobile opening and receipts',async()=>{
 await openSite(main+'/app?auth=signup');
 // Focus the actual WebView. Never override document.hasFocus or the app's visibility check.
 await pause(900);
 if(!await js(()=>document.hasFocus())){
   adb('shell','input','tap','10','110');
   await pause(500);
 }
 const focused=await js(()=>({focus:document.hasFocus(),visibility:document.visibilityState,version:document.querySelector('meta[name="aibi-release"]')?.content}));
 console.log('FOCUS',focused);
 assert(focused.focus&&focused.visibility==='visible','WebView must have native focus for positive receipt checks');
 assert.equal(focused.version,releases.get(main),'Main site release changed during the run');
 const timing=await js(async()=>{
   const q=s=>document.querySelector(s),wait=n=>new Promise(done=>setTimeout(done,n)),frame=()=>new Promise(requestAnimationFrame);
   async function until(f){for(let i=0;i<150;i++){if(f())return;await wait(45)}throw Error('Control not ready '+f.toString().slice(0,80)+' '+window.bench?.errors?.slice(0,2))}
   const identities=[
     ['general','Vega · AiBi'],['wisdom','Knowledge-2-Wisdom AI'],['legal','Legal-Eagle AI'],
     ['ambassador','Ambassador AI · Business'],['marketing','Ambassador AI · Marketing & Sales'],['clarity','Clarity AI']
   ];
   const times=[],seen=new Set();let badges=0;
   for(let i=0;i<24;i++){
     const id='x'+i%6, row=()=>q('#overview-room-list [data-room="'+id+'"]');
     await until(row);
     const start=performance.now();row().click();
     await until(()=>q('#message-'+id+'q15')&&q('#composer-input:enabled'));
     await frame();
     times.push(Math.round(performance.now()-start));
     const speaker=q('#message-'+id+'q13 [data-circle="presenter"]')?.dataset.speaker;
     const [key,title]=identities[i%6];
     if(speaker!==key || q('#message-name-'+id+'q13')?.textContent!==title ||
       !q('#message-'+id+'q13 .message-byline .sf-'+key))throw Error('Reply, presenter or portrait mismatch for '+key);
     seen.add(speaker);
     if(i%4===0){
       await wait(1350);
       if(!q('[data-sent-receipt].is-read')&&i===0)await wait(3200);
       const rect=e=>{if(!e)return [];const b=e.getBoundingClientRect();return [b.top,b.bottom].map(Math.round)};
       const log=q('#message-scroll'),last=q('#message-'+id+'q15 [data-read-message]');
       window.bench.probes.push({focus:document.hasFocus(),hidden:document.hidden,dialog:q('dialog[open]')?.id,log:rect(log),last:rect(last),seen:window.bench.read,visible:window.bench.receipt});
       if(q('[data-sent-receipt].is-read'))badges++;
     }
     if(i<23){q('#back-to-directory').click();await until(()=>q('#overview-room-list'));await frame()}
   }
   const median=a=>{a.sort((x,y)=>x-y);return Math.round((a[a.length/2-1]+a[a.length/2])/2)};
   const firstSix=median(times.slice(0,6)),reopens=median(times.slice(6));
   return {roles:[...seen],opens:times.length,firstSix,reopens,median:median(times),p95:times[22],badges,...window.bench};
 });
 console.log('OPEN',JSON.stringify(timing));
 assert.equal(timing.roles.length,6);
 assert(timing.shared>0&&timing.badges>0&&timing.read>0,'Read display or response not observed');
 return timing.opens;
});
async function cameraTest(){
 const camera=await js(async()=>{
   const q=s=>document.querySelector(s),wait=ms=>new Promise(done=>setTimeout(done,ms));
   if(!q('#take-chat-photo'))throw Error('Camera control missing');
   q('#take-chat-photo').click();
   for(let i=0;i<150&&!q('#camera-shutter, #capture-photo')?.offsetWidth;i++)await wait(100);
   if(!q('#camera-shutter, #capture-photo')?.offsetWidth)throw Error(q('#chat-camera p')?.innerText||'Camera unavailable');
   const video=q('#chat-camera video'),tracks=video.srcObject.getTracks();
   const size=[video.videoWidth,video.videoHeight];q('#camera-shutter, #capture-photo').click();
   for(let i=0;i<80&&!q('#file-review[open]');i++)await wait(100);
   const review=q('#file-review[open]');if(!review)throw Error('Photo review missing');
   review.close();await wait(250);
   return {size,stopped:tracks.every(t=>t.readyState==='ended'),uploads:window.bench?.writes??0};
 });
 console.log('PHOTO',JSON.stringify(camera));
 assert(camera.size[0]>0&&camera.stopped&&camera.uploads===0);return 'passed';
}
await test("Main camera, review, cancellation",cameraTest);
await test("Synthetic voice routing for each AI reply",async()=>{
 const checks=await js(async()=>{
  const q=s=>document.querySelector(s),wait=t=>new Promise(f=>setTimeout(f,t));
  const until=async f=>{for(let j=0;j<140;j++){if(f())return;await wait(65)}throw Error('No control '+String(f).slice(0,75)+' '+JSON.stringify(window.bench.voices))};
  for(let i=0;i<6;i++){
    const id='x'+i;
    q('#back-to-directory').click();
    const row=()=>q('#overview-room-list [data-room="'+id+'"]');
    await until(row);row().click();
    const watch=()=>q('#message-'+id+'q13 [data-circle="presenter"]');
    await until(watch);watch().click();
    const go=()=>q('dialog[open] [data-media-play]:enabled');
    await until(go);go().click();
    await until(()=>window.bench.voices.length>i);
    await wait(1400);
    q('dialog[open] [data-close]').click();await wait(180);
  }
  return window.bench.voices;
 });
 console.log('VOICE ROUTES',JSON.stringify(checks));
 assert.deepEqual(checks,['hannah','hannah','diana','daniel','troy','autumn'].map((v,i)=>['x'+i,v,'x'+i+'q13']));
 return checks.length;
});
await test('Review to synthetic attachment endpoint',async()=>{
 const photo=await js(async()=>{
   if(!window.bench||window.bench.writes!==0)throw Error('Unexpected attachment state');
   const q=s=>document.querySelector(s),wait=t=>new Promise(resolve=>setTimeout(resolve,t));
   const click=async s=>{for(let i=0;i<135;i++){const b=q(s);if(b&&b.offsetWidth&&!b.disabled){b.click();return}await wait(100)}throw Error("Unavailable "+s)};
   await click('#take-chat-photo');
   await click('#camera-shutter');
   for(let i=0;i<80&&!q('#file-review[open] #file-caption');i++)await wait(100);
   const caption=q('#file-review[open] #file-caption');
   caption.value='Local camera check';caption.dispatchEvent(new Event('input',{bubbles:true}));
   const before=window.bench.writes;
   await click('#file-review[open] footer .btn-primary');
   for(let i=0;i<80&&q('#file-review[open]');i++)await wait(100);
   return {before,attempts:window.bench.writes,closed:!q('#file-review[open]'),...window.bench.photo};
 });
 console.log('PHOTO mock upload',JSON.stringify(photo));
 assert.deepEqual(photo,{before:0,attempts:1,closed:true,jpeg:true,nonempty:true,caption:true,correctRoom:true});
 return photo;
});
await test('Visible but unfocused chat withholds reads until focus returns',async()=>{
 await js(async()=>{
   document.querySelector('#back-to-directory').click();
   for(let n=0;n<120;n++){
     if(document.querySelector('#overview-room-list [data-room="x6"]'))return;
     await new Promise(r=>setTimeout(r,65));
   }
   throw Error('Fresh chat not available');
 });
 adb('shell','input','keyevent','KEYCODE_F1');
 await pause(450);
 try{
   const covered=await js(async()=>{
     const reads=window.testReads=[],forward=window.fetch;
     window.fetch=(url,options)=>{
       if(String(url)==='/api/rooms/x6/read'){
         const p=JSON.parse(options.body);
         reads.push({focused:document.hasFocus(),shared:p.share_receipts===true&&p.receipt_epoch===1,
           newest:p.messages.includes('x6q15'),delay:Math.round(performance.now()-window.regainedAt)});
       }
       return forward(url,options);
     };
     const visible=()=>!document.hidden&&!document.hasFocus();
     if(!visible())throw Error('Android dialog did not transfer focus');
     document.querySelector('#overview-room-list [data-room="x6"]').click();
     const latest=()=>document.querySelector('#message-x6q15 [data-read-message]');
     for(let i=0;i<140&&!latest();i++)await new Promise(r=>setTimeout(r,65));
     await new Promise(r=>setTimeout(r,1350));
     const b=latest()?.getBoundingClientRect(),v=document.querySelector('#message-scroll')?.getBoundingClientRect();
     if(!visible()||!b||!v||b.height<1||b.bottom>v.bottom+1||b.top<v.top)throw Error('Latest message not in unfocused viewport');
     window.addEventListener('focus',e=>{if(e.target===window)window.regainedAt=performance.now()},true);
     return reads.length;
   });
   assert.equal(covered,0,'A visible but unfocused chat sent an acknowledgement');
 }finally{adb('shell','input','keyevent','KEYCODE_BACK')}
 for(let i=0;i<35;i++){
   const ack=await js(()=>window.testReads.find(row=>row.newest));
   if(ack){assert(ack.focused&&ack.shared&&ack.delay>=430,'Early or invalid shared receipt');return {unfocused:0,afterFocus:ack}}
   await pause(200);
 }
 throw Error('No receipt for the latest message after Android returned focus');
});
socket.close();
console.log('SUMMARY',JSON.stringify(results));
if(results.some(r=>r.failed))process.exitCode=1;

