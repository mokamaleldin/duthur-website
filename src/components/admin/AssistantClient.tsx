'use client';
import { useEffect,useState } from 'react';
type Message={id:string;sender_id:string;received_at:string;body:string;status:string;reply:string|null};
type Faq={question:string;aliases:string[];answer:string};
type Settings={knowledge:string;faq:Faq[];auto_rules:boolean;ai_enabled:boolean;auto_ai_faq:boolean};
type Data={messages:Message[];settings:Settings;usage:{reserved_microusd:number;calls:number}|null;instagramConfigured:boolean;aiConfigured:boolean};
const api='/api/admin/assistant';
export function AssistantClient(){
  const [data,setData]=useState<Data|null>(null),[settings,setSettings]=useState<Settings|null>(null);
  const [selected,setSelected]=useState<string|null>(null),[reply,setReply]=useState(''),[question,setQuestion]=useState(''),[test,setTest]=useState<{text:string;source:string}|null>(null);
  const [busy,setBusy]=useState(false),[notice,setNotice]=useState(''),[filter,setFilter]=useState('pending');
  async function refresh(preserveSettings=false){
    const res=await fetch(api,{cache:'no-store'}),body=await res.json();
    if(!res.ok)throw Error(body.error||'Could not load assistant');
    setData(body);if(!preserveSettings)setSettings({...body.settings,faq:body.settings.faq||[]});
  }
  useEffect(()=>{refresh().catch(e=>setNotice(e.message));const timer=setInterval(()=>{if(document.visibilityState==='visible')refresh(true).catch(()=>{});},10000);return()=>clearInterval(timer);},[]);
  async function run(action:Record<string,unknown>,done?:(value:any)=>void,reload=false){
    setBusy(true);setNotice('');
    try{const res=await fetch(api,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(action)}),body=await res.json();if(!res.ok)throw Error(body.error||'Request failed');done?.(body);if(reload)await refresh(action.action!=='settings');}
    catch(e){setNotice(e instanceof Error?e.message:'Request failed');}finally{setBusy(false);}
  }
  const updateFaq=(i:number,changes:Partial<Faq>)=>setSettings(prev=>prev?{...prev,faq:prev.faq.map((entry,n)=>n===i?{...entry,...changes}:entry)}:prev);
  const validFaq=settings?.faq.every(entry=>entry.question.trim()&&entry.answer.trim())??false;
  const saveSettings=()=>settings&&run({action:'settings',...settings,faq:settings.faq.map(entry=>({...entry,aliases:entry.aliases.map(a=>a.trim()).filter(Boolean)}))},()=>setNotice('Settings saved.'),true);
  const msg=data?.messages.find(m=>m.id===selected);
  const actionable=msg&&['pending','review'].includes(msg.status)&&Date.now()-new Date(msg.received_at).getTime()<24*60*60*1000;
  return <div className="assistant-screen">
    <div className="admin-title"><div><p>Customer service · Instagram</p><h1>AI Assistant</h1></div><button className="assistant-button secondary" disabled={busy} onClick={()=>refresh().catch(e=>setNotice(e.message))}>Refresh</button></div>
    {notice&&<p role="status" className="admin-card" style={{color:'#9a3412'}}>{notice}</p>}
    <div className="stat-grid">
      <div><span>Instagram credentials</span><strong style={{fontSize:20}}>{data?.instagramConfigured?'Configured':'Not connected'}</strong></div>
      <div><span>Recent pending messages</span><strong>{data?.messages.filter(m=>['pending','review'].includes(m.status)).length??'—'}</strong></div>
      <div><span>AI calls this month</span><strong>{data?.usage?.calls??0}</strong></div>
      <div><span>Reserved AI budget / $5</span><strong>${((data?.usage?.reserved_microusd??0)/1e6).toFixed(2)}</strong><progress style={{width:"100%"}} max={5000000} value={data?.usage?.reserved_microusd??0}/><small>Conservative budget; not the invoice.</small></div>
    </div>
    <section className="admin-card">
      <div className="assistant-actions"><h2>Instagram inbox</h2><button className="assistant-button secondary" disabled={busy||!data?.instagramConfigured||data?.settings.auto_rules||data?.settings.auto_ai_faq} onClick={()=>run({action:'sync'},r=>setNotice(`Instagram sync: ${r.imported} new message(s), ${r.checked} conversations checked.`),true)}>Sync Instagram</button></div>
      <p className="assistant-muted">Latest 100 incoming messages. Refreshes automatically every 10 seconds while open. Sync Instagram manually imports the latest unanswered message from up to 10 recent conversations within 24 hours, without sending any replies. Available when automatic replies are off.</p>
      <div className="assistant-inbox">
        <div className="assistant-list">
          <select aria-label="Filter messages" value={filter} onChange={e=>setFilter(e.target.value)}><option value="pending">Needs reply</option><option value="all">All messages</option><option value="sent">Sent</option><option value="uncertain">Verify delivery</option></select>
          {data?.messages.filter(m=>filter==='all'||(filter==='pending'?['pending','review'].includes(m.status):m.status===filter)).map(m=><button key={m.id} className={'assistant-message '+(m.id===selected?'chosen':'')} onClick={()=>{setSelected(m.id);setReply(m.reply||'');}}><span><strong>Instagram · {m.sender_id.slice(-6)}</strong><small>{m.status}</small></span><p dir="auto">{m.body}</p><small>{new Date(m.received_at).toLocaleString()}</small></button>)}
          {!data?.messages.length&&<p className="assistant-muted">No incoming messages yet. Try Sync Instagram if webhook delivery is unavailable.</p>}
        </div>
        <div className="assistant-thread">
          {msg?<><h3>Conversation</h3><p dir="auto" className="assistant-bubble">{msg.body}</p><small className="assistant-muted">{new Date(msg.received_at).toLocaleString()} · {msg.status}</small>
          <label>Reply draft<textarea dir="auto" value={reply} maxLength={1500} onChange={e=>setReply(e.target.value)} disabled={!actionable||busy}/></label>
          <div className="assistant-actions"><button className="assistant-button secondary" disabled={!actionable||busy} onClick={()=>run({action:'draft',id:msg.id},r=>{setReply(r.text);setNotice('Draft source: '+r.source);},true)}>Generate draft</button><button className="assistant-button" disabled={!actionable||busy||!reply.trim()||!data?.instagramConfigured} onClick={()=>{if(window.confirm('Send this reply to the Instagram customer?'))run({action:'send',id:msg.id,text:reply},()=>setNotice('Reply sent.'),true);}}>Send reply</button></div>
          {!actionable&&<p className="assistant-muted">Read only: already handled, delivery uncertain, or outside the 24-hour reply window.</p>}</>:<p className="assistant-muted">Select a message to review and reply.</p>}
        </div>
      </div>
    </section>
    <div className="admin-two">
      <section className="admin-card">
        <h2>Test assistant</h2><p className="assistant-muted">Try questions using the actual catalog. Nothing is sent to Instagram.</p>
        <form onSubmit={e=>{e.preventDefault();run({action:'test',message:question},setTest,true);}}>
          <label>Customer message<textarea dir="auto" value={question} maxLength={2000} onChange={e=>setQuestion(e.target.value)} placeholder="بكام بلا عقارب؟" required/></label>
          <button className="assistant-button" disabled={busy||!question.trim()}>Test reply</button>
        </form>
        {test&&<div className="assistant-bubble" dir="auto"><small>{test.source}</small><p>{test.text}</p></div>}
      </section>
      <section className="admin-card">
        <h2>Knowledge & controls</h2>
        <p className="assistant-muted">Prices and stock are always read from the store, not from this note.</p>
        {settings&&<form onSubmit={e=>{e.preventDefault();saveSettings();}}>
          <label>Brand instructions<textarea dir="auto" value={settings.knowledge} maxLength={4000} onChange={e=>setSettings({...settings,knowledge:e.target.value})} placeholder="Tone of voice, approved FAQs, brand details. Do not include sensitive information."/></label>
          <label className="assistant-check"><input type="checkbox" checked={settings.ai_enabled} disabled={!data?.aiConfigured} onChange={e=>setSettings({...settings,ai_enabled:e.target.checked})}/> Enable AI drafts (up to $5 reserved per UTC month)</label>
          <label className="assistant-check"><input type="checkbox" checked={settings.auto_rules} disabled={!data?.instagramConfigured} onChange={e=>setSettings({...settings,auto_rules:e.target.checked})}/> Automatically answer approved FAQs, greetings, website links and exact price questions</label>
          <label className="assistant-check"><input type="checkbox" checked={settings.auto_ai_faq} disabled={!data?.aiConfigured||!data?.instagramConfigured} onChange={e=>setSettings({...settings,auto_ai_faq:e.target.checked})}/> AI finds matching FAQs automatically (sends only an approved answer, within the $5 budget)</label><button className="assistant-button" disabled={busy||!validFaq}>Save settings</button>
        </form>}
        {!data?.aiConfigured&&<p className="assistant-muted">No AI key configured. Free rule-based replies still work.</p>}
      </section>
    </div>
    <section className="admin-card">
      <h2>Frequently asked questions</h2>
      <p className="assistant-muted">Add the questions and exact reply approved by your team. Matching questions and aliases use no AI credits. Avoid hardcoding changing prices, stock or discounts.</p>
      {settings&&<>
        {settings.faq.map((entry,i)=><div key={i} className="assistant-faq">
          <div className="assistant-actions"><strong>Question {i+1}</strong><button className="assistant-button secondary" onClick={()=>setSettings({...settings,faq:settings.faq.filter((_,n)=>n!==i)})}>Remove</button></div>
          <label>Question<input dir="auto" value={entry.question} maxLength={200} onChange={e=>updateFaq(i,{question:e.target.value})} placeholder="هل يوجد شحن إلى أنقرة؟"/></label>
          <label>Other ways to ask (one per line)<textarea dir="auto" value={entry.aliases.join('\n')} onChange={e=>updateFaq(i,{aliases:e.target.value.split('\n').slice(0,10).map(a=>a.slice(0,200))})} placeholder="بتشحنوا انقرة؟"/></label>
          <label>Approved answer<textarea dir="auto" value={entry.answer} maxLength={1000} onChange={e=>updateFaq(i,{answer:e.target.value})} placeholder="اكتب الرد المعتمد هنا"/></label>
        </div>)}
        <div className="assistant-actions"><button className="assistant-button secondary" disabled={settings.faq.length>=30||busy} onClick={()=>setSettings({...settings,faq:[...settings.faq,{question:'',aliases:[],answer:''}]})}>+ Add question</button><button className="assistant-button" disabled={busy||!validFaq} onClick={saveSettings}>Save FAQs</button></div>
      </>}
    </section>
    <section className="admin-card">
      <h2>Setup checklist</h2>
      <ol style={{lineHeight:1.9,paddingLeft:22}}>
       <li><a href="https://developers.facebook.com/apps/" target="_blank" rel="noreferrer">Meta Developers</a>: create an app with Instagram API Unified Login and authorize your professional account (instagram_basic, instagram_manage_messages).</li>
       <li><a href="https://vercel.com/mohamedkeliwas-projects/duthur-new/settings/environment-variables" target="_blank" rel="noreferrer">Vercel environment variables</a>: add Instagram credentials privately to Production, not in this page or GitHub.</li>
       <li>Configure the webhook below using the same verification token. Subscribe to messages and the Instagram account.</li>
       <li>Send a test DM and confirm it appears in Inbox before enabling automatic replies.</li>
       <li>Optional: <a href="https://platform.openai.com/api-keys" target="_blank" rel="noreferrer">OpenAI API key</a> · <a href="https://platform.openai.com/settings/organization/billing/overview" target="_blank" rel="noreferrer">API billing</a>. Add OPENAI_API_KEY securely in Vercel, redeploy, then enable AI drafts. Free replies work without this.</li>
      </ol>
    </section>
    <section className="admin-card"><h2>Instagram integration</h2><p>Webhook URL: <code>https://www.duthur.co/api/webhooks/instagram</code></p><p className="assistant-muted">Configuration requires Meta Unified Login, messaging permissions, account ID, access token, app secret and verification token. A configured badge does not verify Meta authorization. Start in manual review mode.</p></section>
  </div>;
}
