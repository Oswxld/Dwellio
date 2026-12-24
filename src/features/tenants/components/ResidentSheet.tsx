import { useEffect, useId, useRef, type ReactNode } from 'react'
import { Icon } from './tenantUi'
import './resident-access-stitch.css'

export default function ResidentSheet({ title, context, busy=false, onClose, children, footer }: {
  title:string; context:string; busy?:boolean; onClose:()=>void; children:ReactNode; footer?:ReactNode
}) {
  const dialog=useRef<HTMLDialogElement>(null)
  const heading=useRef<HTMLHeadingElement>(null)
  const id=useId()
  useEffect(()=>{
    const element=dialog.current!
    const previous=document.activeElement instanceof HTMLElement?document.activeElement:null
    element.showModal()
    return ()=>{element.close();if(previous?.isConnected)previous.focus()}
  },[])
  useEffect(()=>{heading.current?.focus()},[title])
  return <dialog ref={dialog} className="ra-sheet" aria-labelledby={id} onCancel={e=>{e.preventDefault();if(!busy)onClose()}}>
    <header className="ra-header"><div><p>{context}</p><h1 ref={heading} tabIndex={-1} id={id}>{title}</h1></div>
      <button type="button" className="ra-button ra-close" aria-label="Close" disabled={busy} onClick={onClose}><Icon name="close"/></button></header>
    <div className="ra-content" aria-busy={busy}>{children}</div>
    {footer&&<footer className="ra-footer">{footer}</footer>}
  </dialog>
}
