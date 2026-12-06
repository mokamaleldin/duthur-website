'use client';
import { useEffect, useRef, useState } from 'react';

type Message={id:string;sender_id:string;received_at:string;body:string;status:string;reply:string|null;replied_at?:string|null;followup_replies?:{text:string;replied_at:string;uncertain?:boolean}[]};
type Faq={question:string;aliases:string[];answer:string};
type Settings={knowledge:string;faq:Faq[];auto_rules:boolean;ai_enabled:boolean;auto_ai_faq:boolean};
type Data={messages:Message[];settings:Settings;usage:{reserved_microusd:number;calls:number}|null;instagramConfigured:boolean;aiConfigured:boolean};
type Tab='inbox'|'replies'|'style';
const api='/api/admin/assistant';
const pending=(m:Message)=>['pending','review'].includes(m.status);
const review=(m:Message)=>['review','uncertain','sending'].includes(m.status);
const date=(v:string)=>new Date(v).toLocaleString(undefined,{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});
const statusLabel=(s:string)=>({pending:'Unanswered',review:'Needs your reply',sent:'Replied',uncertain:'Verify delivery',sending:'Sending'}[s]||s);
const blankFaq=():Faq=>({question:'',aliases:[],answer:''});

export function AssistantClient(){
  const [data,setData]=useState<Data|null>(null),[settings,setSettings]=useState<Settings|null>(null);
  const [tab,setTab]=useState<Tab>('inbox'),[selected,setSelected]=useState<string|null>(null),[draft,setDraft]=useState<{id:string;text:string}|null>(null);
  const [busy,setBusy]=useState(false),[notice,setNotice]=useState(''),[filter,setFilter]=useState('all'),[search,setSearch]=useState('');
  const syncCursor=useRef(Date.now()), syncRunning=useRef(false);
  const [syncWarning,setSyncWarning]=useState(''),[syncing,setSyncing]=useState(false),[lastSync,setLastSync]=useState<{time:number;checked:number;imported:number;sent:number}|null>(null);
  const [examples,setExamples]=useState<string[]>([]),[exampleText,setExampleText]=useState('');
  async function refresh(updateSettings=false){
    const res=await fetch(api,{cache:'no-store'}),body=await res.json();
    if(!res.ok)throw Error(body.error||'Could not load assistant');
    setData(body);
    if(updateSettings)setSettings({...body.settings,faq:body.settings.faq||[]});
  }
  useEffect(()=>{refresh(true).catch(e=>setNotice(e.message));const timer=setInterval(()=>{if(document.visibilityState==='visible')refresh().catch(()=>{});},10000);return()=>clearInterval(timer);},[]);
  async function run(action:Record<string,unknown>,done?:(value:any)=>void,reload=false){
    setBusy(true);setNotice('');
    try{const res=await fetch(api,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(action)}),body=await res.json();
      if(!res.ok)throw Error(body.error||'Request failed');
      done?.(body);if(reload)await refresh(action.action==='settings');
    }catch(e){setNotice(e instanceof Error?e.message:'Request failed');}finally{setBusy(false);}
  }
  const groups=Object.values((data?.messages||[]).reduce<Record<string,Message[]>>((acc,m)=>{(acc[m.sender_id]??=[]).push(m);return acc;},{})).sort((a,b)=>Date.parse(b[0].received_at)-Date.parse(a[0].received_at));
  const current=groups.find(g=>g[0].sender_id===selected)??null, msg=current?.[0];
  const reply=draft&&draft.id===msg?.id?draft.text:'';
  const setReply=(text:string)=>{if(msg)setDraft({id:msg.id,text});};
  const actionable=!!msg&&(pending(msg)||msg.status==='sent')&&Date.now()-Date.parse(msg.received_at)<24*60*60*1000;
  const autoOn=!!(data?.settings.auto_rules||data?.settings.auto_ai_faq);
  async function syncFresh(){
    if(syncRunning.current)return;
    syncRunning.current=true;setSyncing(true);
    const start=Date.now();
    try{
      const res=await fetch(api,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'sync',freshSince:syncCursor.current})});
      const body=await res.json();
      if(!res.ok)throw Error(body.error||'Could not sync Instagram');
      syncCursor.current=start;
      setSyncWarning('');
      setLastSync({time:Date.now(),checked:body.checked||0,imported:body.imported||0,sent:body.sent||0});
      await refresh();
    }catch(e){setSyncWarning(e instanceof Error?e.message:'Could not sync Instagram');}
    finally{syncRunning.current=false;setSyncing(false);}
  }
  useEffect(()=>{
    if(!data?.instagramConfigured)return;
    syncCursor.current=Date.now();
    void syncFresh();
    const timer=setInterval(()=>{void syncFresh();},30000);
    return()=>clearInterval(timer);
  },[data?.instagramConfigured]);
  const visible=groups.filter(g=>(filter==='all'||(filter==='review'?review(g[0]):g[0].status===filter))&&(!search.trim()||g[0].sender_id.includes(search.trim())||g.some(m=>m.body.toLowerCase().includes(search.toLowerCase().trim()))));
  const valid=!!settings&&settings.faq.every(f=>f.question.trim()&&f.answer.trim());
  const updateFaq=(i:number,change:Partial<Faq>)=>setSettings(s=>s?{...s,faq:s.faq.map((f,n)=>n===i?{...f,...change}:f)}:s);
  const save=()=>settings&&run({action:'settings',...settings,faq:settings.faq.map(f=>({...f,question:f.question.trim(),answer:f.answer.trim(),aliases:f.aliases.map(a=>a.trim()).filter(Boolean)}))},()=>setNotice('Saved.'),true);
  const sync=()=>void syncFresh();
  const select=(g:Message[])=>{setSelected(g[0].sender_id);setDraft(null);};
  return <div className="assistant-screen assistant-v2">
    <div className="admin-title"><div><p>Customer service</p><h1>AI Assistant</h1></div><button className="assistant-button secondary" disabled={busy||syncing} onClick={()=>data?.instagramConfigured?void syncFresh():void refresh(true).catch(e=>setNotice(e.message))}>Refresh</button></div>
    <div className="assistant-overview assistant-conversation-stats">
      {([['pending','Unanswered',groups.filter(g=>g[0].status==='pending').length],['sent','Replied',groups.filter(g=>g[0].status==='sent').length],['review','Needs your reply',groups.filter(g=>review(g[0])).length]] as const).map(([id,label,count])=><button type="button" key={id} className={tab==='inbox'&&filter===id?'active':''} onClick={()=>{setTab('inbox');setFilter(id);}}><span>{label}</span><strong>{count}</strong><small>Conversations</small></button>)}
    </div>
    <nav className="assistant-tabs" aria-label="Assistant sections">
      {([['inbox','Inbox'],['replies','Saved replies'],['style','Reply style']] as const).map(([id,label])=><button type="button" key={id} className={tab===id?'active':''} onClick={()=>{setTab(id);setNotice('');}}>{label}</button>)}
    </nav>
    {notice&&<p role="status" className="assistant-notice">{notice}</p>}
    {tab==='inbox'&&<section className="assistant-shell">
      <aside className="assistant-sidebar">
        <div className="assistant-side-head"><h2>Conversations</h2><button className="assistant-button secondary" disabled={busy||syncing||!data?.instagramConfigured} onClick={sync}>{syncing?'Syncing…':'Sync'}</button></div>
        <div className="assistant-sync-note" role="status"><small><strong>{autoOn?'Automatic replies ON':'Automatic replies OFF'}</strong> · {syncing?'Checking Instagram…':lastSync?'Last sync '+new Date(lastSync.time).toLocaleTimeString():'Waiting for first sync'}</small>{lastSync&&<p className="assistant-muted">{lastSync.checked} checked · {lastSync.imported} new · {lastSync.sent} auto replies</p>}{syncWarning&&<p role="alert" className="assistant-notice">{syncWarning}</p>}</div>
        <input aria-label="Search conversations" placeholder="Search messages" value={search} onChange={e=>setSearch(e.target.value)}/>
        <div className="assistant-filters">{[['all','All'],['pending','Unanswered'],['review','Needs you'],['sent','Replied']].map(([id,label])=><button key={id} type="button" className={filter===id?'active':''} onClick={()=>setFilter(id)}>{label}</button>)}</div>
        <div className="assistant-conversations">{visible.map(g=>{const m=g[0];return <button type="button" disabled={busy} key={m.sender_id} className={'assistant-contact '+(selected===m.sender_id?'chosen':'')} onClick={()=>select(g)}><span className="assistant-avatar">IG</span><span className="assistant-contact-text"><span><strong>Instagram · {m.sender_id.slice(-6)}</strong><small>{date(m.received_at)}</small></span><span><span dir="auto">{m.body}</span>{pending(m)&&<i className={m.status==='review'?'needs-you':''} aria-label={statusLabel(m.status)}/>}</span></span></button>})}
          {!visible.length&&<p className="assistant-empty">No conversations found.</p>}
        </div>
        <p className="assistant-muted assistant-sync-note">Checks every 30 seconds while this page is open. New approved questions can be answered automatically; other questions stay with you.</p>
      </aside>
      <div className="assistant-chat">
        {msg?<><header className="assistant-chat-head"><span className="assistant-avatar">IG</span><div><strong>Instagram · {msg.sender_id.slice(-6)}</strong><small>{statusLabel(msg.status)} · {current!.length} messages</small></div>{actionable&&pending(msg)&&<button className="assistant-button secondary assistant-handoff" disabled={busy} onClick={()=>run({action:'handoff',id:msg.id,review:msg.status!=='review'},()=>setNotice(msg.status==='review'?'Returned to inbox.':'Assigned to you.'),true)}>{msg.status==='review'?'Return to inbox':'Take over'}</button>}</header>
          <div className="assistant-chat-history">{current!.flatMap(m=>[{key:m.id+'in',text:m.body,time:m.received_at,out:false,status:''},...(m.reply?[{key:m.id+'out',text:m.reply,time:m.replied_at||m.received_at,out:true,status:statusLabel(m.replied_at?'sent':m.status)}]:[]),...(m.followup_replies||[]).map((f,i)=>({key:m.id+'follow'+i,text:f.text,time:f.replied_at,out:true,status:f.uncertain?'Verify delivery':'Replied'}))]).sort((a,b)=>Date.parse(a.time)-Date.parse(b.time)).map(m=><div key={m.key} className={'assistant-chat-line '+(m.out?'out':'in')}><div dir="auto">{m.text}</div><small>{date(m.time)}{m.status?' · '+m.status:''}</small></div>)}</div>
          <div className="assistant-composer">
            {actionable?<><div className="assistant-composer-tools"><button className="assistant-button secondary" disabled={busy} onClick={()=>run({action:'draft',id:msg.id},r=>{setReply(r.text);setNotice('Draft: '+r.source);},true)}>Generate draft</button><select aria-label="Insert saved reply" value="" onChange={e=>{const f=settings?.faq[Number(e.target.value)];if(e.target.value!==''&&f)setReply(f.answer);}}><option value="">Insert saved reply</option>{settings?.faq.map((f,i)=><option key={i} value={i}>{f.question}</option>)}</select></div>
              <textarea aria-label="Reply message" dir="auto" value={reply} maxLength={1500} onChange={e=>setReply(e.target.value)} disabled={busy} placeholder="Write a reply…"/>
              <div className="assistant-composer-bottom"><small>{msg.status==='sent'?'Continue conversation · DM':'Instagram · DM'}</small><button className="assistant-button" disabled={busy||!reply.trim()||!data?.instagramConfigured} onClick={()=>run({action:'send',id:msg.id,text:reply},()=>{setReply('');setNotice('Reply sent. You can continue the conversation.');},true)}>Send reply</button></div></>:<p className="assistant-muted">{['uncertain','sending'].includes(msg.status)?'Delivery not confirmed. Check Instagram before sending again.':'The 24-hour reply window has ended. You can reply here after the customer sends a new message.'}</p>}
          </div>
        </>:<div className="assistant-chat-empty"><span className="assistant-avatar">IG</span><h3>Select a conversation</h3><p>Read messages and reply from here.</p></div>}
      </div>
    </section>}
    {tab==='replies'&&<section className="admin-card assistant-settings-panel">
      <div className="assistant-panel-head"><div><h2>Saved replies</h2><p>Write a customer question, other ways to ask it, and the approved reply.</p></div><button className="assistant-button secondary" disabled={!settings||busy||settings.faq.length>=30} onClick={()=>setSettings(s=>s?{...s,faq:[...s.faq,blankFaq()]}:s)}>+ Add reply</button></div>
      <div className="assistant-mode"><div><strong>Automatic replies</strong><small>Approved answers, prices and sizing. Special requests and uncertain questions go to you. Save below to apply changes.</small></div><label className="assistant-toggle"><input type="checkbox" aria-label="Automatic replies" checked={settings?.auto_rules||false} disabled={!settings||!data?.instagramConfigured||busy} onChange={e=>setSettings(s=>s?{...s,auto_rules:e.target.checked}:s)}/><span/></label></div>
      {settings?.faq.map((f,i)=><div className="assistant-faq" key={i}><div className="assistant-actions"><strong>Reply {i+1}</strong><button className="assistant-button secondary" disabled={busy} onClick={()=>setSettings(s=>s?{...s,faq:s.faq.filter((_,n)=>n!==i)}:s)}>Remove</button></div><label>Customer question<input dir="auto" maxLength={200} value={f.question} onChange={e=>updateFaq(i,{question:e.target.value})} placeholder="في شحن لأنقرة؟"/></label><label>Other ways to ask (one per line)<textarea rows={2} dir="auto" value={f.aliases.join('\n')} onChange={e=>updateFaq(i,{aliases:e.target.value.split('\n').slice(0,10).map(s=>s.slice(0,200))})} placeholder="بتشحنوا انقرة؟"/></label><label>Approved reply<textarea rows={3} dir="auto" value={f.answer} maxLength={1000} onChange={e=>updateFaq(i,{answer:e.target.value})} placeholder="اكتب الرد هنا"/></label></div>)}
      {!settings?.faq.length&&<p className="assistant-empty">No saved replies yet.</p>}
      <button className="assistant-button" onClick={save} disabled={!valid||busy}>Save replies &amp; settings</button>
    </section>}
    {tab==='style'&&<section className="admin-card assistant-settings-panel">
      <div className="assistant-panel-head"><div><h2>Reply style</h2><p>Describe the tone and paste examples of how DUTHUR replies.</p></div></div>
      <label className="assistant-style-label">Brand instructions &amp; examples<textarea rows={9} dir="auto" value={settings?.knowledge||''} maxLength={4000} disabled={!settings||busy} onChange={e=>setSettings(s=>s?{...s,knowledge:e.target.value}:s)} placeholder="ردود قصيرة وطبيعية، بدون مبالغة…"/></label>
      <div className="assistant-mode"><div><strong>AI drafts</strong><small>{data?.aiConfigured?'Use reply style for AI drafts within the $5 monthly cap.':'Connect an OpenAI key to use this style for AI drafts.'}</small></div><label className="assistant-toggle"><input type="checkbox" aria-label="AI drafts" checked={settings?.ai_enabled||false} disabled={!data?.aiConfigured||busy} onChange={e=>setSettings(s=>s?{...s,ai_enabled:e.target.checked}:s)}/><span/></label></div>
      <div className="assistant-mode"><div><strong>AI matching</strong><small>AI can select an approved saved reply for similar questions; never invents an automatic answer.</small></div><label className="assistant-toggle"><input type="checkbox" aria-label="AI matching" checked={settings?.auto_ai_faq||false} disabled={!data?.aiConfigured||!data?.instagramConfigured||busy} onChange={e=>setSettings(s=>s?{...s,auto_ai_faq:e.target.checked}:s)}/><span/></label></div>
      <button className="assistant-button" onClick={save} disabled={!valid||busy}>Save style</button>
      <div className="assistant-example-box"><div className="assistant-panel-head"><div><h3>Learn from previous replies</h3><p>Preview recent outgoing brand messages. Review and remove personal details before adding examples to the style.</p></div><button className="assistant-button secondary" disabled={busy||!data?.instagramConfigured} onClick={()=>run({action:'examples'},r=>{setExamples(r.examples);setNotice(r.examples.length+' examples found.');})}>Load examples</button></div>
      {examples.map((example,i)=><div className="assistant-example" key={i}><p dir="auto">{example}</p><button className="assistant-button secondary" onClick={()=>setExampleText(example)}>Review</button></div>)}
      {exampleText&&<div><textarea dir="auto" rows={3} value={exampleText} onChange={e=>setExampleText(e.target.value)}/><button className="assistant-button secondary" disabled={!settings||!exampleText.trim()||((settings?.knowledge.length||0)+exampleText.length+2>4000)} onClick={()=>{setSettings(s=>s?{...s,knowledge:[s.knowledge,exampleText.trim()].filter(Boolean).join('\n\n')}:s);setExampleText('');setNotice('Example added. Save style to apply.');}}>Add reviewed example</button></div>}
      </div>
    </section>}
  </div>;
}
