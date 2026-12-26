import { useEffect, useId, useRef } from "react";
import { registerBackHandler } from "../back";

export type DeleteRequest = { title: string; description: string; confirm: string; remove: () => void };

export default function ConfirmDelete({ request, dismiss }: { request: DeleteRequest; dismiss: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  const cancel = useRef(dismiss);
  cancel.current = dismiss;
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    const unregister = registerBackHandler(() => { cancel.current(); return true; }, 40);
    return () => { unregister(); element.close(); };
  }, []);
  return <dialog ref={dialog} role="alertdialog" aria-modal="true" className="hg-delete-dialog"
    aria-labelledby={id} aria-describedby={id+"-body"}
    onCancel={e=>{e.preventDefault();dismiss();}} onClick={e=>{if(e.target===e.currentTarget)dismiss();}}>
    <div>
      <h2 id={id}>{request.title}</h2>
      <p id={id+"-body"}>{request.description}</p>
      <footer>
        <button type="button" autoFocus onClick={dismiss}>取消</button>
        <button type="button" className="danger" onClick={()=>{dismiss();request.remove();}}>{request.confirm}</button>
      </footer>
    </div>
  </dialog>;
}
