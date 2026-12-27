import {useReducer,useEffect} from 'react'
import {createRoot} from 'react-dom/client'
import '../../../../ui/src/index.css'
import './style.css'
import {TopBar} from '../../../../ui/src/components/TopBar'
import {Modal} from '../../../../ui/src/components/Modal'
import {button,field,card,note} from '../../../../ui/src/components/ui'
import {Graph} from './LiveFlow'
import {cases,steps,initial,reducer,needed,kinds,path,commands,map,missing,rows,db,code} from './model'

const hints=[
'Say what you want. If the product is new, its name creates the workspace. Nothing is made in GitLab yet.',
'From here the agents cost money. This allows the analysis only, not the build.',
'This is what was found in your code and database. The design will rely on it.',
'The answers go into the requirements. The architect asks here too.',
'Three things in one review: what will be built, which parts it needs, and where it belongs.',
'One detail to settle before the specification is finished.',
'How it will behave. The design is made from this.',
'What the architect advises, and why. Ask for a change if you want another design.',
'The design in detail, made from the direction you chose.',
'This table was there before, and another system may use it. So it needs a yes of its own.',
'What will be done, which GitLab projects it uses or creates, and what it may cost. Nothing has been created yet.',
'Only what is still missing. You can close the page and come back later.',
'Everything is ready. Nothing is spent on the build until you press the button.',
'','This is what now exists, and which step made it.']
function Flow({s,open}){
 const {p}=s, fixed=p>4, prep=map(s).includes(11)
 const stages=[],edges=[]
 function add(id,label,icon,left,top,end,from,branch=false){
 const state=p>end?'done':end===13&&p>=13?'active':p>=(id==='req'?3:id==='spec'?5:id==='arch'?7:id==='prep'?11:end)?s.busy?'active':'gate':'pending'
 stages.push({id,label,icon,left,top,state,title:label,badge:state==='gate'?'Needs you':state,description:end<13?steps[end][2]:label+' · '+s.name})
 for(const f of from)edges.push({from:f,to:id,state,dot:!fixed&&(branch||id==='check')})
 }
 let prev=[]
 const nodes=[[1,'Start','play_circle'],[2,'What exists','search'],[4,'Requirements','description','req'],[6,'Specification','draw','spec'],[9,'Architecture','architecture','arch'],[10,'Plan','list_alt'],[12,'Prepare','settings','prep']].filter(([n])=>n===2?map(s).includes(2):n!==12||prep)
 nodes.forEach(([n,l,icon,id=l],i)=>{add(id,l,icon,5+41*i/(nodes.length-1),i%2?56:43,n===9&&!map(s).includes(9)?8:n,prev);prev=[id]})
 const branches=['Backend','Frontend','Tests'].filter(k=>!fixed||k==='Tests'||s[k])
 branches.forEach((k,i)=>add(k,k,['dns','web','biotech'][['Backend','Frontend','Tests'].indexOf(k)],58,46+(i-(branches.length-1)/2)*28,13,prev,true))
 add('check','Checks','fact_check',71,47,20,branches)
 add('merge','Merge','merge',83,47,21,['check'])
 add('release','Release','rocket_launch',94,47,22,['merge'])
 return <section className={card+' stack'}><div className="line"><h2>Visual Flow</h2><span className={note}>🟢 Done　🔵 Active　🟣 Needs you</span></div>
 <div className="graph"><Graph stages={stages} edges={edges} moving={true} traced={new Set()} onSelect={open}/></div>
 <div className="small">{stages.map(t=><button key={t.id} className={t.state} onClick={()=>open(t)}>{t.label}</button>)}</div>
 {fixed&&<details><summary>{s.Backend?s.Frontend?'Backend and frontend':'Backend only':'Frontend only'}, {s.Data?db(s)?s.schema:'new data':'no database'} · {s.service}</summary>{s.req} {s.a}. {s.Backend?'Server handles '+s.service+'.':'The browser handles the request.'} {s.Frontend&&'Users need a page.'} {s.Data&&' Records must persist.'} {s.reason}</details>}</section>
}
function App(){
 const [s,d]=useReducer(reducer,0,initial),set=edit=>d({edit}),{i,p,dialog,view}=s,c=cases[i],route=map(s),r=missing(s),list=rows(s),ks=needed(s),dev=ks.slice(1),practice=s.mode==='Practice',review=[2,4,6,7,8,9,10].includes(p)
 const [title,label,why,today]=steps[p],key=c[0]+' / '+title+(p===11?' / '+list[r]?.[1]:'')
 const jump=(jump,edit={},message='',wait='')=>d({jump,edit,message,wait,go:true})
 useEffect(()=>{if(s.busy||p===13){const t=setTimeout(()=>s.busy?set({busy:''}):d({next:true}),950);return()=>clearTimeout(t)}},[s.busy,p])
 useEffect(()=>{window.scrollTo(0,0)},[p,view])
 const btn=(name,onClick,disabled=false,style='secondary')=><button className={button[style]} disabled={disabled} onClick={onClick}>{name}</button>
 function input(k,l,opts=null,value=s[k]??'',change=v=>set({[k]:v})){
 const props={value,className:field,onChange:e=>change(e.target.value)}
 return <label key={k}>{l}{opts==='area'?<textarea {...props}/>:opts?<select {...props}>{opts.map(o=><option key={o}>{o}</option>)}</select>:<input {...props}/>}</label>
 }
 const toggle=(k,l)=><label key={k}><input type="checkbox" checked={!!s[k]} onChange={()=>set({[k]:!s[k]})}/> {l}</label>
 const models=['Sonnet','Opus','Haiku'],places=['Container','This computer']
 const limits=<div className="grid3">{input('model','Model',models)}{input('limit','Analysis limit ($)')}{input('budget','Build limit ($)')}</div>
 const schema=<>{input('schema','Schema name')}{input('key','Where is the read-only sign-in kept?')}<p>Store access in a terminal with <b>node scripts/oracle-password.mjs {(s.schema||'app').toLowerCase()}-reader</b>. The password is typed there and never on a page.</p>{btn(s.stored?'Stored · reset':'Pretend I ran this',()=>set({stored:!s.stored}))}{input('shared','Does another system use it?',['Yes','No',"I don’t know"])}</>
 const secret=<><p>Store the sign-in with the terminal command <b>node scripts/gitlab-token.mjs https://{s.server||'gitlab.example'}</b>.</p>{btn('Pretend I ran this',()=>set({signed:true}))}</>
 const settings=<>{input('server','GitLab server')}{input('parent','Usual parent group')}{toggle('signed','GitLab sign-in stored')}{!s.signed&&secret}{(s.Data||db(s))&&input('oracle','Oracle server')}{toggle('claude','Claude Code signed in')}{!s.claude&&<>Run claude auth login in a terminal.{btn('Pretend I ran this',()=>set({claude:true}))}</>}{input('usual','Usual model',models)}{input('analysis','Usual analysis limit ($)')}{input('build','Usual build limit ($)')}</>
 const projectFields=(k,manage=false)=>commands(k).map((v,j)=>input(k+j,['Install','Build','Test'][j],null,manage?s.checks[k]?.[j]??'':s[k+j]??v,x=>{const vals=[...s.checks[k]||['','','']];vals[j]=x;manage?set({checks:{...s.checks,[k]:vals}}):set({[k+j]:x})}))
 const work=<>{input('group','GitLab group')}{input('exists','What exists already?',['Nothing','Code','Database','Both'])}{input('source','Existing code')}{toggle('local','Folder on this computer')}{schema}{kinds.map(k=><details key={k}><summary>{k} project</summary>{input(k,'Project address',null,s.projects[k]||'',v=>set({projects:{...s.projects,[k]:v},when:{...s.when,[k]:'Linked in Workspaces'}}))}{k!=='Artifacts'&&<>{projectFields(k,true)}{input(k+'run','Checks run in',['',...places],s.run[k]||'',v=>set({run:{...s.run,[k]:v}}))}</>}</details>)}</>
 const summary=<>{ks.map(k=><p key={k}>{k} · {s.projects[k]?'Use '+s.projects[k]:'Create '+path({...s,group:s.group||s.parent},k)} {s.run[k]&&' · '+s.run[k]}</p>)}<p>{s.model} · ${s.budget} left for the build</p>{s.Data&&<p>{db(s)?s.schema+' · No changes will run against this schema.':'Tests use a throwaway Oracle. No schema needed now. A database administrator creates the real schema later.'}</p>}</>
 const inventory=<>{[['Workspace',s.workspace?s.name:'',s.workspace],...kinds.map(k=>[k+' project',s.projects[k],s.when[k]]),['Schema',db(s)?s.schema:'','Existing · '+(p>2?'baseline approved':'awaiting review')]].map(([k,v,w])=><div key={k}>{k} · {v?v+' — '+w:'None'}</div>)}</>
 const rec=initial(i),override=s.Backend&&(s.choice!==rec.choice||s.service!==rec.service)
 const parts=<><h3>What it needs</h3>{toggle('Backend','Backend · '+(rec.Backend?c[8]:'Only for a shared service'))}{toggle('Frontend','Frontend · '+(rec.Frontend?c[5]:'Only for a new page'))}{toggle('Data','Data · '+(s.Data?db(s)?'Save delivery dates in '+s.schema:i===1?'Keep claims and decisions':'Keep records across devices':'No shared records'))}
 <h3>Where it belongs</h3>{s.Backend&&<>{i===4&&<p>Inventory handles stock. Extend it for a small change or give Messaging its own service.</p>}<p>Architect recommends {rec.choice} · {rec.service}. {c[4]}.</p>{input('choice','Service decision',['Extend','New service'],s.choice,v=>set({choice:v,separate:false,...(i===4?{service:v==='Extend'?'Inventory':'Alerts'}:{})}))}</>}{input('service',s.Backend?'Service':'Page')}
 {s.Backend&&s.choice==='New service'&&s.projects.Backend&&<>{'Shares '+s.projects.Backend+' with Inventory in its own folder services/'+s.service.toLowerCase().replaceAll(' ','-')}{toggle('separate','I need a separate project')}{s.separate&&<p>Stop here. Only one backend project is supported.</p>}</>}{override&&input('reason','Why change the recommendation?')}</>
 const describe=<>{input('request','What do you want to build or change?','area')}
 <div className="grid3">{input('product','Product',['New product','Shop','Help','Store'],s.product,v=>{const t=initial(['','', 'Shop','Help','Store'].indexOf(v)<0?0:['','','Shop','Help','Store'].indexOf(v));set({product:v,name:v==='New product'?'':v,workspace:t.workspace,projects:t.projects,when:t.when,source:t.source,schema:t.schema,exists:t.exists,checks:t.checks,run:t.run,baseline:false})})}{s.product==='New product'&&input('name','New product name')}{input('exists','What exists already?',['Nothing','Code','Database','Both'])}{input('mode','Run',['Practice','Live'])}</div>
 {code(s)&&<>{input('source','Code address or folder')}{toggle('local','Folder on this computer')}</>}{db(s)&&schema}
 <label>Attach files · names only<input className={field} key={s.fileKey} type="file" multiple onChange={e=>set({files:Array.from(e.target.files).map(f=>f.name).join(', ')})}/></label>{s.files}{s.files&&btn('Remove files',()=>set({files:'',fileKey:(s.fileKey||0)+1}))}</>
 const action=p===1?practice?'Start practice run':'Start paid analysis':p===10?missing(s)<0?'Approve plan and start build':'Approve plan and prepare':label
 const disabled=p===0&&(!s.request.trim()||!s.name.trim()||code(s)&&!s.source||db(s)&&(!s.schema||!s.key))||p===1&&!practice&&(!s.claude||!(+s.limit>0))||p===4&&(!s.req||!s.service||!dev.length||override&&!s.reason?.trim()||s.Backend&&s.choice==='New service'&&s.separate)||[10,12].includes(p)&&!(+s.budget>0)
 const rowBody=[
 <>Clone · archive/{s.name}<br/>Project and settings · {s.projects[dev[0]]||path(s,dev[0])}. Use the project address for the clone.</>,
 <>{input('draftServer','GitLab server')}{input('draftGroup','Product group')}</>,
 <p>Run this in a terminal, then come back: <b>node scripts/gitlab-token.mjs https://{s.server||'gitlab.example'}</b>. The token is typed there and never on a page.</p>,
 <p>Publish {s.source} by hand to {s.server}/{s.group}, then return here.</p>,
 <>{toggle('use','Use existing projects')}{ks.filter(k=>!s.projects[k]).map(k=>input('address'+k,k,null,s['address'+k]??path(s,k)))}</>,
 <p>{s.schema}.ORDERS now has PICKUP_POINT (optional text). DELIVERY_DAY is still missing. Approve the updated baseline before continuing.</p>,
 <>{dev.filter(k=>!s.checks[k]?.every(Boolean)).map(k=><section key={k}><h3>{k} · from {code(s)?'code':'starter'}</h3>{projectFields(k)}</section>)}</>,
 <><p>A container is recommended.</p>{dev.filter(k=>!s.run[k]).map(k=>input(k+'where',k,places,s[k+'where']||'Container'))}</>,
 <p>Start Docker on this computer.</p>]
 const rowAction=['Use project address','Save group','Pretend I ran this','Pretend I published it',s.use?'Use existing projects':practice?'Preview creation':'Create projects','Approve updated baseline','Confirm commands','Save choice','Check again']
 const prepare=<>{practice&&<p>Preview only. Live work would create the missing projects.</p>}
 <details><summary>{list.filter(x=>!x[0]).length} checks passed</summary>{list.map((x,j)=>!x[0]&&<p key={j}>{['Addresses agree','GitLab location','GitLab access','Code location','Projects available','Table structure','Commands','Check location','Runtime available'][j]}</p>)}</details>
 {list.map(([show,l,b],j)=>show&&<div className="line" key={j}><span>{j<5?'Projects':j===5?'Database':'Checks'} · {l}</span>{btn(b,()=>j===8?d({row:j,message:'Docker is running.'}):set({dialog:'row',draftServer:s.server||'gitlab.example',draftGroup:s.group||s.parent}),j!==r)}</div>)}</>
 const body=[describe,
 <>{s.request}{s.files&&' · '+s.files}{practice?' Practice uses no money or connections.':<>{limits}<p>{s.claude?'Claude Code signed in':'Sign in under Settings'} · ${s.limit} available {code(s)&&' · Code readable'} {db(s)&&' · Schema readable'}</p>Catalogue search is free.</>}</>,
 <>{code(s)&&<p>{s.source} · {i===4?'Inventory publishes stock events.':i===2?'Checkout calls Orders.':'Existing page and test suite found.'}</p>}{db(s)&&<><p>{s.schema} · Connected with read-only access. Shared? {s.shared}. No rows read.</p>ORDERS · ID (primary key), CUSTOMER_ID (key to CUSTOMERS.ID), STATUS. CUSTOMERS · ID (primary key). Migration history · {code(s)?'V12 from migration files':'unknown'}</>}</>,
 <>{s.baseline&&'Approved baseline still current.'}{input('a',c[3])}{input('owner','Architect · Which part of the product is responsible?',null,s.owner??c[10])}</>,
 <>{input('req','Requirements','area')}<p>{s.a} · {s.owner||c[10]}</p>{s.previous&&<p>{s.previous} was kept.</p>}{parts}</>,
 input('b',c[6]),
 <><p><b>Behaviour</b><br/>{s.req}</p><p><b>You answered</b><br/>{c[3]} {s.a}. {c[6]} {s.b}.</p></>,
 <><p><b>Recommended for {s.service}</b><br/>{s.Data&&!rec.Data?'Sync through a shared service':c[8]}.</p></>,
 <><p><b>Design for {s.service}</b><br/>{s.Data&&!rec.Data?'Use a server copy for each user':c[8]}.</p>{db(s)&&s.Data&&'Check compatibility with '+s.schema+' before release.'}{s.Data&&!rec.Data&&' Add a shared store and sync endpoint.'}</>,
 <>{s.schema}.ORDERS · Add DELIVERY_DAY (DATE, optional). Another system may still write orders without a date. Approve the design only. No change runs here.</>,
 <><p><b>Tasks</b><br/>{c[9]}. {s.Data&&!rec.Data&&'Add the sync endpoint and test two devices.'}</p><b>Projects and cost</b>{summary}{input('budget','Build limit ($)')}</>,
 prepare,summary,
 <>Building {dev.join(' and ')} and tests for {s.service}…</>,
 <>{practice?'Practice only · what live work would create':'Iteration created at Describe'}{inventory}<p>G1 · {s.service} and {dev.join(', ')}. {s.prepared?'Start build':'Plan approval'} started the build.</p>{summary}{practice&&btn('Use this request for live work',()=>d({reset:i,carry:{mode:'Live',request:s.request,files:s.files,name:s.name,workspace:s.workspace,product:s.product}}))}</>]
 const what=[
 ['GitLab sign-in is missing',p===11&&s.signed&&r>1,()=>jump(11,{signed:false})],
 ['Docker is not running',[11,12].includes(p)&&(p===12||r>=7)&&dev.some(k=>!s.run[k]||s.run[k]==='Container'),()=>jump(11,{docker:true,run:Object.fromEntries(dev.map(k=>[k,'Container']))})],
 ['Design needs data',[7,8].includes(p)&&!s.Data,()=>jump(4,{Data:true,Backend:true,choice:'New service',req:s.req+' Sync across devices.'},'The design needs shared data. Review the corrected parts.')],
 ['Correct parts after creation',[11,12].includes(p)&&Object.values(s.when).includes('Created in Prepare'),()=>jump(4,{Backend:!s.Backend,Frontend:true,Data:false,checks:{},run:{}},'Projects are kept. Approve the revised parts and checks again.')],
 ['Close and reopen',p===11,()=>r===4?d({row:4,go:true,edit:{reopen:true},wait:'Reopening · looking for projects…',message:'Found the projects. No duplicates.'}):jump(11,{},'Previous decisions kept.','Reopening…')],
 ['Another iteration creates it',p===11&&r===4,()=>d({row:4,go:true,edit:{other:true},wait:'Waiting for the other iteration…',message:'Projects shared with the other iteration.'})],
 ['Another product',p===4&&s.name!=='Shop',()=>set({dialog:'move',hidden:innerWidth<960})],
 ['Tables changed',db(s)&&[11,12].includes(p),()=>jump(11,{changed:true},'Build stopped. Review the changed tables.')],
 ['Two addresses disagree',code(s)&&[11,12].includes(p),()=>jump(11,{conflict:true},'Work stopped until addresses agree.')]]
 const pos=route.indexOf(p),close=()=>set({dialog:''})
 const notes=Object.entries(s.notes).map(([k,v])=>k+'\n'+v).join('\n\n')
 const guide=<aside><div className="line"><strong>Flow guide</strong><button onClick={()=>set({hidden:true})}>Collapse ×</button></div>
 <p>Prototype of the proposed flow. Nothing here is real and nothing is saved.</p>
 <select aria-label="Case" value={i} onChange={e=>d({reset:+e.target.value})}>{cases.map(([l],j)=><option key={l} value={j}>{j+1}. {l}</option>)}</select>
 <details><summary>What if…</summary>{what.map(([l,ok,fn],j)=><button key={l} data-what={j} disabled={!ok||!!s.busy} onClick={fn}>{l}</button>)}</details>
 <div className="map">{route.map(n=><button data-step={n} key={n} aria-current={p===n} onClick={()=>n>=13&&p<13?jump(route.includes(12)?12:10,{},'Press the build button to continue.'):jump(n)}>{steps[n][0]}</button>)}</div>
 <div className="line"><button disabled={!pos} onClick={()=>jump(route[pos-1])}>← Back</button><button disabled={p>=13||!!s.busy} onClick={()=>{if(route[pos+1]!==13)return jump(route[pos+1]);set({view:'',hidden:innerWidth<960||s.hidden});requestAnimationFrame(()=>document.querySelector('article>section:last-child .line button')?.focus())}}>{[10,12].includes(p)&&route[pos+1]===13?'Go to start build button':'Next →'}</button></div>
 <strong>{s.busy||p===13?'Agent':p===14?'Summary':p===7||p===8?'Architect, then you':p>=2&&p<=10?'Agent, then you':'You'} · {title}</strong>
 <p>{why}. Today: {today}.</p><b>What exists now {practice&&'· preview'}</b>{inventory}
 <strong>Times you were asked · {s.asked}</strong>
 <label>My note on this step<textarea value={s.notes[key]||''} onChange={e=>set({notes:{...s.notes,[key]:e.target.value},copied:false})}/></label>
 <button onClick={async()=>{try{await navigator.clipboard.writeText(notes);set({copied:true})}catch{set({fallback:true})}}}>{s.copied?'Copied':'Copy all notes'}</button>
 {s.fallback&&<textarea readOnly ref={el=>el?.select()} value={notes}/>}</aside>

 const other=view&&view!=='live-flow'
 return <><main style={{marginRight:s.hidden?0:300}}>
 <TopBar actor={{id:'Owner',role:'Owner'}} view={view||'live-flow'} hasIterations={p>0} onView={view=>view==='live-flow'&&p===11&&r<0?jump(12):set({view})}/>
 <article className="stack"><div className="line"><h1>{other?view[0].toUpperCase()+view.slice(1):p?s.name+' · '+s.mode:'New iteration'}</h1>{s.hidden&&btn('Guide',()=>set({hidden:false}))}</div>
 {other?<section className={card+' stack'}>{view==='settings'?settings:view==='workspaces'?<><h2>{s.name}</h2>{s.previous&&<p>Previous product · {s.previous} {s.empty&&btn('Remove empty workspace',()=>set({previous:''}))}</p>}{work}</>:view==='services'?<>{s.service} {i===4&&' · Inventory'}</>:view==='releases'?'No releases yet.':<>{s.request} · {s.files}{limits}{summary}{p<13&&btn('Edit parts and service',()=>jump(4))}</>}
 {btn('Return to iteration',()=>{set({view:'',...(!p?{model:s.usual,limit:s.analysis,budget:s.build}:{})});if(p===11&&r<0)jump(12)})}</section>:<>
 {p>0&&<p className={note}>{s.request}{s.files&&' · '+s.files} {s.previous&&'Moved from '+s.previous}</p>}{p>0&&<Flow s={s} open={node=>set({dialog:'node',node})}/>}
 <section className={card+' stack'} key={p} aria-live="polite"><h2>{title}</h2>{!s.busy&&<p className={note}>{hints[p]}</p>}
 {s.busy?s.busy:<>{p===11&&r===8&&<p>Start Docker, then check again.</p>}{p===12&&r>=0&&<b>Setup changed. Start build will check it again before spending.</b>}{s.message&&<b>{s.message}</b>}{Object.entries(s.history).map(([n,v])=>+n<=p&&<p key={n}>{steps[n][0]} · Include this change — {v}</p>)}{body[p]}
 <div className="line">{action&&btn(action,()=>d({next:true}),disabled,review?'accent':'primary')}
 {review&&btn('Request a change',()=>set({dialog:'change',change:''}))}</div></>}</section></>}
 </article></main>{!s.hidden&&guide}
 {dialog&&<Modal eyebrow={title} title={dialog==='row'?list[r][1]:dialog==='move'?'Move this work to Shop?':dialog==='change'?'Request a change':s.node.title} onClose={close} footer={<>{btn('Close',close)}
 {dialog==='row'&&btn(rowAction[r],()=>d({row:r,go:true,edit:r===1?{server:s.draftServer,group:s.draftGroup}:{},wait:r===4?'Checking GitLab projects…':''}),r===1&&(!s.draftServer?.trim()||!s.draftGroup?.trim())||r===4&&ks.some(k=>!s.projects[k]&&s['address'+k]?.trim()==='')||r===6&&dev.some(k=>commands(k).some((_,j)=>s[k+j]?.trim()==='')),'primary')}
 {dialog==='move'&&btn('Confirm Shop',()=>{const t=initial(2);jump(2,{...t,previous:s.name,empty:!Object.keys(s.projects).length&&!code(s)&&!db(s),i,request:s.request,req:s.req,files:s.files,notes:s.notes,asked:s.asked,mode:s.mode},s.name+' kept. Review Shop code, tables and Orders again.')})}
 {dialog==='change'&&btn('Send note',()=>d({change:true,edit:{history:{...s.history,[p]:s.change}},go:true}),!s.change.trim(),'primary')}</>}>
 {dialog==='row'?rowBody[r]:dialog==='change'?input('change','What should change?','area'):dialog==='move'?'Keep the first workspace and its projects. Review the new baseline.':s.node.description+' · '+s.node.badge}</Modal>}</>
}
createRoot(document.getElementById('root')).render(<App/>)



