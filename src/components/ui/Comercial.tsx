import {useEffect, useRef, type ReactNode} from "react";
import {LayoutGrid, List, X} from "lucide-react";
import "./comercial.css";

export function ModalComercial({titulo, filhos, fechar, ocupado=false}: {
  titulo:string; filhos:ReactNode; fechar:()=>void; ocupado?:boolean;
}) {
  const dialogo = useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const elemento = dialogo.current;
    elemento?.showModal();
    return ()=>elemento?.close();
  },[]);
  return <dialog ref={dialogo} className="comercial-modal" aria-label={titulo}
    onCancel={evento=>{evento.preventDefault(); if (!ocupado) fechar();}}>
    <header><h2>{titulo}</h2><button className="comercial-icone" type="button" aria-label="Fechar" disabled={ocupado} onClick={fechar}><X size={18}/></button></header>
    {filhos}
  </dialog>;
}

export function ModosComerciais({grade, alterar, rotuloGrade="Grade"}:{
  grade:boolean; alterar:(valor:boolean)=>void; rotuloGrade?:string;
}) {
  return <div className="comercial-modos" role="group" aria-label="Visualização">
    <button type="button" aria-pressed={grade} onClick={()=>alterar(true)}><LayoutGrid size={16}/>{rotuloGrade}</button>
    <button type="button" aria-pressed={!grade} onClick={()=>alterar(false)}><List size={17}/>Lista</button>
  </div>;
}

export function IndicadoresComerciais({itens}:{itens:{rotulo:string;valor:string|number}[]}) {
  return <dl className="comercial-indicadores">{itens.map(item=><div key={item.rotulo}>
    <dt>{item.rotulo}</dt><dd>{item.valor}</dd>
  </div>)}</dl>;
}
