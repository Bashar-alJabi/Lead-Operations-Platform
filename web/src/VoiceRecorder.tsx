import {useEffect,useRef,useState} from 'react';

const words={
  ar:{start:'تسجيل صوت',stop:'إنهاء التسجيل',cancel:'إلغاء التسجيل',recording:'جارٍ التسجيل',failed:'تعذّر استخدام الميكروفون.',size:'تجاوز التسجيل الحجم المسموح.'},
  en:{start:'Record audio',stop:'Stop recording',cancel:'Discard recording',recording:'Recording',failed:'Could not access the microphone.',size:'The recording exceeded the allowed size.'},
  fr:{start:'Enregistrer un audio',stop:'Arrêter l’enregistrement',cancel:'Annuler l’enregistrement',recording:'Enregistrement en cours',failed:'Accès au microphone impossible.',size:'L’enregistrement dépasse la taille autorisée.'},
};
const formats=[
  {mime:'audio/ogg;codecs=opus',type:'audio/ogg',ext:'ogg'},
  {mime:'audio/mp4',type:'audio/mp4',ext:'m4a'},
  {mime:'audio/webm;codecs=opus',type:'audio/webm',ext:'webm'},
];
type Capture={recorder?:MediaRecorder;stream?:MediaStream;discard:boolean};

export function VoiceRecorder({locale,mimes,maxBytes,disabled,onRecording}:{
  locale:keyof typeof words;mimes:readonly string[];maxBytes:number;disabled:boolean;onRecording:(file:File)=>void;
}){
  const t=words[locale];
  const format=typeof MediaRecorder==='undefined'?undefined:formats.find(option=>
    mimes.includes(option.type)&&MediaRecorder.isTypeSupported(option.mime));
  const run=useRef<Capture|null>(null);
  const [recording,setRecording]=useState(false);
  const [starting,setStarting]=useState(false);
  const [error,setError]=useState('');
  useEffect(()=>()=>{if(run.current)end(true);},[]);

  function end(discard:boolean){
    const active=run.current;
    if(!active)return;
    active.discard=discard;
    if(active.recorder?.state==='recording')active.recorder.stop();
    active.stream?.getTracks().forEach(track=>track.stop());
    if(discard)run.current=null;
    setRecording(false);setStarting(false);
  }
  async function start(){
    if(!format||!navigator.mediaDevices||run.current)return;
    const active:Capture={discard:false};
    run.current=active;setStarting(true);setError('');
    try {
      const stream=await navigator.mediaDevices.getUserMedia({audio:true});
      if(active.discard||run.current!==active){stream.getTracks().forEach(track=>track.stop());return;}
      active.stream=stream;
      const recorder=new MediaRecorder(stream,{mimeType:format.mime});
      active.recorder=recorder;
      const chunks:Blob[]=[];
      let bytes=0;
      recorder.ondataavailable=event=>{
        if(active.discard||event.data.size===0)return;
        bytes+=event.data.size;
        if(bytes>maxBytes){setError(t.size);end(true);return;}
        chunks.push(event.data);
      };
      recorder.onerror=()=>{setError(t.failed);end(true);};
      recorder.onstop=()=>{
        if(run.current===active)run.current=null;
        if(!active.discard&&chunks.length)onRecording(new File(chunks,'recording.'+format.ext,{type:format.type}));
      };
      recorder.start(800);
      setStarting(false);setRecording(true);
    }catch{
      if(!active.discard){setError(t.failed);end(true);}
    }
  }
  if(!format||!navigator.mediaDevices)return null;
  return <div className="actions voice-recorder">
    {recording?<>
      <span role="status">{t.recording}</span>
      <button type="button" className="secondary" onClick={()=>end(false)}>{t.stop}</button>
      <button type="button" className="link" onClick={()=>end(true)}>{t.cancel}</button>
    </>:<button type="button" className="secondary" disabled={disabled||starting} onClick={()=>void start()}>{t.start}</button>}
    {error&&<span role="alert" className="error">{error}</span>}
  </div>;
}
