import {useEffect,useId,useRef,useState} from 'react';
import {t} from '../../src/i18n/core';
import {useLocale} from '../../src/i18n/react';
import type {FlowScreen} from './product-flow-ui';
import './flow-navigation.css';

const copy={
  zh:{menu:'导航',title:'本页导航',top:'回到顶部',audio:'选音频',settings:'设置',submit:'开始',choices:'结果操作',score:'谱面',listen:'试听',save:'保存',editor:'编辑',notes:'音符',original:'原音',guzheng:'古筝',transcription:'原音转录',notation:'谱面导出'},
  en:{menu:'Navigate',title:'On this page',top:'Back to top',audio:'Audio',settings:'Settings',submit:'Create',choices:'Actions',score:'Score',listen:'Listen',save:'Save',editor:'Editor',notes:'Notes',original:'Original',guzheng:'Guzheng',transcription:'Transcribe',notation:'Export'},
  es:{menu:'Navegar',title:'En esta página',top:'Volver arriba',audio:'Audio',settings:'Ajustes',submit:'Crear',choices:'Acciones',score:'Partitura',listen:'Escuchar',save:'Guardar',editor:'Editor',notes:'Notas',original:'Original',guzheng:'Guzheng',transcription:'Transcribir',notation:'Exportar'}
} as const;
type SectionKey='audio'|'settings'|'submit'|'choices'|'score'|'listen'|'save'|'editor'|'notes'|'original'|'guzheng'|'transcription'|'notation';
interface JumpItem {key:SectionKey;label:string;element:HTMLElement;}
const watched='.flow-file,.flow-config,.flow-settings,.flow-submit,.flow-result-choices,.flow-score,.flow-audio,.flow-save,.flow-editor,.note-roll,.web-source-player,.guzheng-panel,.gp-panel,section[aria-label]';

function focusWithoutScroll(element:HTMLElement){
  const temporary=!element.hasAttribute('tabindex')&&!element.matches('button,input,select,textarea,a[href]');
  if(temporary)element.setAttribute('tabindex','-1');
  element.focus({preventScroll:true});
  if(temporary)element.addEventListener('blur',()=>element.removeAttribute('tabindex'),{once:true});
}
function scrollBehavior():ScrollBehavior{return matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth';}
function UpIcon(){return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 19V5m-6 6 6-6 6 6"/></svg>;}

/** Navigation observes section structure, not note/progress text or editor data. */
export function FlowNavigation({screen}:{screen:FlowScreen}){
  const locale=useLocale(),text=copy[locale],menuId=useId();
  const [items,setItems]=useState<JumpItem[]>([]),[open,setOpen]=useState(false),[showTop,setShowTop]=useState(false);
  const toggle=useRef<HTMLButtonElement>(null),mobile=useRef<HTMLDivElement>(null);

  useEffect(()=>{
    setOpen(false);
    const root=document.querySelector<HTMLElement>('.flowshell .flow-stage')??document.querySelector<HTMLElement>('.flowshell');
    if(!root){setItems([]);return;}
    let timer:ReturnType<typeof setTimeout>|undefined;
    const first=(selector:string)=>root.querySelector<HTMLElement>(selector);
    const labelled=(label:string)=>Array.from(root.querySelectorAll<HTMLElement>('section[aria-label]')).find(node=>node.getAttribute('aria-label')===label);
    const collect=()=>{
      const next:JumpItem[]=[];
      const add=(key:SectionKey,element:HTMLElement|null|undefined)=>{
        if(!element||element.hidden||element.closest('[hidden]'))return;
        // A closed details remains navigable: jump opens it before focusing.
        const style=getComputedStyle(element);
        if(style.display==='none'||style.visibility==='hidden')return;
        next.push({key,label:text[key],element});
      };
      if(screen==='upload'){
        add('audio',first('.flow-file'));
        add('settings',first('.flow-config')??first('[aria-label="BPM"]')?.closest<HTMLElement>('.flow-settings')??first('.flow-settings'));
        add('submit',first('.flow-submit'));
      }else if(screen==='result'){
        add('choices',first('.flow-result-choices'));add('score',first('.flow-score'));
      }else if(screen==='listen')add('listen',first('.flow-audio'));
      else if(screen==='save')add('save',first('.flow-save'));
      else if(screen==='edit'){
        add('editor',first('.flow-editor'));add('notes',first('.note-roll'));
        add('original',first('.web-source-player')??labelled(t('音符试听与原音对比')));
        add('guzheng',first('.guzheng-panel,.gp-panel'));
        add('transcription',labelled(t('原音频片段转录')));
        add('notation',labelled(t('固定版本谱面导出')));
      }
      setItems(previous=>previous.length===next.length&&previous.every((item,i)=>item.key===next[i].key&&item.element===next[i].element&&item.label===next[i].label)?previous:next);
    };
    const relevant=(node:Node)=>node instanceof Element&&(node.matches(watched)||node.childElementCount>0&&!!node.querySelector(watched));
    const observer=new MutationObserver(records=>{
      const changed=records.some(record=>record.type==='childList'?[...record.addedNodes,...record.removedNodes].some(relevant):record.target instanceof Element&&relevant(record.target));
      if(!changed||timer!==undefined)return;
      timer=setTimeout(()=>{timer=undefined;collect();},100);
    });
    observer.observe(root,{childList:true,subtree:true,attributes:true,attributeFilter:['class','hidden','aria-label']});
    collect();
    return()=>{observer.disconnect();if(timer!==undefined)clearTimeout(timer);};
  },[screen,locale,text]);

  useEffect(()=>{
    let frame=0;
    const update=()=>{frame=0;const next=window.scrollY>320;setShowTop(previous=>previous===next?previous:next);};
    const onScroll=()=>{if(!frame)frame=requestAnimationFrame(update);};
    window.addEventListener('scroll',onScroll,{passive:true});update();
    return()=>{window.removeEventListener('scroll',onScroll);if(frame)cancelAnimationFrame(frame);};
  },[]);
  useEffect(()=>{
    if(!open)return;
    const keydown=(event:KeyboardEvent)=>{if(event.key==='Escape'){setOpen(false);toggle.current?.focus({preventScroll:true});}};
    const outside=(event:PointerEvent)=>{if(event.target instanceof Node&&!mobile.current?.contains(event.target))setOpen(false);};
    document.addEventListener('keydown',keydown);document.addEventListener('pointerdown',outside);
    return()=>{document.removeEventListener('keydown',keydown);document.removeEventListener('pointerdown',outside);};
  },[open]);

  function jump(item:JumpItem){
    if(!item.element.isConnected)return;
    const ancestors:HTMLDetailsElement[]=[];
    for(let element:HTMLElement|null=item.element;element;element=element.parentElement)if(element instanceof HTMLDetailsElement)ancestors.push(element);
    ancestors.reverse().forEach(details=>{details.open=true;});
    setOpen(false);focusWithoutScroll(item.element);
    item.element.scrollIntoView({behavior:scrollBehavior(),block:'start'});
  }
  function backToTop(){
    setOpen(false);
    const heading=document.querySelector<HTMLElement>('.flowshell .flow-title');if(heading)focusWithoutScroll(heading);
    window.scrollTo({top:0,behavior:scrollBehavior()});
  }
  const links=items.map((item,index)=><button key={item.key} type="button" onClick={()=>jump(item)}><span aria-hidden="true">{String(index+1).padStart(2,'0')}</span>{item.label}</button>);
  return <div className="flow-navigation" data-screen={screen}>
    {items.length>0&&<nav className="flow-navigation-rail" aria-label={text.title}>{links}</nav>}
    <div ref={mobile} className="flow-navigation-mobile">
      {items.length>0&&<><button ref={toggle} className="flow-navigation-toggle" type="button" aria-expanded={open} aria-controls={menuId} onClick={()=>setOpen(value=>!value)}><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.2" aria-hidden="true"><path d="M6 5h10M6 10h10M6 15h10M3 5h.5M3 10h.5M3 15h.5"/></svg>{text.menu}</button>{open&&<nav id={menuId} className="flow-navigation-menu" aria-label={text.title}>{links}</nav>}</>}
    </div>
    {showTop&&<button className="flow-back-top" type="button" aria-label={text.top} onClick={backToTop}><UpIcon/></button>}
  </div>;
}
