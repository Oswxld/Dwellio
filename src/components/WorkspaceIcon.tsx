// Small local, stroke-based workspace icons: no external icon-font dependency.
import type {ReactNode} from 'react'

const icons:Record<string,ReactNode>={
  dashboard:<><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></>,
  apartment:<><path d="M4 21V4h12v17M16 10h4v11M2 21h20M8 7h1m3 0h1M8 11h1m3 0h1M8 15h1m3 0h1M9 21v-3h2v3"/></>,
  group:<><circle cx="9" cy="8" r="3"/><path d="M3 20v-2a6 6 0 0 1 12 0v2M16 6a3 3 0 0 1 0 6m2 3a5 5 0 0 1 3 5"/></>,
  receipt_long:<><path d="M5 3h14v18l-3-2-4 2-4-2-3 2V3Zm3 5h8M8 12h8M8 16h4"/></>,
  account_balance_wallet:<><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 8h17m-4 5h5v4h-5a2 2 0 0 1 0-4Z"/></>,
  data_usage:<><circle cx="12" cy="12" r="9"/><path d="M12 3v9l6 6"/></>,
  verified:<><path d="m12 3 3 2 4 1 1 4-1 4-1 4-4 1-2 2-3-2-4-1-1-4-1-4 2-4 4-1 3-2Z"/><path d="m8 12 3 3 5-6"/></>,
  payments:<><rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="12" cy="12" r="3"/><path d="M6 8h1m10 8h1"/></>,
  menu:<path d="M4 6h16M4 12h16M4 18h16"/>,
  add:<path d="M12 5v14M5 12h14"/>,
  lock:<><rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 5v2"/></>,
  refresh:<><path d="M20 10a8 8 0 1 0-2 8M20 4v6h-6"/></>,
  progress_activity:<path d="M12 3a9 9 0 1 1-9 9"/>,
  person_add:<><circle cx="9" cy="7" r="3"/><path d="M3 21v-3a6 6 0 0 1 12 0v3m3-15v6m-3-3h6"/></>,
  domain_add:<><path d="M3 21V5h12v16M3 21h18M7 9h1m3 0h1M7 13h1m3 0h1M7 17h1m3 0h1m7-9v6m-3-3h6"/></>,
  layers:<><path d="m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5"/></>,
  meeting_room:<><path d="M4 21h16M7 21V3h10v18M13 12h1"/></>,
  chevron_right:<path d="m9 5 7 7-7 7"/>,
  expand_less:<path d="m6 15 6-6 6 6"/>,
  expand_more:<path d="m6 9 6 6 6-6"/>,
  warning:<><path d="m12 3 10 18H2L12 3Z"/><path d="M12 9v5m0 3h.01"/></>,
  search:<><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/></>,
  search_off:<><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5M4 4l13 13"/></>,
  arrow_back:<path d="M20 12H4m7-7-7 7 7 7"/>,
  arrow_forward:<path d="M4 12h16m-7-7 7 7-7 7"/>,
  check_circle:<><circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/></>,
  pause_circle:<><circle cx="12" cy="12" r="9"/><path d="M10 8v8m4-8v8"/></>,
  build:<><path d="M14 4a6 6 0 0 0-7 7L3 15a3 3 0 0 0 4 4l4-4a6 6 0 0 0 7-7l-4 4-3-3 3-5Z"/></>,
  door_open:<><path d="M4 21h16M7 21V3l9 3v15M12 12h1"/></>,
  person:<><circle cx="12" cy="7" r="4"/><path d="M4 21v-2a8 8 0 0 1 16 0v2"/></>,
  event_available:<><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18m-13 5 3 3 5-5"/></>,
  tune:<><path d="M3 6h18M3 12h18M3 18h18"/><circle cx="8" cy="6" r="2" fill="white"/><circle cx="16" cy="12" r="2" fill="white"/><circle cx="10" cy="18" r="2" fill="white"/></>,
  close:<path d="m5 5 14 14M5 19 19 5"/>,
  cloud_off:<><path d="M3 3l18 18M7 7a6 6 0 0 1 11 1 5 5 0 0 1 2 9M5 10a5 5 0 0 0 0 10h11"/></>,
}
export default function WorkspaceIcon({name,className=''}:{name:string;className?:string}){
  return <svg className={'workspace-icon '+className} aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{icons[name]??icons.warning}</svg>
}
