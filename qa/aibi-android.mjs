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
const independentFixture=`// A fresh, empty set of opt-ins per room. No SDK, no account and no persistence.
const own='testActor',peer='testReader',origin=Date.now()-500000;
const at=ms=>({toMillis:()=>ms,seconds:Math.floor(ms/1000),nanoseconds:(ms%1000)*1000000,isEqual:v=>v?.toMillis()===ms});
const rooms=Array.from({length:6},(_,i)=>({id:'00000000-0000-4000-8000-00000000000'+i,
 name:'Test room '+i,owner:own,members:[own,peer],created:at(origin),opened:false}));
const views=new Map(),writes=[];
function row(i,n,uid,time){
 return {id:'Q'+String(i)+String(n).padStart(18,'0'),uid,time,sent:at(time),kind:'message',text:'Local '+i+' / '+n};
}
for(let i=0;i<rooms.length;i++)views.set(rooms[i].id,{
 messages:Array.from({length:120},(_,n)=>row(i,n,n%2?peer:own,origin+1000*n)),
 receipts:new Map(),i
});
export function session(fn){queueMicrotask(()=>fn({uid:own,email:'test@example.invalid'}));return ()=>{}}
export async function list(){return rooms}
function listen(id,cb,key,initial){
 const view=views.get(id);view[key]=cb;
 queueMicrotask(()=>{if(view[key]===cb)initial(view)});
 return ()=>{if(view[key]===cb)delete view[key]};
}
function publish(v){v.status?.(new Map(v.receipts))}
export function watch(id,cb){return listen(id,cb,'rows',v=>cb(v.messages.slice(),true))}
export function watchReceipts(id,cb){return listen(id,cb,'status',publish)}
export async function updateReceipts(id,uid,expected,action,ids,valid){
 const v=views.get(id),prev=v?.receipts.get(uid);
 const ok=Boolean(v&&uid===own&&valid()&&(action==='enable'?!prev:prev?.since.isEqual(expected)));
 writes.push({i:v?.i,action,ids:[...(ids||[])],focused:document.hasFocus(),ok});
 if(!ok)throw Error('Invalid fixture operation');
 if(action==='enable')v.receipts.set(uid,{since:at(Date.now()),seen:{}});
 else if(action==='disable')v.receipts.delete(uid);
 else if(action==='read'){
   const seen={...prev.seen};
   for(const k of ids)seen[k]=true;
   v.receipts.set(uid,{since:prev.since,seen});
 }else throw Error('Unknown fixture operation');
 queueMicrotask(()=>publish(v));
}
const first=views.get(rooms[0].id);
window.receiptLab={
 writes,
 state:()=>first.receipts.get(own),
 readByPeer(enabled){
   if(enabled)first.receipts.set(peer,{since:at(origin),seen:{[first.messages[118].id]:true}});
   else first.receipts.delete(peer);
   publish(first);
 },
 incoming(confirmed=true){
   const m=row(0,first.messages.length,peer,Date.now());
   first.messages.push(m);first.rows(first.messages.slice(),confirmed);return m.id;
 },
 confirm(){first.rows(first.messages.slice(),true)}
};
`;
writeFileSync('Lab.java',`package qa.sandbox.chat;
import android.webkit.*;
import android.app.Activity;
import android.view.WindowManager;
public class Lab extends Activity {
  WebView w;
  static volatile boolean isolated=false;
  static WebResourceResponse unavailable(){
    return new WebResourceResponse("text/plain","UTF-8",503,"Offline fixture",java.util.Collections.<String,String>emptyMap(),new java.io.ByteArrayInputStream(new byte[0]));
  }
  static boolean publicRead(WebResourceRequest r){
    android.net.Uri u=r.getUrl();
    return "https".equals(u.getScheme()) && "GET".equals(r.getMethod()) &&
      ("www.reson8.life".equals(u.getHost()) || "www.aibi.reson8.life".equals(u.getHost())) &&
      !u.getPath().startsWith("/api/");
  }
  android.widget.Button sibling;
  @Override protected void onNewIntent(android.content.Intent intent){
    super.onNewIntent(intent);
    if(intent.hasExtra("offline")){
      isolated=intent.getBooleanExtra("offline",false);
      w.setNetworkAvailable(!isolated);
      return;
    }
    boolean chat=intent.getBooleanExtra("focusChat",true);
    if(chat){
      w.setFocusable(true);w.setFocusableInTouchMode(true);w.requestFocus();
    }else{
      sibling.requestFocus();
      w.setFocusable(false);
    }
    android.util.Log.i("TestFocus","WebView "+w.hasFocus()+" native control "+sibling.hasFocus());
  }
  public void onCreate(android.os.Bundle state){
    super.onCreate(state);
    getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    w=new WebView(this);
    WebView.setWebContentsDebuggingEnabled(true);
    w.getSettings().setJavaScriptEnabled(true);
    w.getSettings().setDomStorageEnabled(true);
    w.getSettings().setMediaPlaybackRequiresUserGesture(false);
    w.getSettings().setAllowFileAccess(false);
    ServiceWorkerController.getInstance().setServiceWorkerClient(new ServiceWorkerClient(){
      public WebResourceResponse shouldInterceptRequest(WebResourceRequest r){
        if(isolated && "/app".equals(r.getUrl().getPath())) android.util.Log.i("EntryCheck","Guest shell network unavailable");
        return isolated || !publicRead(r) ? unavailable() : null;
      }
    });
    w.setWebViewClient(new WebViewClient(){
      public WebResourceResponse shouldInterceptRequest(WebView v,WebResourceRequest r){
        android.net.Uri uri=r.getUrl();
        if(!"https".equals(uri.getScheme()))return null;
        if(isolated)return unavailable();
        if("GET".equals(r.getMethod()) && "www.aibi.reson8.life".equals(uri.getHost()) && "/firebase.js".equals(uri.getPath())){
          byte[] fixture=android.util.Base64.decode("${Buffer.from(independentFixture).toString('base64')}",android.util.Base64.DEFAULT);
          return new WebResourceResponse("application/javascript","UTF-8",new java.io.ByteArrayInputStream(fixture));
        }
        if(publicRead(r))return null;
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
    android.widget.FrameLayout frame=new android.widget.FrameLayout(this);
    frame.addView(w,new android.widget.FrameLayout.LayoutParams(-1,-1));
    sibling=new android.widget.Button(this);
    sibling.setFocusable(true);sibling.setFocusableInTouchMode(true);
    sibling.setContentDescription("Native focus control");
    frame.addView(sibling,new android.widget.FrameLayout.LayoutParams(3,3));
    setContentView(frame);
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
  if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description?.slice(0,840)||r.exceptionDetails.text);
  return r.result.value;
}
async function openSite(url){
  const dest=new URL(url),entry=dest.pathname==='/install';
  const paths=['/install','/app','/support','/tv','/remote','/avatar-check'];
  for(let attempt=1;attempt<=(entry?2:1);attempt++){
    const start=Date.now(),nav=await send('Page.navigate',{url});
    let state=[];
    for(let i=0;i<85&&!nav.errorText;i++){
      await pause(350);
      state=await js(()=>[location.origin,location.pathname,document.readyState,performance.getEntriesByType('navigation')[0]?.responseStatus]).catch(()=>[]);
      if(state[0]===dest.origin && state[1]===dest.pathname && state[2]==='complete'){
        if(entry)console.log('SETUP LOAD',dest.host,JSON.stringify({ms:Date.now()-start,attempt,status:state[3]}));
        return;
      }
      if(state[0]===dest.origin&&state[2]==='complete'&&i>8&&entry&&state[1]==='/app')throw Error('Unexpected automatic redirect to chat');
    }
    console.log('NAVIGATION INCOMPLETE',dest.host,dest.pathname,JSON.stringify({attempt,ms:Date.now()-start,error:nav.errorText?.slice(0,64),page:paths.includes(state[1])?state[1]:'other',ready:state[2],status:state[3]}));
    if(entry&&attempt===1){await send('Page.stopLoading');await pause(1200)}
  }
  throw Error('Navigation failed: '+url);
}
// Transfer focus to a sibling Android control in the same foreground activity.
async function nativeFocus(active){
 adb('shell','am','start','-W','--activity-single-top','-n','qa.sandbox.chat/.Lab','--ez','focusChat',String(active));
 for(let n=0;n<18;n++){
   await pause(135);
   const state=await js(()=>({focused:document.hasFocus(),visibility:document.visibilityState}));
   if(state.focused===active&&state.visibility==='visible'){console.log('NATIVE FOCUS',JSON.stringify(state));return}
 }
 console.log('Control',adb('logcat','-d','-t','400','-s','TestFocus:I').slice(-220));
 throw Error('Visible WebView did not reach focus state '+active);
}
await send('Page.enable');
await send('Network.enable');
await send('Network.setBypassServiceWorker',{bypass:true});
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

// Public entry points. No account, installation prompt, TV pairing or permission requested.
await test('One setup destination and stable Android launch paths',async()=>{
 const primary=await (await fetch(main+'/manifest.webmanifest',{cache:'no-store'})).json();
 assert.equal(primary.id,'/app');assert.equal(primary.start_url,'/app');
 const independent=await (await fetch(other+'/manifest.webmanifest',{cache:'no-store'})).json();
 assert.equal(independent.start_url,'/app');
 assert.notEqual(independent.short_name,primary.short_name);
 const tv=await (await fetch(main+'/tv.webmanifest',{cache:'no-store'})).json();
 assert.equal(tv.start_url,'/tv');
 for(const [from,to] of [[main+'/downloads',main+'/install'],[other+'/downloads',other+'/install'],[other+'/tv',main+'/tv']]){
   const response=await fetch(from,{redirect:'manual',cache:'no-store'});
   assert([301,302,307,308].includes(response.status));
   assert.equal(new URL(response.headers.get('location'),from).href,to);
 }
 await openSite(main+'/install');
 const setup=await js(()=>{
   const q=s=>document.querySelector(s);
   if(!q('a[href="/app"]')||!q('a[href="/tv"]')||!q('a[href="/remote"]'))throw Error('Missing setup link');
   if(q('a[href$=".apk"]')||q('#android-tv-offer'))throw Error('Unexpected package offer');
   if(document.documentElement.scrollWidth>innerWidth+1)throw Error('Setup overflow');
   return {release:q('meta[name="aibi-release"]')?.content,screen:innerWidth};
 });
 assert.equal(setup.release,releases.get(main));
 await openSite(other+'/install');
 await js(()=>{
   const links=Array.from(document.links).map(a=>a.href);
   if(!links.includes('https://www.reson8.life/install')||!links.includes('https://www.reson8.life/tv')||!links.includes('https://www.aibi.reson8.life/app'))throw Error('Independent links changed');
   if(document.documentElement.scrollWidth>innerWidth+1)throw Error('Independent overflow');
   const app=Array.from(document.links).find(a=>a.textContent.trim()==='Open Independent');
   const mainSetup=Array.from(document.links).find(a=>a.textContent.trim()==='Main AiBi setup');
   if(!app||!mainSetup||app.getBoundingClientRect().top>=mainSetup.getBoundingClientRect().top)throw Error('Independent setup order');
 });
 return {...setup,primary:primary.short_name,independent:independent.short_name,redirects:3};
});
await test('Repeated warm installer opens across both sites',async()=>{
 for(let i=0;i<3;i++){
   await openSite(main+'/install');
   const first=await js(()=>({release:document.querySelector('meta[name="aibi-release"]')?.content,visible:!!document.querySelector('#get-title')?.offsetWidth,link:!!document.querySelector('a[href="/app"]')}));
   assert.equal(first.release,releases.get(main));assert(first.visible&&first.link);
   await openSite(other+'/install');
   assert(await js(()=>!!document.querySelector('a[href="https://www.reson8.life/install"]')));
 }
 return {opens:6};
});
await test('TV receiver on a phone and remote controls',async()=>{
 await openSite(main+'/tv');
 const result=await js(async()=>{
   const q=s=>document.querySelector(s),visible=s=>!!q(s)?.offsetWidth;
   for(let i=0;i<100&&(!visible('#tv-watch-launch')||!visible('#tv-cast-launch'));i++)await new Promise(r=>setTimeout(r,75));
   if(visible('#tv-download')||!visible('#tv-open-app')||!visible('#tv-watch-launch')||!visible('#tv-cast-launch'))throw Error('Unexpected phone receiver controls');
   if(document.documentElement.scrollWidth>innerWidth+1)throw Error('TV overflow');
   const ev=new Event('beforeinstallprompt',{cancelable:true});
   if(window.dispatchEvent(ev))throw Error('Phone offered a separate TV installation');
   return {release:q('meta[name="aibi-release"]')?.content,phoneInstallSuppressed:true,watch:true,cast:true};
 });
 assert.equal(result.release,releases.get(main));
 await openSite(main+'/remote');
 const remote=await js(async()=>{
   for(let i=0;i<100&& !document.querySelector('#setup')?.offsetWidth;i++)await new Promise(r=>setTimeout(r,60));
   if(!document.querySelector('#setup')?.offsetWidth)throw Error('Remote guide missing');
   return document.querySelector('meta[name="aibi-release"]')?.content;
 });
 assert.equal(remote,releases.get(main));
 return {...result,remote:true};
});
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
   if(q('#receipt-setting')?.offsetWidth||q('#log .delivery')||window.receiptLab)throw Error('Unexpected guest receipts');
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
   const msg=q('#message');msg.value='Synthetic unsent draft';msg.dispatchEvent(new Event('input',{bubbles:true}));
   q('#workspace-menu').open=true;q('#exit').click();await sleep(200);
   const stay=[...document.querySelectorAll('dialog[open] button')].find(el=>el.textContent==='Stay');
   if(!stay)throw Error('Missing discard warning');
   stay.click();await sleep(150);
   if(q('#message')?.value!=='Synthetic unsent draft')throw Error('Guest draft lost after Stay');
   msg.value='';msg.dispatchEvent(new Event('input',{bubbles:true}));msg.blur();
   return {protectedDraft:true,choices,localMessages:times.length,median:Math.round((times[14]+times[15])/2),p95:times[28],camera:!!q('#take-chat-photo'),ask:q('#ask-device')?.innerText};
 });
});
await test("Independent camera, review, cancellation",cameraTest);
await test("Store synthetic picture in local guest chat",async()=>{
 const result=await js(async()=>{
   if(location.origin!=='https://www.aibi.reson8.life'||!location.search.includes('local=1'))throw Error("Not in local guest session");
   const q=s=>document.querySelector(s),wait=t=>new Promise(done=>setTimeout(done,t));
   const click=async s=>{for(let i=0;i<145;i++){const b=q(s);if(b&&b.offsetWidth&&!b.disabled){b.click();return}await wait(100)}throw Error("Unavailable "+s)};
   await click('#take-chat-photo');
   let retriedCamera=false;
   for(let t=0;t<150;t++){
     if(q('#capture-photo')?.offsetWidth)break;
     const b=q('#retry-camera');
     if(!retriedCamera&&b?.offsetWidth&&!b.disabled){
       retriedCamera=true;await wait(500);b.click()
     }
     await wait(100)
   }
   if(!q('#capture-photo')?.offsetWidth)throw Error("Camera unavailable after reopen. Retry offered: "+retriedCamera);
   await click('#capture-photo');
   await click('#file-review[open] #send-files');
   for(let i=0;i<100&&!q('.bubble .download-file:enabled');i++)await wait(100);
   return {retriedCamera,localAttachments:document.querySelectorAll('.bubble .download-file:enabled').length,dialogClosed:!q('#file-review[open]')};
 });
 console.log("PHOTO guest",JSON.stringify(result));
 assert(result.localAttachments===1&&result.dialogClosed);
 return result;
});
function fixture(){
 if(location.origin!=='https://www.reson8.life'||location.pathname!=='/app')return;
 window.selectedCodec=new URL(location.href).searchParams.get('videoTest');
 const localMedia=location.search.includes('test=localMedia');
 if(['?client=live','?client=live&aibi_update=0123456789abcdef'].includes(location.search)){
   window.liveTestEntry=location.search;
   window.testBackupCalls=0;
   window.aibiWorkspaceBackup={postMessage(){window.testBackupCalls++}};
 }else if(!location.search.includes('start=avatar-check'))history.replaceState(null,'','/app#device-qa');
 window.EventSource=class extends EventTarget {static OPEN=1;static CLOSED=2;readyState=1;constructor(){super();queueMicrotask(()=>this.onopen?.(new Event('open')))} close(){this.readyState=2}};
 const profile={call_access:localMedia,id:'synthetic',email:'nobody@example.invalid',username:'sampleuser',full_name:'Synthetic QA',age_range:'18-plus',profile_completed:1,pilot_access:'adult'};
 const roles=['general','wisdom','legal','ambassador','marketing','clarity'];
 const stamp=()=>new Date().toISOString();
 const rooms=Array.from({length:60},(_,i)=>({id:'x'+i,name:'Test '+i,assistant_key:roles[i%6],kind:'direct',member_count:2,status:'active',history_revision:1,question:'Sample',direct_contact_id:'p'+i,direct_contact_name:'Test '+i,updated_at:stamp()}));
 const stats=window.bench={sent:[],swaps:[],read:0,shared:0,receipt:0,writes:0,limits:[],errors:[],voices:[],probes:[]};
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
   if(s==='/api/rooms/x6/messages'&&options.method==='POST'){
     const data=JSON.parse(options.body),uid='qa'+stats.sent.length;
     if(data.reply_to_message_id!=='x6q13')throw Error('Quote lost after switch');
     stats.sent.push(data.expected_assistant_key);
     return reply({message:{id:uid,room_id:'x6',body:'Local check',author_user_id:profile.id,author_kind:'human',created_at:stamp()}});
   }
   const room=rooms.find(r=>s==='/api/rooms/'+r.id);
   if(room){
     if(options.method==='PATCH'&&room.id==='x6'){
       const selected=JSON.parse(options.body).assistant_key;
       if(!roles.includes(selected))throw Error('Unknown assistant');
       room.assistant_key=selected;room.updated_at=stamp();
       stats.swaps.push(selected);
     }
     if(window.step)window.step.request=performance.now();
     const count=Number(u.searchParams.get('limit')||16);stats.limits.push(count);
     const owner={user_id:profile.id,role:'owner',full_name:'Synthetic QA',auto_reply:0};
     const peer={user_id:room.direct_contact_id,full_name:room.name,role:'member'};
     const messages=Array.from({length:count},(_,i)=>({id:room.id+'q'+i,room_id:room.id,author_user_id:i%2?peer.user_id:profile.id,author_kind:'human',author_name:i%2?peer.full_name:profile.full_name,created_at:new Date(Date.now()-1000*(count-i)).toISOString(),reactions:[],body:'Synthetic line '+i,my_read:false}));
     Object.assign(messages[count-3],{author_user_id:null,author_kind:'ai',assistant_key:room.id==='x6'?'general':room.assistant_key,body:'Synthetic test reply'});
     await new Promise(done=>setTimeout(done,100));
     if(window.step)window.step.response=performance.now();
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
   const times=[],seen=new Set(),segments=[];let badges=0;
   for(let i=0;i<24;i++){
     const id='x'+i%6, row=()=>q('#overview-room-list [data-room="'+id+'"]');
     await until(row);
     const phase=window.step={};const start=performance.now();row().click();phase.returned=performance.now();
     await until(()=>q('#message-'+id+'q15')&&q('#composer-input:enabled'));
     await frame();
     const end=performance.now();window.step=null;
     times.push(Math.round(end-start));
     segments.push([end-start,phase.returned-start,phase.request-start,phase.response-phase.request,end-phase.response].map(Math.round));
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
   return {segments,roles:[...seen],opens:times.length,firstSix,reopens,median:median(times),p95:times[22],badges,...window.bench};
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
    await until(go);
    go().click();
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
 try{
   await nativeFocus(false);
   const covered=await js(async()=>{
     const reads=window.testReads=[],forward=window.fetch;
     window.fetch=(url,options)=>{
       if(new URL(url.url||url,location.origin).pathname==='/api/rooms/x6/read'){
         const p=JSON.parse(options.body);
         reads.push({focused:document.hasFocus(),shared:p.share_receipts===true&&p.receipt_epoch===1,
           newest:p.messages.includes('x6q15'),delay:Math.round(performance.now()-window.regainedAt)});
       }
       return forward(url,options);
     };
     const visible=()=>!document.hidden&&!document.hasFocus();
     if(!visible())throw Error('Unexpected return to Android WebView');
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
 }finally{await nativeFocus(true)}
 for(let i=0;i<35;i++){
   const ack=await js(()=>window.testReads.find(row=>row.newest));
   if(ack){assert(ack.focused&&ack.shared&&ack.delay>=430,'Early or invalid shared receipt');return {unfocused:0,afterFocus:ack}}
   await pause(200);
 }
 throw Error('No receipt after native focus '+JSON.stringify(await js(()=>window.testReads)));
});
// Change the assistant on the same thread. All writes stay in the local fixture.
await test('Twelve same-chat changes with a quoted Vega reply',async()=>{
 const result=await js(async()=>{
   const q=s=>document.querySelector(s),tick=()=>new Promise(r=>setTimeout(r,55));
   async function waitFor(get,name){for(let i=0;i<135;i++){const v=get();if(v)return v;await tick()}throw Error('Missing '+name)}
   const tests=['wisdom','legal','clarity','marketing','ambassador','general'];
   for(let i=0;i<12;i++){
     const key=tests[i%6];
     (await waitFor(()=>q('#message-x6q13 .message-actions summary'),'old reply menu')).click();
     (await waitFor(()=>q('[data-reply-message="x6q13"]'),'quote older answer')).click();
     await waitFor(()=>q('#reply-draft:not([hidden])'),'quoted reply draft');
     const draft='Your thoughts on the earlier idea? '+i;
     const original=q('#composer-input');original.value=draft;original.dispatchEvent(new Event('input',{bubbles:true}));
     (await waitFor(()=>q('#mention-aibi:enabled'),'assistant')).click();
     (await waitFor(()=>q('dialog[open] [data-switch]'),'change')).click();
     const select=await waitFor(()=>q('#ai-panel [data-choices] select'),'picker');
     select.value=key;select.dispatchEvent(new Event('change',{bubbles:true}));
     (await waitFor(()=>q('#ai-panel .ai-apply:enabled'),'switch')).click();
     await waitFor(()=>!q('#ai-panel[open]')&&q('#choose-chat-ai .sf-'+key)&&q('#mention-aibi .sf-'+key),'new selection');
     if(!q('#message-name-x6q13')?.textContent.includes('Vega'))throw Error('Previous byline changed');
     const f=q('#composer-input');if(f.value!==draft)throw Error('Draft changed');
     if(document.activeElement!==q('#mention-aibi'))throw Error('Assistant did not restore focus');
     const rect=f.getBoundingClientRect(),mid=document.elementFromPoint(rect.left+rect.width/2,rect.top+rect.height/2);
     if(mid!==f)throw Error('Draft covered by '+mid?.tagName);
     (await waitFor(()=>q('#send-message:enabled'),'synthetic send')).click();
     await waitFor(()=>window.bench.sent.length>i,'outgoing selection');
     if(window.bench.sent[i]!==key||window.bench.swaps[i]!==key)throw Error('Assistant mismatch');
     await tick();
   }
   return {changes:window.bench.swaps.length,sends:window.bench.sent.length,quotedId:'x6q13',previousByline:'Vega'};
 });
 assert.equal(result.changes,12);assert.equal(result.sends,12);
 return result;
});
// Synthetic native bridge shape only. This is not the signed APK and opens no device files.
await test('Support to live Android workspace with synthetic bridge',async()=>{
 const original=await js(()=>navigator.userAgent);
 try{
   await send('Network.setUserAgentOverride',{userAgent:original+' AiBiAndroid/2 AiBiPreview/17 AiBiDownloads/1'});
   await openSite(main+'/support');
   const setup=await js(()=>{
     const link=document.querySelector('a[href="/app?client=live"]');
     if(!link||link.textContent.trim()!=='Open live AiBi'||!link.offsetWidth)throw Error('Missing live support action');
     if(window.aibiWorkspaceBackup)throw Error('Unexpected bridge on support');
     return link.href;
   });
   assert.equal(setup,main+'/app?client=live');
   await js(()=>{document.querySelector('a[href="/app?client=live"]').click()});
   let loaded=false;
   for(let n=0;n<200;n++){
     await pause(120);
     if(await js(()=>location.pathname==='/app' && document.readyState==='complete' && !!document.querySelector('#overview-room-list [data-room]')).catch(()=>false)){loaded=true;break}
   }
   assert(loaded,'Live launch did not reach synthetic chats');
   const observed=await js(async()=>{
     const q=s=>document.querySelector(s),wait=ms=>new Promise(r=>setTimeout(r,ms));
     const until=async f=>{for(let n=0;n<90;n++){if(f())return;await wait(75)}throw Error('Live account panel unavailable')};
     if(!navigator.userAgent.includes('AiBiPreview/17')||!window.bench||!window.aibiWorkspaceBackup)throw Error('Missing live-only fixture');
     const settings=['#settings-top','#settings','#drawer-settings'].map(q).find(e=>e?.offsetWidth);
     if(!settings)throw Error('Missing settings');
     settings.click();
     await until(()=>q('#settings-dialog[open] #tab-account')?.offsetWidth);
     q('#tab-account').click();
     await until(()=>q('#panel-account:not([hidden])')?.offsetWidth);
     const panel=q('#panel-account');
     const offline=panel.querySelector('[data-offline-workspace]');
     const back=panel.querySelector('a[href="/app?local=1"]');
     const summary=Array.from(panel.querySelectorAll('summary')).find(e=>e.textContent.includes('AiBi Reson8 · Live'));
     if(!offline?.offsetWidth||!back||!summary)throw Error('Offline workspace, return link or live label missing');
     if(!back.closest('details')?.open)summary.click();
     await until(()=>back.offsetWidth);
     await wait(200);
     return {release:q('meta[name="aibi-release"]')?.content,liveLabel:true,offline:offline.href,builtIn:back.getAttribute('href'),
       deviceBackupCalls:window.testBackupCalls,chatWrites:window.bench.sent.length,syntheticBridge:true};
   });
   assert.equal(observed.release,releases.get(main));
   assert.equal(observed.offline,'https://appassets.androidplatform.net/device');
   assert.equal(observed.builtIn,'/app?local=1');
   assert.equal(observed.deviceBackupCalls,0);
   assert.equal(observed.chatWrites,0);
   // Discover a synthetic future web release. The page and all its reload assets remain real.
   const started=await js(async()=>{
     if(!document.querySelector('#settings-dialog[open]')||window.liveTestEntry!=='?client=live')throw Error('Settings must remain open');
     const previous=window.fetch;
     window.updateChecks=0;
     window.fetch=async(resource,opts={})=>{
       const url=new URL(resource.url||resource,location.href);
       if(url.origin===location.origin && url.pathname==='/app-release.json' && (opts.method||resource.method||'GET')==='GET'){
         window.updateChecks++;
         return new Response(JSON.stringify({id:'0123456789abcdef',version:'v999999'}),{headers:{'Content-Type':'application/json'}});
       }
       return previous(resource,opts);
     };
     document.dispatchEvent(new Event('visibilitychange'));
     for(let n=0;n<80;n++){
       if(window.updateChecks&&document.querySelector('.app-update'))return performance.now();
       await new Promise(r=>setTimeout(r,75));
     }
     throw Error('Synthetic release was not detected');
   });
   await pause(4100);
   const stillOpen=await js(()=>{
     if(!document.querySelector('#settings-dialog[open]')||!window.updateChecks||window.liveTestEntry!=='?client=live')throw Error('Update interrupted settings');
     const now=performance.now();
     document.querySelector('#close-settings').click();
     return now;
   });
   assert(stillOpen-started>3000,'Update deferral too short');
   let renewed;
   for(let n=0;n<230;n++){
     await pause(125);
     renewed=await js(()=>{
       if(window.liveTestEntry!=='?client=live&aibi_update=0123456789abcdef'||document.readyState!=='complete'||!window.bench)return null;
       const q=s=>document.querySelector(s);
       if(!q('#overview-room-list [data-room="x0"]')||!q('#panel-account [data-offline-workspace]'))return null;
       return {release:q('meta[name="aibi-release"]')?.content,live:q('#panel-account').textContent.includes('AiBi Reson8 · Live'),calls:window.testBackupCalls,
         chats:!!q('#overview-room-list [data-room="x0"]'),sends:window.bench.sent.length,retained:location.search.includes('client=live')};
     }).catch(()=>null);
     if(renewed)break;
   }
   assert(renewed,'Automatic reload did not retain the live client and synthetic chats');
   assert.equal(renewed.release,releases.get(main));
   assert(renewed.live&&renewed.retained&&renewed.chats&&renewed.calls===0&&renewed.sends===0);
   return {...observed,mockRelease:'v999999',deferredMs:Math.round(stillOpen-started),autoNavigation:true,reloaded:renewed};
 }finally{
   await send('Network.setUserAgentOverride',{userAgent:original});
 }
});

// Use the actual selectable menu on the sample check. The chat UI uses
// per-presenter defaults or a category and has no visible six-voice menu.
await test('Six selectable voice IDs in avatar check using local audio',async()=>{
 await openSite(main+'/app?start=avatar-check&test=sample');
 const actual=await js(async()=>{
   const q=s=>document.querySelector(s), wait=t=>new Promise(f=>setTimeout(f,t));
   const until=async(fn,name)=>{for(let i=0;i<170;i++){if(fn())return;await wait(65)}throw Error(name)};
   const menu=()=>q('dialog[open] [data-ai-voice]');
   const play=()=>q('dialog[open] [data-media-play]:enabled');
   await until(()=>menu()?.offsetWidth&&play(),'missing voice controls');
   for(const option of Array.from(menu().options)){
     await until(()=>!menu().disabled&&play(),'voice menu busy');
     const n=window.bench.voices.length;
     menu().value=option.value;menu().dispatchEvent(new Event('change',{bubbles:true}));
     play().click();
     await until(()=>window.bench.voices.length>n,'missing '+option.value);
     await until(()=>!menu().disabled,'finish '+option.value);
     await wait(150)
   }
   return window.bench.voices;
 });
 console.log('CHECK VOICES',JSON.stringify(actual));
 assert.deepEqual(actual,['autumn','austin','daniel','diana','hannah','troy'].map(v=>['',v,'avatar-check']));
 return actual.map(r=>r[1]);
});
// Start the deployed call UI with generated sources. Signalling and the other
// endpoints are local to this emulator. No microphone or external peer is used.
async function mediaLab(){
 const wait=ms=>new Promise(f=>setTimeout(f,ms)),q=s=>document.querySelector(s);
 async function until(fn,why,n=140){
   for(let i=0;i<n;i++){const value=await fn();if(value)return value;await wait(80)}
   throw Error(why);
 }
 const Native=RTCPeerConnection;
 const codec=window.selectedCodec||'native';
 const preferVideo=t=>{
   if(!codec||codec==='native')return;
   const list=RTCRtpSender.getCapabilities('video').codecs;
   const chosen=list.filter(x=>x.mimeType.toUpperCase()==='VIDEO/'+codec);
   if(!chosen.length)throw Error('Unavailable '+codec);
   t.setCodecPreferences([...chosen,...list.filter(x=>/video\/(rtx|red|ulpfec)$/i.test(x.mimeType))]);
 };
 const peers=[],tracks=[],sources=[],timers=[],ctx=new AudioContext();
 const stats={codec,cycles:0,muted:0,leaves:0,rounds:[]};
 const check=(ok,msg)=>{if(!ok)throw Error(msg)};
 const pc=()=>{const p=new Native({iceServers:[],bundlePolicy:'max-bundle'});peers.push(p);return p};
 const gather=async p=>{await until(()=>p.iceGatheringState==='complete','ICE gathering',65);check(/^a=candidate:/m.test(p.localDescription.sdp),'no local candidate')};
 let camera;
 const sample=(hz,video)=>{
   const oscillator=ctx.createOscillator(),gain=ctx.createGain(),out=ctx.createMediaStreamDestination();
   oscillator.frequency.value=hz;gain.gain.value=.07;oscillator.connect(gain).connect(out);oscillator.start();sources.push(oscillator,gain,out);
   const stream=out.stream;
   if(video)stream.addTrack(camera.getVideoTracks()[0].clone());
   tracks.push(...stream.getTracks());return stream
 };
 const inbound=async p=>{
   let audio=0,frames=0,packets=0,vpackets=0;
   const diag={},report=await p.getStats();
   for(const v of report.values())if(v.type==='outbound-rtp'&&(v.kind||v.mediaType)==='video')Object.assign(diag,{encoded:v.framesEncoded,encoder:v.encoderImplementation,fps:v.framesPerSecond,codec:report.get(v.codecId)?.mimeType,quality:v.qualityLimitationReason});
   for(const v of report.values())if(v.type==='inbound-rtp'){
     if((v.kind||v.mediaType)==='audio'){audio+=v.totalAudioEnergy||0;packets+=v.packetsReceived||0}
     if((v.kind||v.mediaType)==='video'){Object.assign(diag,{decoder:v.decoderImplementation,received:v.framesReceived,lost:v.packetsLost,keys:v.keyFramesDecoded,dropped:v.framesDropped,pli:v.pliCount});frames+=v.framesDecoded||0;vpackets+=v.packetsReceived||0}
   }
   return {energy:Math.round(audio*1000000),frames,packets,vpackets,diag}
 };
 let remoteAudio,last,telemetry;let c,control,button,remote,answer,local,remoteVideo,phase,fixtureProblem;
 const baseFetch=window.fetch;
 window.fetch=async(resource,options={})=>{
   const path=new URL(resource.url||resource,location.href).pathname;
   if(!path.startsWith('/api/circle/audio'))return baseFetch(resource,options);
   const json=o=>new Response(JSON.stringify(o),{headers:{'Content-Type':'application/json'}});
   if(path.endsWith('/leave')){stats.leaves++;return json({})}
   if(!/\/(join|pulse)$/.test(path))return json({incoming:null});
   const offer=JSON.parse(options.body).packets?.find(p=>p.type==='offer');
   const member={session:'zzsyntheticremote',name:'Remote fixture'};
   if(offer&&!answer){
     try{
       await remote.setRemoteDescription({type:'offer',sdp:offer.sdp});
       for(const t of remote.getTransceivers())if(t.receiver.track.kind==='video'){t.direction='sendrecv';preferVideo(t)}
       await remote.setLocalDescription(await remote.createAnswer());await gather(remote);
       answer={type:'answer',generation:offer.generation,sdp:remote.localDescription.sdp};
     }catch(e){fixtureProblem=e.name;throw e}
   }
   return json({peers:[{...member,...(answer?{description:answer,revision:1}:{})}]})
 };
 await ctx.resume();
 check(ctx.state==='running','audio context');
 const open=await until(()=>q('#overview-room-list [data-room="x2"]'),'no synthetic room');open.click();
 await until(()=>q('#message-x2q15')&&q('[data-circle="call"]'),'call control');
 const callBtn=q('[data-circle="call"]');callBtn.click();
 await until(()=>window.AiBiCalls&&q('.call-picker[open] [data-start]'),'call sheet');
 const sound=window.AiBiCastCallSound;
 window.AiBiCastCallSound=(call,b,...args)=>{c=call;button=b;control=sound(call,b,...args);return control};
 const capture=navigator.mediaDevices.getUserMedia;
 Object.defineProperty(navigator.mediaDevices,'getUserMedia',{configurable:true,value:async opts=>sample(420,!!opts.video)});
 window.RTCPeerConnection=class extends Native{constructor(){super({iceServers:[],bundlePolicy:'max-bundle'});local=this;peers.push(this)}async createOffer(...args){for(const t of this.getTransceivers())if(t.receiver.track.kind==='video')preferVideo(t);return super.createOffer(...args)}};
 let receiver;
 try{
  for(const video of [false,true]){
   c=control=local=answer=telemetry=null;remote=pc();phase=video?'video':'voice';
   if(video){
     // Disposable emulator camera only, the same synthetic moving source in both directions.
     // Retest the normal path first. VP9 also exercises a standard VGA camera profile.
     const profile=codec==='VP9'?[640,480,15]:[320,240,12];
     camera=await capture.call(navigator.mediaDevices,{audio:false,video:{width:{ideal:profile[0]},height:{ideal:profile[1]},frameRate:{ideal:profile[2]}}});
     const {width,height,frameRate}=camera.getVideoTracks()[0].getSettings();
     stats.source={width,height,frameRate};
     tracks.push(...camera.getTracks());
   }
   const s=sample(780,video);
   for(const t of s.getTracks())remote.addTrack(t,s);
   remoteVideo=document.createElement('video');remoteVideo.style.cssText='position:fixed;top:4px;left:4px;width:125px;height:95px;z-index:2147483646;pointer-events:none';remoteVideo.muted=true;remoteVideo.playsInline=true;
   remoteAudio=document.createElement('audio');remoteAudio.autoplay=true;remoteAudio.playsInline=true;
   document.body.append(remoteAudio,remoteVideo);
   remote.ontrack=({track})=>{
     if(track.kind==='audio'){
       remoteAudio.srcObject=new MediaStream([track]);
       remoteAudio.play().catch(e=>fixtureProblem='remote audio '+e.name);
     }
     if(track.kind==='video'){remoteVideo.srcObject=new MediaStream([track]);remoteVideo.play().catch(()=>{})}};
   remote.ondatachannel=e=>{
     const ch=e.channel;
     const tell=()=>{if(ch.readyState==='open')ch.send(JSON.stringify({type:'state',video}))};
     ch.onopen=tell;ch.onmessage=e=>{if(JSON.parse(e.data).type==='video-status')tell()};tell()
   };
   if(video)q('[data-circle="call"]').click();
   const start=await until(()=>q('.call-picker[open] '+(video?'[data-video-start]':'[data-start]')),'start '+phase);
   start.click();
   await until(()=>local&&local.connectionState==='connected'&&remote.connectionState==='connected','peer connection',185);
   const a=await until(()=>c&&[...c.links.values()][0]?.audio,'incoming player');
   await until(()=>!a.paused&&a.srcObject?.getAudioTracks()[0]&&!a.muted,'phone playback');
   const startMedia=performance.now();
   const media=await until(async()=>{
     const up=await inbound(remote),down=await inbound(local);
     last={up,down,ctx:ctx.state,remotePaused:remoteAudio.paused,localPaused:a.paused};if(up.energy&&down.energy&&(!video||up.frames>2&&down.frames>2))return {kind:phase,up,down}
   },'bidirectional media',260);
   media.readyMs=Math.round(performance.now()-startMedia);
   if(video){
     const a0=media.up.frames,b0=media.down.frames;
     const started=performance.now();
     const sample=await until(async()=>{
       const up=await inbound(remote),down=await inbound(local);
       last={up,down};
       if(performance.now()-started>=1800&&up.frames>a0&&down.frames>b0)
         return {ms:Math.round(performance.now()-started),up:up.frames-a0,down:down.frames-b0};
     },'ongoing video',115);
     media.progress=sample;
   }
   const mute=q('.call-studio [data-mute]');
   mute.click();check(!c.stream.getAudioTracks()[0].enabled,'mute');
   mute.click();check(c.stream.getAudioTracks()[0].enabled,'unmute');stats.muted++;
   if(!video){
     const tx=pc(),rx=pc(),slot=tx.addTransceiver('audio',{direction:'sendonly'}).sender;
     const play=document.createElement('button'),hint=document.createElement('span');
     hint.id='cast-output-state';document.body.append(play,hint);
     receiver=AiBiCastTVSound(play);
     rx.ontrack=({track})=>receiver.track(track);
     receiver.connect((id,mode)=>{control.receive(id,mode);return true});
     control.connect((id,mode)=>{receiver.receive(id,mode);return true},slot);
     await tx.setLocalDescription(await tx.createOffer());await gather(tx);
     await rx.setRemoteDescription(tx.localDescription);
     await rx.setLocalDescription(await rx.createAnswer());await gather(rx);
     await tx.setRemoteDescription(rx.localDescription);
     await until(()=>rx.connectionState==='connected','TV peer');
     stats.tv=[];
     for(let i=0;i<3;i++){
       const before=await inbound(rx);
       button.click();
       await until(()=>{if(!play.hidden&&play.textContent==='Play TV sound')play.click();return a.muted&&hint.textContent==='Sound on TV'},'switch to TV');
       const energy=await until(async()=>{const m=await inbound(rx);telemetry=[before,m];return m.energy>before.energy+8&&m.energy-before.energy},'TV energy');
       stats.tv.push(energy);
       if(i===1)play.click();else button.click();
       await until(()=>slot.track===null&&!a.muted&&!a.paused&&hint.textContent==='Sound on phone','restore phone');
       await wait(450);stats.cycles++;
     }
     receiver.clear();control.clear();tx.close();rx.close();play.remove();hint.remove()
   }
   q('.call-studio [data-end]').click();
   await until(()=>!AiBiCalls.active()&&local.connectionState==='closed','end');
   check(c.stream.getTracks().every(t=>t.readyState==='ended'),'local track leak');
   stats.rounds.push(media);
   remote.close();remoteAudio.pause();remoteAudio.srcObject=null;remoteAudio.remove();remoteVideo.remove();remoteVideo.pause();remoteVideo.srcObject=null;
   s.getTracks().forEach(t=>t.stop());await wait(400)
  }
  return stats
 }catch(e){
  throw Error([phase,e.message,fixtureProblem,JSON.stringify(telemetry||last),stats.cycles,local?.connectionState,remote?.connectionState,local?.iceGatheringState,!!answer,!!control].join(' / '))
 }finally{
  window.AiBiCastCallSound=sound;window.RTCPeerConnection=Native;receiver?.clear();control?.clear();sources.length=0;
  for(const p of peers)p.close();for(const t of tracks)t.stop();for(const timer of timers)clearInterval(timer);
  await ctx.close();window.fetch=baseFetch;Object.defineProperty(navigator.mediaDevices,'getUserMedia',{configurable:true,value:capture})
 }
}
await test('Live call controls, duplex WebRTC and three TV sound round trips',async()=>{
 const ua=await js(()=>navigator.userAgent);
 try{
   await send('Network.setUserAgentOverride',{userAgent:ua+' AiBiAndroid/2 AiBiPreview/17'});
   await openSite(main+'/app?auth=signup&test=localMedia');
   let data;
   const choices=await js(()=>RTCRtpSender.getCapabilities('video').codecs.map(c=>c.mimeType.split('/')[1].toUpperCase()));
   console.log('DEVICES VIDEO',JSON.stringify([...new Set(choices)]));
   const attempts=[];
   for(const codec of ['native',...['VP9'].filter(name=>choices.includes(name))]){
     if(codec!=='native')await openSite(main+'/app?auth=signup&test=localMedia&videoTest='+codec);
     try{data=await js(mediaLab);break}catch(e){
       attempts.push(codec);
       console.log('VIDEO DIAGNOSTIC',codec,e.message.slice(0,790));
       if(!e.message.includes('video / bidirectional media')&&!e.message.includes('video / ongoing video')&&!e.message.includes('video / peer connection'))throw e;
     }
   }
   assert(data,'No video decode with '+attempts.join(','));
   data.retried=attempts;
   console.log('MEDIA',JSON.stringify(data));
   assert(data.rounds.length===2&&data.cycles===3&&data.muted===2&&data.leaves===2);
   return data;
 }finally{await send('Network.setUserAgentOverride',{userAgent:ua})}
});

// Exercise the deployed signed-in UI with an in-memory transport and no live identity.
await test('Independent, isolated 120-message rooms and receipts',async()=>{
 await openSite(other+'/app?receipt-lab=1');
 const timing=await js(async()=>{
   const q=s=>document.querySelector(s),frame=()=>new Promise(requestAnimationFrame),wait=t=>new Promise(f=>setTimeout(f,t));
   async function until(check,why){
     for(let n=0;n<260;n++){if(check())return;await frame()}
     throw Error('Independent: '+why);
   }
   const active=i=>q('#log .bubble:last-child')?.textContent.includes('Local '+i+' / 119');
   const shared=q('#share-reads'),panel=q('#receipt-setting'),picker=q('#rooms');
   if(!panel||!shared)throw Error('Independent receipt controls missing');
   await until(()=>window.receiptLab&&active(0)&&!shared.disabled,'local adapter / receipt panel not ready');
   const lab=window.receiptLab,times=[];
   for(let n=1;n<=24;n++){
     const i=n%6,start=performance.now();
     picker.selectedIndex=i;picker.dispatchEvent(new Event('change',{bubbles:true}));
     await until(()=>active(i),'wrong conversation');
     await frame();times.push(Math.round(performance.now()-start));
   }
   await until(()=>!shared.disabled&&q('#log .mine:last-of-type, #log .mine .delivery'),'delivery badge');
   const badge=()=>Array.from(document.querySelectorAll('#log .mine')).at(-1)?.querySelector('.delivery');
   await until(()=>/sent/i.test(badge()?.textContent),'newest outgoing missing Sent');
   if(!panel.offsetWidth||shared.checked||lab.writes.length)throw Error('Default opt-out failed');
   const toggle=async on=>{
     panel.scrollIntoView({block:'center'});
     if(!panel.open)panel.querySelector('summary').click();
     await until(()=>shared.offsetWidth&&!shared.disabled,'sharing control unavailable');
     if(shared.checked===on)throw Error('Unexpected opt-in state');
     shared.click();
     await until(()=>!!lab.state()===on&&shared.checked===on&&!shared.disabled,'setting change');
     if(panel.open)panel.querySelector('summary').click();
   };
   const latest=async()=>{
     const log=q('#log');log.scrollTop=log.scrollHeight;log.scrollIntoView({block:'center'});
     await frame();await frame();
     const row=log.lastElementChild.getBoundingClientRect(),box=log.getBoundingClientRect();
     if(row.height<1||row.top<Math.max(0,box.top)-1||row.bottom>Math.min(innerHeight,box.bottom)+1)throw Error('Latest row outside viewport');
   };
   window.receiptTest={wait,until,toggle,latest};
   await toggle(true);
   await latest();
   lab.readByPeer(true);
   await until(()=>badge()?.classList.contains('read')&&/read/i.test(badge()?.textContent),'peer read label missing');
   lab.readByPeer(false);
   await until(()=>!badge()?.classList.contains('read')&&/sent/i.test(badge()?.textContent),'withdrawn peer receipt still visible');
   await wait(1400);
   if(lab.writes.length!==1||lab.writes[0].action!=='enable')throw Error('Earlier messages shared retroactively');
   window.receiptId=lab.incoming(false);
   await latest();await wait(1350);
   if(lab.writes.length!==1)throw Error('Unconfirmed snapshot acknowledged');
   times.sort((a,b)=>a-b);
   return {opens:times.length,medianMs:Math.round((times[11]+times[12])/2),p95Ms:times[22],oldReads:0,unconfirmedReads:0,peerBadge:'Sent / Read / Sent'};
 });
 console.log('INDEPENDENT OPEN',JSON.stringify(timing));
 try{
   await nativeFocus(false);
   await js(async()=>{
     const {latest,wait}=window.receiptTest;
     const covered=()=>!document.hidden&&!document.hasFocus();
     if(!covered())throw Error('Unexpected return to Android WebView');
     window.receiptLab.confirm();
     await latest();await wait(1350);
     if(!covered()||window.receiptLab.writes.length!==1)throw Error('Independent background read or unexpected focus');
   });
 }finally{await nativeFocus(true)}
 const result=await js(async()=>{
   const {latest,wait,toggle,until}=window.receiptTest,lab=window.receiptLab;
   await until(()=>lab.state()?.seen[window.receiptId],'receipt missing after focus');
   await wait(700);
   const ack=lab.writes[1];
   if(lab.writes.length!==2||!ack.ok||ack.action!=='read'||ack.i!==0||ack.ids.length!==1||ack.ids[0]!==window.receiptId||!ack.focused)throw Error('Wrong or duplicate acknowledgement');
   await toggle(false);
   lab.incoming();await latest();await wait(1400);
   if(lab.writes.length!==3||lab.writes[2].action!=='disable'||lab.state())throw Error('Opt-out failed');
   return {unfocusedReads:0,focusedReads:1,afterOptOut:0,operations:lab.writes.map(x=>x.action)};
 });
 return {...timing,...result};
});
// Simulate 503 errors in the disposable WebView only. No device connectivity settings are changed.
function offline(on){
 adb('shell','am','start','-W','--activity-single-top','-n','qa.sandbox.chat/.Lab','--ez','offline',String(on));
}
await test('Independent offline storage, repeated relaunch and reconnect',async()=>{
 await send('Network.setBypassServiceWorker',{bypass:false});
 try{
   await openSite(other+'/install');
   await openSite(other+'/app?local=1');
   await js(async()=>{
     if(!navigator.serviceWorker)throw Error('Missing service worker');
     await Promise.race([navigator.serviceWorker.ready,new Promise((_,no)=>setTimeout(()=>no(Error('Service worker not ready')),45000))]);
     const stored=await caches.match('/app');
     if(!stored?.ok||!document.querySelector('#log')?.textContent.includes('Local sample 29'))throw Error('Guest storage or cache unavailable');
   });
   offline(true);
   for(let n=0;n<2;n++){
     await openSite(other+'/install');
     await js(()=>{if(navigator.onLine||!document.querySelector('a[href="https://www.reson8.life/install"]'))throw Error('Offline install guide unavailable')});
     await openSite(other+'/app');
     const checks=await js(async()=>{
       const q=s=>document.querySelector(s),wait=t=>new Promise(done=>setTimeout(done,t));
       if(navigator.onLine||!navigator.serviceWorker.controller)throw Error('Expected controlled disconnected guest page');
       if(q('#guest')?.offsetWidth)q('#guest').click();
       for(let i=0;i<120&&!q('#log .download-file:enabled');i++)await wait(75);
       if(!q('#log')?.textContent.includes('Local sample 29')||!q('#log .download-file:enabled'))throw Error('Missing prior text or photo');
       const seen=q('#log').textContent.includes('Synthetic offline check');
       if(!seen){
          const input=q('#message');
          input.value='Synthetic offline check';input.dispatchEvent(new Event('input',{bubbles:true}));
          q('#compose').requestSubmit();
          for(let i=0;i<80&&!q('#log').textContent.includes('Synthetic offline check');i++)await wait(60);
       }
       if(!q('#log').textContent.includes('Synthetic offline check'))throw Error('Offline write failed');
       // The guest UI paints the newest rows before filling its first page.
       for(let i=0;i<80&&document.querySelectorAll('#log .bubble').length<32;i++)await wait(60);
       return {seen,items:document.querySelectorAll('#log .bubble').length};
     });
     assert.equal(checks.seen,n===1);
     assert.equal(checks.items,32);
   }
 }finally{
   offline(false);
   await send('Network.setBypassServiceWorker',{bypass:true});
 }
 await openSite(other+'/install');
 await openSite(other+'/app?local=1');
 const count=await js(async()=>{
   const q=s=>document.querySelector(s);
   for(let i=0;i<120&&!q('#log .download-file:enabled');i++)await new Promise(r=>setTimeout(r,75));
   if(!navigator.onLine||!q('#log')?.textContent.includes('Synthetic offline check')||!q('#log .download-file:enabled'))throw Error('Reconnect persistence failed');
   for(let i=0;i<80&&document.querySelectorAll('#log .bubble').length<32;i++)await new Promise(r=>setTimeout(r,60));
   return document.querySelectorAll('#log .bubble').length;
 });
 assert.equal(count,32);
 const hits=adb('logcat','-d','-s','EntryCheck:I').split('Guest shell network unavailable').length-1;
 assert(hits>=2,'Expected two offline interceptions by the service worker');
 return {offlineShell503:hits,offlineLoads:2,items:count,photos:1,onlineRecovery:true};
});
socket.close();
console.log('SUMMARY',JSON.stringify(results));
if(results.some(r=>r.failed))process.exitCode=1;


