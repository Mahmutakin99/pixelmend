import {useEffect,useState} from 'react';
import {t} from './i18n';
import type {GenerativeRequest,GenerativePreflight} from './bridge';
import type {GenerativeState} from './generative-session';
import type {Capabilities,ModelView} from './models';
import type {Stroke} from './document';
import {GenerativeMemoryMonitor,memoryMessage,memoryGiB} from './generative-memory';
type Props={kind:'text_edit'|'text_to_image';state:GenerativeState;capabilities:Capabilities|null|undefined;models:ModelView[];
 source?:{assetId:string;selectionStrokes:Stroke[];paintStrokes:Stroke[]};locked?:boolean;
 start:(request:GenerativeRequest)=>void;cancel:()=>void;discard:()=>void;accept:()=>void;settings:()=>void;
 compare?:boolean;setCompare?:(value:boolean)=>void};
export function GenerativePanel(props:Props){
 const {kind,state,capabilities,models}=props;
 const [prompt,setPrompt]=useState(''),[language,setLanguage]=useState<'tr'|'en'>('tr'),[override,setOverride]=useState(''),
 [overrideEdited,setOverrideEdited]=useState(false),[profile,setProfile]=useState<'low-resource'|'balanced'>('low-resource'),[aspect,setAspect]=useState<'square'|'landscape'|'portrait'>('square');
 useEffect(()=>{if(state.candidate?.info.original_prompt===prompt){setOverride(state.candidate.info.translated_prompt);setOverrideEdited(false);}},[state.candidate?.asset.asset_id]);
 const [memory,setMemory]=useState<GenerativePreflight>(),[memoryError,setMemoryError]=useState('');
 const accepted=capabilities?.generative?.accepted_profiles??[];
 useEffect(()=>{if(!accepted.includes(profile)&&accepted.length)setProfile(accepted.includes('balanced')?'balanced':'low-resource');},[accepted.join(','),profile]);
 const installed=['flux2-klein-4b-mlx-q4',...(language==='tr'&&!(overrideEdited&&override.trim())?['opus-mt-tc-big-tr-en-f16']:[])].every(id=>models.some(m=>m.id===id&&['installed','ready'].includes(m.state)));
 const busy=state.busy||!!props.locked;
 const reason=!capabilities?.generative?.platform_supported?t('gen.platform'):
 !capabilities.generative.runtime_installed?t('gen.runtimeMissing'):!installed?t('gen.installPackages'):
 !accepted.includes(profile)?t('gen.notAccepted'):'';
 useEffect(()=>{
  setMemory(undefined);setMemoryError('');
  if(busy||reason)return;
  const common={prompt:'Bellek kontrolü.',promptLanguage:language,profile,seed:0,
   ...(overrideEdited&&override.trim()?{englishOverride:'Memory check.'}: {})};
  const request:GenerativeRequest=kind==='text_edit'&&props.source ? {...common,operation:kind,...props.source} : {...common,operation:'text_to_image',aspect};
  const monitor=new GenerativeMemoryMonitor(()=>window.pixelmend.generativeMemory(request),report=>{setMemory(report);setMemoryError('');},()=>{setMemory(undefined);setMemoryError(t('gen.memoryRefreshFailed'));});
  monitor.start();return ()=>monitor.stop();
 },[busy,reason,kind,language,profile,aspect,overrideEdited,!!override.trim(),props.source?.assetId,props.source?.selectionStrokes,props.source?.paintStrokes]);
 const run=()=>{
  const common={prompt,promptLanguage:language,profile,...(overrideEdited&&override.trim()?{englishOverride:override.trim()}: {})};
  if(kind==='text_edit'&&props.source)props.start({...common,operation:kind,...props.source});
  else if(kind==='text_to_image')props.start({...common,operation:kind,aspect});
 };
 return <section className="tool-group generative-panel" aria-label={kind==='text_edit'?t('rail.textEdit'):t('toolbar.generate')}>
  <h2>{kind==='text_edit'?t('rail.textEdit'):t('toolbar.generate')}</h2>
  <p className="hint">{kind==='text_edit'?t('gen.editHint'):t('gen.createHint')} İşlemler bu Mac’te çalışır.</p>
  <label>{t('gen.prompt')}<textarea rows={4} value={prompt} disabled={busy} placeholder={kind==='text_edit'?t('gen.editPlaceholder'):t('gen.createPlaceholder')} onChange={e=>{setPrompt(e.target.value);setOverride('');setOverrideEdited(false);}}/></label>
  <p className="hint">{[...prompt].length}/1000 karakter</p>
  <label>{t('gen.profile')}<select value={profile} disabled={busy} onChange={e=>setProfile(e.target.value as typeof profile)}>
   <option value="low-resource">Düşük kaynak{!accepted.includes('low-resource')?' · kabul bekliyor':''}</option>
   <option value="balanced" disabled={!accepted.includes('balanced')}>Dengeli{!accepted.includes('balanced')?' · kabul bekliyor':''}</option>
  </select></label>
  {kind==='text_to_image'&&<label>{t('gen.aspect')}<select value={aspect} disabled={busy} onChange={e=>setAspect(e.target.value as typeof aspect)}><option value="square">Kare · {profile==='balanced'?'768×768':'512×512'}</option><option value="landscape">Yatay 4:3 · {profile==='balanced'?'1024×768':'640×480'}</option><option value="portrait">Dikey 3:4 · {profile==='balanced'?'768×1024':'480×640'}</option></select></label>}
  {kind==='text_edit'&&<p className="hint">Ayrıntı {profile==='balanced'?768:512} piksel çalışma çözünürlüğüyle sınırlıdır. Şeffaf boşluğa nesne eklenmez.</p>}
  <details><summary>{t('gen.advanced')}</summary>
   <label>{t('gen.promptLanguage')}<select value={language} disabled={busy} onChange={e=>{setLanguage(e.target.value as typeof language);setOverride('');setOverrideEdited(false);}}><option value="tr">{t('gen.turkishLocal')}</option><option value="en">English</option></select></label>
   <label>{t('gen.override')}<textarea rows={3} disabled={busy} value={override} placeholder={state.candidate?.info.translated_prompt??t('gen.overrideHint')} onChange={e=>{setOverride(e.target.value);setOverrideEdited(true);}}/></label>
   {state.candidate&&<><p>Seed: <code>{state.candidate.info.seed}</code></p><p className="used-prompt">{state.candidate.info.used_prompt}</p></>}
  </details>
  {reason&&<p role="note">{reason}</p>}
  {!installed&&<button disabled={busy} onClick={props.settings}>{t('gen.openSetup')}</button>}
  {!busy&&memory&&<div aria-live="polite"><p>{memoryMessage(memory)}</p>{memory.available_memory_bytes!==undefined&&<p className="hint">Kullanılabilir bellek: {memoryGiB(memory.available_memory_bytes)}{memory.required_available_memory_bytes!==undefined&&` · Rahat çalışma için: ${memoryGiB(memory.required_available_memory_bytes)}`}</p>}</div>}
  {memoryError&&<p role="status">{memoryError}</p>}
  {state.error&&!(state.errorCode==='memory_insufficient'&&memory?.ready)&&<p role="alert" className="error">{state.error}</p>}
  <p role="status" aria-live="polite">{state.phase}</p>
  {state.busy?<><progress aria-label="Yerel üretim sürüyor"/><button onClick={props.cancel}>{t('common.cancelShort')}</button></>:
   <button disabled={busy||!!reason||!prompt.trim()||[...prompt].length>1000} onClick={run}>{state.candidate?t('gen.again'):t('gen.generate')}</button>}
  {state.candidate&&<>
   {kind==='text_edit'&&<label className="lock"><input type="checkbox" checked={props.compare??false} onChange={e=>props.setCompare?.(e.target.checked)}/> {t('gen.showOriginal')}</label>}
   <button disabled={busy} onClick={props.accept}>{kind==='text_edit'?t('preview.apply'):t('gen.openInEditor')}</button><button disabled={busy} onClick={props.discard}>{t('common.cancel')}</button>
  </>}
 </section>;
}
