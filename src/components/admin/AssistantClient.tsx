'use client';
import { useEffect,useState } from 'react';
type Message={id:string;sender_id:string;received_at:string;body:string;status:string;reply:string|null};
type Settings={knowledge:string;auto_rules:boolean;ai_enabled:boolean};
type Data={messages:Message[];settings:Settings;usage:{reserved_microusd:number;calls:number}|null;instagramConfigured:boolean;aiConfigured:boolean};
const api='/api/admin/assistant';
export function AssistantClient(){
  const [data,setData]=useState<Data|null>(null),[settings,setSettings]=useState<Settings|null>(null);
  const [selected,setSelected]=useState<string|null>(null),[reply,setReply]=useState(''),[question,setQuestion]=useState(''),[test,setTest]=useState<{text:string;source:string}|null>(null);
  const [busy,setBusy]=useState(false),[notice,setNotice]=useState(''),[filter,setFilter]=useState('pending');
  async function refresh(){
    const res=await fetch(api,{cache:'no-store'}),body=await res.json();
    if(!res.ok)throw Error(body.error||'Could not load assistant');
    setData(body);setSettings(body.settings);
  }
  useEffect(()=>{refresh().catch(e=>setNotice(e.message));},[]);
  async function run(action:Record<string,unknown>,done?:(value:any)=>void,reload=false){
    setBusy(true);setNotice('');
    try{const res=await fetch(api,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(action)}),body=await res.json();if(!res.ok)throw Error(body.error||'Request failed');done?.(body);if(reload)await refresh();}
    catch(e){setNotice(e instanceof Error?e.message:'Request failed');}finally{setBusy(false);}
  }
  const msg=data?.messages.find(m=>m.id===selected);
  const actionable=msg&&['pending','review'].includes(msg.status)&&Date.now()-new Date(msg.received_at).getTime()<24*60*60*1000;
  return <div className="assistant-screen">
    <div className="admin-title"><div><p>Customer service · Instagram</p><h1>AI Assistant</h1></div><button className="assistant-button secondary" disabled={busy} onClick={()=>refresh().catch(e=>setNotice(e.message))}>Refresh</button></div>
    {notice&&<p role="status" className="admin-card" style={{color:'#9a3412'}}>{notice}</p>}
    <div className="stat-grid">
      <div><span>Instagram credentials</span><strong style={{fontSize:20}}>{data?.instagramConfigured?'Configured':'Not connected'}</strong></div>
      <div><span>Recent pending messages</span><strong>{data?.messages.filter(m=>['pending','review'].includes(m.status)).length??'—'}</strong></div>
      <div><span>AI calls this month</span><strong>{data?.usage?.calls??0}</strong></div>
      <div><span>Reserved AI budget / $5</span><strong>${((data?.usage?.reserved_microusd??0)/1e6).toFixed(2)}</strong></div>
    </div>
    <section className="admin-card">
      <h2>Instagram inbox</h2>
      <p className="assistant-muted">Latest 100 incoming messages. AI drafts require review; only approved simple rules can reply automatically.</p>
      <div className="assistant-inbox">
        <div className="assistant-list">
          <select aria-label="Filter messages" value={filter} onChange={e=>setFilter(e.target.value)}><option value="pending">Needs reply</option><option value="all">All messages</option><option value="sent">Sent</option><option value="uncertain">Verify delivery</option></select>
          {data?.messages.filter(m=>filter==='all'||(filter==='pending'?['pending','review'].includes(m.status):m.status===filter)).map(m=><button key={m.id} className={'assistant-message '+(m.id===selected?'chosen':'')} onClick={()=>{setSelected(m.id);setReply(m.reply||'');}}><span><strong>Instagram · {m.sender_id.slice(-6)}</strong><small>{m.status}</small></span><p dir="auto">{m.body}</p><small>{new Date(m.received_at).toLocaleString()}</small></button>)}
          {!data?.messages.length&&<p className="assistant-muted">No incoming messages yet. Connect Instagram to receive new messages.</p>}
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
        {settings&&<form onSubmit={e=>{e.preventDefault();run({action:'settings',...settings},()=>setNotice('Settings saved.'),true);}}>
          <label>Brand instructions<textarea dir="auto" value={settings.knowledge} maxLength={4000} onChange={e=>setSettings({...settings,knowledge:e.target.value})} placeholder="Tone of voice, approved FAQs, brand details. Do not include sensitive information."/></label>
          <label className="assistant-check"><input type="checkbox" checked={settings.ai_enabled} disabled={!data?.aiConfigured} onChange={e=>setSettings({...settings,ai_enabled:e.target.checked})}/> Enable AI drafts (up to $5 reserved per UTC month)</label>
          <label className="assistant-check"><input type="checkbox" checked={settings.auto_rules} disabled={!data?.instagramConfigured} onChange={e=>setSettings({...settings,auto_rules:e.target.checked})}/> Automatically answer basic greetings, website links and exact price questions</label>
          <button className="assistant-button" disabled={busy}>Save settings</button>
        </form>}
        {!data?.aiConfigured&&<p className="assistant-muted">No AI key configured. Free rule-based replies still work.</p>}
      </section>
    </div>
    <section className="admin-card"><h2>Instagram integration</h2><p>Webhook URL: <code>https://www.duthur.co/api/webhooks/instagram</code></p><p className="assistant-muted">Configuration requires Meta Instagram Login, messaging permissions, account ID, access token, app secret and verification token. A configured badge does not verify Meta authorization. Start in manual review mode.</p></section>
  </div>;
}
