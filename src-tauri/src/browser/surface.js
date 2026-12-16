// Evaluated only inside the Teams top-level WebView. No storage, auth,
// network, private framework state or page-wide data is read by this adapter.
// All accepted operations are defined by the Rust wrapper, never by a model.
(input => {
  'use strict'
  const { op, s, names, expected, guard, target, text } = input
  // about:blank is never allowed in the native host. The lab serves its own fixture.
  if (!['https://teams.microsoft.com', 'https://teams.cloud.microsoft'].includes(location.origin)) return {error:'origin'}
  if (document.querySelector('input[type="password"],input[autocomplete="one-time-code"]')) return {error:'auth'}
  const tidy = x => (x || '').replace(/\u00a0/g,' ').replace(/[\u200B-\u200D\uFEFF]/g,'').trim()
  const canon = x => tidy(x).replace(/\s/g,'').toLowerCase()
  const textOf = e => tidy(e?.innerText)
  const label = e => tidy(e?.getAttribute('aria-label') || e?.getAttribute('title') || textOf(e))
  const attr = (e, k) => tidy(e?.getAttribute(k))
  function visible(e) {
    if (!e?.isConnected || e.closest('[hidden],[inert],[aria-hidden="true"]')) return false
    const st = getComputedStyle(e)
    return st.display !== 'none' && st.visibility !== 'hidden' && e.getClientRects().length > 0
  }
  const find = (sel, root = document) => sel && root ? [...root.querySelectorAll(sel)].filter(visible) : []
  const first = (sel, root=document) => find(sel,root)[0]
  const one = nodes => nodes.length === 1 ? nodes[0] : null
  const button = (r, re) => one(find(s.buttons,r).filter(b => re.test(label(b))))
  const safeClick = b => {
    if (!b || !visible(b) || b.disabled || b.getAttribute('aria-disabled') === 'true') return false
    b.click()
    return true
  }
  const titleEl=one(find(s.title).filter(e=>!e.closest(s.side) && !find(s.title,e).length))
  const title=(textOf(titleEl)||label(titleEl)).split('\n')[0].trim().slice(0,180)
  const profile=one(find(s.account).filter(e=>!find(s.account,e).length))
  let account=(attr(profile,'data-user-name') || label(profile) || attr(profile?.querySelector('img'),'alt'))
    .replace(/\s*[,、]\s*(available|busy|away|offline|do not disturb|連絡可能|取り込み中|退席中|オフライン|応答不可).*$/i,'').trim().slice(0,260)
  const tenant=label(one(find(s.tenant))).slice(0,200)
  if (/^(me|account|profile picture|user profile|アカウント|プロフィール画像|プロフィール|プロファイル画像|アカウント マネージャー)$/i.test(account)) account=''
  const keyOf = e => {
    const attributes=['data-conversation-id','data-channel-id','data-chat-id','data-thread-id','data-item-id','data-item-key','data-entity-id']
    for (const a of attributes) {
      const id=attr(e,a)
      if (id && id.length<400 && !/^\d{1,5}$/.test(id)) return a+':'+id
    }
    const id=attr(e,'id')
    if (/[@:]|[a-f\d-]{16,}/i.test(id) && id.length<400) return 'id:'+id
    return ''
  }
  const side=find(s.side).filter(el=>!find(s.side,el).length)
  const selected=one(side.filter(el=>el.matches('[aria-current="true"],[aria-current="page"],[aria-selected="true"],[data-is-selected="true"]')||el.querySelector('[aria-selected="true"], [aria-current="page"]')))
  const pane=find(s.pane).filter(e=>find(s.body,e).length).sort((a,b)=>a.contains(b)?1:b.contains(a)?-1:0)[0]
  const key=keyOf(selected)||keyOf(titleEl)||keyOf(pane)
  const identity={account,tenant,title,key,channel:!!first(s.channel)}
  const matchAccount=expected && expected.account && account===expected.account && tenant===expected.tenant
  const match=matchAccount && title===expected.title && key===expected.key && expected.channel===identity.channel
  if(op==='activate'){
    if(!matchAccount || !expected.key)return {error:'account'}
    if(match)return {ok:true}
    const row=one(side.filter(el=>keyOf(el)===expected.key))
    const name=textOf(first(s.sideTitle,row))
    if(!row || (name && name!==expected.title))return {error:'notFound'}
    return safeClick(row)?{ok:true}:{error:'notFound'}
  }
  if(op==='recapBack'){
    if(!matchAccount || key!==expected.key)return {error:'wrongChat'}
    const b=button(document,/^(チャット|Chat)$/i)
    return safeClick(b)?{ok:true}:{error:'recapBack'}
  }
  if(op==='recapDownload' || op==='recapVtt' || op==='recapCheck'){
    if(!matchAccount || key!==expected.key || !key)return {error:'wrongChat'}
    const recap=one(find(s.recap))
    if(!recap)return {error:'recapNotReady'}
    const occurrences=find(s.occurrence,recap)
    const stamp=one(occurrences.map(e=>attr(e,'datetime')||attr(e,'data-meeting-id')||textOf(e)).filter(Boolean))
    if(!stamp || stamp.length>180)return {error:'occurrence'}
    if(op==='recapCheck')return {ok:true,stamp}
    if(stamp!==input.stamp)return {error:'occurrence'}
    if(op==='recapDownload'){
      const download=one(find(s.transcriptDownload,recap))
      return safeClick(download)?{ok:true}:{error:'noTranscript'}
    }
    return safeClick(button(document,/^(?:ダウンロード\s*|Download\s*)?(?:WebVTT[^\n]{0,25}|\.?vtt|VTT\s*\(\.vtt\))$/i))?{ok:true}:{error:'noFormat'}
  }
  if(!title || !pane)return {error:'notReady'}
  if(expected&&!match)return {error:'wrongChat'}
  if(op==='recap'){
    const b=one(find('[role="tab"]').filter(el=>/^(まとめ|要約|Recap)$/i.test(label(el))))
    return safeClick(b)?{ok:true}:{error:'noRecap'}
  }
  const bodies=find(s.body,pane).filter(el=>!find(s.body,el).length&&!el.closest('[contenteditable=true],[data-tid="quoted-message"],[data-tid="quotedReply"]'))
  const byId=new Map()
  const messages=[]
  const hash = v => {
    let h=2166136261
    for(let x of v)h=Math.imul(h^x.charCodeAt(0),16777619)
    return 'unstable-'+(h>>>0).toString(16)
  }
  let lastAuthor='',lastThread=''
  let partial=false
  for(const el of bodies.slice(-120)){
    const row=el.closest(s.row)||el.parentElement
    if(!row)continue
    const eid=attr(el,'id')
    const mid=attr(row,'data-message-id')||attr(el,'data-message-id')||attr(el.closest('[data-message-id]'),'data-message-id')||
      (/^message-body-.+/.test(eid)?eid.slice(13):'')||(/^(message|chat-message)-[\d\w:-]{6,}/.test(row.id)?row.id:'')
    const thread=attr(row.closest(s.thread),'data-thread-id')
    const owner=first(s.author,row)
    const self=row.matches(s.own)||!!first(s.own,row)
    const sender=(attr(row,'data-author-name')||textOf(owner)||label(owner)||attr(row,'data-sender-name')||'').split('\n')[0].trim()
    const author=sender || (self?(input.user||'自分'):(lastThread===thread?lastAuthor:''))
    const mine=self||!!(author && names.includes(canon(author)))
    lastAuthor=author;lastThread=thread
    const t=first(s.time,row)
    const time=(attr(t,'datetime')||attr(t,'title')||label(t)).slice(0,90)
    const raw=textOf(el)
    if(!raw){partial=true;continue}
    if(raw.length>12000)partial=true
    const content=raw.slice(0,12000)
    const stable=!!mid && mid.length<300
    const id=stable?mid:hash([author,time,content].join('|'))
    if(byId.has(id)){partial=true;continue}
    byId.set(id,row)
    messages.push({id,author:author.slice(0,120),mine,time,text:content,stable,thread})
  }
  if(!messages.length)return {error:'noMessages'}
  let scroller=pane
  while(scroller && scroller!==document.body){
    if(/auto|scroll|overlay/.test(getComputedStyle(scroller).overflowY) && scroller.scrollHeight>scroller.clientHeight+4)break
    scroller=scroller.parentElement
  }
  if(scroller===document.body)scroller=null
  const end=!scroller||scroller.scrollTop+scroller.clientHeight>=scroller.scrollHeight-12
  const start=!scroller||scroller.scrollTop<=12
  const page={identity,messages,start,end,partial:partial||bodies.length>120}
  if(op==='read')return {page}
  if(!match) return {error:'wrongChat'}
  if(op==='bottom'||op==='older'){
    if(scroller)scroller.scrollTop=op==='bottom'?scroller.scrollHeight:Math.max(0,scroller.scrollTop-scroller.clientHeight*.72)
    return {ok:true}
  }
  const row=byId.get(target)
  if(op==='locate'){
    if(!row)return {error:'missing'}
    row.scrollIntoView({block:'center'})
    row.animate([{backgroundColor:'#c9c9ff'},{backgroundColor:'transparent'}],{duration:2200})
    return {ok:true}
  }
  if(!row||!messages.find(m=>m.id===target)?.stable)return {error:'missing'}
  const likeButton=()=>one(find(s.like,row))
  if(op==='likeState'){
    const like=likeButton()
    return {liked:!!like&&(attr(like,'aria-pressed')==='true'||attr(like,'data-is-selected')==='true')}
  }
  const actual=messages.map(m=>[m.id,m.author,m.mine,m.time,m.text,m.thread])
  if(!expected.key || !end || page.partial || JSON.stringify(actual)!==JSON.stringify(guard))return {error:'changed'}
  if(op==='like'){
    const like=likeButton()
    if(!like||attr(like,'aria-pressed')!=='false')return {error:'likeUnavailable'}
    return safeClick(like)?{ok:true}:{error:'likeUnavailable'}
  }
  if(op==='hover'){
    row.dispatchEvent(new MouseEvent('mouseover',{bubbles:true}))
    row.dispatchEvent(new MouseEvent('mouseenter'))
    return {ok:true}
  }
  const root=identity.channel? row.closest(s.thread): (pane.closest('main,[role="main"],[data-tid="chat-pane"]')||document)
  if(!root)return {error:'noThread'}
  if(op==='replyEditor'&&identity.channel){
    if(one(find(s.editor,root)))return {ok:true}
    return safeClick(button(root,/^(返信|返信する|Reply|Reply in thread)$/i))?{ok:true}:{error:'noThread'}
  }
  const ed=one(find(s.editor,root))
  if(!ed||!ed.isContentEditable || ed.closest('[role="dialog"]'))return {error:'noEditor'}
  const area=ed.closest('[data-tid="compose-box"],[data-tid="chat-compose"],[data-tid="compose-area"],[data-tid="message-compose"]')||root
  if(first('[data-tid*="attachment"],[data-tid="quotedReply"],[data-tid="quoted-message"],[data-tid="mention"],[data-tid="file-preview"],[data-tid="compose-quote"]',area===root?ed:area)||ed.querySelector('img,video,a,[contenteditable="false"]'))return {error:'draft'}
  if(op==='compose'){
    if(textOf(ed)||!tidy(text))return {error:'draft'}
    ed.focus()
    if(document.activeElement!==ed || textOf(ed))return {error:'draft'}
    if(!document.execCommand('insertText',false,text))return {error:'input'}
    return {ok:true}
  }
  if(op==='send'){
    if(!tidy(text)||textOf(ed)!==tidy(text))return {error:'input'}
    const send=one(find(s.send,area))
    return safeClick(send)?{ok:true}:{error:'sendButton'}
  }
  return {error:'unsupported'}
})
