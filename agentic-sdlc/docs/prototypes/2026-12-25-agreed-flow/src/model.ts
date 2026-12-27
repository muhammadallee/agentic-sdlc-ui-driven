export const cases=[
['New product, page only','Pocket','Keep bookmarks in this browser','Who sees them?','Only this browser profile','Add and remove links. Keep them after reload.','Duplicate links?','Show the saved entry','Use browser storage keyed by URL','Build the form and list. Test reload and duplicates','Bookmarks'],
['New product with backend and new data','Expenses','Submit expenses for approval','Who approves?','My manager','Submit a receipt and amount. Record one decision.','Allow self approval?','No','Store claims and decisions together. Check manager access on the server','Add CLAIMS, submission routes and an inbox. Test permissions','Claims'],
['Existing code and existing schema','Shop','Customers can choose a delivery day','Which dates?','Next seven working days','Offer dates at checkout. Save the choice on the order.','If a date expires?','Refresh and ask again','Add nullable DELIVERY_DAY to ORDERS so old clients can omit it','Draft the column change, extend order validation and add a picker. Test old clients','Orders'],
['Small fix, everything set up','Help','Fix the broken contact link','Which page?','Help footer','Open the support form from Contact.','New tab?','Stay here','Reuse the existing support route','Update the footer. Test keyboard navigation to /support','Help page'],
['Second service in a product','Store','Notify customers when stock returns','Who owns notifications?','Messaging team','Email existing subscribers on a stock event.','If delivery fails?','Retry twice','Use a separate worker and the existing mail gateway','Add event handler and mail adapter. Test retry limits','Alerts'],
['Practice first, then live','Notes','Make a personal scratchpad','Who uses it?','Just me','Save a draft locally as I type.','When to save?','After one idle second','Use a browser storage key and delayed save','Build the editor. Test recovery after reload','Scratchpad']]
export const steps=[
['Describe','Create iteration','Give the request a home','You create the workspace separately'],
['Start','','Agree on cost before analysis','Parts are chosen up front'],
['What exists · G0','Approve baseline','Check evidence before design','Existing tables are never read'],
['Questions','Send answers','Clarify scope and ownership','Service advice can precede requirements'],
['Requirements · G1','Approve requirements','Settle scope and service together','You may decide the service twice'],
['Specification questions','Send answers','Decide an edge case','Clarification also precedes review'],
['Specification · G2','Approve specification','Agree on behaviour','Specification also comes before design'],
['Recommendation','Use recommendation','Choose a design direction','Architecture assessment follows specification'],
['Architecture · G3','Approve architecture','Check the design','There is no approved table list'],
['Table change','Approve ORDERS change','Protect other users of the table','There is no separate table decision'],
['Plan · G4','','Check spending and projects','Project setup lives on Workspaces'],
['Prepare','','Finish missing setup','Commands live in a hand-written file'],
['Start build','Start build','Check readiness before spending','Missing setup can surface after implementation'],
['Build running','','Start agreed branches','Checks follow implementation'],
['Build started','','See what decisions created','Workspace setup is separate']]
export const kinds=['Artifacts','Backend','Frontend'],code=s=>['Code','Both'].includes(s.exists),db=s=>['Database','Both'].includes(s.exists),needed=s=>kinds.filter(k=>k==='Artifacts'||s[k]),path=(s,k)=>s.group+'/'+s.name.toLowerCase().replace(/\s+/g,'-')+'-'+k.toLowerCase(),commands=k=>k==='Backend'?['mvn dependency:resolve','mvn package','mvn test']:['npm ci','npm run build','npm test']
export function initial(i){
 const [,name,request,,a,req,,b,,,service]=cases[i],old=i>=2&&i<=4
 const s:any={i,name,request,a,b,req,service,product:old?name:'New product',exists:i===2?'Both':old?'Code':'Nothing',mode:i===5?'Practice':'Live',files:i===5?'draft.txt':'',schema:i===2?'SHOP':'',shared:'Yes',key:'Desktop key store',source:old?name+'/main':'',Frontend:i!==4,Backend:[1,2,4].includes(i),Data:[1,2].includes(i),choice:i===4||i===1?'New service':'Extend',server:old?'gitlab.example':'',group:old?'team':'',parent:'team',signed:true,claude:true,model:'Sonnet',limit:'10',budget:'40',usual:'Sonnet',analysis:'10',build:'40',oracle:'db.example',p:0,notes:{},asked:1,history:{},baseline:i===3,workspace:old?'Before this iteration':'',projects:{},when:{},checks:{},run:{},hidden:innerWidth<960}
 if(old)for(const k of needed(s)){
 s.projects[k]=path(s,k);s.when[k]='Before this iteration'
 if(i!==2){s.checks[k]=commands(k);s.run[k]='Container'}
 }
 return s
}
export function rows(s){
 const ks=needed(s),dev=ks.slice(1)
 return [
 [s.conflict,'Two addresses disagree','Compare addresses'],
 [!s.server||!s.group,'GitLab server and group','Choose the server and group'],
 [!s.signed,'GitLab sign-in is missing','Show the command to run'],
 [code(s)&&s.local,'Local code is missing from GitLab','Review and publish'],
 [ks.some(k=>!s.projects[k]),'Missing projects','Review and create, or use an existing one'],
 [s.changed&&db(s),'Tables changed since approval','Review the changes'],
 [dev.some(k=>!s.checks[k]?.every(Boolean)),'Install, build and test','Confirm the commands'],
 [dev.some(k=>!s.run[k]),'Where do checks run?','Choose'],
 [s.docker&&dev.some(k=>s.run[k]==='Container'),'Docker is not running','Check again']]
}
export const missing=s=>rows(s).findIndex(r=>r[0])
export const map=s=>steps.map((_,i)=>i).filter(i=>i===2?(code(s)||db(s))&&!s.baseline:i===9?db(s)&&s.Data:i===11||i===12?s.prepared||missing(s)>=0:true)
export function settle(s,r){
 if(r===0)s.conflict=false
 if(r===1){s.server||='gitlab.example';s.group||=s.parent||'team'}
 if(r===2)s.signed=true
 if(r===3)s.local=false
 if(r===5){s.changed=false;s.updated=true}
 if(r===8)s.docker=false
 for(const k of needed(s)){
 if(r===4&&!s.projects[k]){s.projects[k]=s['address'+k]||path(s,k);s.when[k]=s.other?'Shared from another iteration':s.reopen?'Found after reopening':s.use?'Linked in Prepare':'Created in Prepare'}
 if(k==='Artifacts')continue
 if(r===6&&!s.checks[k]?.every(Boolean))s.checks[k]=commands(k).map((v,i)=>s[k+i]||v)
 if(r===7&&!s.run[k])s.run[k]=s[k+'where']||'Container'
 }
}
export function reducer(prev,a){
 if(a.reset!==undefined)return {...initial(a.reset),notes:prev.notes,hidden:prev.hidden,...a.carry}
 const s={...prev,...a.edit}
 if(a.edit&&!a.go)return s
 for(const k of ['projects','when','checks','run'])s[k]={...s[k]}
 let p=a.jump??s.p
 if(a.jump!=null){
 if(p>=13&&s.p<13)p=map(s).includes(12)?12:10
 if(p>=12)while(missing(s)>=0)settle(s,missing(s))
 }else if(a.row!=null){
 settle(s,a.row);p=missing(s)<0?12:11
 }else if(a.next){
 if(p===10)s.prepared=missing(s)>=0
 p=p===12&&missing(s)>=0?11:map(s).find(i=>i>p)??14
 }
 if(p>0&&!s.workspace)s.workspace='Describe · new product'
 if(p>0&&!s.source&&code(s))s.source=s.name+'/main'
 if(p>0&&db(s)&&!s.schema)s.schema=s.name.toUpperCase()
 if(p===11&&missing(s)<0)p=12
 if(p===11||p===12)s.prepared=true
 if(p!==s.p||a.row!=null||a.change)s.asked+=Number(p<13)
 return {...s,p,dialog:'',view:'',busy:a.wait||((a.next&&p>=2&&p<=10&&p!==9)||a.change?'Working on '+steps[p][0]+'…':''),message:a.message||'',hidden:innerWidth<960||s.hidden}
}
